/**
 * Worker-side app tools for a normal employee chat/run. This deliberately does
 * not install an MCP bearer token in the coding sandbox: it exposes only the
 * reviewed MCP registry actions inside the authenticated orchestrator Worker.
 */
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { TokenRecord } from "./agent-tokens.js";
import type { Env } from "./env.js";
import { getCustomAgentById } from "./custom-agents-store.js";
import { registerEmployeeTools } from "./mcp-tool-registration.js";
import { createToolRegistry, hashToolArgs } from "./mcp-gateway.js";
import { capabilityId, selectEmployeeCapabilities } from "./employee-tool-policy.js";
import { effectiveEmployeeToolLevel, listEmployeeToolLevels, type EmployeeToolLevel } from "./employee-tool-levels.js";
import {
  resolveCurrentEmployeeToolMembership,
  resolveEmployeeToolPolicy,
} from "./employee-tool-store.js";
import { dispatchEmployeeToolForPrincipal, EMPLOYEE_TOOL_ACTIONS } from "./employee-tool-routes.js";
import {
  employeeDraftInputSchema, employeeDraftLinks, recordEmployeeRead, retainEmployeeDraft,
  recordEmployeeExternalRead, readEmployeeSelectedContext,
  type EmployeeDraftBinding, type EmployeeDraftStore,
} from "./employee-drafts.js";
import { resolveOwnedAppSession } from "./employee-app-session.js";
import type { OnboardingRunFields, SkillExecutionPin } from "@shiba/shared";
import { callEmployeeExternalMcp, employeeExternalMcpCatalog, isEmployeeExternalMcpScope } from "./employee-external-mcp.js";
import { EMPLOYEE_MCP_READ_META } from "./external-mcp.js";
import { areSkillPinsActive } from "./skills-store.js";
import { projectRegisteredTools } from "./capability-catalog.js";
import type { IntegrationAction } from "./integrations/contracts.js";
import { ToolCatalog, TOOL_DESCRIBE_LIMIT, type ToolCatalogEntry, type ToolCatalogSource } from "./tool-catalog.js";
import { callCustomApiAsEmployee, listCustomApiEmployeeActions, type CustomApiEmployeeAction } from "./custom-api-employee.js";
import { isCustomApiToolName } from "./custom-api-store.js";
import { appRuleLevels, appActionCatalogEffect, resolveAppActionRules } from "./app-action-rules.js";
import { callSharedApp, searchSharedApp, type SharedApps } from "./workspace-shared-app-tools.js";

const ACTION_NAMES = Object.keys(EMPLOYEE_TOOL_ACTIONS) as Array<keyof typeof EMPLOYEE_TOOL_ACTIONS>;
const readRequestIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,96}$/).optional();
/** True only for Worker-side app actions with reviewed policy and dispatch support. */
export function isSupportedEmployeeToolScope(scope: string): boolean {
  return ACTION_NAMES.some((name) => capabilityId(name) === scope);
}
const LAZY_CATALOG_TOOLS = ["tool_search", "tool_describe", "tool_call"] as const;
const LEGACY_CATALOG_TOOLS = ["employee_tool_catalog", "employee_tool_call"] as const;
/** The model-facing lazy catalog: search, describe, call. */
export function isLazyCatalogToolName(name: string): boolean {
  return (LAZY_CATALOG_TOOLS as readonly string[]).includes(name);
}
/** Kept for direct callers; the model sees the lazy catalog instead. */
export function isLegacyCatalogToolName(name: string): boolean {
  return (LEGACY_CATALOG_TOOLS as readonly string[]).includes(name);
}
export function isEmployeeAppToolName(name: string): boolean {
  return isLazyCatalogToolName(name) || isLegacyCatalogToolName(name);
}
const inputSchema = z.object({
  tool: z.string().max(64).refine((name) => ACTION_NAMES.some((action) => action === name) || isEmployeeExternalMcpScope(`mcp:shiba:${name}`)),
  args: z.record(z.string(), z.unknown()),
  readRequestId: readRequestIdSchema,
});

export async function employeeRunToolPolicyMode(
  env: Env,
  employeeId: string,
  orgId = "self-hosted",
): Promise<"missing" | "legacy" | "policy"> {
  if (!env.AGENT_AUDIT || !employeeId) return "missing";
  const employee = await getCustomAgentById(env, orgId, employeeId);
  if (!employee) return "missing";
  // Never-enrolled profiles omit toolScopes and keep the legacy Code Mode
  // workflow. The policy endpoint persists [] on explicit revoke, which must
  // remain managed deny-all instead of restoring legacy registry authority.
  return employee.config.toolScopes === undefined ? "legacy" : "policy";
}

export interface EmployeeRunToolContext {
  employeeId: string;
  employeeVersion: number;
  actorId: string;
  role: string;
  principal: TokenRecord;
  allowed: string[];
  resources: Record<string, string[]>;
  /** Ask/Auto/Off per native action; Off actions are already removed from allowed. */
  levels?: Record<string, EmployeeToolLevel>;
  externalActions?: Awaited<ReturnType<typeof employeeExternalMcpCatalog>>["actions"];
  /** Admin-registered custom API operations not set to Off; app sessions only. */
  customApiActions?: CustomApiEmployeeAction[];
  /** Workspace-shared accounts that the asking person may use; employee runtime turns in a team only. */
  sharedApps?: SharedApps;
  /** In-memory proof supplied only by the owning EmployeeRuntime; never persisted into approval bindings. */
  runtimeExecutionPrevalidated?: boolean;
  /** Set by the owning EmployeeRuntime, where each turn has a new execution id. */
  conversationId?: string;
}

/** Admission check for a queued or handed-off run: same profile version and a live resource grant for every configured scope. */
export function hasEmployeeRunToolGrants(
  context: EmployeeRunToolContext | null,
  employeeVersion: number,
  toolScopes: readonly string[],
): boolean {
  return context?.employeeVersion === employeeVersion && toolScopes.every((id) => (context.resources[id]?.length ?? 0) > 0);
}

export function employeeCanRetainDraft(context: EmployeeRunToolContext): boolean {
  return context.allowed.includes("mcp:shiba:gmail_read") || Boolean(context.externalActions?.some((action) => action.effect === "read"));
}

/** App-only Work turns use the owned registry selection, never composer-supplied profile identity. */
export async function resolveAppToolsEmployeeContext(env: Env, executionContextId: string): Promise<EmployeeRunToolContext | null> {
  try {
    const session = await resolveOwnedAppSession(env, executionContextId);
    if (!session) return null;
    const employeeId = session.metadata?.customAgentId;
    const orgId = session.metadata?.orgId ?? "self-hosted";
    if (typeof employeeId !== "string" || !employeeId.trim() || typeof orgId !== "string" || !orgId.trim()) return null;
    return await resolveEmployeeRunToolContext(env, employeeId, orgId, session.userId, executionContextId);
  } catch {
    return null;
  }
}

/** Resolve employee, version, actor and grant intersection exclusively from Worker stores. */
export async function resolveEmployeeRunToolContext(
  env: Env,
  employeeId: string,
  orgId = "self-hosted",
  expectedActorId?: string,
  appExecutionContextId?: string,
  runtimeExecutionPrevalidated = false,
): Promise<EmployeeRunToolContext | null> {
  const context = await resolveNativeRunToolContext(env, employeeId, orgId, expectedActorId, appExecutionContextId, runtimeExecutionPrevalidated);
  // Custom API tools carry their own per-employee level and approval path, so
  // they join only session-bound app turns, like reviewed external MCP tools.
  if (context && appExecutionContextId && context.actorId) {
    const actions = await listCustomApiEmployeeActions(env, orgId, employeeId);
    if (actions.length) context.customApiActions = actions;
  }
  return context;
}

async function resolveNativeRunToolContext(
  env: Env,
  employeeId: string,
  orgId: string,
  expectedActorId: string | undefined,
  appExecutionContextId: string | undefined,
  runtimeExecutionPrevalidated: boolean,
): Promise<EmployeeRunToolContext | null> {
  if (!env.AGENT_AUDIT || !employeeId) return null;
  const employee = await getCustomAgentById(env, orgId, employeeId);
  if (!employee) return null;
  const toolScopes = Array.isArray(employee.config.toolScopes) ? employee.config.toolScopes : [];
  // App-only context can read a prepared local goal without connector grants.
  // Sandbox admission still uses the native-only scope predicate above.
  const empty: EmployeeRunToolContext = { employeeId, employeeVersion: employee.version, actorId: expectedActorId ?? "",
    role: "unassigned", principal: { kind: "agent", principal: expectedActorId ?? "", orgId, scopes: [], created: 0, revoked: false }, allowed: [], resources: {} };
  if (!toolScopes.length) return appExecutionContextId && expectedActorId ? empty : null;
  if (!appExecutionContextId && toolScopes.some((id) => !isSupportedEmployeeToolScope(id))) return null;

  const membership = await resolveCurrentEmployeeToolMembership(env, {
    orgId, employeeId, employeeVersion: employee.version,
  });
  if (!membership || (expectedActorId !== undefined && (!expectedActorId || membership.actorId !== expectedActorId))) return appExecutionContextId && expectedActorId ? empty : null;
  const policy = await resolveEmployeeToolPolicy(env, {
    orgId, employeeId, employeeVersion: employee.version, actorId: membership.actorId,
  });
  if (!policy || policy.role !== membership.role) return appExecutionContextId && expectedActorId ? empty : null;

  const registry = createToolRegistry(env);
  registerEmployeeTools(registry, env);
  const allowedScopes = new Set(toolScopes);
  const scopes = registry.tools().filter((registered) => allowedScopes.has(capabilityId(registered.name))).map((registered) => registered.scope);
  const principal: TokenRecord = {
    kind: "agent", principal: membership.actorId, orgId, scopes,
    created: 0, revoked: false,
  };
  const authority = {
    principal,
    workspaceId: orgId,
    employeeId,
    employeeVersion: employee.version,
    employeeRole: policy.role,
    workspaceCapabilityIds: policy.workspaceCapabilityIds,
    actorCapabilityIds: policy.actorCapabilityIds,
    roleCapabilityIds: policy.roleCapabilityIds,
    employeeCapabilityIds: toolScopes,
    registeredTools: registry.tools(),
  };
  const selection = selectEmployeeCapabilities(authority);
  const resources: Record<string, string[]> = {};
  for (const id of selection.allowedCapabilityIds) {
    const all = policy.employeeGrants.filter((grant) => grant.capabilityId === id && grant.lifecycle === "active");
    const workspace = new Set(all.filter((grant) => grant.subjectType === "workspace").map((grant) => grant.resourceId));
    const actor = new Set(all.filter((grant) => grant.subjectType === "actor" && grant.subjectId === membership.actorId).map((grant) => grant.resourceId));
    const roleResources = new Set(all.filter((grant) => grant.subjectType === "role" && grant.subjectId === membership.role).map((grant) => grant.resourceId));
    resources[id] = [...workspace].filter((resource) => actor.has(resource) && roleResources.has(resource)).sort();
  }
  const storedLevels = await listEmployeeToolLevels(env, { orgId, employeeId });
  const levels: Record<string, EmployeeToolLevel> = Object.fromEntries(ACTION_NAMES.map((name) => [capabilityId(name),
    effectiveEmployeeToolLevel(name, EMPLOYEE_TOOL_ACTIONS[name].risk, storedLevels.find((item) => item.capabilityId === capabilityId(name))?.level)]));
  // What still waits for a person when app actions are on Auto.
  Object.assign(levels, appRuleLevels(resolveAppActionRules(storedLevels)));
  const allowed = selection.allowedCapabilityIds.filter((id) => (resources[id]?.length ?? 0) > 0 && levels[id] !== "off");
  const context: EmployeeRunToolContext = { employeeId, employeeVersion: employee.version, actorId: membership.actorId, role: membership.role, principal, allowed, resources, levels,
    ...(runtimeExecutionPrevalidated ? { runtimeExecutionPrevalidated } : {}) };
  if (appExecutionContextId) {
    const external = await employeeExternalMcpCatalog(env, { orgId, employeeId, employeeVersion: employee.version,
      actorId: membership.actorId, executionContextId: appExecutionContextId }, runtimeExecutionPrevalidated);
    context.externalActions = external.actions;
    for (const action of external.actions) { context.allowed.push(action.capabilityId); context.resources[action.capabilityId] = action.resources; }
  }
  return context;
}

/**
 * The profile turns use these two Worker tools instead of unrestricted
 * orchestrator Code Mode. `employee_tool_catalog` is the per-turn discovery
 * list; every call independently reloads and checks current policy/grants.
 */
export function createEmployeeRunTools(
  env: Env,
  resolveEmployeeId: () => string | null,
  resolveExecutionContextId: () => string | null,
  resolveOrgId: () => string = () => "self-hosted",
  resolveActorId: () => string | null = () => null,
  draftStore?: EmployeeDraftStore,
  resolveTrustedContext?: () => Promise<EmployeeRunToolContext | null>,
  resolveGoal?: (employeeId: string) => Promise<OnboardingRunFields | undefined>,
  resolveSkills?: (employeeId: string) => Promise<SkillExecutionPin[]>,
): ToolSet {
  const binding = async (context: EmployeeRunToolContext, executionContextId: string): Promise<EmployeeDraftBinding> => {
    if (!context.principal.orgId) throw new Error("Employee workspace is unavailable.");
    const skillPins = structuredClone(await resolveSkills?.(context.employeeId) ?? []);
    if (!await areSkillPinsActive(env, context.principal.orgId, skillPins)) throw new Error("Selected skill versions changed.");
    return { orgId: context.principal.orgId, actorId: context.actorId, executionContextId,
      employeeId: context.employeeId, employeeVersion: context.employeeVersion, skillPins, ...await resolveGoal?.(context.employeeId) };
  };
  const currentContext = async () => {
    if (resolveTrustedContext) return resolveTrustedContext();
    const employeeId = resolveEmployeeId();
    const actorId = resolveActorId();
    return employeeId && actorId ? resolveEmployeeRunToolContext(env, employeeId, resolveOrgId(), actorId) : null;
  };
  const callTool: EmployeeToolCaller = async (toolName, args, options, readRequestId) => {
    options?.abortSignal?.throwIfAborted();
    const executionContextId = resolveExecutionContextId();
    const context = executionContextId ? await currentContext() : null;
    if (context && executionContextId && isCustomApiToolName(toolName)) {
      if (readRequestId !== undefined) throw new Error("readRequestId is only supported by built-in reads.");
      if (!context.customApiActions?.some((action) => action.tool === toolName)) throw new Error("Employee tool is unavailable under the current policy.");
      const trusted = await binding(context, executionContextId);
      options?.abortSignal?.throwIfAborted();
      return callCustomApiAsEmployee(env, { orgId: trusted.orgId, employeeId: context.employeeId, employeeVersion: context.employeeVersion,
        actorId: context.actorId, executionContextId }, toolName, args);
    }
    if (!context?.allowed.includes(capabilityId(toolName)) || !executionContextId) {
      throw new Error("Employee tool is unavailable under the current policy.");
    }
    // Freeze and validate the latest human goal before any provider call.
    const trustedBinding = await binding(context, executionContextId);
    if (isEmployeeExternalMcpScope(capabilityId(toolName))) {
      if (readRequestId !== undefined) throw new Error("readRequestId is only supported by built-in reads.");
      const capability = capabilityId(toolName);
      const externalAction = context.externalActions?.find((action) => action.tool === toolName && action.capabilityId === capability);
      const selectedResource = externalAction ? args[externalAction.resourceArgument] : undefined;
      if (!externalAction || typeof selectedResource !== "string" || !(context.resources[capability] ?? []).includes(selectedResource)) {
        throw new Error("Employee MCP resource is unavailable under the current delegation ceiling.");
      }
      const result = await callEmployeeExternalMcp(env, trustedBinding, toolName, args, options.toolCallId, options.abortSignal, context.runtimeExecutionPrevalidated === true);
      if (draftStore && !result.isError && result._meta?.[EMPLOYEE_MCP_READ_META]) {
        const receipt = await recordEmployeeExternalRead(env, draftStore, trustedBinding, options.toolCallId, result, options.abortSignal);
        return { ok: true, result, sourceReadId: receipt.id };
      }
      return { ok: !result.isError, result };
    }
    const beforeDispatch = async () => {
      options?.abortSignal?.throwIfAborted();
      if (trustedBinding.skillPins?.length) {
        const current = await currentContext();
        if (!current || JSON.stringify(await binding(current, executionContextId)) !== JSON.stringify(trustedBinding)) {
          throw new Error("Selected skill or employee context changed before dispatch.");
        }
      }
      options?.abortSignal?.throwIfAborted();
    };
    const response = await dispatchEmployeeToolForPrincipal(env, context.employeeId, context.principal, toolName, args, executionContextId, beforeDispatch, options?.abortSignal, readRequestId, {
      allowedCapabilityIds: context.allowed,
      resourcesByCapability: context.resources,
      levelsByCapability: context.levels,
      // Only the employee runtime gives each turn its own execution id. Elsewhere the id names a whole session.
      ...(context.runtimeExecutionPrevalidated ? { turnId: executionContextId } : {}),
    }, context.conversationId);
    const body = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      // A missing app account pauses the run instead of failing the turn. The
      // person connects the app and resumes; nothing was executed here.
      if (body.status === "paused_needs_connection") {
        return { status: "paused_needs_connection", pauseId: body.pauseId, providerKey: body.providerKey,
          action: body.action, message: body.message };
      }
      throw new Error(typeof body.error === "string" ? body.error : `Employee tool call failed (${response.status}).`);
    }
    if (draftStore && toolName === "gmail_read" && response.status !== 202) {
      const result = body.result as { isError?: boolean; _meta?: { "com.shiba/invocation"?: { replayed?: boolean } } } | undefined;
      if (!result || result.isError) throw new Error("Source read did not succeed.");
      if (result._meta?.["com.shiba/invocation"]?.replayed) return body;
      const receipt = await recordEmployeeRead(env, draftStore, trustedBinding, options.toolCallId, args.messageIds as string[], result, options.abortSignal);
      return { ...body, sourceReadId: receipt.id };
    }
    return body;
  };
  return {
    ...(draftStore ? {
      employee_context_read: tool({
        description: "Read the current prepared goal's canonical supplied facts and selected managed source versions. Returns an untrusted bounded context snapshot and sourceReadId for an internal draft. No connector permission or external call.",
        inputSchema: z.object({}).strict(),
        execute: async (_input, options) => {
          const executionContextId = resolveExecutionContextId();
          const context = await currentContext();
          if (!context || !executionContextId) throw new Error("Select an active employee session first.");
          return readEmployeeSelectedContext(env, draftStore, await binding(context, executionContextId), options.toolCallId, options.abortSignal);
        },
      }),
      employee_retain_draft: tool({
        description: "Retain an internal draft from a successful selected-context, Gmail or reviewed MCP read sourceReadId in this employee session. Saves immutable private bytes and a download link for human review; does not send, publish or start a repository/sandbox run. Sources are untrusted. Never claim the draft is approved.",
        inputSchema: employeeDraftInputSchema,
        execute: async (input, options) => {
          const executionContextId = resolveExecutionContextId();
          const context = await currentContext();
          if (!context || !executionContextId) throw new Error("Employee draft retention is unavailable under the current policy.");
          const draft = await retainEmployeeDraft(env, draftStore, await binding(context, executionContextId), options.toolCallId, input, options.abortSignal);
          return { status: draft.deliverable.review?.status ?? "pending_review", draft, ...employeeDraftLinks(draft) };
        },
      }),
    } : {}),
    employee_tool_catalog: tool({
      description: "List the employee’s currently authorized Shiba app tools and exact resource IDs. Only actions in this result are available.",
      inputSchema: z.object({}),
      execute: async () => {
        const employeeId = resolveEmployeeId();
        const context = await currentContext();
        if (!context) return { employee: employeeId ?? null, actions: [] };
        return {
          employee: { id: context.employeeId, version: context.employeeVersion, role: context.role },
          actions: [...context.allowed.map((id) => {
            const name = ACTION_NAMES.find((action) => capabilityId(action) === id);
            if (!name) return null;
            return { tool: name, resourceArgument: EMPLOYEE_TOOL_ACTIONS[name].resourceArgument, resources: context.resources[id] };
          }).filter((action) => action !== null), ...(context.externalActions ?? [])],
        };
      },
    }),
    employee_tool_call: tool({
      description: "Call one supported Shiba app tool listed by employee_tool_catalog. The Worker rechecks employee version, grants, resource and exact-payload approval for every call. A paused_needs_connection result means the person must connect that app; tell them which one and stop.",
      inputSchema,
      execute: async ({ tool: toolName, args, readRequestId }, options) => callTool(toolName, args, options, readRequestId),
    }),
    ...createLazyCatalogTools(env, currentContext, callTool, resolveExecutionContextId),
  };
}


type EmployeeToolCaller = (toolName: string, args: Record<string, unknown>, options: CallOptions, readRequestId?: string) => Promise<unknown>;
type CallOptions = { toolCallId: string; abortSignal?: AbortSignal };

const INTEGRATION_TRANSPORT = new Set<string>(["integrations.search_actions", "integrations.execute"]);
const CONNECTOR_SEARCH_TOOLKITS = 4;
const CONNECTOR_ACTION_NAME = /^[a-z0-9_-]{1,100}\.[A-Za-z0-9_.-]{1,200}$/;

function integrationActionsFrom(body: unknown): IntegrationAction[] {
  const result = (body as { result?: { structuredContent?: { actions?: unknown } } } | null)?.result;
  const actions = result?.structuredContent?.actions;
  return Array.isArray(actions) ? actions.filter((action): action is IntegrationAction =>
    typeof action?.id === "string" && typeof action?.service === "string") : [];
}

/**
 * Builds the employee's lazy catalog from the current policy context. Each
 * source lists only what the context already allows; `tool_call` dispatches
 * through the same checked path as employee_tool_call.
 */
export function employeeToolCatalogSources(
  env: Env,
  context: EmployeeRunToolContext,
  callTool: EmployeeToolCaller,
  options: CallOptions,
): ToolCatalogSource[] {
  const builtinNames = ACTION_NAMES.filter((name) => !INTEGRATION_TRANSPORT.has(name) && context.allowed.includes(capabilityId(name)));
  let builtinEntries: Promise<ToolCatalogEntry[]> | undefined;
  const builtin = () => builtinEntries ??= (async () => {
    const registry = createToolRegistry(env);
    registerEmployeeTools(registry, env);
    const projected = await projectRegisteredTools(registry.tools(), context.principal, new Set(builtinNames.map(capabilityId)));
    return builtinNames.map((name): ToolCatalogEntry => {
      const entry = projected.find((item) => item.name === name);
      const action = EMPLOYEE_TOOL_ACTIONS[name];
      return {
        name, source: "builtin", summary: entry?.description ?? name,
        effect: action.risk === "external_write" || context.levels?.[capabilityId(name)] === "ask" ? "approval_required" : "read",
        resourceArgument: action.resourceArgument, resources: context.resources[capabilityId(name)] ?? [],
        ...(entry?.inputSchema ? { inputSchema: entry.inputSchema as Record<string, unknown> } : {}),
      };
    });
  })();
  const external = (context.externalActions ?? []).map((action): ToolCatalogEntry => ({
    name: action.tool, source: "mcp", summary: action.description, effect: action.effect,
    resourceArgument: action.resourceArgument, resources: action.resources, inputSchema: action.inputSchema,
  }));
  const customApi = (context.customApiActions ?? []).map((action): ToolCatalogEntry => ({
    name: action.tool, source: "custom_api", summary: action.description, effect: action.effect,
    inputSchema: action.inputSchema, keywords: action.apiName,
  }));
  const searchToolkits = context.resources[capabilityId("integrations.search_actions")] ?? [];
  const executeId = capabilityId("integrations.execute");
  const executeToolkits = new Set(context.allowed.includes(executeId) ? context.resources[executeId] ?? [] : []);
  const canSearchApps = context.allowed.includes(capabilityId("integrations.search_actions"));
  const ownRules = resolveAppActionRules(Object.entries(context.levels ?? {}).map(([id, level]) => ({ capabilityId: id, level })));
  const appEntry = (source: "connector" | "shared_app", action: IntegrationAction): ToolCatalogEntry => ({
    name: action.id, source, summary: action.description ?? action.name,
    // A provider "read" label is advisory, so only the employee's level decides if an action asks first.
    effect: (source === "shared_app" ? context.sharedApps?.level : context.levels?.[executeId]) === "auto"
      ? appActionCatalogEffect(source === "shared_app" && context.sharedApps ? context.sharedApps.rules : ownRules, action.service, action.id) : "approval_required",
    keywords: `${action.service} ${action.name}`,
    ...(action.inputSchema ? { inputSchema: action.inputSchema } : {}),
  });
  const searchApp = async (toolkitSlug: string, query: string, limit: number) => {
    const body = await callTool("integrations.search_actions", { toolkitSlug, ...(query ? { query: query.slice(0, 200) } : {}), limit }, options);
    return integrationActionsFrom(body).filter((action) => action.service === toolkitSlug && executeToolkits.has(toolkitSlug));
  };
  // One app has one account in a conversation: the person's own account when the employee has a grant for it, else the shared one.
  const ownApps = new Set([...searchToolkits, ...(context.resources[executeId] ?? [])]);
  const sharedApps = (context.sharedApps?.apps ?? []).filter((app) => app.execute && !ownApps.has(app.providerKey));
  const searchShared = async (toolkitSlug: string, query: string) =>
    (await searchSharedApp(env, context.sharedApps!, toolkitSlug, query)).filter((action) => action.service === toolkitSlug);
  const toolkitOf = (name: string) => CONNECTOR_ACTION_NAME.test(name) ? name.slice(0, name.indexOf(".")) : undefined;
  const appSource = (id: "connector" | "shared_app", runnable: ReadonlySet<string>, searchable: string[],
    searchActions: (toolkitSlug: string, query: string, limit: number) => Promise<IntegrationAction[]>): ToolCatalogSource => ({
    id,
    owns: (name) => !builtinNames.some((builtinName) => builtinName === name) && runnable.has(toolkitOf(name) ?? ""),
    search: async (terms, limit) => {
      const named = searchable.filter((slug) => terms.some((term) => slug.toLowerCase() === term || slug.toLowerCase().includes(term)));
      const query = terms.filter((term) => !named.some((slug) => slug.toLowerCase() === term)).join(" ");
      const targets = (named.length ? named : searchable).slice(0, CONNECTOR_SEARCH_TOOLKITS);
      const found = await Promise.all(targets.map((slug) => searchActions(slug, query, limit).catch(() => [])));
      return found.flat().map((action) => appEntry(id, action));
    },
    describe: async (names) => {
      const entries = await Promise.all(names.map(async (name) => {
        const toolkitSlug = toolkitOf(name);
        if (!toolkitSlug || !searchable.includes(toolkitSlug)) return [];
        const actions = await searchActions(toolkitSlug, name, 50).catch(() => []);
        return actions.filter((action) => action.id === name).map((action) => appEntry(id, action));
      }));
      return entries.flat();
    },
  });
  return [
    {
      id: "builtin",
      owns: (name) => builtinNames.some((builtinName) => builtinName === name),
      search: () => builtin(),
      describe: async (names) => (await builtin()).filter((entry) => names.includes(entry.name)),
    },
    {
      id: "mcp",
      owns: (name) => external.some((entry) => entry.name === name),
      search: async () => external,
      describe: async (names) => external.filter((entry) => names.includes(entry.name)),
    },
    {
      id: "custom_api",
      owns: (name) => customApi.some((entry) => entry.name === name),
      search: async () => customApi,
      describe: async (names) => customApi.filter((entry) => names.includes(entry.name)),
    },
    appSource("connector", executeToolkits, canSearchApps ? searchToolkits.filter((slug) => executeToolkits.has(slug)) : [], searchApp),
    appSource("shared_app", new Set(sharedApps.map((app) => app.providerKey)), sharedApps.filter((app) => app.discover).map((app) => app.providerKey), searchShared),
  ];
}

const lazyCallInput = z.object({
  name: z.string().min(1).max(300),
  args: z.record(z.string(), z.unknown()),
  readRequestId: readRequestIdSchema,
}).strict();

type DiscoveryReceipt =
  | { toolkitSlug: string; status: "pending_approval"; approvalId: string; approvalSurface?: "employee_tool_policy" }
  | { toolkitSlug: string; status: "replayed"; invocationId: string; invocationStatus: string };

function createLazyCatalogTools(
  env: Env,
  currentContext: () => Promise<EmployeeRunToolContext | null>,
  callTool: EmployeeToolCaller,
  resolveExecutionContextId: () => string | null,
) {
  const catalogFor = async (options: CallOptions, discovery?: { operation: "search" | "describe"; requestId?: string }) => {
    options.abortSignal?.throwIfAborted();
    const context = await currentContext();
    if (!context) return null;
    const receipts: DiscoveryReceipt[] = [];
    const waitingNames = new Set<string>();
    const requestId = discovery && (discovery.requestId ?? await hashToolArgs({ operation: discovery.operation, toolCallId: options.toolCallId }));
    const readId = discovery && await hashToolArgs({ operation: discovery.operation, requestId });
    const searchCaller: EmployeeToolCaller = async (toolName, args, callOptions) => {
      const body = await callTool(toolName, args, callOptions, readId) as { status?: string; approvalId?: string; approvalSurface?: string;
        result?: { _meta?: { "com.shiba/invocation"?: { replayed?: boolean; invocationId?: string; status?: string } } } };
      const toolkitSlug = String(args.toolkitSlug);
      if ((body.status === "pending_approval" || body.status === "pending") && typeof body.approvalId === "string") {
        receipts.push({ toolkitSlug, status: "pending_approval", approvalId: body.approvalId,
          ...(body.approvalSurface === "employee_tool_policy" ? { approvalSurface: body.approvalSurface } : {}) });
      } else {
        const receipt = body.result?._meta?.["com.shiba/invocation"];
        if (!receipt?.replayed || typeof receipt.invocationId !== "string" || typeof receipt.status !== "string") return body;
        receipts.push({ toolkitSlug, status: "replayed", invocationId: receipt.invocationId, invocationStatus: receipt.status });
      }
      if (discovery?.operation === "describe" && typeof args.query === "string") waitingNames.add(args.query);
      return body;
    };
    const catalog = new ToolCatalog(employeeToolCatalogSources(env, context, discovery ? searchCaller : callTool, options));
    return { catalog, sharedApps: context.sharedApps, waitingNames, discoveryStatus: () => receipts.length ? { readRequestId: requestId, discoveryRequests: receipts } : {} };
  };
  return {
    tool_search: tool({
      description: "Search the employee's connected tools by keyword. Returns up to 10 matches. An effect depends_on_arguments means the call may run or require approval based on its actual payload. If connector discovery reports pending approval, retry the same search with its returned readRequestId after approval. A replay receipt is not a result; omit the ID to request fresh discovery.",
      inputSchema: z.object({ queries: z.array(z.string().min(1).max(100)).min(1).max(5), readRequestId: readRequestIdSchema }).strict(),
      execute: async ({ queries, readRequestId }, options) => {
        const current = await catalogFor(options, { operation: "search", ...(readRequestId ? { requestId: readRequestId } : {}) });
        return current ? { ...await current.catalog.search(queries), ...current.discoveryStatus() } : { matches: [], total: 0, truncated: false };
      },
    }),
    tool_describe: tool({
      description: "Load full input schemas for up to 5 tool names. If connector discovery reports pending approval, retry the same describe with its returned readRequestId after approval. Omit the ID to request fresh discovery.",
      inputSchema: z.object({ names: z.array(z.string().min(1).max(300)).min(1).max(TOOL_DESCRIBE_LIMIT), readRequestId: readRequestIdSchema }).strict(),
      execute: async ({ names, readRequestId }, options) => {
        const current = await catalogFor(options, { operation: "describe", ...(readRequestId ? { requestId: readRequestId } : {}) });
        if (!current) return { tools: [], unavailable: names };
        const result = await current.catalog.describe(names);
        return { ...result, unavailable: result.unavailable.filter((name) => !current.waitingNames.has(name)), ...current.discoveryStatus() };
      },
    }),
    tool_call: tool({
      description: "Call one tool by its tool_search name with args matching its schema. A call can pause for exact-payload approval. For built-in reads, give each new request a distinct readRequestId and reuse that ID when retrying the same call.",
      inputSchema: lazyCallInput,
      execute: async ({ name, args, readRequestId }, options) => {
        const current = await catalogFor(options);
        const source = current?.catalog.sourceFor(name);
        if (!source) throw new Error("Employee tool is unavailable under the current policy.");
        if (source.id === "shared_app") {
          const turnId = resolveExecutionContextId();
          if (!turnId || !current?.sharedApps) throw new Error("Employee tool is unavailable under the current policy.");
          if (readRequestId !== undefined) throw new Error("readRequestId is only supported by built-in reads.");
          return callSharedApp(env, current.sharedApps, { providerKey: name.slice(0, name.indexOf(".")), actionId: name, arguments: args, turnId }, options.abortSignal);
        }
        if (source.id !== "connector") return callTool(name, args, options, readRequestId);
        const toolkitSlug = name.slice(0, name.indexOf("."));
        return callTool("integrations.execute", { toolkitSlug, toolSlug: name, arguments: args }, options, readRequestId);
      },
    }),
  } satisfies ToolSet;
}

import { importantActionReasonSchema, isTeamWorkspaceId, knowledgeReadToolArgsSchema, knowledgeSearchToolArgsSchema, parseChatThreadName, type AppActionRule, type EmployeeToolName, type ImportantActionReason, type IntegrationProviderConnection } from "@shiba/shared";
import { DEFAULT_APP_ACTION_RULES, appRuleCapabilityId, appRuleKind, heldActionKind, importantActionKinds, isRepeatableAppRead, resolveAppActionRules } from "./app-action-rules.js";
import { OUTCOME_UNKNOWN, integrationToolInput, registerIntegrationTools } from "./mcp-integration-tools.js";
import { getIntegrationProvider } from "./ports/connector/registry.js";
import { assertActionArgumentsAllowed, assertActionInputAllowed, IntegrationActionInputPolicyError, CREDENTIAL_INPUT_UNAVAILABLE } from "./integrations/action-input-policy.js";
import type { TokenRecord } from "./agent-tokens.js";
import { verifyToken } from "./agent-tokens.js";
import type { Env } from "./env.js";
import { resolveOrgForApiRequest } from "./org-request-auth.js";
import { employeeAccessDenial, resolveEmployeeAccess } from "./governance/employee-access.js";
import { resolveUserId } from "./request-auth.js";
import { parseJson } from "./route-utils.js";
import { gmailOwner } from "./gmail-routes.js";
import { resolveEmployeeRuntimeExecutionContext, resolveOwnedAppSession } from "./employee-app-session.js";
import { parseSessionAgentName } from "./web-sessions.js";
import { parseSlackThreadName } from "./slack-thread.js";
import { isApprover, parseApproverAllowlist } from "./slack-approval.js";
import { isGmailConnectionActive, readGmailForEmployee, resolveGmailResourceCandidates } from "./gmail.js";
import { requireV1Read, requireV1Write, v1Forbidden } from "./v1-auth.js";
import { getTeamWorkspaceMembership } from "./team-workspaces-store.js";
import { getCustomAgentById, updateCustomAgent } from "./custom-agents-store.js";
import { createToolRegistry, hashToolArgs, type ToolRegistry } from "./mcp-gateway.js";

import {
  EMPLOYEE_ACTION_IDEMPOTENCY_PREFIX,
  claimEmployeeActionInvocation,
  getCapabilityInvocationByIdempotencyKey,
} from "./capability-invocations.js";
import { registerEmployeeTools } from "./mcp-tool-registration.js";
import { explainEmployeeExternalMcpGaps, isEmployeeExternalMcpScope, listEmployeeExternalMcpChoices } from "./employee-external-mcp.js";
import { getExternalMcpServer } from "./external-mcp.js";
import { isBrowserProfileTool } from "./tools/browser-profiles.js";
import { EMPLOYEE_TOOL_CONFLICT_META, NOTES_TOOL_INPUTS, workspaceIdForOrg } from "./mcp-notes-tools.js";
import { TASK_TOOL_INPUTS } from "./mcp-task-tools.js";
import { PUBLISH_PAGE_TOOL_INPUTS } from "./pages/publish-page-tool.js";
import {
  capabilityId,
  dispatchEmployeeTool,
  selectEmployeeCapabilities,
  type EmployeeRole,
} from "./employee-tool-policy.js";
import { isEmployeeDelegationApproval } from "./employee-delegation-approval.js";
import { isCustomApiApproval } from "./custom-api-employee.js";
import {
  asEmployeeActionApproval,
  decideEmployeeActionApproval,
  findEmployeeActionApproval,
  getEmployeeActionApproval,
  hasControlCharacters,
  listEmployeeActionApprovals,
  listEmployeeToolGrantRecords,
  replaceEmployeeToolGrants,
  requestEmployeeActionApproval,
  resolveEmployeeConnectionGrant,
  resolveEmployeeToolPolicy,
  employeeExternalPolicyVersion,
  type EmployeeApprovalRecord,
} from "./employee-tool-store.js";
import {
  EMPLOYEE_DELEGATION_CAPABILITY_ID,
  EMPLOYEE_DELEGATION_DEFAULT_LEVEL,
  EMPLOYEE_DELEGATION_TOOL,
  STANDING_SUGGESTION_APPROVALS,
  allowedEmployeeToolLevels,
  countRecentOneTimeApprovals,
  defaultEmployeeToolLevel,
  effectiveEmployeeDelegationLevel,
  effectiveEmployeeToolLevel,
  getStoredEmployeeToolLevel,
  isEmployeeToolLevel,
  listEmployeeToolLevels,
  EmployeeToolLevelWriteConflictError,
  setEmployeeToolLevel,
  type EmployeeToolLevel,
  undoEmployeeToolLevel,
} from "./employee-tool-levels.js";

const MAX_TOOLS = 50;
const APPROVAL_TTL_MS = 15 * 60_000;
/** Notes, task and page inputs are validated here before dispatch; each rejects unknown fields. */
const WORKSPACE_SCOPED_TOOL_INPUTS = { ...NOTES_TOOL_INPUTS, ...TASK_TOOL_INPUTS, ...PUBLISH_PAGE_TOOL_INPUTS };
const EMPLOYEE_CLAIM_META = "com.shiba/employee-action-claim";
const ROLES: readonly EmployeeRole[] = ["owner", "admin", "operator", "member", "viewer"];
type EmployeeToolResult = Awaited<ReturnType<ToolRegistry["invoke"]>>;

interface EmployeeToolDispatchConstraint {
  allowedCapabilityIds?: readonly string[];
  resourcesByCapability?: Readonly<Record<string, readonly string[]>>;
  levelsByCapability?: Readonly<Record<string, EmployeeToolLevel | undefined>>;
  /** One employee turn, kept when the turn restarts. Not set where the caller only knows its session. */
  turnId?: string;
}

function strictestEmployeeToolLevel(standalone: EmployeeToolLevel, ceiling: EmployeeToolLevel | undefined): EmployeeToolLevel {
  const rank = (level: EmployeeToolLevel | undefined) => level === "off" ? 2 : level === "ask" ? 1 : 0;
  return rank(ceiling) > rank(standalone) ? ceiling as EmployeeToolLevel : standalone;
}

function humanDecisionIdentity(value: string | null | undefined): value is string {
  return Boolean(value && value === value.trim() && !/^(default|system|automation|agent|mcp|child|subagent)$/i.test(value) &&
    !/^(automation|system|agent|mcp|child|subagent):/i.test(value));
}

/** A saved employee/actor label is not ownership of a private connection or app session. */
async function currentNativeApprovalContext(env: Env, row: EmployeeApprovalRecord): Promise<boolean> {
  const profile = await getCustomAgentById(env, row.orgId, row.employeeId);
  if (!profile || profile.version !== row.employeeVersion || !row.resourceId) return false;
  const grant = await resolveEmployeeConnectionGrant(env, { orgId: row.orgId, employeeId: row.employeeId,
    employeeVersion: row.employeeVersion, actorId: row.actorId, capabilityId: row.capability.id, resourceId: row.resourceId });
  if (!grant || grant.connectionId !== row.connectionId || grant.generation !== row.connectionGeneration ||
      grant.policyVersion !== row.policyVersion || grant.accountId !== row.accountId) return false;
  if (!row.executionContextId) return true;
  if (parseSlackThreadName(row.executionContextId) || parseChatThreadName(row.executionContextId)) return true;
  if (await resolveEmployeeRuntimeExecutionContext(env, { orgId: row.orgId, employeeId: row.employeeId, actorId: row.actorId, executionContextId: row.executionContextId })) return true;
  if (!parseSessionAgentName(row.executionContextId)) return false;
  const session = await resolveOwnedAppSession(env, row.executionContextId);
  return Boolean(session && session.userId === row.actorId && session.metadata?.customAgentId === row.employeeId &&
    (session.metadata?.orgId ?? "self-hosted") === row.orgId);
}

async function nativeApprovalAudience(env: Env, row: EmployeeApprovalRecord, userId: string, ownerAccountId: string | null): Promise<boolean> {
  if (!humanDecisionIdentity(userId) || !await currentNativeApprovalContext(env, row)) return false;
  return nativeApprovalViewer(env, row, userId, ownerAccountId);
}

/** A custom API request is decided only by the person whose session asked for it. */
function customApiApprovalAudience(row: EmployeeApprovalRecord, userId: string): boolean {
  return humanDecisionIdentity(userId) && row.actorId === userId;
}

/** A delegation approval belongs to the person whose turn asked, and only while the asking employee is still the approved version. */
async function delegationApprovalAudience(env: Env, row: EmployeeApprovalRecord, userId: string): Promise<boolean> {
  if (!humanDecisionIdentity(userId) || row.actorId !== userId) return false;
  const profile = await getCustomAgentById(env, row.orgId, row.employeeId);
  return Boolean(profile && !profile.archivedAt && !profile.deletedAt && profile.version === row.employeeVersion);
}

function nativeApprovalViewer(env: Env, row: EmployeeApprovalRecord, userId: string, ownerAccountId: string | null): boolean {
  if (row.accountId) return ownerAccountId !== null && ownerAccountId === row.accountId;
  // Missing private connection provenance never falls back to an operator role.
  if (row.action === "gmail_read" || row.action.startsWith("integrations.")) return false;
  if (row.executionContextId && (parseSessionAgentName(row.executionContextId) || /^run_[a-f0-9]{24}$/.test(row.executionContextId))) return row.actorId === userId;
  return isApprover(userId, parseApproverAllowlist(env.DASHBOARD_APPROVERS));
}

async function nativeApprovalDecisionCurrent(env: Env, row: EmployeeApprovalRecord): Promise<boolean> {
  if (row.status !== "approved" || !humanDecisionIdentity(row.decidedBy) || !await currentNativeApprovalContext(env, row)) return false;
  if (row.accountId) return row.decisionOwnerAccountId === row.accountId;
  if (row.action === "gmail_read" || row.action.startsWith("integrations.")) return false;
  if (row.executionContextId && (parseSessionAgentName(row.executionContextId) || /^run_[a-f0-9]{24}$/.test(row.executionContextId))) return row.decidedBy === row.actorId;
  const slack = row.executionContextId && parseSlackThreadName(row.executionContextId);
  if (slack && row.decidedBy.startsWith("slack:")) return isApprover(row.decidedBy.slice(6), parseApproverAllowlist(env.SLACK_APPROVERS));
  const chat = row.executionContextId && parseChatThreadName(row.executionContextId);
  if (chat && row.decidedBy.startsWith(`${chat.platform}:`)) {
    return isApprover(row.decidedBy.slice(chat.platform.length + 1), parseApproverAllowlist(chat.platform === "telegram" ? env.TELEGRAM_APPROVERS : chat.platform === "teams" ? env.TEAMS_APPROVERS : env.DISCORD_APPROVERS));
  }
  return isApprover(row.decidedBy, parseApproverAllowlist(env.DASHBOARD_APPROVERS));
}

/** Only actions with a reviewed input shape and known side-effect contract are dispatchable. */
export const EMPLOYEE_TOOL_ACTIONS = {
  "integrations.search_actions": { risk: "read", requiredScope: "integrations:read", resourceArgument: "toolkitSlug", resourceRequired: true, requiresLiveVerification: false },
  "integrations.execute": { risk: "external_write", requiredScope: "integrations:execute", resourceArgument: "toolkitSlug", resourceRequired: true, requiresLiveVerification: false },
  gmail_read: { risk: "read", requiredScope: "gmail:read", resourceArgument: "messageIds", resourceRequired: true, requiresLiveVerification: false },
  run_status: { risk: "read", requiredScope: "runs:read", resourceArgument: "runId", resourceRequired: true, requiresLiveVerification: false },
  queue_run: { risk: "external_write", requiredScope: "sandbox:exec", resourceArgument: "repoUrl", resourceRequired: true, requiresLiveVerification: false },
  send_email: { risk: "external_write", requiredScope: "email:send", resourceArgument: "mailbox", resourceRequired: true, requiresLiveVerification: false },
  knowledge_search: { risk: "read", requiredScope: "knowledge:read", resourceArgument: undefined, resourceRequired: false, requiresLiveVerification: false },
  knowledge_read: { risk: "read", requiredScope: "knowledge:read", resourceArgument: "sourceId", resourceRequired: true, requiresLiveVerification: false },
  notes_list: { risk: "read", requiredScope: "knowledge:read", resourceArgument: undefined, resourceRequired: false, requiresLiveVerification: false },
  notes_read: { risk: "read", requiredScope: "knowledge:read", resourceArgument: undefined, resourceRequired: false, requiresLiveVerification: false },
  notes_write: { risk: "external_write", requiredScope: "knowledge:write", resourceArgument: undefined, resourceRequired: false, requiresLiveVerification: false },
  tasks_list: { risk: "read", requiredScope: "tasks:read", resourceArgument: undefined, resourceRequired: false, requiresLiveVerification: false },
  tasks_create: { risk: "external_write", requiredScope: "tasks:write", resourceArgument: undefined, resourceRequired: false, requiresLiveVerification: false },
  tasks_update: { risk: "external_write", requiredScope: "tasks:write", resourceArgument: undefined, resourceRequired: false, requiresLiveVerification: false },
  tasks_comment: { risk: "external_write", requiredScope: "tasks:write", resourceArgument: undefined, resourceRequired: false, requiresLiveVerification: false },
  publish_page: { risk: "external_write", requiredScope: "knowledge:write", resourceArgument: undefined, resourceRequired: false, requiresLiveVerification: false },
  browser_open: { risk: "read", requiredScope: "api:read", resourceArgument: "profileId", resourceRequired: true, requiresLiveVerification: false },
  browser_read: { risk: "read", requiredScope: "api:read", resourceArgument: "profileId", resourceRequired: true, requiresLiveVerification: false },
  browser_snapshot: { risk: "read", requiredScope: "api:read", resourceArgument: "profileId", resourceRequired: true, requiresLiveVerification: false },
  browser_screenshot: { risk: "read", requiredScope: "api:read", resourceArgument: "profileId", resourceRequired: true, requiresLiveVerification: false },
  browser_click: { risk: "external_write", requiredScope: "sandbox:exec", resourceArgument: "profileId", resourceRequired: true, requiresLiveVerification: false },
  browser_type: { risk: "external_write", requiredScope: "sandbox:exec", resourceArgument: "profileId", resourceRequired: true, requiresLiveVerification: false },
  browser_run_steps: { risk: "external_write", requiredScope: "sandbox:exec", resourceArgument: "profileId", resourceRequired: true, requiresLiveVerification: false },
  browser_close: { risk: "external_write", requiredScope: "api:write", resourceArgument: "profileId", resourceRequired: true, requiresLiveVerification: false },
} as const satisfies Record<EmployeeToolName, unknown>;

function jsonError(error: string, status: number): Response {
  return Response.json({ ok: false, error }, { status, headers: { "cache-control": "no-store" } });
}

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization");
  if (!value) return null;
  const [scheme, ...rest] = value.trim().split(/\s+/);
  return scheme?.toLowerCase() === "bearer" && rest.length > 0 ? rest.join(" ") : null;
}

function supportedToolId(value: unknown): value is string {
  return typeof value === "string" && (isEmployeeExternalMcpScope(value) ||
    Object.hasOwn(EMPLOYEE_TOOL_ACTIONS, value.slice("mcp:shiba:".length)) && value.startsWith("mcp:shiba:"));
}

function connectionPolicy(toolName: keyof typeof EMPLOYEE_TOOL_ACTIONS, requiresApproval: boolean) {
  const id = capabilityId(toolName);
  const action = EMPLOYEE_TOOL_ACTIONS[toolName];
  return {
    version: "employee-policy-current",
    allowlist: [{ kind: "mcp" as const, id }],
    actions: [{
      capability: { kind: "mcp" as const, id }, action: toolName, risk: requiresApproval ? "external_write" as const : "read" as const,
      requiredProviderScopes: [], resourceRequired: action.resourceRequired,
      resourceArgument: action.resourceArgument, requiresLiveVerification: action.requiresLiveVerification,
    }],
  };
}

function nativeToolName(capability: string): keyof typeof EMPLOYEE_TOOL_ACTIONS | null {
  if (!capability.startsWith("mcp:shiba:")) return null;
  const name = capability.slice("mcp:shiba:".length);
  return Object.hasOwn(EMPLOYEE_TOOL_ACTIONS, name) ? name as keyof typeof EMPLOYEE_TOOL_ACTIONS : null;
}

type EmployeeLevelSubject = keyof typeof EMPLOYEE_TOOL_ACTIONS | typeof EMPLOYEE_DELEGATION_TOOL;

/** Native employee actions and the delegation level share one levels table and one receipt-and-undo path. */
function levelSubject(capability: string): EmployeeLevelSubject | null {
  return capability === EMPLOYEE_DELEGATION_CAPABILITY_ID ? EMPLOYEE_DELEGATION_TOOL : nativeToolName(capability);
}

function levelSubjectCapabilityId(subject: EmployeeLevelSubject): string {
  return subject === EMPLOYEE_DELEGATION_TOOL ? EMPLOYEE_DELEGATION_CAPABILITY_ID : capabilityId(subject);
}

function effectiveSubjectLevel(subject: EmployeeLevelSubject, stored: string | undefined): EmployeeToolLevel {
  return subject === EMPLOYEE_DELEGATION_TOOL
    ? effectiveEmployeeDelegationLevel(stored)
    : effectiveEmployeeToolLevel(subject, EMPLOYEE_TOOL_ACTIONS[subject].risk, stored);
}

function defaultSubjectLevel(subject: EmployeeLevelSubject): EmployeeToolLevel {
  return subject === EMPLOYEE_DELEGATION_TOOL ? EMPLOYEE_DELEGATION_DEFAULT_LEVEL : defaultEmployeeToolLevel(subject, EMPLOYEE_TOOL_ACTIONS[subject].risk);
}

/** Current level, allowed levels and standing-approval suggestion for every native employee action and for asking other employees. */
async function describeEmployeeToolLevels(env: Env, orgId: string, employeeId: string) {
  const [stored, approvals] = await Promise.all([
    listEmployeeToolLevels(env, { orgId, employeeId }),
    countRecentOneTimeApprovals(env, { orgId, employeeId }),
  ]);
  const subjects: EmployeeLevelSubject[] = [...(Object.keys(EMPLOYEE_TOOL_ACTIONS) as (keyof typeof EMPLOYEE_TOOL_ACTIONS)[]), EMPLOYEE_DELEGATION_TOOL];
  return subjects.map((toolName) => {
    const id = levelSubjectCapabilityId(toolName);
    const record = stored.find((item) => item.capabilityId === id);
    const level = effectiveSubjectLevel(toolName, record?.level);
    const allowed = allowedEmployeeToolLevels(toolName);
    const recentApprovals = approvals.get(id) ?? 0;
    return {
      capabilityId: id, tool: toolName, level, allowedLevels: allowed,
      defaultLevel: defaultSubjectLevel(toolName),
      ...(record ? { setBy: record.setBy, updatedAt: record.updatedAt } : {}),
      recentApprovals,
      suggestStanding: level === "ask" && allowed.includes("auto") && recentApprovals >= STANDING_SUGGESTION_APPROVALS,
    };
  });
}

type LevelAuth = Exclude<Awaited<ReturnType<typeof resolveOrgForApiRequest>>, Response>;

/** In a team, only an owner or admin may let refunds and other important actions run without a person. */
function mayRelaxAppRules(auth: LevelAuth): boolean {
  return !auth.principal && (!auth.workspace || auth.workspace.role === "owner" || auth.workspace.role === "admin");
}

async function describeLevelSettings(env: Env, auth: LevelAuth, employeeId: string) {
  const [levels, stored] = await Promise.all([
    describeEmployeeToolLevels(env, auth.orgId, employeeId), listEmployeeToolLevels(env, { orgId: auth.orgId, employeeId }),
  ]);
  const rules = resolveAppActionRules(stored), mayRelax = mayRelaxAppRules(auth);
  const appRules: AppActionRule[] = importantActionReasonSchema.options.map((kind) => ({
    kind, level: rules[kind], locked: DEFAULT_APP_ACTION_RULES[kind] === "ask" && !mayRelax }));
  return { levels: mayRelax ? levels : levels.map((level) => level.tool === "integrations.execute" ? { ...level, allowedLevels: level.allowedLevels.filter((value) => value !== "auto") } : level), appRules };
}

async function configureAppRule(env: Env, auth: LevelAuth, employeeId: string, kind: ImportantActionReason, level: unknown, setBy: string): Promise<Response> {
  if (level !== "ask" && level !== "auto") return jsonError("employee_tool_level_not_allowed", 400);
  if (level === "auto" && DEFAULT_APP_ACTION_RULES[kind] === "ask" && !mayRelaxAppRules(auth)) return jsonError("workspace_admin_required", 403);
  if (!await getCustomAgentById(env, auth.orgId, employeeId)) return jsonError("not_found", 404);
  const key = { orgId: auth.orgId, employeeId };
  const previousLevel = resolveAppActionRules(await listEmployeeToolLevels(env, key))[kind];
  try {
    await setEmployeeToolLevel(env, { ...key, capabilityId: appRuleCapabilityId(kind), level, setBy, previousLevel });
  } catch (error) {
    if (error instanceof EmployeeToolLevelWriteConflictError) return jsonError("employee_tool_level_changed", 409);
    throw error;
  }
  return Response.json({ ok: true, employeeId, ...await describeLevelSettings(env, auth, employeeId) }, { headers: { "cache-control": "no-store" } });
}

async function configureLevel(request: Request, env: Env, employeeId: string): Promise<Response> {
  if (!env.AGENT_AUDIT) return jsonError("employee_policy_storage_unavailable", 503);
  const auth = await resolveOrgForApiRequest(request, env, { allowMemberWrite: true });
  if (auth instanceof Response) return auth;
  // A level can loosen consent. Only an authenticated person sets it, never an API key or agent token.
  if (auth.principal) return v1Forbidden();
  const userId = await resolveUserId(request, env);
  if (!humanDecisionIdentity(userId)) return jsonError("authenticated_human_required", 401);
  if (auth.workspace) {
    const denied = employeeAccessDenial(await resolveEmployeeAccess(env, auth.workspace.workspaceId, employeeId, userId), "manage");
    if (denied) return denied;
  }
  const body = await parseJson(request);
  const rule = body && typeof body.capabilityId === "string" ? appRuleKind(body.capabilityId) : null;
  if (rule) return configureAppRule(env, auth, employeeId, rule, body!.level, userId);
  const toolName = body && typeof body.capabilityId === "string" ? levelSubject(body.capabilityId) : null;
  if (!body || !toolName || !isEmployeeToolLevel(body.level)) return jsonError("invalid_employee_tool_level", 400);
  if (!allowedEmployeeToolLevels(toolName).includes(body.level)) return jsonError("employee_tool_level_not_allowed", 400);
  if (toolName === "integrations.execute" && body.level === "auto" && !mayRelaxAppRules(auth)) return jsonError("workspace_admin_required", 403);
  const profile = await getCustomAgentById(env, auth.orgId, employeeId);
  if (!profile) return jsonError("not_found", 404);
  const id = levelSubjectCapabilityId(toolName);
  const storedLevel = await getStoredEmployeeToolLevel(env, { orgId: auth.orgId, employeeId, capabilityId: id });
  const previousLevel = effectiveSubjectLevel(toolName, storedLevel);
  try {
    const receipt = await setEmployeeToolLevel(env, { orgId: auth.orgId, employeeId, capabilityId: id, level: body.level, setBy: userId, previousLevel });
    return Response.json({ ok: true, employeeId, receipt, ...await describeLevelSettings(env, auth, employeeId) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof EmployeeToolLevelWriteConflictError) return jsonError("employee_tool_level_changed", 409);
    throw error;
  }
}

async function undoLevel(request: Request, env: Env, employeeId: string): Promise<Response> {
  if (!env.AGENT_AUDIT) return jsonError("employee_policy_storage_unavailable", 503);
  const auth = await resolveOrgForApiRequest(request, env, { allowMemberWrite: true });
  if (auth instanceof Response) return auth;
  if (auth.principal) return v1Forbidden();
  const userId = await resolveUserId(request, env);
  if (!humanDecisionIdentity(userId)) return jsonError("authenticated_human_required", 401);
  if (auth.workspace) {
    const denied = employeeAccessDenial(await resolveEmployeeAccess(env, auth.workspace.workspaceId, employeeId, userId), "manage");
    if (denied) return denied;
  }
  const body = await parseJson(request);
  const toolName = body && typeof body.capabilityId === "string" ? levelSubject(body.capabilityId) : null;
  if (!body || !toolName || typeof body.undoToken !== "string" || body.undoToken.length < 16 || body.undoToken.length > 128) {
    return jsonError("invalid_employee_tool_level_undo", 400);
  }
  if (toolName === "integrations.execute" && !mayRelaxAppRules(auth)) return jsonError("workspace_admin_required", 403);
  const result = await undoEmployeeToolLevel(env, {
    orgId: auth.orgId, employeeId, capabilityId: levelSubjectCapabilityId(toolName), undoToken: body.undoToken, setBy: userId,
  });
  if (!result.ok) return jsonError(`employee_tool_level_undo_${result.reason}`, result.reason === "expired" ? 410 : result.reason === "token_mismatch" ? 403 : 404);
  return Response.json({ ok: true, employeeId, level: result.level, ...await describeLevelSettings(env, auth, employeeId) }, { headers: { "cache-control": "no-store" } });
}

function employeeClaimFailure(reason: string): EmployeeToolResult {
  return {
    content: [{ type: "text", text: `Employee action was not dispatched: ${reason}.` }],
    isError: true,
    _meta: { [EMPLOYEE_CLAIM_META]: { reason } },
  };
}

/** The kind that makes this call wait for a person under the employee's current settings. */
async function heldReason(env: Env, key: { orgId: string; employeeId: string }, toolName: string, args: Record<string, unknown>, ceiling?: EmployeeToolDispatchConstraint["levelsByCapability"]) {
  if (toolName !== "integrations.execute") return null;
  const action = [String(args.toolkitSlug), String(args.toolSlug), args.arguments] as const;
  const kinds = importantActionKinds(...action);
  if (!kinds.length) return null;
  // The employee that delegated this work can hold a kind that this employee lets run.
  return kinds.find((kind) => ceiling?.[appRuleCapabilityId(kind)] === "ask")
    ?? heldActionKind(resolveAppActionRules(await listEmployeeToolLevels(env, key)), ...action);
}

/** The same app action was not sent again. The answer must say how the first one ended. */
function repeatedAppActionResult(receipt: { invocationId: string; status: string }): EmployeeToolResult {
  const meta = { _meta: { "com.shiba/invocation": { invocationId: receipt.invocationId, status: receipt.status, replayed: true } } };
  if (receipt.status === "succeeded") {
    return { ...meta, content: [{ type: "text", text: "This exact action already ran. Shiba did not send it again." }] };
  }
  if (receipt.status === "unknown_outcome" || receipt.status === "in_progress") {
    return { ...meta, isError: true, content: [{ type: "text", text: JSON.stringify(OUTCOME_UNKNOWN) }], structuredContent: OUTCOME_UNKNOWN };
  }
  return { ...meta, isError: true, content: [{ type: "text", text: "This exact action already failed. Shiba did not send it again. Tell the person, who can ask for it again." }] };
}

function employeeReceiptReplay(receipt: { invocationId: string; status: string; approvalId?: string }): EmployeeToolResult {
  return {
    content: [{ type: "text", text: `Request replay suppressed; inspect invocation ${receipt.invocationId} for its recorded status.` }],
    _meta: { "com.shiba/invocation": {
      invocationId: receipt.invocationId, status: receipt.status,
      ...(receipt.approvalId ? { approvalId: receipt.approvalId } : {}), replayed: true,
    } },
  };
}

async function configurePolicy(request: Request, env: Env, employeeId: string): Promise<Response> {
  if (!env.AGENT_AUDIT) return jsonError("employee_policy_storage_unavailable", 503);
  const auth = await resolveOrgForApiRequest(request, env, { allowMemberWrite: true });
  if (auth instanceof Response) return auth;
  if (auth.workspace) {
    const denied = employeeAccessDenial(await resolveEmployeeAccess(env, auth.workspace.workspaceId, employeeId, auth.workspace.userId), "manage");
    if (denied) return denied;
  }
  if (auth.principal && !requireV1Write(auth.principal)) return v1Forbidden();
  const configurer = auth.principal?.principal ?? await resolveUserId(request, env);
  if (!configurer) return jsonError("authentication_required", 401);
  const body = await parseJson(request);
  if (!body || !Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion) < 1 ||
      typeof body.actorId !== "string" || !body.actorId.trim() || body.actorId.length > 128 ||
      typeof body.role !== "string" || !ROLES.includes(body.role as EmployeeRole) ||
      typeof body.resourcesByCapability !== "object" || body.resourcesByCapability === null || Array.isArray(body.resourcesByCapability)) {
    return jsonError("invalid_employee_tool_policy", 400);
  }
  const profile = await getCustomAgentById(env, auth.orgId, employeeId);
  if (!profile) return jsonError("not_found", 404);
  if (profile.version !== Number(body.expectedVersion)) return jsonError("version_conflict", 409);
  const resourcesByCapability = body.resourcesByCapability as Record<string, unknown>;
  const integrationConnectionIds = body.integrationConnectionIds;
  if (integrationConnectionIds !== undefined && (typeof integrationConnectionIds !== "object" || integrationConnectionIds === null || Array.isArray(integrationConnectionIds) || Object.keys(integrationConnectionIds).length > MAX_TOOLS ||
      Object.entries(integrationConnectionIds).some(([key, value]) => !key || key.length > 200 || typeof value !== "string" || !value || value.length > 500))) {
    return jsonError("invalid_integration_connection_selection", 400);
  }
  const entries = Object.entries(resourcesByCapability);
  if (entries.length > MAX_TOOLS || entries.some(([id, resources]) =>
    !supportedToolId(id) || !Array.isArray(resources) || resources.length < 1 || resources.length > 100 ||
    !resources.every((resource) => typeof resource === "string" && resource.trim() && resource.length <= 200),
  )) return jsonError("unsupported_or_invalid_capability_grants", 400);
  const catalog = createToolRegistry(env);
  registerEmployeeTools(catalog, env);
  const externalChoices = await listEmployeeExternalMcpChoices(env, auth.orgId, configurer);
  const externalResourceArguments = body.externalResourceArguments ?? {};
  if (typeof externalResourceArguments !== "object" || externalResourceArguments === null || Array.isArray(externalResourceArguments)) return jsonError("invalid_external_resource_arguments", 400);
  const externalSchemaVersions = body.externalSchemaVersions ?? {};
  if (typeof externalSchemaVersions !== "object" || externalSchemaVersions === null || Array.isArray(externalSchemaVersions)) return jsonError("invalid_external_schema_versions", 400);
  for (const [id] of entries) {
    if (isEmployeeExternalMcpScope(id)) {
      const choice = externalChoices.find((item) => item.capabilityId === id);
      const field = (externalResourceArguments as Record<string, unknown>)[id];
      if (!choice || typeof field !== "string" || !choice.resourceArguments.includes(field)) return jsonError("external_capability_or_resource_field_not_reviewed", 400);
      if ((externalSchemaVersions as Record<string, unknown>)[id] !== choice.schemaVersion) return jsonError("external_schema_version_conflict", 409);
      continue;
    }
    const toolName = id.slice("mcp:shiba:".length) as keyof typeof EMPLOYEE_TOOL_ACTIONS;
    const registered = catalog.tools().find((tool) => tool.name === toolName);
    if (!registered || registered.scope !== EMPLOYEE_TOOL_ACTIONS[toolName].requiredScope) return jsonError("unsupported_employee_tool_action", 400);
  }
  const toolScopes = entries.map(([id]) => id).sort();
  const resourceConnectionsByCapability: Record<string, Record<string, string>> = {};
  const resourceAccountsByCapability: Record<string, Record<string, string>> = {};
  const resourcePolicyVersionsByCapability: Record<string, Record<string, string>> = {};
  const resourceGenerationsByCapability: Record<string, Record<string, number>> = {};
  for (const [id, resources] of entries) {
    if (!isEmployeeExternalMcpScope(id)) continue;
    const choice = externalChoices.find((item) => item.capabilityId === id);
    if (!choice) return jsonError("external_capability_not_reviewed", 400);
    const field = (externalResourceArguments as Record<string, string>)[id];
    if (!field) return jsonError("external_resource_field_required", 400);
    resourceConnectionsByCapability[id] = Object.fromEntries((resources as string[]).map((resource) => [resource, choice.serverId]));
    resourceAccountsByCapability[id] = { ...resourceConnectionsByCapability[id] };
    resourcePolicyVersionsByCapability[id] = Object.fromEntries((resources as string[]).map((resource) => [resource,
      employeeExternalPolicyVersion(choice.generation, choice.schemaVersion, field)]));
    resourceGenerationsByCapability[id] = Object.fromEntries((resources as string[]).map((resource) => [resource, choice.generation]));
  }
  for (const toolName of ["integrations.search_actions", "integrations.execute"] as const) {
    const id = capabilityId(toolName);
    const resources = resourcesByCapability[id];
    if (!Array.isArray(resources)) continue;
    // Bind SaaS credentials to the authenticated configuring owner, never the employee token name.
    const owner = await gmailOwner(request, env);
    if (!owner) return jsonError("authenticated_integration_owner_required", 401);
    const provider = getIntegrationProvider(env);
    let connections: IntegrationProviderConnection[];
    try { connections = await provider.listConnections({ userId: owner }); }
    catch { return jsonError("integration_connections_unavailable", 503); }
    const selected = resources.map((resource) => connections.find((connection) => connection.providerKey === resource)).filter((connection) => connection !== undefined);
    if (selected.length !== resources.length) return jsonError("integration_connection_not_owned", 403);
    if (selected.some((connection) => connection.executionReady !== true)) return jsonError("integration_connection_not_ready", 409);
    if (resources.some((resource) => connections.filter((connection) => connection.providerKey === resource).length !== 1)) return jsonError("integration_connection_ambiguous", 409);
    if (integrationConnectionIds !== undefined && selected.some((connection) => (integrationConnectionIds as Record<string, string>)[connection.providerKey] !== connection.id)) {
      return jsonError("integration_connection_selection_changed", 409);
    }
    resourceConnectionsByCapability[id] = Object.fromEntries(selected.map((connection) => [connection.providerKey, connection.id]));
    resourceAccountsByCapability[id] = Object.fromEntries(selected.map((connection) => [connection.providerKey, owner]));
    resourcePolicyVersionsByCapability[id] = Object.fromEntries(selected.map((connection) => [connection.providerKey, `integrations:${provider.id}`]));
  }
  const gmailCapability = "mcp:shiba:gmail_read";
  if (Object.hasOwn(resourcesByCapability, gmailCapability)) {
    const owner = await gmailOwner(request, env);
    if (!owner) return jsonError("authenticated_gmail_owner_required", 401);
    const ids = resourcesByCapability[gmailCapability];
    if (!Array.isArray(ids) || ids.length > 25 || !ids.every((id) => typeof id === "string")) return jsonError("invalid_gmail_resource_selection", 400);
    const fromSearch = new Map<string, string>();
    try {
      if (ids.length) for (const [id, connectionId] of await resolveGmailResourceCandidates(env, owner, ids as string[])) fromSearch.set(id, connectionId);
    } catch {
      // Existing grants may be retained after discovery expires; new IDs must come from discovery.
    }
    const existing = await listEmployeeToolGrantRecords(env, { orgId: auth.orgId, employeeId, employeeVersion: profile.version });
    for (const resourceId of ids as string[]) {
      let connectionId = fromSearch.get(resourceId);
      if (!connectionId) {
        const previous = existing.filter((grant) => grant.capabilityId === gmailCapability && grant.resourceId === resourceId && grant.lifecycle === "active");
        if (previous.length !== 3 || previous.some((grant) => grant.accountId !== owner || grant.connectionId !== previous[0]!.connectionId)) {
          return jsonError("gmail_resource_not_selected_or_discovery_expired", 403);
        }
        connectionId = previous[0]!.connectionId;
      }
      if (!(await isGmailConnectionActive(env, owner, connectionId))) return jsonError("gmail_connection_disconnected", 403);
      resourceConnectionsByCapability[gmailCapability] ??= {};
      resourceAccountsByCapability[gmailCapability] ??= {};
      resourceConnectionsByCapability[gmailCapability]![resourceId] = connectionId;
      resourceAccountsByCapability[gmailCapability]![resourceId] = owner;
    }
  }
  const updated = await updateCustomAgent(env, auth.orgId, employeeId, { ...profile.config, toolScopes }, profile.version);
  try {
    await replaceEmployeeToolGrants(env, {
      orgId: auth.orgId, employeeId, employeeVersion: updated.version, actorId: body.actorId,
      role: body.role as EmployeeRole,
      capabilityIds: toolScopes,
      resourcesByCapability: resourcesByCapability as Record<string, readonly string[]>,
      resourceConnectionsByCapability,
      resourceAccountsByCapability,
      resourcePolicyVersionsByCapability,
      resourceGenerationsByCapability,
    });
  } catch (error) {
    // Config scopes alone never authorize dispatch; a failed grant write leaves
    // the employee safely unusable until this versioned endpoint is retried.
    return jsonError(error instanceof Error ? error.message : "employee_tool_grant_write_failed", 400);
  }
  return Response.json({ ok: true, employeeId, employeeVersion: updated.version, actorId: body.actorId,
    role: body.role, toolScopes }, { headers: { "cache-control": "no-store" } });
}

async function readPolicy(request: Request, env: Env, employeeId: string): Promise<Response> {
  if (!env.AGENT_AUDIT) return jsonError("employee_policy_storage_unavailable", 503);
  const auth = await resolveOrgForApiRequest(request, env);
  if (auth instanceof Response) return auth;
  if (auth.principal && !requireV1Read(auth.principal)) return v1Forbidden();
  const profile = await getCustomAgentById(env, auth.orgId, employeeId, { includeArchived: true });
  if (!profile) return jsonError("not_found", 404);
  const grants = await listEmployeeToolGrantRecords(env, {
    orgId: auth.orgId, employeeId, employeeVersion: profile.version,
  });
  const ownerId = auth.principal?.principal ?? await resolveUserId(request, env);
  const externalCapabilities = ownerId ? await listEmployeeExternalMcpChoices(env, auth.orgId, ownerId) : [];
  const externalResourceArguments = Object.fromEntries(externalCapabilities.flatMap((choice) => {
    const prefix = `external-mcp:${choice.generation}:${choice.schemaVersion}:`;
    const grant = grants.find((item) => item.capabilityId === choice.capabilityId && item.lifecycle === "active" && item.policyVersion.startsWith(prefix));
    return grant ? [[choice.capabilityId, grant.policyVersion.slice(prefix.length)]] : [];
  }));
  const offered = new Set(externalCapabilities.map((choice) => choice.capabilityId));
  const externalGaps = ownerId ? await explainEmployeeExternalMcpGaps(env, auth.orgId, ownerId,
    [...new Set(grants.filter((grant) => grant.lifecycle === "active" && isEmployeeExternalMcpScope(grant.capabilityId) && !offered.has(grant.capabilityId)).map((grant) => grant.capabilityId))]) : {};
  return Response.json({ ok: true, employeeId, employeeVersion: profile.version,
    externalCapabilities, externalResourceArguments, externalGaps, ...await describeLevelSettings(env, auth, employeeId),
    toolScopes: profile.config.toolScopes ?? [], grants: grants.map(({ subjectType, subjectId, capabilityId, resourceId, lifecycle, updatedAt }) => ({
      subjectType, subjectId, capabilityId, resourceId, lifecycle, updatedAt,
    })) }, { headers: { "cache-control": "no-store" } });
}

/**
 * Turn a refused app call into a paused run so the person can connect the app
 * and resume the same call. The connect block freezes only the request; the
 * resume re-enters this dispatch, so grants and approval are checked again.
 */
async function pauseRunForMissingApp(env: Env, context: {
  orgId: string; employeeId: string; actorId: string; executionContextId?: string;
  toolName: string; args: Record<string, unknown>; resourceId: string; employeeLabel: string;
}): Promise<Response | null> {
  if (!context.executionContextId || !context.toolName.startsWith("integrations.")) return null;
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(context.resourceId)) return null;
  // Dashboard runs show a connect card. A chat thread gets a Connect link in
  // the same thread only when the deployment opts in.
  const connectLinks = await import("./connect-links.js");
  const inChat = connectLinks.connectFromChatEnabled(env) && connectLinks.isConnectLinkThread(context.executionContextId);
  if (!/^web:/.test(context.executionContextId) && !inChat) return null;
  const frozen = JSON.stringify(context.args);
  if (new TextEncoder().encode(frozen).length > 4000) return null;
  const requestHash = await hashToolArgs({ employeeId: context.employeeId, action: context.toolName, resourceId: context.resourceId, args: context.args });
  const blockId = `connect_${requestHash.slice(0, 20)}`;
  const block = {
    version: 1 as const, id: blockId, type: "connect_app" as const,
    title: `Connect ${context.resourceId} to continue`,
    prompt: `${context.employeeLabel} paused this run because it needs an app account for ${context.resourceId}. `
      + `Connect the account and make sure the employee is allowed to use it, then resume. Resuming re-checks access `
      + `and asks for approval of the exact action; it never executes one on its own.`,
    providerKey: context.resourceId, actionLabel: context.toolName,
    connectLabel: `Connect ${context.resourceId}`, resumeLabel: "Resume run",
    orgId: context.orgId, employeeId: context.employeeId, action: context.toolName,
    frozenArguments: frozen, requestHash,
  };
  const { createUiBlock } = await import("./ui-block-store.js");
  const saved = await createUiBlock(env, context.actorId, context.executionContextId, block).catch(() => null);
  if (!saved) return null;
  // One link per paused call: a retried identical call reuses the pause and
  // does not post again. The token stays out of the model-visible response.
  const offered = inChat && (!saved.created || await connectLinks.offerConnectLinkInChat(env, {
    orgId: context.orgId, userId: context.actorId, providerKey: context.resourceId, threadName: context.executionContextId,
    employeeId: context.employeeId, employeeLabel: context.employeeLabel, blockId,
  }).catch(() => false));
  return Response.json({
    ok: false, status: "paused_needs_connection", error: "run_needs_app_connection",
    pauseId: blockId, blockId, providerKey: context.resourceId, action: context.toolName,
    message: inChat
      ? `This request is paused until ${context.resourceId} is connected for ${context.employeeLabel}. `
        + (offered ? "A Connect link was posted in this chat; do not repeat it." : "Ask the person to connect it in the dashboard.")
      : `This run is paused: connect ${context.resourceId} for ${context.employeeLabel}, then resume the exact action.`,
  }, { status: 409, headers: { "cache-control": "no-store" } });
}

async function callEmployeeTool(request: Request, env: Env, employeeId: string): Promise<Response> {
  if (!env.AGENT_AUDIT) return jsonError("employee_policy_storage_unavailable", 503);
  const rawToken = bearer(request);
  if (!rawToken) return jsonError("mcp_agent_token_required", 401);
  const principal = await verifyToken(env, rawToken);
  if (!principal || principal.kind !== "agent" || principal.revoked || !principal.orgId) return jsonError("active_mcp_agent_required", 401);
  const body = await parseJson(request);
  if (!body || typeof body.tool !== "string" || typeof body.args !== "object" || body.args === null || Array.isArray(body.args)) {
    return jsonError("invalid_employee_tool_call", 400);
  }
  if (body.readRequestId !== undefined && typeof body.readRequestId !== "string") return jsonError("invalid_read_request_id", 400);
  return dispatchEmployeeToolForPrincipal(env, employeeId, principal, body.tool, body.args as Record<string, unknown>, undefined, undefined, undefined, body.readRequestId);
}

/** Worker-only dispatch for an already vouched external or employee-run identity. */
export async function dispatchEmployeeToolForPrincipal(
  env: Env,
  employeeId: string,
  principal: TokenRecord,
  toolNameRaw: string,
  args: Record<string, unknown>,
  executionContextId?: string,
  beforeDispatch?: () => Promise<void>,
  signal?: AbortSignal,
  readRequestId?: string,
  constraint?: EmployeeToolDispatchConstraint,
  /** In dashboard Chat the execution context is the conversation. An EmployeeRuntime turn has its own run id, so it passes this. */
  conversationId = executionContextId,
): Promise<Response> {
  signal?.throwIfAborted();
  if (principal.kind !== "agent" || principal.revoked || !principal.orgId || !principal.principal) {
    return jsonError("active_employee_agent_required", 401);
  }
  if (executionContextId !== undefined && (!executionContextId.trim() || executionContextId.length > 200 || hasControlCharacters(executionContextId))) {
    return jsonError("invalid_employee_execution_context", 400);
  }
  if (!Object.hasOwn(EMPLOYEE_TOOL_ACTIONS, toolNameRaw)) return jsonError("unsupported_employee_tool_action", 400);
  const toolName = toolNameRaw as keyof typeof EMPLOYEE_TOOL_ACTIONS;
  const action = EMPLOYEE_TOOL_ACTIONS[toolName];
  if (isBrowserProfileTool(toolName)) args = { ...args, profileId: employeeId };
  if (readRequestId !== undefined && (action.risk !== "read" || !/^[A-Za-z0-9_-]{1,96}$/.test(readRequestId))) {
    return jsonError("invalid_read_request_id", 400);
  }
  if (toolName.startsWith("integrations.") && !integrationToolInput(toolName, args)) return jsonError("invalid_integration_tool_input", 400);
  if (toolName === "integrations.execute") {
    try { assertActionArgumentsAllowed(String(args.toolkitSlug), args.arguments as Record<string, unknown>, String(args.toolSlug)); }
    catch { return jsonError(CREDENTIAL_INPUT_UNAVAILABLE, 409); }
    if (String(args.toolSlug).startsWith("googleads.") && args.toolkitSlug !== "googleads") return jsonError("integration_action_unavailable", 409);
  }
  const orgId = principal.orgId;
  const actorId = principal.principal;
  const employee = await getCustomAgentById(env, orgId, employeeId);
  if (!employee) return jsonError("not_found", 404);
  const id = capabilityId(toolName);
  const levelKey = { orgId, employeeId, capabilityId: id };
  const storedLevel = await getStoredEmployeeToolLevel(env, levelKey);
  const standaloneLevel = effectiveEmployeeToolLevel(toolName, action.risk, storedLevel);
  // On Auto, refunds, deletes and the other kinds that the employee's settings hold still wait for a person.
  const importantReason = await heldReason(env, levelKey, toolName, args, constraint?.levelsByCapability);
  const levelFor = (standalone: EmployeeToolLevel, held: typeof importantReason) => {
    const chosen = strictestEmployeeToolLevel(standalone, constraint?.levelsByCapability?.[id]);
    return held && chosen === "auto" ? "ask" : chosen;
  };
  const level = levelFor(standaloneLevel, importantReason);
  if (level === "off") return jsonError("employee_tool_off", 403);
  const policyState = await resolveEmployeeToolPolicy(env, {
    orgId, employeeId, employeeVersion: employee.version, actorId,
  });
  if (!policyState) return jsonError("employee_membership_or_grants_missing", 403);
  const registry = createToolRegistry(env);
  registerEmployeeTools(registry, env);
  const registeredTools = registry.tools();
  const targetTool = registeredTools.find((tool) => tool.name === toolName);
  if (!targetTool || targetTool.scope !== action.requiredScope) return jsonError("unsupported_employee_tool_action", 400);
  const authority = {
    principal,
    workspaceId: orgId,
    employeeId,
    employeeVersion: employee.version,
    employeeRole: policyState.role,
    workspaceCapabilityIds: policyState.workspaceCapabilityIds,
    actorCapabilityIds: policyState.actorCapabilityIds,
    roleCapabilityIds: policyState.roleCapabilityIds,
    employeeCapabilityIds: employee.config.toolScopes ?? [],
    registeredTools,
  };
  const selection = selectEmployeeCapabilities(authority);
  if (!selection.allowedCapabilityIds.includes(id) || constraint?.allowedCapabilityIds?.includes(id) === false) return jsonError("capability_not_allowed", 403);
  const resourceKey = action.resourceArgument;
  const gmailIds = toolName === "gmail_read" && resourceKey ? args[resourceKey] : undefined;
  let resourceId: string;
  let connection;
  if (toolName === "knowledge_search" || toolName === "knowledge_read") {
    const schema = toolName === "knowledge_search" ? knowledgeSearchToolArgsSchema : knowledgeReadToolArgsSchema;
    const allowedKeys = toolName === "knowledge_search" ? ["query", "limit"] : ["sourceKind", "sourceId", "maxChars"];
    const parsed = schema.safeParse(args);
    if (!parsed.success || Object.keys(args).some((key) => !allowedKeys.includes(key))) return jsonError("invalid_knowledge_tool_input", 400);
    args = parsed.data as Record<string, unknown>;
  }
  const workspaceToolInput = WORKSPACE_SCOPED_TOOL_INPUTS[toolName as keyof typeof WORKSPACE_SCOPED_TOOL_INPUTS];
  if (workspaceToolInput) {
    const parsed = workspaceToolInput.safeParse(args);
    if (!parsed.success) return jsonError("invalid_employee_tool_input", 400);
    args = parsed.data as Record<string, unknown>;
  }
  if (toolName === "knowledge_search" || workspaceToolInput) {
    // Notes and tasks are workspace-scoped resources: the exact resource is the
    // acting workspace, and the tool itself re-checks per-note and per-task access.
    if (workspaceToolInput) {
      // A removed member is refused before an approval is queued, so a stale
      // membership cannot even leave a pending note or task write behind.
      const actingWorkspace = workspaceIdForOrg(orgId);
      if (isTeamWorkspaceId(actingWorkspace) && !await getTeamWorkspaceMembership(env, actingWorkspace, actorId)) {
        return jsonError("employee_workspace_membership_required", 403);
      }
    }
    resourceId = "workspace";
    connection = await resolveEmployeeConnectionGrant(env, {
      orgId, employeeId, employeeVersion: employee.version, actorId,
      capabilityId: id, resourceId,
    });
  } else if (toolName === "gmail_read") {
    if (!Array.isArray(gmailIds) || gmailIds.length < 1 || gmailIds.length > 25 ||
        gmailIds.some((value) => typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) || new Set(gmailIds).size !== gmailIds.length) {
      return jsonError("invalid_gmail_resource_ids", 400);
    }
    resourceId = gmailIds[0] as string;
    const grants = [];
    for (const selectedId of gmailIds as string[]) {
      const grant = await resolveEmployeeConnectionGrant(env, { orgId, employeeId, employeeVersion: employee.version, actorId,
        capabilityId: id, resourceId: selectedId });
      if (!grant || !grant.accountId || !(await isGmailConnectionActive(env, grant.accountId, grant.connectionId))) {
        return jsonError("employee_connection_or_resource_grant_missing", 403);
      }
      grants.push(grant);
    }
    const first = grants[0]!;
    if (grants.some((grant) => grant.connectionId !== first.connectionId || grant.accountId !== first.accountId || grant.generation !== first.generation)) {
      return jsonError("gmail_resources_span_connections", 403);
    }
    connection = { ...first, allowedResources: [...gmailIds] };
  } else {
    if (!resourceKey || typeof args[resourceKey] !== "string" || !(args[resourceKey] as string).trim() || (args[resourceKey] as string).length > 200) return jsonError("invalid_resource_id", 400);
    resourceId = args[resourceKey] as string;
    connection = await resolveEmployeeConnectionGrant(env, {
      orgId, employeeId, employeeVersion: employee.version, actorId,
      capabilityId: id, resourceId,
    });
  }
  if (constraint?.resourcesByCapability) {
    const constrainedResources = constraint.resourcesByCapability[id] ?? [];
    const requested = toolName === "gmail_read" && Array.isArray(gmailIds) ? gmailIds as string[] : [resourceId];
    if (!requested.every((resource) => constrainedResources.includes(resource))) return jsonError("employee_connection_or_resource_grant_missing", 403);
  }
  const pauseContext = {
    orgId, employeeId, actorId, executionContextId, toolName, args, resourceId,
    employeeLabel: employee.config.name?.trim() || employee.slug,
  };
  if (!connection) return (await pauseRunForMissingApp(env, { ...pauseContext, resourceId })) ?? jsonError("employee_connection_or_resource_grant_missing", 403);
  if (toolName.startsWith("integrations.")) {
    const provider = getIntegrationProvider(env);
    if (!connection.accountId || connection.policyVersion !== `integrations:${provider.id}`) {
      return (await pauseRunForMissingApp(env, { ...pauseContext, resourceId })) ?? jsonError("integration_connection_changed", 403);
    }
    let connections: IntegrationProviderConnection[];
    try { connections = await provider.listConnections({ userId: connection.accountId }); }
    catch { return jsonError("integration_connections_unavailable", 503); }
    if (!connections.some((item) => item.providerKey === resourceId && item.id === connection.connectionId && item.executionReady === true)) {
      return (await pauseRunForMissingApp(env, { ...pauseContext, resourceId })) ?? jsonError("integration_connection_disconnected", 403);
    }
    if (typeof args.account === "string") {
      // An explicit account choice must name the granted account; it never switches to another one.
      const { connectorNicknamesForConnection } = await import("./extensions/connectors-store.js");
      const wanted = args.account.trim().toLowerCase();
      const nicknames = await connectorNicknamesForConnection(env, resourceId, connection.connectionId);
      if (!nicknames.some((nickname) => nickname.toLowerCase() === wanted)) return jsonError("integration_account_not_granted", 409);
    }
    if (toolName === "integrations.execute" && resourceId === "googleads") {
      try {
        const actions = await provider.searchActions({ userId: connection.accountId, toolkitSlug: resourceId, actionId: String(args.toolSlug), limit: 1 });
        if (actions.length !== 1 || actions[0]!.id !== args.toolSlug || actions[0]!.service !== resourceId) return jsonError("integration_action_unavailable", 409);
        assertActionInputAllowed(actions[0]!, args.arguments as Record<string, unknown>);
      } catch (error) {
        return jsonError(error instanceof IntegrationActionInputPolicyError ? CREDENTIAL_INPUT_UNAVAILABLE : "integration_action_unavailable", 409);
      }
    }
  }
  let approval;
  let nativeApprovalRecord: EmployeeApprovalRecord | undefined;
  if (level === "ask" || storedLevel === "auto") {
    const argumentDigest = await hashToolArgs(args);
    const saved = await findEmployeeActionApproval(env, {
      orgId, employeeId, employeeVersion: employee.version, actorId,
      capabilityId: id, action: toolName, argumentDigest, resourceId,
      connectionGeneration: connection.generation, now: Date.now(),
      ...(executionContextId ? { executionContextId } : {}),
      ...(readRequestId ? { readRequestId } : {}),
    });
    if (level === "ask" && (!saved || saved.status === "denied" || saved.status === "expired")) {
      await beforeDispatch?.();
      const pending = await requestEmployeeActionApproval(env, {
        orgId: principal.orgId, employeeId, employeeVersion: employee.version, actorId: principal.principal,
        connectionId: connection.connectionId, connectionGeneration: connection.generation,
        capability: { kind: "mcp", id }, action: toolName, resourceId,
        ...(executionContextId ? { executionContextId } : {}),
        ...(connection.accountId ? { accountId: connection.accountId } : {}), argumentDigest,
        payload: args, policyVersion: connection.policyVersion, expiresAt: Date.now() + APPROVAL_TTL_MS,
        ...(readRequestId ? { readRequestId } : {}),
      });
      const { notifyEmployeeToolApprovalInChat } = await import("./chat-employee.js");
      await notifyEmployeeToolApprovalInChat(env, {
        ...pending,
        employeeLabel: employee.config.name?.trim() || employee.slug,
      }).catch(() => undefined);
      return Response.json({ ok: true, status: "pending_approval", approvalId: pending.approvalId,
        ...(pending.accountId ? { approvalSurface: "employee_tool_policy" } : {}),
        ...(importantReason ? { importantReason } : {}),
        employeeId, employeeVersion: employee.version, tool: toolName }, { status: 202, headers: { "cache-control": "no-store" } });
    }
    if (level === "ask" && saved && saved.status !== "approved") return Response.json({ ok: true, status: saved.status, approvalId: saved.approvalId,
      ...(saved.accountId ? { approvalSurface: "employee_tool_policy" } : {}) }, { status: 202, headers: { "cache-control": "no-store" } });
    const consumed = saved?.consumedAt !== undefined || saved?.consumedInvocationId !== undefined;
    // A consumed Ask action remains fenced after Auto is enabled. A read is
    // tied to its readRequestId; a personal app write is tied to the trusted
    // runtime turn or to a run-bound connection pause. The approval lookup
    // above uses the exact execution context,
    // so a different turn can still make a deliberately new request.
    const sameTurnWrite = Boolean(executionContextId && constraint?.turnId &&
      (executionContextId === constraint.turnId || constraint.turnId.startsWith("pause:"))) &&
      toolName === "integrations.execute" && !isRepeatableAppRead(String(args.toolkitSlug), String(args.toolSlug));
    if (saved?.status === "approved" && (level === "ask" || (consumed ? Boolean(readRequestId) || sameTurnWrite : Date.now() < saved.expiresAt))) {
      if (!await nativeApprovalDecisionCurrent(env, saved)) return jsonError("employee_approval_authority_changed", 403);
      const idempotencyKey = `${EMPLOYEE_ACTION_IDEMPOTENCY_PREFIX}${saved.approvalId}`;
      if (Date.now() >= saved.expiresAt || (consumed && level === "auto")) {
        await beforeDispatch?.();
        const receipt = await getCapabilityInvocationByIdempotencyKey(env, {
          orgId, principal: actorId, idempotencyKey,
        });
        if (!receipt) return jsonError(consumed
          ? "employee_invocation_receipt_pruned_no_replay"
          : "employee_approval_expired_retry_for_consent", 409);
        if (receipt.tool !== toolName || receipt.argsHash !== await hashToolArgs(args)) {
          return jsonError("employee_invocation_payload_conflict", 409);
        }
        // Expired or consumed approvals with receipts can only return the frozen receipt.
        // Never re-enter dispatch: a receipt may describe a write whose outcome
        // is unknown, or a Shiba approval that is still being processed.
        return Response.json({ ok: true, result: sameTurnWrite ? repeatedAppActionResult(receipt) : employeeReceiptReplay(receipt) }, { headers: { "cache-control": "no-store" } });
      }
      nativeApprovalRecord = saved;
      approval = asEmployeeActionApproval(saved);
    }
  }
  const policy = { ...connectionPolicy(toolName, level === "ask" || Boolean(approval)), version: connection.policyVersion };
  const assertCurrentLevel = async () => {
    const current = effectiveEmployeeToolLevel(toolName, action.risk, await getStoredEmployeeToolLevel(env, levelKey));
    if (levelFor(current, await heldReason(env, levelKey, toolName, args, constraint?.levelsByCapability)) !== level) throw new Error("Employee approval level changed.");
  };
  const integrationRegistry = toolName.startsWith("integrations.") ? createToolRegistry(env) : null;
  if (integrationRegistry && connection.accountId) {
    const assertCurrentIntegrationAuthority = async () => {
      await beforeDispatch?.();
      await assertCurrentLevel();
      if (nativeApprovalRecord && (Date.now() >= nativeApprovalRecord.expiresAt || !await nativeApprovalDecisionCurrent(env, nativeApprovalRecord))) {
        throw new Error("Employee approval authority changed or expired.");
      }
      const freshEmployee = await getCustomAgentById(env, orgId, employeeId);
      if (!freshEmployee || freshEmployee.version !== employee.version) throw new Error("Employee policy changed.");
      const current = await resolveEmployeeConnectionGrant(env, { orgId, employeeId, employeeVersion: employee.version, actorId,
        capabilityId: id, resourceId });
      if (!current || current.connectionId !== connection.connectionId || current.accountId !== connection.accountId ||
        current.generation !== connection.generation || current.policyVersion !== connection.policyVersion) throw new Error("Integration grant changed.");
      if (current.policyVersion !== `integrations:${getIntegrationProvider(env).id}`) throw new Error("Integration provider changed.");
    };
    registerIntegrationTools(integrationRegistry, env, connection.accountId, async () => {
      await assertCurrentIntegrationAuthority();
      const connections = await getIntegrationProvider(env).listConnections({ userId: connection.accountId! });
      if (!connections.some((item) => item.providerKey === resourceId && item.id === connection.connectionId && item.executionReady === true)) throw new Error("Integration disconnected.");
      // The account read is remote. Recheck local grants and consent after it returns.
      await assertCurrentIntegrationAuthority();
    }, connection.connectionId, signal, nativeApprovalRecord?.expiresAt);
  }
  const gmailRegistry = toolName === "gmail_read" ? createToolRegistry(env) : null;
  gmailRegistry?.registerTool("gmail_read", "gmail:read", async (toolArgs) => {
    const currentIds = (toolArgs as Record<string, unknown>).messageIds as string[];
    const freshEmployee = await getCustomAgentById(env, orgId, employeeId);
    if (!freshEmployee || freshEmployee.version !== employee.version) throw new Error("Employee policy changed.");
    const data = await readGmailForEmployee(env, connection.accountId!, connection.connectionId, actorId, currentIds, async (selectedId) => {
      await beforeDispatch?.();
      await assertCurrentLevel();
      const current = await resolveEmployeeConnectionGrant(env, { orgId, employeeId, employeeVersion: employee.version, actorId,
        capabilityId: id, resourceId: selectedId });
      return Boolean(current && current.connectionId === connection.connectionId && current.accountId === connection.accountId &&
        await isGmailConnectionActive(env, connection.accountId!, connection.connectionId));
    });
    return { content: [{ type: "text" as const, text: JSON.stringify(data) }] };
  });
  const registeredDispatchRegistry = integrationRegistry ?? gmailRegistry ?? registry;
  // Reads may repeat. Auto writes need an atomic unsettled-receipt claim,
  // even for direct calls that have no runtime turn identity.
  const autoWrite = !approval && toolName === "integrations.execute" && !isRepeatableAppRead(String(args.toolkitSlug), String(args.toolSlug));
  const guardedDispatchRegistry: Pick<ToolRegistry, "invoke"> = {
    invoke: async (name, toolArgs, callPrincipal, options) => {
      await beforeDispatch?.();
      await assertCurrentLevel();
      return registeredDispatchRegistry.invoke(name, toolArgs, callPrincipal, { ...options,
        ...(autoWrite ? { unsettledWriteSince: Date.now() - APPROVAL_TTL_MS,
          invocationBinding: await hashToolArgs({ employeeId, employeeVersion: employee.version, resourceId,
            accountId: connection.accountId, connectionId: connection.connectionId, generation: connection.generation, policyVersion: connection.policyVersion }) } : {}) });
    },
  };
  const approvedAction = approval;
  const dispatchRegistry: Pick<ToolRegistry, "invoke"> = approvedAction ? {
    invoke: async (name, toolArgs, callPrincipal, options) => {
      const idempotencyKey = options?.idempotencyKey;
      if (!idempotencyKey) return employeeClaimFailure("missing idempotency key");
      await beforeDispatch?.();
      if (!nativeApprovalRecord || !await nativeApprovalDecisionCurrent(env, nativeApprovalRecord)) return employeeClaimFailure("approval authority changed");
      const claim = await claimEmployeeActionInvocation(env, {
        approvalId: approvedAction.approvalId, orgId, principal: actorId, tool: name,
        argsHash: await hashToolArgs(toolArgs), idempotencyKey, employeeLevel: standaloneLevel as "ask" | "auto", missingEmployeeLevel: defaultEmployeeToolLevel(toolName, action.risk),
      });
      if (claim.kind === "claimed") {
        return guardedDispatchRegistry.invoke(name, toolArgs, callPrincipal, {
          ...options, idempotencyKey, claimedInvocation: claim.receipt,
        });
      }
      if (claim.kind === "replay") return employeeReceiptReplay(claim.receipt);
      return employeeClaimFailure(claim.kind);
    },
  } : guardedDispatchRegistry;
  const result = await dispatchEmployeeTool({
    registry: dispatchRegistry, authority, selection, toolName, args, connection,
    connectionPolicy: policy, ...(approval ? { approval } : {}),
    ...(executionContextId ? { executionContextId } : {}),
    ...(conversationId ? { conversationId } : {}),
    ...(approval ? { idempotencyKey: `${EMPLOYEE_ACTION_IDEMPOTENCY_PREFIX}${approval.approvalId}` }
      // A turn that restarts asks the model again. The same write must not reach the app twice.
      : autoWrite && constraint?.turnId
        ? { idempotencyKey: `employee-turn:${await hashToolArgs({ turnId: constraint.turnId, args })}` } : {}),
  });
  if (!result.allowed) return jsonError(result.reason, result.reason === "approval_required" ? 202 : 403);
  const invocation = result.result._meta?.["com.shiba/invocation"] as { invocationId: string; status: string; replayed?: boolean } | undefined;
  if (autoWrite && invocation?.replayed) {
    return Response.json({ ok: true, result: repeatedAppActionResult(invocation) }, { headers: { "cache-control": "no-store" } });
  }
  const claimMeta = result.result._meta && typeof result.result._meta === "object"
    ? (result.result._meta as Record<string, unknown>)[EMPLOYEE_CLAIM_META]
    : undefined;
  const conflictMeta = result.result._meta && typeof result.result._meta === "object"
    ? (result.result._meta as Record<string, unknown>)[EMPLOYEE_TOOL_CONFLICT_META]
    : undefined;
  if (conflictMeta && typeof conflictMeta === "object") {
    // The notes store's stale-version 409 keeps its own status: nothing was written.
    return Response.json({ ok: false, error: "note_version_conflict", ...conflictMeta }, { status: 409, headers: { "cache-control": "no-store" } });
  }
  if (claimMeta && typeof claimMeta === "object" && "reason" in claimMeta && typeof claimMeta.reason === "string") {
    const reason = claimMeta.reason;
    return jsonError(reason === "expired" ? "employee_action_approval_expired"
      : reason === "consumed_receipt_missing" ? "employee_invocation_receipt_pruned_no_replay"
      : reason === "payload_conflict" ? "employee_invocation_payload_conflict"
      : reason === "failed" ? "employee_invocation_claim_failed"
      : "employee_action_approval_not_dispatchable", reason === "failed" ? 503 : 409);
  }
  return Response.json({ ok: true, result: result.result }, { headers: { "cache-control": "no-store" } });
}

/** A signed-in person who wants to decide. `accountId` is the identity that owns connected apps. */
export interface ApprovalDecider { orgId: string; workspaceId: string | null; userId: string; accountId: string | null }

/** The request, only when this person may decide it. */
export async function openEmployeeApproval(env: Env, who: ApprovalDecider, ref: { employeeId: string; approvalId: string }): Promise<EmployeeApprovalRecord | Response> {
  const record = await getEmployeeActionApproval(env, { orgId: who.orgId, ...ref });
  if (!record) return jsonError("not_found", 404);
  if (who.workspaceId) {
    const denied = employeeAccessDenial(await resolveEmployeeAccess(env, who.workspaceId, record.employeeId, who.userId), "chat");
    if (denied) return denied;
  }
  if (record.employeeContext) return jsonError("external_mcp_owner_approval_route_required", 409);
  const mayDecide = isCustomApiApproval(record) ? customApiApprovalAudience(record, who.userId)
    : isEmployeeDelegationApproval(record) ? await delegationApprovalAudience(env, record, who.userId)
    : await nativeApprovalAudience(env, record, who.userId, who.accountId);
  return mayDecide ? record : jsonError("not_found", 404);
}

/** Every place where a person decides uses this, so all of them do the same checks. */
export async function decideEmployeeApproval(env: Env, who: ApprovalDecider, ref: { employeeId: string; approvalId: string }, input: { approved: boolean; alwaysApprove?: boolean }): Promise<Response> {
  const record = await openEmployeeApproval(env, who, ref);
  if (record instanceof Response) return record;
  const custom = isCustomApiApproval(record);
  // One request at a time: a standing Auto is set on the API's level screen, never from an approval.
  if (custom && input.alwaysApprove === true) return jsonError("employee_tool_level_not_allowed", 400);
  const toolName = levelSubject(record.capability.id);
  if (!custom && (!toolName || toolName !== record.action)) return jsonError("approval_not_decidable", 409);
  const alwaysApprove = input.approved && input.alwaysApprove === true;
  if (alwaysApprove) {
    if (!toolName || toolName === EMPLOYEE_DELEGATION_TOOL || await heldReason(env, record, toolName, record.payload) || !allowedEmployeeToolLevels(toolName).includes("auto")) return jsonError("employee_tool_level_not_allowed", 400);
    if (who.workspaceId) {
      if (toolName === "integrations.execute") {
        const member = await getTeamWorkspaceMembership(env, who.workspaceId, who.userId);
        if (!member || member.role === "member") return jsonError("workspace_admin_required", 403);
      }
      const denied = employeeAccessDenial(await resolveEmployeeAccess(env, who.workspaceId, record.employeeId, who.userId), "manage");
      if (denied) return denied;
    }
  }
  const decided = await decideEmployeeActionApproval(env, {
    orgId: who.orgId, employeeId: record.employeeId, approvalId: record.approvalId,
    approved: input.approved, decidedBy: who.userId, requirePendingTransition: true,
    ...(alwaysApprove ? { standingCapabilityId: record.capability.id } : {}),
    ...(!custom && record.accountId ? { decisionOwnerAccountId: who.accountId! } : {}),
  });
  if (!decided || decided.status === "pending" || decided.status === "expired") return jsonError("approval_not_decidable", 409);
  return Response.json({ ok: true, approvalId: record.approvalId, status: decided.status, decidedAt: decided.decidedAt, ...(alwaysApprove ? { level: "auto" } : {}) }, { headers: { "cache-control": "no-store" } });
}

/**
 * The kinds that make this action wait and that this person may let run from now on.
 * It is empty when every action of the employee waits, because then a kind changes nothing.
 */
export async function allowableAppKinds(env: Env, who: ApprovalDecider, employeeId: string, action: string, args: Record<string, unknown>): Promise<ImportantActionReason[]> {
  if (who.workspaceId) {
    const member = await getTeamWorkspaceMembership(env, who.workspaceId, who.userId);
    if (!member || member.role === "member" || await resolveEmployeeAccess(env, who.workspaceId, employeeId, who.userId) !== "manage") return [];
  }
  const stored = await listEmployeeToolLevels(env, { orgId: who.orgId, employeeId });
  const level = stored.find(({ capabilityId: id }) => id === levelSubjectCapabilityId("integrations.execute"))?.level;
  if (effectiveSubjectLevel("integrations.execute", level) !== "auto") return [];
  const rules = resolveAppActionRules(stored);
  return importantActionKinds(action.split(".", 1)[0] ?? "", action, args).filter((kind) => rules[kind] === "ask");
}

/** The caller got these kinds from `allowableAppKinds`. */
export async function allowAppKinds(env: Env, who: ApprovalDecider, employeeId: string, kinds: ImportantActionReason[]): Promise<void> {
  for (const kind of kinds) {
    await setEmployeeToolLevel(env, { orgId: who.orgId, employeeId, capabilityId: appRuleCapabilityId(kind), level: "auto", setBy: who.userId, previousLevel: "ask" });
  }
}

async function handleApprovals(request: Request, env: Env, approvalId?: string): Promise<Response> {
  if (!env.AGENT_AUDIT) return jsonError("employee_policy_storage_unavailable", 503);
  const auth = await resolveOrgForApiRequest(request, env, { allowMemberWrite: true });
  if (auth instanceof Response) return auth;
  if (auth.principal && (request.method === "GET" ? !requireV1Read(auth.principal) : !requireV1Write(auth.principal))) return v1Forbidden();
  // Payload previews can contain email text or repository tasks; only the
  // authenticated dashboard operator sees or decides these exact records.
  if (auth.principal) return v1Forbidden();
  const signedInId = await resolveUserId(request, env);
  // A team stores the person who asked under the membership's spelling of the email.
  const ownerId = signedInId && auth.workspace ? auth.workspace.userId : signedInId;
  if (!signedInId || !humanDecisionIdentity(ownerId)) return jsonError("authenticated_human_required", 401);
  const ownerAccountId = await gmailOwner(request, env);
  if (request.method === "GET" && !approvalId && new URL(request.url).searchParams.get("view") === "history") {
    const rows = await listEmployeeActionApprovals(env, { orgId: auth.orgId, decided: true, limit: 50 });
    const visible = await Promise.all(rows.map(async (row) => {
      const employeeId = row.employeeContext?.employeeId ?? row.employeeId;
      if (auth.workspace && await resolveEmployeeAccess(env, auth.workspace.workspaceId, employeeId, ownerId) === "none") return null;
      if (isEmployeeDelegationApproval(row)) return row.actorId === ownerId ? row : null;
      if (isCustomApiApproval(row)) return customApiApprovalAudience(row, ownerId) ? row : null;
      return row.employeeContext
        ? await getExternalMcpServer(env, auth.orgId, signedInId, row.employeeId) ? row : null
        : nativeApprovalViewer(env, row, ownerId, ownerAccountId) ? row : null;
    }));
    return Response.json({ ok: true, approvals: visible.filter((row) => row !== null) }, { headers: { "cache-control": "no-store" } });
  }
  if (request.method === "GET" && !approvalId) {
    const rows = await listEmployeeActionApprovals(env, { orgId: auth.orgId, status: "pending", limit: 50 });
    const visible = await Promise.all(rows.map(async (row) => {
      if (auth.workspace && await resolveEmployeeAccess(env, auth.workspace.workspaceId, row.employeeId, ownerId) === "none") return null;
      if (isEmployeeDelegationApproval(row)) return await delegationApprovalAudience(env, row, ownerId) ? row : null;
      if (isCustomApiApproval(row)) return customApiApprovalAudience(row, ownerId) ? row : null;
      return row.employeeContext
        ? await getExternalMcpServer(env, auth.orgId, signedInId, row.employeeId) ? row : null
        : await nativeApprovalAudience(env, row, ownerId, ownerAccountId) ? { ...row, importantReason: await heldReason(env, row, row.action, row.payload) ?? undefined } : null;
    }));
    return Response.json({ ok: true, approvals: visible.filter((row) => row !== null) }, { headers: { "cache-control": "no-store" } });
  }
  if (request.method === "POST" && approvalId) {
    const body = await parseJson(request);
    if (!body || typeof body.approved !== "boolean" || (body.alwaysApprove !== undefined && typeof body.alwaysApprove !== "boolean")) return jsonError("invalid_approval_decision", 400);
    return decideEmployeeApproval(env, { orgId: auth.orgId, workspaceId: auth.workspace?.workspaceId ?? null, userId: ownerId, accountId: ownerAccountId },
      { employeeId: typeof body.employeeId === "string" ? body.employeeId : "", approvalId },
      { approved: body.approved, ...(body.alwaysApprove === undefined ? {} : { alwaysApprove: body.alwaysApprove }) });
  }
  return jsonError("method_not_allowed", 405);
}

/** Authenticated local employee policy, approval and tool-call endpoints. */
export async function handleEmployeeTools(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/employee-tools")) return null;
  const approvalMatch = url.pathname.match(/^\/api\/employee-tools\/approvals(?:\/([^/]+))?\/?$/);
  if (approvalMatch) {
    let approvalId: string | undefined;
    try { approvalId = approvalMatch[1] ? decodeURIComponent(approvalMatch[1]) : undefined; }
    catch { return jsonError("invalid_approval_id", 400); }
    if (request.method === "GET" && !approvalId || request.method === "POST" && approvalId) return handleApprovals(request, env, approvalId);
    return jsonError("method_not_allowed", 405);
  }
  const match = url.pathname.match(/^\/api\/employee-tools\/([^/]+)\/(policy|call|levels|levels\/undo)\/?$/);
  if (!match) {
    const auth = await resolveOrgForApiRequest(request, env);
    if (auth instanceof Response) return auth;
    return jsonError("not_found", 404);
  }
  let employeeId: string;
  try { employeeId = decodeURIComponent(match[1]!); } catch { return jsonError("invalid_employee_id", 400); }
  if (!employeeId || /[/\\]/.test(employeeId) || employeeId.length > 120) return jsonError("invalid_employee_id", 400);
  if (match[2] === "policy" && request.method === "GET") return readPolicy(request, env, employeeId);
  if (match[2] === "policy" && request.method === "PUT") return configurePolicy(request, env, employeeId);
  if (match[2] === "call" && request.method === "POST") return callEmployeeTool(request, env, employeeId);
  if (match[2] === "levels" && request.method === "PUT") return configureLevel(request, env, employeeId);
  if (match[2] === "levels/undo" && request.method === "POST") return undoLevel(request, env, employeeId);
  return jsonError("method_not_allowed", 405);
}

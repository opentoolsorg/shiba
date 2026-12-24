/**
 * Employee-scoped MCP tool selection and dispatch.
 *
 * Inputs named `resolved*` below must come from current trusted stores (the
 * authenticated request principal, workspace membership/policy, the current
 * versioned employee record, and the connection/resource-grant store). Never
 * construct them from tool-call arguments. The adapter delegates to the MCP
 * registry after policy passes, so the registry's token-scope check and audit
 * remain the final gateway boundary.
 */
import type { TokenRecord } from "./agent-tokens.js";
import { hashToolArgs, type ToolRegistry, type RegisteredTool } from "./mcp-gateway.js";
import {
  decideConnectionDispatch,
  type ActionApproval,
  type CapabilityPolicy,
  type CapabilityRef,
  type ConnectionGrant,
  type DispatchPrincipal,
} from "./connection-policy.js";

export const EMPLOYEE_TOOL_SOURCE = "mcp:shiba" as const;
export const EMPLOYEE_TOOL_POLICY_VERSION = "1" as const;
export const MAX_EMPLOYEE_TOOL_IDS = 50;
export const MAX_EMPLOYEE_TOOL_ID_LENGTH = 96;

export type EmployeeRole = "owner" | "admin" | "operator" | "member" | "viewer";

export interface EmployeeToolAuthority {
  /** Authenticated, current principal. */
  principal: TokenRecord;
  workspaceId: string;
  employeeId: string;
  employeeVersion: number;
  employeeRole: EmployeeRole;
  /** Server-resolved capability grants; each must be scoped to a workspace. */
  workspaceCapabilityIds: readonly string[];
  actorCapabilityIds: readonly string[];
  roleCapabilityIds: readonly string[];
  employeeCapabilityIds: readonly string[];
  registeredTools: readonly RegisteredTool[];
}

export interface EmployeeToolSelection {
  version: typeof EMPLOYEE_TOOL_POLICY_VERSION;
  employeeId: string;
  employeeVersion: number;
  allowedCapabilityIds: string[];
  totalEligible: number;
  truncated: boolean;
}

/** Action approval frozen against the exact employee definition used at run time. */
export interface EmployeeActionApproval extends ActionApproval {
  employeeId: string;
  employeeVersion: number;
  executionContextId?: string;
}

export interface EmployeeToolDispatchInput {
  registry: Pick<ToolRegistry, "invoke">;
  authority: EmployeeToolAuthority;
  selection: EmployeeToolSelection;
  toolName: string;
  args: Record<string, unknown>;
  connection: ConnectionGrant;
  connectionPolicy: CapabilityPolicy;
  approval?: EmployeeActionApproval;
  now?: number;
  idempotencyKey?: string;
  executionContextId?: string;
  conversationId?: string;
}

export type EmployeeToolDispatchResult =
  | { allowed: true; result: Awaited<ReturnType<ToolRegistry["invoke"]>>; capabilityId: string }
  | { allowed: false; reason: string };

/**
 * Compute a bounded discovery set as an intersection, never a union:
 * registered ∩ workspace ∩ actor ∩ employee-role ∩ employee selection.
 * Provider connection and resource grants are checked at dispatch time because
 * they can be revoked after discovery.
 */
export function selectEmployeeCapabilities(
  authority: EmployeeToolAuthority,
  options: { limit?: number } = {},
): EmployeeToolSelection {
  assertAuthority(authority);
  const limit = boundedLimit(options.limit);
  const workspace = validateCapabilityIds(authority.workspaceCapabilityIds);
  const actor = validateCapabilityIds(authority.actorCapabilityIds);
  const role = validateCapabilityIds(authority.roleCapabilityIds);
  const employee = validateCapabilityIds(authority.employeeCapabilityIds);
  const allowedByPrincipal = new Set(authority.principal.scopes);
  const registered = new Map<string, RegisteredTool>();
  for (const tool of authority.registeredTools) {
    const id = capabilityId(tool.name);
    if (registered.has(id)) throw new Error("Duplicate registered employee capability.");
    registered.set(id, tool);
  }
  const candidates = [...registered.entries()]
    .filter(([id, tool]) =>
      workspace.has(id) && actor.has(id) && role.has(id) && employee.has(id) && allowedByPrincipal.has(tool.scope),
    )
    .map(([id]) => id)
    .sort();
  return {
    version: EMPLOYEE_TOOL_POLICY_VERSION,
    employeeId: authority.employeeId,
    employeeVersion: authority.employeeVersion,
    allowedCapabilityIds: candidates.slice(0, limit),
    totalEligible: candidates.length,
    truncated: candidates.length > limit,
  };
}

/** Recompute policy and check the current connection and frozen approval immediately before dispatch. */
export async function dispatchEmployeeTool(input: EmployeeToolDispatchInput): Promise<EmployeeToolDispatchResult> {
  try {
    assertAuthority(input.authority);
    if (
      input.selection.version !== EMPLOYEE_TOOL_POLICY_VERSION ||
      input.selection.employeeId !== input.authority.employeeId ||
      input.selection.employeeVersion !== input.authority.employeeVersion
    ) return { allowed: false, reason: "employee_selection_stale" };

    const currentSelection = selectEmployeeCapabilities(input.authority, { limit: MAX_EMPLOYEE_TOOL_IDS });
    const registered = input.authority.registeredTools.find((tool) => tool.name === input.toolName);
    if (!registered) return { allowed: false, reason: "unsupported_tool" };
    const id = capabilityId(registered.name);
    // Check both the supplied discovery snapshot and a fresh intersection so
    // that an old list cannot retain access after an employee/policy change.
    if (!input.selection.allowedCapabilityIds.includes(id) || !currentSelection.allowedCapabilityIds.includes(id)) {
      return { allowed: false, reason: "capability_not_allowed" };
    }
    if (input.approval && (
      input.approval.employeeId !== input.authority.employeeId ||
      input.approval.employeeVersion !== input.authority.employeeVersion ||
      input.approval.executionContextId !== input.executionContextId
    )) return { allowed: false, reason: "approval_stale" };
    const argumentDigest = await hashToolArgs(input.args);
    const matchingRules = input.connectionPolicy.actions.filter((rule) =>
      rule.action === registered.name && rule.capability.kind === "mcp" && rule.capability.id === id,
    );
    if (matchingRules.length !== 1) return { allowed: false, reason: "unsupported_action" };
    const rule = matchingRules[0]!;
    const resourceArgument = rule.resourceArgument;
    const resourceValue = resourceArgument ? input.args[resourceArgument] : input.args.resourceId ??
      (rule.resourceRequired !== true && input.connection.allowedResources.length === 1 ? input.connection.allowedResources[0] : undefined);
    const resourceValues = Array.isArray(resourceValue) ? resourceValue : resourceValue === undefined ? [] : [resourceValue];
    if (resourceValues.some((value) => typeof value !== "string" || !value.trim() || value.length > 200) || resourceValues.length > 100) {
      return { allowed: false, reason: "resource_not_allowed" };
    }
    if (resourceValues.length && resourceValues.some((value) => !input.connection.allowedResources.includes(value as string))) {
      return { allowed: false, reason: "resource_not_allowed" };
    }
    const dispatchPrincipal: DispatchPrincipal = {
      userId: input.authority.principal.principal,
      workspaceId: input.authority.workspaceId,
    };
    const decision = decideConnectionDispatch({
      now: input.now ?? Date.now(),
      principal: dispatchPrincipal,
      grant: input.connection,
      policy: input.connectionPolicy,
      request: {
        capability: { kind: "mcp", id },
        action: registered.name,
        ...(resourceValues.length ? { resourceId: resourceValues[0] as string } : {}),
        ...(input.connection.accountId ? { accountId: input.connection.accountId } : typeof input.args.accountId === "string" ? { accountId: input.args.accountId } : {}),
        argumentDigest,
      },
      ...(input.approval ? { approval: input.approval } : {}),
    });
    if (!decision.allowed) return { allowed: false, reason: decision.reason };
    const result = await input.registry.invoke(input.toolName, input.args, input.authority.principal, {
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
      employeeContext: { orgId: input.authority.workspaceId, employeeId: input.authority.employeeId, ...(input.conversationId ? { conversationId: input.conversationId } : {}) },
    });
    return { allowed: true, result, capabilityId: id };
  } catch {
    // Policy inputs are privileged metadata. Malformed snapshots should not
    // turn into permissive fallbacks or leak configuration details.
    return { allowed: false, reason: "invalid_policy_context" };
  }
}

export function capabilityId(toolName: string): string {
  if (!isEmployeeToolName(toolName)) throw new Error("Invalid registered employee tool name.");
  return `${EMPLOYEE_TOOL_SOURCE}:${toolName}`;
}

function assertAuthority(authority: EmployeeToolAuthority): void {
  if (
    !authority || !authority.principal || authority.principal.revoked || authority.principal.kind === "api_key" ||
    !authority.principal.principal || !authority.principal.orgId || authority.principal.orgId !== authority.workspaceId ||
    !authority.employeeId || !Number.isSafeInteger(authority.employeeVersion) || authority.employeeVersion < 1 ||
    !["owner", "admin", "operator", "member", "viewer"].includes(authority.employeeRole) ||
    !Array.isArray(authority.registeredTools) || authority.registeredTools.length > 100
  ) throw new Error("Invalid employee tool authority.");
  if (authority.principal.expiresAt !== undefined && Date.now() >= authority.principal.expiresAt) {
    throw new Error("Expired employee tool principal.");
  }
}

function validateCapabilityIds(values: readonly string[]): Set<string> {
  if (!Array.isArray(values) || values.length > MAX_EMPLOYEE_TOOL_IDS * 4) throw new Error("Invalid employee capability grants.");
  const result = new Set<string>();
  for (const value of values) {
    if (typeof value !== "string" || value.length > MAX_EMPLOYEE_TOOL_ID_LENGTH || (!value.startsWith("mcp:shiba:") || !isEmployeeToolName(value.slice("mcp:shiba:".length)))) {
      throw new Error("Unsupported employee capability id.");
    }
    result.add(value);
  }
  return result;
}

function boundedLimit(value: number | undefined): number {
  if (value === undefined) return MAX_EMPLOYEE_TOOL_IDS;
  if (!Number.isInteger(value) || value < 1) throw new Error("Employee capability limit must be positive.");
  return Math.min(value, MAX_EMPLOYEE_TOOL_IDS);
}

/** Dotted built-ins are deliberately enumerated; arbitrary provider tools are never capabilities. */
export function isEmployeeToolName(name: string): boolean {
  return /^[a-z][a-z0-9_]{0,63}$/.test(name) || name === "integrations.search_actions" || name === "integrations.execute";
}

export type AgentMediaToolRisk = "read" | "mutate" | "approval_required";

/** Default policy posture for WS10 agent media tools (search/read open; submit gated). */
export const AGENT_MEDIA_TOOL_DEFAULTS: Record<string, { risk: AgentMediaToolRisk; description: string }> = {
  web_search: { risk: "read", description: "Public web search" },
  browser_open: { risk: "read", description: "Open a browser session" },
  browser_read: { risk: "read", description: "Read page text" },
  browser_screenshot: { risk: "read", description: "Capture screenshot to Outputs" },
  browser_click: { risk: "approval_required", description: "Click; submit-like selectors need approval" },
  browser_type: { risk: "approval_required", description: "Type text; password/submit fields need approval" },
  browser_sign_in: { risk: "approval_required", description: "Use one saved login after human approval" },
  screen_shot: { risk: "read", description: "Capture the approved cloud computer to private Outputs" },
  screen_scroll: { risk: "mutate", description: "Scroll the approved cloud computer" },
  computer_screenshot: { risk: "read", description: "Capture the approved cloud computer" },
  computer_click: { risk: "approval_required", description: "Click the approved cloud computer" },
  computer_drag: { risk: "approval_required", description: "Drag on the approved cloud computer" },
  computer_type: { risk: "approval_required", description: "Type non-secret text on the approved cloud computer" },
  computer_key: { risk: "approval_required", description: "Send keys to the approved cloud computer" },
  computer_hotkey: { risk: "approval_required", description: "Send a hotkey to the approved cloud computer" },
  computer_scroll: { risk: "read", description: "Scroll the approved cloud computer" },
  computer_zoom: { risk: "read", description: "Capture the focused window on the approved cloud computer" },
  computer_list_windows: { risk: "read", description: "List windows on the approved cloud computer" },
  computer_accessibility_tree: { risk: "read", description: "Read accessibility elements on the approved cloud computer" },
  computer_launch_app: { risk: "approval_required", description: "Launch an approved app on the cloud computer" },
  computer_focus_window: { risk: "approval_required", description: "Focus a window on the approved cloud computer" },
  screen_click: { risk: "approval_required", description: "Click the approved cloud computer" },
  screen_type: { risk: "approval_required", description: "Type non-secret text on the approved cloud computer" },
  screen_key: { risk: "approval_required", description: "Send a key to the approved cloud computer" },
  screen_run_steps: { risk: "approval_required", description: "Execute a confirmed batch on the approved cloud computer" },
  generate_video: { risk: "approval_required", description: "Generate a paid MP4 after human confirmation" },
  generate_image: { risk: "mutate", description: "Generate PNG with Workers AI" },
  generate_spreadsheet: { risk: "mutate", description: "Save a private .xlsx workbook to Outputs" },
  generate_presentation: { risk: "mutate", description: "Save a private .pptx deck to Outputs" },
  generate_document: { risk: "mutate", description: "Save a private .docx document to Outputs" },
  generate_chart: { risk: "mutate", description: "Save a private SVG chart to Outputs" },
  knowledge_search: { risk: "read", description: "Workspace knowledge search (WS07)" },
  brain_lookup: { risk: "read", description: "Company brain: one record's current facts and sources" },
  brain_search: { risk: "read", description: "Company brain: search facts by topic" },
  brain_related: { risk: "read", description: "Company brain: records linked to one record" },
  brain_same_entity: { risk: "read", description: "Company brain: whether two names are the same record" },
  brain_remember: {
    risk: "approval_required",
    description: "Company brain: save a fact the person stated, after they approve it",
  },
  notes_list: { risk: "read", description: "List notes the acting member can read" },
  notes_read: { risk: "read", description: "Read one note the acting member can read" },
  notes_write: { risk: "approval_required", description: "Replace a note's markdown with the version it read" },
  tasks_list: { risk: "read", description: "List this team workspace's task board" },
  tasks_create: { risk: "approval_required", description: "Create a workspace task; assigning an owner starts nothing" },
  tasks_update: { risk: "approval_required", description: "Update a workspace task" },
  tasks_comment: { risk: "approval_required", description: "Comment on a workspace task" },
  publish_page: { risk: "approval_required", description: "Save a private preview version of a hosted page; never makes it public" },
  ask_user: { risk: "mutate", description: "Ask the user a question (WS08)" },
};

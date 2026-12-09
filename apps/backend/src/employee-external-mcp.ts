/** Employee boundary over the existing reviewed HTTPS MCP adapter, not another transport or registry. */
import type { Env } from "./env.js";
import type { TokenRecord } from "./agent-tokens.js";
import { createToolRegistry, hashToolArgs } from "./mcp-gateway.js";
import { capabilityId, selectEmployeeCapabilities } from "./employee-tool-policy.js";
import {
  employeeExternalPolicyVersion, isEmployeeExternalMcpApprovalCurrent, resolveEmployeeExternalMcpPolicy,
  type EmployeeExternalMcpBinding, type EmployeeExternalMcpApprovalContext,
} from "./employee-tool-store.js";
import {
  EXTERNAL_MCP_SCOPE, listExternalMcpServers, registerExternalMcpTools,
  validateExternalMcpEndpoint, getExternalMcpServer, listExternalMcpTools,
  type ExternalMcpServer, type ExternalMcpTool, type EmployeeExternalReadEvidence,
} from "./external-mcp.js";

export function isEmployeeExternalMcpScope(value: string): boolean {
  return /^mcp:shiba:ext_[a-f0-9]{12}_[a-f0-9]{16}$/.test(value);
}

function resourceArguments(tool: ExternalMcpTool): string[] {
  // ponytail: one flat required string selector; structured selectors need a separate review.
  const schema = tool.inputSchema;
  const properties = schema.properties;
  if (!properties || typeof properties !== "object" || Array.isArray(properties) || !Array.isArray(schema.required)) return [];
  return schema.required.filter((key): key is string => {
    if (typeof key !== "string") return false;
    const definition = (properties as Record<string, unknown>)[key];
    return typeof definition === "object" && definition !== null && (definition as { type?: unknown }).type === "string";
  });
}

export type EmployeeExternalMcpGap = "server_off" | "server_unhealthy" | "tool_off" | "tool_unreviewed" | "no_resource_field";

function externalMcpGap(env: Env, server: ExternalMcpServer, tool: ExternalMcpTool): EmployeeExternalMcpGap | null {
  if (server.status !== "enabled") return "server_off";
  if (server.health !== "healthy") return "server_unhealthy";
  try { validateExternalMcpEndpoint(server.endpoint, env); } catch { return "server_unhealthy"; }
  if (!tool.enabled) return "tool_off";
  if (!tool.reviewedAt || tool.effect === "unreviewed") return "tool_unreviewed";
  if (!resourceArguments(tool).length) return "no_resource_field";
  return null;
}

/** Owner policy UI: only reviewed, enabled, healthy tools with a bounded resource field. No network discovery. */
export async function listEmployeeExternalMcpChoices(env: Env, orgId: string, ownerId: string) {
  const choices = [];
  for (const server of await listExternalMcpServers(env, orgId, ownerId)) {
    for (const tool of server.tools) {
      if (externalMcpGap(env, server, tool)) continue;
      choices.push({ capabilityId: capabilityId(tool.gatewayName), tool: tool.gatewayName, label: `${server.name} · ${tool.remoteName}`,
        serverId: server.id, generation: server.generation, schemaVersion: tool.schemaVersion,
        resourceArguments: resourceArguments(tool), effect: tool.effect });
    }
  }
  return choices;
}

/** Why each named granted tool is not offered right now. A tool that is offered, or no longer exists, has no entry. */
export async function explainEmployeeExternalMcpGaps(env: Env, orgId: string, ownerId: string, capabilityIds: readonly string[]) {
  const wanted = new Set(capabilityIds);
  const gaps: Record<string, EmployeeExternalMcpGap> = {};
  if (!wanted.size) return gaps;
  for (const server of await listExternalMcpServers(env, orgId, ownerId)) {
    for (const tool of server.tools) {
      const id = capabilityId(tool.gatewayName), gap = wanted.has(id) ? externalMcpGap(env, server, tool) : null;
      if (gap) gaps[id] = gap;
    }
  }
  return gaps;
}

type Authority = NonNullable<Awaited<ReturnType<typeof resolveEmployeeExternalMcpPolicy>>>;

function eligibleResources(authority: Authority, server: ExternalMcpServer, tool: ExternalMcpTool, principal: TokenRecord) {
  const id = capabilityId(tool.gatewayName);
  const { profile, policy } = authority;
  const selection = selectEmployeeCapabilities({ principal, workspaceId: server.orgId, employeeId: profile.id,
    employeeVersion: profile.version, employeeRole: policy.role, workspaceCapabilityIds: policy.workspaceCapabilityIds,
    actorCapabilityIds: policy.actorCapabilityIds, roleCapabilityIds: policy.roleCapabilityIds,
    employeeCapabilityIds: profile.config.toolScopes ?? [], registeredTools: [{ name: tool.gatewayName, scope: EXTERNAL_MCP_SCOPE,
      handler: async () => ({ content: [] }), meta: {} }] });
  if (!selection.allowedCapabilityIds.includes(id)) return null;
  for (const resourceArgument of resourceArguments(tool)) {
    const policyVersion = employeeExternalPolicyVersion(server.generation, tool.schemaVersion, resourceArgument);
    const grants = policy.employeeGrants.filter((grant) => grant.capabilityId === id && grant.connectionId === server.id &&
      grant.accountId === server.id && grant.generation === server.generation && grant.policyVersion === policyVersion && grant.lifecycle === "active");
    const resources = [...new Set(grants.map((grant) => grant.resourceId))].filter((resource) => {
      const current = grants.filter((grant) => grant.resourceId === resource);
      return current.length === 3 && new Set(current.map((grant) => grant.subjectType)).size === 3;
    }).sort();
    if (resources.length) return { resourceArgument, resources };
  }
  return null;
}

async function employeeRegistry(env: Env, binding: EmployeeExternalMcpBinding, runtimeExecutionPrevalidated = false) {
  const registry = createToolRegistry(env);
  const actions: Array<{ tool: string; capabilityId: string; resourceArgument: string; resources: string[];
    inputSchema: Record<string, unknown>; schemaVersion: string; effect: "read" | "approval_required"; description: string }> = [];
  const principal: TokenRecord = { kind: "agent", principal: binding.actorId, orgId: binding.orgId,
    scopes: [EXTERNAL_MCP_SCOPE], created: 0, revoked: false };
  const authority = await resolveEmployeeExternalMcpPolicy(env, binding, runtimeExecutionPrevalidated);
  if (!authority) return { registry, principal, actions };
  await registerExternalMcpTools(registry, env, principal, {
    toolNames: (authority.profile.config.toolScopes ?? []).filter(isEmployeeExternalMcpScope).map((id) => id.slice("mcp:shiba:".length)),
    allowTool: async (server, tool) => {
      const allowed = eligibleResources(authority, server, tool, principal);
      if (!allowed) return false;
      actions.push({ tool: tool.gatewayName, capabilityId: capabilityId(tool.gatewayName), ...allowed,
        inputSchema: structuredClone(tool.inputSchema), schemaVersion: tool.schemaVersion,
        effect: tool.effect === "read" ? "read" : "approval_required",
        description: `UNTRUSTED owner-reviewed MCP description (${tool.effect}): ${tool.description}` });
      return true;
    },
    authorize: async (server, tool, args) => {
      const current = await resolveEmployeeExternalMcpPolicy(env, binding, runtimeExecutionPrevalidated);
      if (!current) return null;
      const allowed = eligibleResources(current, server, tool, principal);
      if (!allowed || typeof args[allowed.resourceArgument] !== "string" || !allowed.resources.includes(args[allowed.resourceArgument] as string)) return null;
      const context: EmployeeExternalMcpApprovalContext = { ...binding, capabilityId: capabilityId(tool.gatewayName),
        schemaVersion: tool.schemaVersion, resourceArgument: allowed.resourceArgument, resourceIds: [args[allowed.resourceArgument] as string] };
      return await isEmployeeExternalMcpApprovalCurrent(env, context, server.id, server.generation, tool.schemaVersion) ? context : null;
    },
  });
  const registered = new Set(registry.tools().map((tool) => tool.name));
  return { registry, principal, actions: actions.filter((action) => registered.has(action.tool)) };
}

export async function employeeExternalMcpCatalog(env: Env, binding: EmployeeExternalMcpBinding, runtimeExecutionPrevalidated = false) {
  const { actions } = await employeeRegistry(env, binding, runtimeExecutionPrevalidated);
  return { actions, totalAuthorized: actions.length, returned: actions.length };
}

/** Actual tool invocation ID plus trusted session/profile binding form the durable operation identity. */
export async function callEmployeeExternalMcp(
  env: Env, binding: EmployeeExternalMcpBinding, tool: string, args: Record<string, unknown>, toolCallId: string, signal?: AbortSignal,
  runtimeExecutionPrevalidated = false,
) {
  signal?.throwIfAborted();
  if (!toolCallId || toolCallId.length > 200) throw new Error("Employee MCP call requires a tool invocation identity.");
  const { registry, principal, actions } = await employeeRegistry(env, binding, runtimeExecutionPrevalidated);
  if (!actions.some((action) => action.tool === tool)) throw new Error("Employee MCP capability is unavailable under the current policy.");
  const operation = await hashToolArgs({ ...binding, toolCallId });
  signal?.throwIfAborted();
  const result = await registry.invoke(tool, args, principal, { idempotencyKey: `employee-mcp:${operation}` });
  signal?.throwIfAborted();
  return result;
}

/** Recheck a Worker-minted successful read before retaining its derived internal output. */
export async function isEmployeeExternalReadCurrent(env: Env, evidence: EmployeeExternalReadEvidence): Promise<boolean> {
  if (evidence.effect !== "read" || evidence.adapterVersion !== 1) return false;
  const server = await getExternalMcpServer(env, evidence.orgId, evidence.serverOwnerId, evidence.serverId);
  if (!server || server.status !== "enabled" || server.health !== "healthy" || server.generation !== evidence.serverGeneration) return false;
  try { validateExternalMcpEndpoint(server.endpoint, env); } catch { return false; }
  const tool = (await listExternalMcpTools(env, server.id)).find((item) => item.gatewayName === evidence.tool && item.enabled && item.effect === "read");
  return Boolean(tool && capabilityId(tool.gatewayName) === evidence.capabilityId &&
    await isEmployeeExternalMcpApprovalCurrent(env, evidence, server.id, server.generation, tool.schemaVersion));
}

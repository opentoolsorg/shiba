const EXTERNAL_CAPABILITY = /^mcp:shiba:ext_[a-f0-9]{12}_[a-f0-9]{16}$/;

export interface McpPolicySnapshot {
  toolScopes: readonly string[];
  grants: readonly { subjectType?: string; subjectId?: string; capabilityId: string; resourceId: string; lifecycle: string }[];
  externalCapabilities?: readonly { capabilityId: string; label: string; effect: "read" | "approval_required"; resourceArguments: readonly string[] }[];
  externalResourceArguments?: Readonly<Record<string, string>>;
}

export type McpAssignmentState = "ready" | "inactive" | "stale" | "unavailable";

export interface McpAssignment {
  capabilityId: string;
  label: string;
  resourceArgument: string | null;
  resources: string[];
  level: "Ask" | "Read" | null;
  state: McpAssignmentState;
}

export interface McpAssignments {
  assignments: McpAssignment[];
  assignableCount: number;
}

export const isEmployeeMcpGrant = (capabilityId: string): boolean => EXTERNAL_CAPABILITY.test(capabilityId);

/**
 * Reads grants that already exist. A grant is only usable while the reviewed tool is still offered,
 * its schema and server generation still match, and the employee profile still lists its scope.
 */
export function employeeMcpAssignments(policy: McpPolicySnapshot): McpAssignments {
  const offered = new Map((policy.externalCapabilities ?? []).map((choice) => [choice.capabilityId, choice]));
  const resourcesById = new Map<string, Set<string>>();
  for (const grant of policy.grants) {
    if (grant.lifecycle !== "active" || !isEmployeeMcpGrant(grant.capabilityId)) continue;
    const values = resourcesById.get(grant.capabilityId) ?? new Set<string>();
    values.add(grant.resourceId);
    resourcesById.set(grant.capabilityId, values);
  }
  const assignments = [...resourcesById].map(([capabilityId, resources]): McpAssignment => {
    const choice = offered.get(capabilityId);
    const resourceArgument = policy.externalResourceArguments?.[capabilityId] ?? null;
    const state: McpAssignmentState = !choice ? "unavailable" : !resourceArgument ? "stale" : !policy.toolScopes.includes(capabilityId) ? "inactive" : "ready";
    return {
      capabilityId, label: choice?.label ?? capabilityId.replace(/^mcp:shiba:/, ""), resourceArgument,
      resources: [...resources].sort(), level: choice ? (choice.effect === "read" ? "Read" : "Ask") : null, state,
    };
  }).sort((a, b) => a.label.localeCompare(b.label));
  return { assignments, assignableCount: offered.size };
}

export const MCP_STATE_COPY: Record<McpAssignmentState, string> = {
  ready: "Granted. Calls follow the level shown.",
  inactive: "Granted, but not in this employee's saved tool scopes, so it cannot run.",
  stale: "The server or tool schema changed since this grant. It cannot run until you review the tool and assign it again.",
  unavailable: "The server is disabled or unhealthy, or the tool is no longer reviewed or has no bounded resource field. It cannot run.",
};

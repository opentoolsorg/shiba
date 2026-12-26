const EXTERNAL_CAPABILITY = /^mcp:shiba:ext_[a-f0-9]{12}_[a-f0-9]{16}$/;

import type { AppActionRule } from "@shiba/shared";

export interface McpPolicySnapshot {
  toolScopes: readonly string[];
  grants: readonly { subjectType?: string; subjectId?: string; capabilityId: string; resourceId: string; lifecycle: string }[];
  externalCapabilities?: readonly { capabilityId: string; label: string; effect: "read" | "approval_required"; resourceArguments: readonly string[] }[];
  externalResourceArguments?: Readonly<Record<string, string>>;
  /** Why a granted tool is not offered now, keyed by capability id. A tool missing from it is disabled, removed or unknown. */
  levels?: readonly { capabilityId: string; level: string; allowedLevels?: readonly string[] }[];
  /** The kinds of app action that wait for a person on Auto. */
  appRules?: readonly AppActionRule[];
  externalGaps?: Readonly<Record<string, string>>;
}

export type McpAssignmentState = "ready" | "inactive" | "stale" | "unavailable" | "server_unhealthy" | "tool_unreviewed" | "off";

/** States where the tool is not offered by its server right now, so its schema, level and resource field are unknown. */
export const isNotOffered = (state: McpAssignmentState): boolean => state === "unavailable" || state === "server_unhealthy" || state === "tool_unreviewed" || state === "off";

function gapState(gap: string | undefined): McpAssignmentState {
  if (gap === "server_unhealthy") return "server_unhealthy";
  if (gap === "tool_unreviewed") return "tool_unreviewed";
  if (gap === "server_off" || gap === "tool_off") return "off";
  return "unavailable";
}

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
    const state: McpAssignmentState = !choice ? gapState(policy.externalGaps?.[capabilityId]) : !resourceArgument ? "stale" : !policy.toolScopes.includes(capabilityId) ? "inactive" : "ready";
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
  unavailable: "The server was disabled or removed, or the tool was removed or has no bounded resource field. It cannot run.",
  server_unhealthy: "The server is unhealthy or unreachable, so the tool is not offered and the grant cannot run until it recovers.",
  tool_unreviewed: "The tool is no longer reviewed, so it is not offered and the grant cannot run. Review it again in MCP Servers.",
  off: "The server or tool is turned off, so the grant cannot run. Turn it on in MCP Servers.",
};

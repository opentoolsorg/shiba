import type { IntegrationProviderConnection, WorkspaceEmployeeAppGrantStatus } from "@shiba/shared";
import type { McpPolicySnapshot } from "./employee-mcp-assignments";

const DISCOVER = "mcp:shiba:integrations.search_actions";
const EXECUTE = "mcp:shiba:integrations.execute";

export type AppConnectionState = "connected" | "not_connected" | "needs_reconnecting" | "ambiguous" | "unknown";

export interface PersonalAppAssignment {
  providerKey: string;
  permissions: Array<"discover" | "execute">;
  state: AppConnectionState;
  detail?: string;
}

/** Personal scope: active app grants from the employee's tool policy, each beside the state of the owner's own connection. `connections` is null when that state could not be read. */
export function personalAppAssignments(policy: McpPolicySnapshot, connections: readonly IntegrationProviderConnection[] | null): PersonalAppAssignment[] {
  const byApp = new Map<string, Set<"discover" | "execute">>();
  for (const grant of policy.grants) {
    if (grant.lifecycle !== "active" || !policy.toolScopes.includes(grant.capabilityId)) continue;
    const permission = grant.capabilityId === DISCOVER ? "discover" : grant.capabilityId === EXECUTE ? "execute" : null;
    if (!permission) continue;
    byApp.set(grant.resourceId, (byApp.get(grant.resourceId) ?? new Set()).add(permission));
  }
  return [...byApp].map(([providerKey, granted]): PersonalAppAssignment => {
    const permissions = (["discover", "execute"] as const).filter((permission) => granted.has(permission));
    if (!connections) return { providerKey, permissions, state: "unknown" };
    const matches = connections.filter((connection) => connection.providerKey === providerKey);
    if (matches.length === 0) return { providerKey, permissions, state: "not_connected" };
    const available = matches.filter((connection) => connection.executionReady !== false && (connection.connectionState ?? "active") === "active");
    if (available.length > 1) return { providerKey, permissions, state: "ambiguous" };
    if (available.length === 0) {
      const reason = matches.find((connection) => connection.unavailableReason)?.unavailableReason;
      return { providerKey, permissions, state: "needs_reconnecting", ...(reason ? { detail: reason } : {}) };
    }
    return { providerKey, permissions, state: "connected" };
  }).sort((a, b) => a.providerKey.localeCompare(b.providerKey));
}

export const APP_STATE_LABEL: Record<AppConnectionState, string> = {
  connected: "Connected", not_connected: "Not connected", needs_reconnecting: "Needs reconnecting", ambiguous: "Several accounts", unknown: "Unknown",
};
export const APP_STATE_COPY: Record<AppConnectionState, string> = {
  connected: "The account is connected. Connected is not permitted: only the granted actions can run. The level under What it may do decides if an action runs at once or waits for approval.",
  not_connected: "No connected account matches this grant, so it cannot run. Connect the app, then check the grant.",
  needs_reconnecting: "The account needs to be reconnected before this grant can run.",
  ambiguous: "More than one account is available for this app. This page cannot tell which one the grant is bound to, so it does not say whether the grant can run. Check the grant under What it may do.",
  unknown: "The account state could not be read. No access is implied.",
};

export const TEAM_GRANT_LABEL: Record<WorkspaceEmployeeAppGrantStatus, string> = {
  ready: "Ready", connection_unavailable: "Needs reconnecting", connection_replaced: "Connection replaced",
  employee_changed: "Employee changed", authority_changed: "Authority changed",
};
export const TEAM_GRANT_COPY: Record<WorkspaceEmployeeAppGrantStatus, string> = {
  ready: "Granted to you for this employee. App actions decides if an action runs at once or waits for approval.",
  connection_unavailable: "The shared account is disconnected or not active, so this grant cannot run. A manager must reconnect it and grant access again.",
  connection_replaced: "The shared account was replaced after this grant was made, so the grant is stale and cannot run. A manager must grant access again.",
  employee_changed: "The employee changed after this grant was made, so the grant is stale and cannot run. A manager must grant access again.",
  authority_changed: "A membership or consent behind this grant changed, so it cannot run. A manager must grant access again.",
};

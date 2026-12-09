import { describe, expect, it } from "vitest";
import type { IntegrationProviderConnection } from "@shiba/shared";
import { APP_STATE_COPY, personalAppAssignments } from "./employee-app-assignments";
import type { McpPolicySnapshot } from "./employee-mcp-assignments";

const grant = (capabilityId: string, resourceId: string, lifecycle = "active") => ({ subjectType: "actor", subjectId: "me", capabilityId, resourceId, lifecycle });
const connection = (providerKey: string, extra: Partial<IntegrationProviderConnection> = {}): IntegrationProviderConnection => ({ id: `${providerKey}-1`, providerKey, provider: "openconnector", executionReady: true, ...extra });
const policy: McpPolicySnapshot = {
  toolScopes: ["mcp:shiba:integrations.search_actions", "mcp:shiba:integrations.execute", "mcp:shiba:gmail_read"],
  grants: [grant("mcp:shiba:integrations.search_actions", "hubspot"), grant("mcp:shiba:integrations.execute", "hubspot"), grant("mcp:shiba:integrations.search_actions", "github"),
    grant("mcp:shiba:integrations.execute", "slack"), grant("mcp:shiba:integrations.execute", "linear"), grant("mcp:shiba:integrations.execute", "old", "revoked"), grant("mcp:shiba:gmail_read", "msg-1")],
};

describe("personalAppAssignments", () => {
  it("groups active app grants by app and states each connection", () => {
    const rows = personalAppAssignments(policy, [connection("hubspot"), connection("github", { executionReady: false, unavailableReason: "Consent generation unavailable" }), connection("linear"), connection("linear", { id: "linear-2" })]);
    expect(rows).toEqual([
      { providerKey: "github", permissions: ["discover"], state: "needs_reconnecting", detail: "Consent generation unavailable" },
      { providerKey: "hubspot", permissions: ["discover", "execute"], state: "connected" },
      { providerKey: "linear", permissions: ["execute"], state: "ambiguous" },
      { providerKey: "slack", permissions: ["execute"], state: "not_connected" },
    ]);
  });

  it("counts only available accounts and never claims a grant cannot choose", () => {
    const policyForLinear = { ...policy, grants: [grant("mcp:shiba:integrations.execute", "linear")] };
    expect(personalAppAssignments(policyForLinear, [connection("linear"), connection("linear", { id: "linear-2", executionReady: false })])[0]?.state).toBe("connected");
    expect(personalAppAssignments(policyForLinear, [connection("linear", { executionReady: false }), connection("linear", { id: "linear-2", executionReady: false })])[0]?.state).toBe("needs_reconnecting");
    expect(APP_STATE_COPY.ambiguous).not.toMatch(/cannot (run|choose)/);
  });

  it("never lists a revoked grant, a native tool or a grant outside the saved scopes", () => {
    const rows = personalAppAssignments({ ...policy, toolScopes: ["mcp:shiba:integrations.search_actions"] }, [connection("hubspot"), connection("github")]);
    expect(rows.map((row) => [row.providerKey, row.permissions])).toEqual([["github", ["discover"]], ["hubspot", ["discover"]]]);
  });

  it("reports an unreadable connection state without implying access", () => {
    expect(personalAppAssignments(policy, null).every((row) => row.state === "unknown")).toBe(true);
  });
});

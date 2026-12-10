import { useEffect, useState } from "react";
import { isEmployeeMcpGrant, type McpPolicySnapshot } from "../../employee-mcp-assignments";

export type EmployeeToolPolicyState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; tools: string[]; granted: number; mcp: McpPolicySnapshot };

/** Reads the employee's tool policy once for the page. Keyed by employee id so a result for a previous employee is never shown under a new one. */
export function useEmployeeToolPolicy(employeeId: string, enabled: boolean): EmployeeToolPolicyState {
  const [result, setResult] = useState<{ employeeId: string; state: EmployeeToolPolicyState } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setResult(null);
    void fetch(`/api/employee-tools/${encodeURIComponent(employeeId)}/policy`, { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => ({})) as Partial<McpPolicySnapshot>;
        if (controller.signal.aborted) return;
        if (response.ok && Array.isArray(body.toolScopes) && Array.isArray(body.grants)) {
          const { toolScopes, grants } = body;
          const active = grants.filter((grant) => grant.lifecycle === "active" && toolScopes.includes(grant.capabilityId));
          const native = active.filter((grant) => !isEmployeeMcpGrant(grant.capabilityId) && !grant.capabilityId.startsWith("mcp:shiba:integrations."));
          setResult({ employeeId, state: { status: "ready", mcp: { ...body, toolScopes, grants }, granted: new Set(active.map((grant) => grant.capabilityId)).size,
            tools: [...new Set(native.map((grant) => `${grant.capabilityId.replace(/^mcp:shiba:/, "")} · ${grant.resourceId}${body.levels?.some((item) => item.capabilityId === grant.capabilityId && item.level === "off") ? " · Off" : ""}`))] } });
        } else setResult({ employeeId, state: { status: "failed" } });
      }).catch(() => { if (!controller.signal.aborted) setResult({ employeeId, state: { status: "failed" } }); });
    return () => controller.abort();
  }, [employeeId, enabled]);
  return result?.employeeId === employeeId ? result.state : { status: "loading" };
}

export function toolAuthorityLine(workspaceId: string | undefined, policy: EmployeeToolPolicyState): string {
  if (workspaceId) return "managed in a personal workspace; no access implied";
  if (policy.status === "loading") return "loading";
  if (policy.status === "failed") return "unavailable; no access implied";
  return `${policy.granted} granted, ungranted tools require approval`;
}

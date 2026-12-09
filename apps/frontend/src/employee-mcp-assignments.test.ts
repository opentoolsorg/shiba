import { describe, expect, it } from "vitest";
import { employeeMcpAssignments, type McpPolicySnapshot } from "./employee-mcp-assignments";
import { employeeToolPolicyHref, readEmployeeToolPolicyRequest } from "./employee-tool-policy-link";

const ready = `mcp:shiba:ext_${"a".repeat(12)}_${"b".repeat(16)}`;
const stale = `mcp:shiba:ext_${"c".repeat(12)}_${"d".repeat(16)}`;
const gone = `mcp:shiba:ext_${"e".repeat(12)}_${"f".repeat(16)}`;
const grant = (capabilityId: string, resourceId: string, lifecycle = "active") => ({ subjectType: "actor", subjectId: "me", capabilityId, resourceId, lifecycle });

const policy: McpPolicySnapshot = {
  toolScopes: [ready, stale, "mcp:shiba:gmail_read"],
  grants: [grant(ready, "repo-b"), grant(ready, "repo-a"), grant(ready, "old", "revoked"), grant(stale, "x"), grant(gone, "y"), grant("mcp:shiba:gmail_read", "msg-1")],
  externalCapabilities: [
    { capabilityId: ready, label: "Docs · search", effect: "approval_required", resourceArguments: ["repo"] },
    { capabilityId: stale, label: "Docs · read", effect: "read", resourceArguments: ["repo"] },
    { capabilityId: `mcp:shiba:ext_${"1".repeat(12)}_${"2".repeat(16)}`, label: "Docs · unassigned", effect: "read", resourceArguments: ["repo"] },
  ],
  externalResourceArguments: { [ready]: "repo" },
};

describe("employeeMcpAssignments", () => {
  it("lists only active external grants with their state, level and bounded resource", () => {
    const { assignments, assignableCount } = employeeMcpAssignments(policy);
    expect(assignableCount).toBe(3);
    expect(assignments.map((item) => [item.label, item.state, item.level, item.resourceArgument, item.resources])).toEqual([
      ["Docs · read", "stale", "Read", null, ["x"]],
      ["Docs · search", "ready", "Ask", "repo", ["repo-a", "repo-b"]],
      [gone.replace(/^mcp:shiba:/, ""), "unavailable", null, null, ["y"]],
    ]);
  });

  it("names why a granted tool is not offered", () => {
    const state = (gap?: string) => employeeMcpAssignments({ toolScopes: [], grants: [grant(ready, "a")], externalCapabilities: [], externalGaps: gap ? { [ready]: gap } : {} }).assignments[0]?.state;
    expect([state("server_unhealthy"), state("tool_unreviewed"), state("server_off"), state("tool_off"), state("no_resource_field"), state()])
      .toEqual(["server_unhealthy", "tool_unreviewed", "off", "off", "unavailable", "unavailable"]);
  });

  it("marks a grant outside the profile's saved scopes inactive", () => {
    const { assignments } = employeeMcpAssignments({ ...policy, toolScopes: [] });
    expect(assignments.find((item) => item.capabilityId === ready)?.state).toBe("inactive");
  });

  it("treats a missing external section as no assignable tools", () => {
    expect(employeeMcpAssignments({ toolScopes: [], grants: [grant(ready, "a")] })).toMatchObject({ assignableCount: 0, assignments: [{ state: "unavailable" }] });
  });
});

describe("Tool policy intent link", () => {
  it("round-trips one employee id", () => {
    const href = employeeToolPolicyHref("cag-abc/1");
    expect(href).toBe("/custom-agents/?tab=employee-tools&employee=cag-abc%2F1");
    expect(readEmployeeToolPolicyRequest(href.slice(href.indexOf("?")))).toEqual({ kind: "employee", id: "cag-abc/1" });
  });

  it("refuses an absent, empty or repeated request", () => {
    expect(readEmployeeToolPolicyRequest("?tab=employee-tools")).toEqual({ kind: "none" });
    expect(readEmployeeToolPolicyRequest("?employee=")).toEqual({ kind: "invalid" });
    expect(readEmployeeToolPolicyRequest("?employee=a&employee=b")).toEqual({ kind: "invalid" });
  });
});

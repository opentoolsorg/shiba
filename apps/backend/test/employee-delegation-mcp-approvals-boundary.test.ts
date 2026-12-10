import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { createExternalMcpServer } from "../src/external-mcp.js";
import { resolveEmployeeDelegationApproval } from "../src/employee-delegation-approval.js";
import { requestEmployeeActionApproval } from "../src/employee-tool-store.js";
import { handleMcp } from "../src/v1/mcp.js";
import type { V1Context } from "../src/v1/context.js";
import { externalMcpD1 } from "./fixtures/external-mcp-schema.js";

const owner = "owner@example.test";

async function fixture() {
  const { database, sqlite } = externalMcpD1();
  const env = { AGENT_AUDIT: database, MCP_TRUSTED_HOSTS: "mcp.example.com" } as unknown as Env;
  const server = await createExternalMcpServer(env, { orgId: "self-hosted", ownerId: owner, name: "Reviewed fixture", endpoint: "https://mcp.example.com/mcp", credentialRef: null });
  if (!server) throw new Error("Server not created");
  const call = async (suffix: string, init?: RequestInit) => {
    const url = new URL(`https://shiba.test/api/v1/mcp/servers/${server.id}/approvals${suffix}`);
    return handleMcp({ env, url, request: new Request(url, init),
      principal: { principal: owner, orgId: "self-hosted", scopes: ["api:read", "api:write"] }, forward: async () => new Response() } as V1Context);
  };
  const delegation = (askerId: string) => resolveEmployeeDelegationApproval(env, {
    orgId: "self-hosted", actorId: owner, conversationId: "conversation-1", asker: { employeeId: askerId, employeeVersion: 1 },
    target: { employeeId: "emp-target", employeeVersion: 2, name: "Target" }, task: "Compare vendors.", context: null, permissions: [], resourceCeiling: {}, levelCeiling: {},
  });
  const status = (approvalId: string) => sqlite.prepare("SELECT status, decided_by FROM employee_tool_approvals WHERE approval_id=?").get(approvalId);
  return { env, server, call, delegation, status };
}

describe("delegation approvals stay off the v1 MCP approvals routes", () => {
  it("never lists a delegation approval, even when the asking employee id equals the server id", async () => {
    const f = await fixture();
    const colliding = await f.delegation(f.server.id);
    const ordinary = await f.delegation("emp-asker");
    const external = await requestEmployeeActionApproval(f.env, {
      orgId: "self-hosted", employeeId: f.server.id, employeeVersion: 1, actorId: owner, executionContextId: "session:1", connectionId: f.server.id, connectionGeneration: 1,
      capability: { kind: "mcp", id: "mcp:shiba:external_write" }, action: "write_item", resourceId: "record-1", argumentDigest: "d".repeat(64), payload: { body: "x" },
      policyVersion: "external:1", expiresAt: Date.now() + 60_000,
    });
    const listed = await (await f.call(""))?.json() as { approvals: Array<{ approvalId: string }> };
    const ids = listed.approvals.map((item) => item.approvalId);
    expect(ids).toContain(external.approvalId);
    expect(ids).not.toContain(colliding.approvalId);
    expect(ids).not.toContain(ordinary.approvalId);
  });

  it("refuses to approve or reject a delegation approval and leaves it pending for its asker", async () => {
    const f = await fixture();
    const colliding = await f.delegation(f.server.id);
    const ordinary = await f.delegation("emp-asker");
    for (const approvalId of [colliding.approvalId, ordinary.approvalId]) {
      for (const approved of [true, false]) {
        const response = await f.call(`/${approvalId}`, { method: "POST", body: JSON.stringify({ approved }) });
        expect(response?.status).toBe(404);
        expect(f.status(approvalId)).toMatchObject({ status: "pending", decided_by: null });
      }
    }
    expect((await f.delegation(f.server.id)).state).toBe("pending");
  });
});

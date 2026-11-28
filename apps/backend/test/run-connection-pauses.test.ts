import { beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ dashboard: false }));
const integrations = vi.hoisted(() => ({
  ready: true,
  listConnections: vi.fn(async () => [{ id: "connection-github", provider: "openconnector", providerKey: "github", executionReady: integrations.ready }]),
  searchActions: vi.fn(async () => [{ id: "github.create_issue", service: "github", name: "Create issue" }]),
  executeTool: vi.fn(async () => ({ ok: true, status: "completed", output: { id: 1 } })),
}));
vi.mock("../src/ports/connector/registry.js", () => ({ getIntegrationProvider: () => ({ id: "openconnector", ...integrations }) }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => authState.dashboard),
  resolveUserId: vi.fn(async () => "owner@example.test"),
}));
vi.mock("../src/gmail-routes.js", () => ({ gmailOwner: vi.fn(async () => '["better-auth","owner-a"]') }));
vi.mock("../src/v1-auth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/v1-auth.js")>();
  return { ...actual, authorizeV1Request: vi.fn(async () => null) };
});
vi.mock("../src/runs-routes.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/runs-routes.js")>(),
  resolveRunStoreTarget: vi.fn(async (request: Request) => {
    const match = new URL(request.url).pathname.match(/^\/api\/runs\/([^/]+)\//);
    return { agentName: match ? decodeURIComponent(match[1]!) : "owner@example.test", userId: "owner@example.test" };
  }),
}));

import type { Env } from "../src/env.js";
import type { TokenRecord } from "../src/agent-tokens.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { dispatchEmployeeToolForPrincipal, handleEmployeeTools } from "../src/employee-tool-routes.js";
import { handleUiBlocks } from "../src/ui-block-routes.js";
import { getUiBlock, listUiBlocks } from "../src/ui-block-store.js";
import { listRunConnectionPauses, resumeRunConnectionPause } from "../src/run-connection-resume.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const OWNER = "owner@example.test";
const RUN = `web:${OWNER}:session-one`;
const ARGS = { toolkitSlug: "github", toolSlug: "github.create_issue", arguments: { title: "Paused issue" } };

function principal(): TokenRecord {
  return { principal: OWNER, orgId: "self-hosted", kind: "agent", scopes: ["integrations:read", "integrations:execute"], created: 1, revoked: false };
}

async function fixture() {
  const db = customAgentD1();
  const env = { AGENT_AUDIT: db.database, CodingOrchestrator: {}, WorkspaceEvents: { getByName: () => ({ fetch: async () => Response.json({ ok: true }) }) }, DASHBOARD_APPROVERS: OWNER } as unknown as Env;
  authState.dashboard = true;
  // Grants can only be saved against a ready account; the pause starts after.
  integrations.ready = true;
  const employee = await createCustomAgent(env, "self-hosted", "connector", { name: "Connector", instructions: "Use the tracked app", harness: "opencode" });
  const policy = await handleEmployeeTools(new Request(`https://x/api/employee-tools/${employee.id}/policy`, {
    method: "PUT", headers: { "content-type": "application/json", "CF-Access-Authenticated-User-Email": OWNER },
    body: JSON.stringify({ expectedVersion: 1, actorId: OWNER, role: "operator",
      resourcesByCapability: { "mcp:shiba:integrations.execute": ["github"] } }),
  }), env);
  expect(policy?.status, await policy?.clone().text()).toBe(200);
  authState.dashboard = false;
  integrations.ready = false;
  return { env, db, employee };
}

function answerRequest(runId: string, blockId: string) {
  return new Request(`https://x/api/runs/${encodeURIComponent(runId)}/ui-blocks/${encodeURIComponent(blockId)}/answer`, {
    method: "POST", headers: { Origin: "https://x", "content-type": "application/json" }, body: JSON.stringify({ blockId, confirmed: true }),
  });
}

beforeEach(() => {
  integrations.ready = false;
  integrations.listConnections.mockClear();
  integrations.searchActions.mockClear();
  integrations.executeTool.mockClear();
});

describe("paused app calls resume the same run", () => {
  it("pauses a browser run once for a missing app account and offers a card", async () => {
    const { env, db, employee } = await fixture();
    const first = await dispatchEmployeeToolForPrincipal(env, employee.id, principal(), "integrations.execute", ARGS, RUN);
    expect(first.status).toBe(409);
    const paused = await first.json() as { status: string; pauseId: string; blockId: string; providerKey: string };
    expect(paused).toMatchObject({ status: "paused_needs_connection", providerKey: "github" });
    const second = await dispatchEmployeeToolForPrincipal(env, employee.id, principal(), "integrations.execute", ARGS, RUN);
    expect(((await second.json()) as { pauseId: string }).pauseId).toBe(paused.pauseId);
    expect(integrations.executeTool).not.toHaveBeenCalled();
    const blocks = await listUiBlocks(env, OWNER, RUN);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.block).toMatchObject({ type: "connect_app", providerKey: "github", id: paused.blockId,
      employeeId: employee.id, action: "integrations.execute", frozenArguments: JSON.stringify(ARGS) });
    expect(await listRunConnectionPauses(env, { ownerId: OWNER, runId: RUN })).toEqual([
      { pauseId: paused.blockId, resourceId: "github", action: "integrations.execute", employeeId: employee.id, status: "pending" },
    ]);
  });

  it("keeps the ordinary refusal for a chat thread run", async () => {
    const { env, db, employee } = await fixture();
    const response = await dispatchEmployeeToolForPrincipal(env, employee.id, principal(), "integrations.execute", ARGS, "slack:T1:C1:1.2");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ ok: false, error: "integration_connection_disconnected" });
    expect(await listUiBlocks(env, OWNER, "slack:T1:C1:1.2")).toHaveLength(0);
  });

  it("refuses to resume while the account is still missing and keeps the card pending", async () => {
    const { env, employee } = await fixture();
    const paused = await (await dispatchEmployeeToolForPrincipal(env, employee.id, principal(), "integrations.execute", ARGS, RUN)).json() as { pauseId: string; blockId: string };
    authState.dashboard = true;
    const response = await handleUiBlocks(answerRequest(RUN, paused.blockId), env);
    expect(response?.status).toBe(409);
    expect(await response?.json()).toMatchObject({ error: "app_connection_missing", resourceId: "github" });
    expect((await getUiBlock(env, OWNER, RUN, paused.blockId))?.status).toBe("pending");
    expect(integrations.executeTool).not.toHaveBeenCalled();
  });

  it("resumes into a fresh exact approval after the account connects and never executes on resume", async () => {
    const { env, employee } = await fixture();
    const paused = await (await dispatchEmployeeToolForPrincipal(env, employee.id, principal(), "integrations.execute", ARGS, RUN)).json() as { pauseId: string; blockId: string };
    integrations.ready = true;
    authState.dashboard = true;
    const response = await handleUiBlocks(answerRequest(RUN, paused.blockId), env);
    authState.dashboard = false;
    expect(response?.status).toBe(200);
    const body = await response?.json() as { resume: { status: string; approvalId?: string } };
    expect(body.resume.status).toBe("awaiting_approval");
    expect(body.resume.approvalId).toMatch(/^eap-/);
    expect(integrations.executeTool).not.toHaveBeenCalled();
    expect((await getUiBlock(env, OWNER, RUN, paused.blockId))?.status).toBe("answered");
    const approvals = await env.AGENT_AUDIT.prepare("SELECT status, action, resource_id, execution_context_id FROM employee_tool_approvals").all<Record<string, unknown>>();
    expect(approvals.results).toEqual([{ status: "pending", action: "integrations.execute", resource_id: "github", execution_context_id: RUN }]);
    // A second resume of the same settled pause is a read, not another call.
    expect((await resumeRunConnectionPause(env, { ownerId: OWNER, runId: RUN, blockId: paused.blockId }))?.status).toBe("not_pending");
    expect(integrations.executeTool).not.toHaveBeenCalled();
  });

  it("never resumes another owner's pause", async () => {
    const { env, employee } = await fixture();
    const paused = await (await dispatchEmployeeToolForPrincipal(env, employee.id, principal(), "integrations.execute", ARGS, RUN)).json() as { pauseId: string };
    integrations.ready = true;
    expect(await resumeRunConnectionPause(env, { ownerId: "someone-else@example.test", runId: RUN, blockId: paused.pauseId })).toBeNull();
    expect(await resumeRunConnectionPause(env, { ownerId: OWNER, runId: "web:owner@example.test:other", blockId: paused.pauseId })).toBeNull();
    expect(await listRunConnectionPauses(env, { ownerId: OWNER, runId: RUN })).toHaveLength(1);
    expect(integrations.executeTool).not.toHaveBeenCalled();
  });
});

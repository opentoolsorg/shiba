import { beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ dashboard: false, user: "owner@example.test" }));
const integrations = vi.hoisted(() => ({
  ready: true,
  listConnections: vi.fn(async () => [{ id: "connection-github", provider: "composio", providerKey: "github", executionReady: integrations.ready }]),
  searchActions: vi.fn(async () => [{ id: "github.create_issue", service: "github", name: "Create issue" }]),
  executeTool: vi.fn(async () => ({ ok: true, status: "completed", output: { id: 1 } })),
}));
vi.mock("../src/ports/connector/registry.js", () => ({ getIntegrationProvider: () => ({ id: "composio", ...integrations }) }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => authState.dashboard),
  resolveUserId: vi.fn(async () => authState.user),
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
import { setEmployeeToolLevel, type EmployeeToolLevel } from "../src/employee-tool-levels.js";
import { dispatchEmployeeToolForPrincipal, handleEmployeeTools } from "../src/employee-tool-routes.js";
import { handleUiBlocks } from "../src/ui-block-routes.js";
import { getUiBlock, listUiBlocks } from "../src/ui-block-store.js";
import { listRunConnectionPauses, resumeRunConnectionPause } from "../src/run-connection-resume.js";
import { handleConnectLinks } from "../src/connect-link-routes.js";
import { CONNECT_LINK_TTL_MS, redeemConnectLink } from "../src/connect-links.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const OWNER = "owner@example.test";
const RUN = `web:${OWNER}:session-one`;
const ARGS = { toolkitSlug: "github", toolSlug: "github.create_issue", arguments: { title: "Paused issue" } };

function principal(): TokenRecord {
  return { principal: OWNER, orgId: "self-hosted", kind: "agent", scopes: ["integrations:read", "integrations:execute"], created: 1, revoked: false };
}

/** Explicit Auto for these tests of the pause/resume path, unless another level is selected. */
async function fixture(level: EmployeeToolLevel = "auto") {
  const db = customAgentD1();
  const env = { AGENT_AUDIT: db.database, WorkOrchestrator: {}, WorkspaceEvents: { getByName: () => ({ fetch: async () => Response.json({ ok: true }) }) }, DASHBOARD_APPROVERS: OWNER } as unknown as Env;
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
  if (level) await setEmployeeToolLevel(env, { orgId: "self-hosted", employeeId: employee.id, capabilityId: "mcp:shiba:integrations.execute", level, setBy: OWNER });
  authState.dashboard = false;
  integrations.ready = false;
  return { env, employee };
}

function answerRequest(runId: string, blockId: string) {
  return new Request(`https://x/api/runs/${encodeURIComponent(runId)}/ui-blocks/${encodeURIComponent(blockId)}/answer`, {
    method: "POST", headers: { Origin: "https://x", "content-type": "application/json" }, body: JSON.stringify({ blockId, confirmed: true }),
  });
}

beforeEach(() => {
  integrations.ready = false;
  authState.user = OWNER;
  integrations.listConnections.mockClear();
  integrations.searchActions.mockClear();
  integrations.executeTool.mockClear();
});

describe("paused app calls resume the same run", () => {
  it("pauses a browser run once for a missing app account and offers a card", async () => {
    const { env, employee } = await fixture();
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
    const { env, employee } = await fixture();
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

  it("resumes on Ask into a fresh exact approval after the account connects and never executes on resume", async () => {
    const { env, employee } = await fixture("ask");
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

  it("runs a paused call once on Auto when two resumes overlap", async () => {
    const { env, employee } = await fixture();
    const paused = await (await dispatchEmployeeToolForPrincipal(env, employee.id, principal(), "integrations.execute", ARGS, RUN)).json() as { pauseId: string };
    integrations.ready = true;
    let sent!: () => void;
    let answer!: () => void;
    const providerReached = new Promise<void>((resolve) => { sent = resolve; });
    const providerAnswered = new Promise<void>((resolve) => { answer = resolve; });
    integrations.executeTool.mockImplementationOnce(async () => { sent(); await providerAnswered; return { ok: true, status: "completed", output: { id: 1 } }; });
    const resume = () => resumeRunConnectionPause(env, { ownerId: OWNER, runId: RUN, blockId: paused.pauseId });
    const first = resume();
    await providerReached;
    // The first call has no outcome yet, so the second resume must not claim one.
    expect(await resume()).toEqual({ status: "unknown", pauseId: paused.pauseId });
    answer();
    expect(await first).toEqual({ status: "completed", pauseId: paused.pauseId, replayed: false });
    expect(await resume()).toEqual({ status: "completed", pauseId: paused.pauseId, replayed: true });
    expect(integrations.executeTool).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["failed", undefined, { status: "failed", code: "app_action_failed" }],
    ["unknown", "outcome_unknown", { status: "unknown" }],
  ])("reports a %s outcome on Auto from the first resume and from a repeated one", async (_outcome, code, expected) => {
    const { env, employee } = await fixture();
    const paused = await (await dispatchEmployeeToolForPrincipal(env, employee.id, principal(), "integrations.execute", ARGS, RUN)).json() as { pauseId: string };
    integrations.ready = true;
    integrations.executeTool.mockResolvedValueOnce({ ok: false, status: "failed", ...(code ? { code } : {}), error: "Provider error." } as never);
    const resume = () => resumeRunConnectionPause(env, { ownerId: OWNER, runId: RUN, blockId: paused.pauseId });
    expect(await resume()).toEqual({ ...expected, pauseId: paused.pauseId });
    expect(await resume()).toEqual({ ...expected, pauseId: paused.pauseId });
    expect(integrations.executeTool).toHaveBeenCalledTimes(1);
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

const CHAT = "telegram:-100123";

function telegramFetch() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ ok: true, result: { message_id: 7 } }));
}

function sentMessages(fetch: ReturnType<typeof telegramFetch>): Array<Record<string, unknown>> {
  return fetch.mock.calls.filter(([input]) => String(input).endsWith("/sendMessage")).map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
}

function linkRequest(path: string, body: unknown = {}) {
  return new Request(`https://x/api/connect-links${path}`, {
    method: "POST", headers: { Origin: "https://x", "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

async function chatFixture() {
  const base = await fixture("ask");
  Object.assign(base.env, { SHIBA_CONNECT_FROM_CHAT: "1", TELEGRAM_BOT_TOKEN: "fixture-bot", WORKER_HOSTNAME: "shiba.example.test" });
  return base;
}

/** Pause a chat call and return the token from the one link Shiba posted in the thread. */
async function pauseInChat(env: Env, employeeId: string, fetch: ReturnType<typeof telegramFetch>) {
  const response = await dispatchEmployeeToolForPrincipal(env, employeeId, principal(), "integrations.execute", ARGS, CHAT);
  const text = await response.text();
  const [message] = sentMessages(fetch);
  const button = (message?.reply_markup as { inline_keyboard: Array<Array<{ text: string; url: string }>> }).inline_keyboard[0]![0]!;
  const url = new URL(button.url);
  return { response, text, message: message!, button, token: decodeURIComponent(url.hash.slice("#connect-link=".length)), url };
}

describe("connect links from chat", () => {
  it("posts one single-use Connect link in the chat thread and keeps the token out of the model response", async () => {
    const { env, employee } = await chatFixture();
    const fetch = telegramFetch();
    try {
      const paused = await pauseInChat(env, employee.id, fetch);
      expect(paused.response.status).toBe(409);
      expect(JSON.parse(paused.text)).toMatchObject({ status: "paused_needs_connection", providerKey: "github" });
      expect(paused.text).not.toContain("ccl_");
      expect(paused.message).toMatchObject({ chat_id: -100123 });
      expect(paused.button.text).toBe("Connect GitHub");
      expect(paused.url.origin + paused.url.pathname).toBe("https://shiba.example.test/integrations");
      // The secret is never stored; only its digest is.
      const rows = await env.AGENT_AUDIT.prepare("SELECT token_hash, user_id, provider_key, thread_name, expires_at - created_at AS ttl FROM chat_connect_links").all<Record<string, unknown>>();
      expect(rows.results).toEqual([{ token_hash: expect.stringMatching(/^[0-9a-f]{64}$/), user_id: OWNER, provider_key: "github", thread_name: CHAT, ttl: CONNECT_LINK_TTL_MS }]);
      expect(JSON.stringify(rows.results)).not.toContain(paused.token.split(".")[1]);
      // A retried identical call reuses the pause and posts nothing new.
      await dispatchEmployeeToolForPrincipal(env, employee.id, principal(), "integrations.execute", ARGS, CHAT);
      expect(sentMessages(fetch)).toHaveLength(1);
      expect(integrations.executeTool).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });

  it("redeems only for the person it was made for, once, before it expires", async () => {
    const { env, employee } = await chatFixture();
    const fetch = telegramFetch();
    try {
      const { token } = await pauseInChat(env, employee.id, fetch);
      authState.dashboard = true;
      authState.user = "someone-else@example.test";
      expect((await handleConnectLinks(linkRequest("/redeem", { token }), env))?.status).toBe(404);
      authState.user = OWNER;
      expect((await handleConnectLinks(linkRequest("/redeem", { token: `${token.slice(0, -1)}x` }), env))?.status).toBe(404);
      const redeemed = await handleConnectLinks(linkRequest("/redeem", { token }), env);
      expect(redeemed?.status).toBe(200);
      expect(await redeemed?.json()).toMatchObject({ ok: true, providerKey: "github", appLabel: "GitHub", hasPausedCall: true });
      expect((await handleConnectLinks(linkRequest("/redeem", { token }), env))?.status).toBe(410);
      expect(await redeemConnectLink(env, token, OWNER, Date.now() + CONNECT_LINK_TTL_MS)).toEqual({ ok: false, reason: "used" });
    } finally { fetch.mockRestore(); }
  });

  it("refuses an expired link without spending it", async () => {
    const { env, employee } = await chatFixture();
    const fetch = telegramFetch();
    try {
      const { token } = await pauseInChat(env, employee.id, fetch);
      expect(await redeemConnectLink(env, token, OWNER, Date.now() + CONNECT_LINK_TTL_MS)).toEqual({ ok: false, reason: "expired" });
      expect((await redeemConnectLink(env, token, OWNER)).ok).toBe(true);
    } finally { fetch.mockRestore(); }
  });

  it("stays off unless the deployment opts in", async () => {
    const { env } = await fixture();
    authState.dashboard = true;
    expect((await handleConnectLinks(linkRequest("/redeem", { token: "x" }), env))?.status).toBe(404);
  });

  it("finishes only after a fresh account read, tells the thread, and queues the call for approval", async () => {
    const { env, employee } = await chatFixture();
    const fetch = telegramFetch();
    try {
      const { token } = await pauseInChat(env, employee.id, fetch);
      authState.dashboard = true;
      const { linkId } = await (await handleConnectLinks(linkRequest("/redeem", { token }), env))!.json() as { linkId: string };
      const early = await handleConnectLinks(linkRequest(`/${linkId}/complete`), env);
      expect(early?.status).toBe(409);
      expect(await early?.json()).toMatchObject({ error: "app_connection_missing" });

      integrations.ready = true;
      const done = await handleConnectLinks(linkRequest(`/${linkId}/complete`), env);
      expect(done?.status).toBe(200);
      expect(await done?.json()).toEqual({ ok: true, providerKey: "github", resume: "awaiting_approval", notified: true });
      expect(integrations.executeTool).not.toHaveBeenCalled();
      const approvals = await env.AGENT_AUDIT.prepare("SELECT status, execution_context_id FROM employee_tool_approvals").all<Record<string, unknown>>();
      expect(approvals.results).toEqual([{ status: "pending", execution_context_id: CHAT }]);
      expect(sentMessages(fetch).some((message) => String(message.text).startsWith("GitHub is connected. The paused request is queued again"))).toBe(true);
      expect((await handleConnectLinks(linkRequest(`/${linkId}/complete`), env))?.status).toBe(409);
    } finally { fetch.mockRestore(); }
  });

  it("returns the consumed Ask receipt when a pending connection pause is retried after enabling Auto", async () => {
    const { env, employee } = await chatFixture();
    integrations.ready = true;
    const fetch = telegramFetch();
    try {
      const call = () => dispatchEmployeeToolForPrincipal(env, employee.id, principal(), "integrations.execute", ARGS, CHAT);
      const { approvalId } = await (await call()).json() as { approvalId: string };
      authState.dashboard = true;
      expect((await handleEmployeeTools(new Request(`https://x/api/employee-tools/approvals/${approvalId}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ employeeId: employee.id, approved: true }),
      }), env))?.status).toBe(200);
      integrations.ready = false;
      fetch.mockClear();
      const { text } = await pauseInChat(env, employee.id, fetch);
      const { pauseId } = JSON.parse(text) as { pauseId: string };
      integrations.ready = true;
      const resume = () => resumeRunConnectionPause(env, { ownerId: OWNER, runId: CHAT, blockId: pauseId });
      expect(await resume()).toMatchObject({ status: "completed" });
      expect((await getUiBlock(env, OWNER, CHAT, pauseId))?.status).toBe("pending");
      await setEmployeeToolLevel(env, { orgId: "self-hosted", employeeId: employee.id, capabilityId: "mcp:shiba:integrations.execute", level: "auto", setBy: OWNER });
      expect(await resume()).toMatchObject({ status: "completed", replayed: true });
      expect(integrations.executeTool).toHaveBeenCalledTimes(1);
    } finally { fetch.mockRestore(); }
  });

  it.each([
    ["unknown", "outcome_unknown", "unknown_outcome", "GitHub is connected. The paused request may have gone through. Check the app before you ask for it again."],
    ["failed", undefined, "failed", "GitHub is connected. The paused request could not continue. Ask again here to start over."],
  ])("does not report a resumed call as completed when its outcome is %s", async (resume, code, status, text) => {
    const { env, employee } = await chatFixture();
    integrations.ready = true;
    const fetch = telegramFetch();
    try {
      const call = () => dispatchEmployeeToolForPrincipal(env, employee.id, principal(), "integrations.execute", ARGS, CHAT);
      const { approvalId } = await (await call()).json() as { approvalId: string };
      authState.dashboard = true;
      expect((await handleEmployeeTools(new Request(`https://x/api/employee-tools/approvals/${approvalId}`, {
        method: "POST", headers: { "content-type": "application/json", "CF-Access-Authenticated-User-Email": OWNER }, body: JSON.stringify({ employeeId: employee.id, approved: true }),
      }), env))?.status).toBe(200);
      // The account drops out after the approval, so the approved call pauses and then runs on resume.
      integrations.ready = false;
      fetch.mockClear();
      const { token } = await pauseInChat(env, employee.id, fetch);
      const { linkId } = await (await handleConnectLinks(linkRequest("/redeem", { token }), env))!.json() as { linkId: string };
      integrations.ready = true;
      integrations.executeTool.mockResolvedValueOnce({ ok: false, status: "failed", ...(code ? { code } : {}), error: "Provider error." } as never);
      expect(await (await handleConnectLinks(linkRequest(`/${linkId}/complete`), env))?.json()).toMatchObject({ resume });
      expect(sentMessages(fetch).at(-1)?.text).toBe(text);
      expect((await (await call()).json() as { result: { _meta: unknown } }).result._meta).toMatchObject({ "com.shiba/invocation": { status, replayed: true } });
      expect(integrations.executeTool).toHaveBeenCalledTimes(1);
    } finally { fetch.mockRestore(); }
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storedApprovalInputHash } from "@shiba/shared";
import type { OrchestratorState } from "../src/agents/orchestrator.js";
import { APPROVAL_INDEX_STATE_KEY, approvalDigest } from "../src/approval-index.js";
import { MAILBOX_DIRECTORY_NAME } from "../src/mailbox-do.js";
import {
  APPROVAL_TTL_MS,
  createPendingApproval,
  recordApprovalExecution,
  type PendingApproval,
} from "../src/pending-approvals.js";
import { closeSqliteStorages, sqliteStorage } from "./approval-index-host.js";

const mocks = vi.hoisted(() => ({ getAgentByName: vi.fn(), destroy: vi.fn() }));
vi.mock("@cloudflare/think", () => ({
  Think: class {
    onStart() {}
    getTools() {
      return {};
    }
    onRequest() {
      return new Response(null, { status: 404 });
    }
    setState(next: unknown) {
      (this as unknown as { state: unknown }).state = next;
    }
  },
}));
vi.mock("agents/agent-tools", () => ({ agentTool: () => ({ execute: vi.fn() }) }));
vi.mock("agents/routing", () => ({ getAgentByName: mocks.getAgentByName }));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));
vi.mock("@cloudflare/sandbox", () => ({ getSandbox: () => ({ destroy: mocks.destroy }) }));

import { WorkOrchestrator } from "../src/agents/orchestrator.js";

const OWNER = "alice@example.test";
const SESSION = "33333333-3333-4333-8333-333333333333";
const SESSION_NAME = `web:${OWNER}:${SESSION}`;
const SEND = {
  to_addr: "person@example.com",
  subject: "Status update",
  body_text: "Here is the report.",
  thread_id: "thread-1",
  draft_id: "draft-1",
};
const DELETE = { email_id: "email-1", subject: "Old thread", from_addr: "peer@example.com" };

function mailboxEnv(flagValue: string | undefined) {
  const mailboxStub = {
    fetch: async (request: Request) => {
      const url = new URL(request.url);
      if (request.method === "GET" && /\/drafts\/[^/]+$/.test(url.pathname))
        return Response.json({ draft: { id: "draft-1", status: "queued", to_addr: SEND.to_addr, subject: SEND.subject, body_text: SEND.body_text } });
      if (request.method === "GET" && /\/emails\//.test(url.pathname)) return Response.json({ message_ids: [] });
      return new Response("{}", { status: 200 });
    },
  };
  const directoryStub = {
    fetch: async (request: Request) => {
      const url = new URL(request.url);
      if (url.pathname === "/internal/mailbox/mailboxes")
        return Response.json({ mailboxes: [{ address: "agent-a@shiba.dev", label: null, agent: null, created_at: 0 }] });
      return Response.json({ mailbox: { address: "agent-a@shiba.dev", label: null, agent: null, created_at: 0 }, registered: true });
    },
  };
  return {
    Sandbox: {},
    GITHUB_TOKEN: "test-token",
    DASHBOARD_APPROVERS: OWNER,
    SEND_EMAIL: { send: vi.fn(async () => ({ status: "ok" })) },
    Mailbox: {
      idFromName: (address: string) => address.trim().toLowerCase(),
      get: (id: string) => (id === MAILBOX_DIRECTORY_NAME ? directoryStub : mailboxStub),
    },
    WorkOrchestrator: {},
    ...(flagValue === undefined ? {} : { SHIBA_APPROVAL_INDEX: flagValue }),
  };
}

function sessionHost(flagValue: string | undefined, name = SESSION_NAME) {
  const storage = sqliteStorage();
  const pending: Promise<unknown>[] = [];
  const schedule = vi.fn(async () => ({}));
  const flushRequests: { url: string; body: Record<string, unknown> }[] = [];
  const ownerFetch = vi.fn(async (request: Request) => {
    flushRequests.push({ url: request.url, body: (await request.json()) as Record<string, unknown> });
    return Response.json({ result: "applied" });
  });
  mocks.getAgentByName.mockResolvedValue({ fetch: ownerFetch });
  const env = mailboxEnv(flagValue);
  const instance = Object.assign(Object.create(WorkOrchestrator.prototype) as WorkOrchestrator, {
    env,
    name,
    state: { runs: [] } as OrchestratorState,
    ctx: { waitUntil: (p: Promise<unknown>) => void pending.push(p), storage },
    schedule,
    getConnections: () => [],
  });
  return {
    instance,
    env,
    storage,
    schedule,
    flushRequests,
    ownerFetch,
    settled: async () => {
      for (let i = 0; i < 5; i += 1) await Promise.all(pending.splice(0));
    },
    kvState: () => storage.kvMap.get(APPROVAL_INDEX_STATE_KEY) as
      | { digest: string; seq: number; flushedSeq: number; dirtyAt: number | null }
      | undefined,
  };
}

function call(instance: WorkOrchestrator, method: string, path: string, body?: unknown) {
  return instance.onRequest(
    new Request(`https://internal${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}

const mint = (instance: WorkOrchestrator, kind: "email_send" | "email_delete" = "email_send") =>
  call(instance, "POST", "/api/runs", {
    kind,
    mailbox: "agent-a@shiba.dev",
    payload: kind === "email_send" ? { ...SEND } : { ...DELETE },
  });

const decide = (instance: WorkOrchestrator, approvalId: string, approved: boolean, threadKey = "default") =>
  call(instance, "POST", "/api/approvals", {
    threadKey,
    approvalId,
    approved,
    decidedBy: OWNER,
    source: "dashboard",
    expectedInputHash: storedApprovalInputHash(
      instance.state.pendingApprovals?.find((a) => a.approvalId === approvalId) as never,
    ),
  });

const approvals = (instance: WorkOrchestrator): PendingApproval[] => instance.state.pendingApprovals ?? [];

beforeEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});
afterEach(() => {
  vi.useRealTimers();
  closeSqliteStorages();
});

describe("approval index write hook (session DOs)", () => {
  it("marks dirty, flushes light rows and arms the shared schedule on a mint", async () => {
    const h = sessionHost("shadow");
    const response = await mint(h.instance);
    expect(response.status).toBeLessThan(300);
    const [record] = approvals(h.instance);
    expect(h.kvState()).toMatchObject({ seq: 1, digest: approvalDigest(approvals(h.instance)) });
    expect(h.schedule).toHaveBeenCalledWith(30, "flushApprovalIndex", undefined, { idempotent: true });
    await h.settled();
    expect(h.kvState()).toMatchObject({ seq: 1, flushedSeq: 1, dirtyAt: null });
    expect(h.flushRequests).toHaveLength(1);
    expect(h.flushRequests[0]!.url).toBe("https://internal/internal/approval-index");
    expect(h.flushRequests[0]!.body).toMatchObject({
      sessionId: SESSION,
      seq: 1,
      rows: [{ approvalId: record!.approvalId, status: "pending", decidedAt: null, expiresAt: record!.createdAt + APPROVAL_TTL_MS }],
    });
    expect(Object.keys((h.flushRequests[0]!.body.rows as object[])[0]!).sort()).toEqual(
      ["approvalId", "createdAt", "decidedAt", "expiresAt", "status"],
    );
    expect(mocks.getAgentByName).toHaveBeenCalledWith(h.env.WorkOrchestrator, OWNER);
  });

  it("marks dirty on each mint kind", async () => {
    const h = sessionHost("shadow");
    await mint(h.instance, "email_send");
    await mint(h.instance, "email_delete");
    expect(approvals(h.instance)).toHaveLength(2);
    expect(h.kvState()?.seq).toBe(2);
    const run = createPendingApproval(approvals(h.instance), {
      threadKey: "default",
      approvalId: "run-approval",
      repoUrl: "https://github.com/o/r",
      task: "do work",
      createdAt: Date.now(),
    });
    (h.instance as unknown as { approvalState: { replace(a: PendingApproval[]): void } }).approvalState.replace(run);
    expect(h.kvState()?.seq).toBe(3);
    expect(h.kvState()?.digest).toBe(approvalDigest(approvals(h.instance)));
  });

  it("marks dirty on approve and on reject", async () => {
    const h = sessionHost("shadow");
    await mint(h.instance, "email_send");
    await mint(h.instance, "email_delete");
    const [first, second] = approvals(h.instance);
    expect(h.kvState()?.seq).toBe(2);
    expect(((await (await decide(h.instance, first!.approvalId, true)).json()) as { result: string }).result).toBe("approved");
    expect(h.kvState()!.seq).toBeGreaterThanOrEqual(3);
    const afterApprove = h.kvState()!.seq;
    expect(((await (await decide(h.instance, second!.approvalId, false)).json()) as { result: string }).result).toBe("rejected");
    expect(h.kvState()!.seq).toBeGreaterThan(afterApprove);
    await h.settled();
    const last = h.flushRequests.at(-1)!.body.rows as { approvalId: string; status: string; decidedAt: number | null }[];
    expect(last.find((r) => r.approvalId === first!.approvalId)).toMatchObject({ status: "approved" });
    expect(last.find((r) => r.approvalId === second!.approvalId)).toMatchObject({ status: "rejected" });
    expect(last.every((r) => typeof r.decidedAt === "number")).toBe(true);
  });

  it("does not re-mark on an execution stamp, because no indexed field changes", async () => {
    const h = sessionHost("shadow");
    await mint(h.instance, "email_send");
    const [record] = approvals(h.instance);
    await decide(h.instance, record!.approvalId, true);
    await h.settled();
    const settledSeq = h.kvState()!.seq;
    const stamped = approvals(h.instance).find((a) => a.approvalId === record!.approvalId);
    expect(stamped?.execution?.status).toBe("executed");
    const requestsBefore = h.flushRequests.length;
    (h.instance as unknown as { approvalState: { replace(a: PendingApproval[]): void } }).approvalState.replace(
      recordApprovalExecution(approvals(h.instance), {
        threadKey: record!.threadKey,
        approvalId: record!.approvalId,
        execution: { status: "failed", error: "again", executedAt: Date.now() },
      }),
    );
    expect(h.kvState()!.seq).toBe(settledSeq);
    await h.settled();
    expect(h.flushRequests).toHaveLength(requestsBefore);
  });

  it("marks dirty when an expired pending approval is pruned", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
    const h = sessionHost("shadow");
    await mint(h.instance);
    expect(h.kvState()?.seq).toBe(1);
    vi.setSystemTime(1_000_000 + APPROVAL_TTL_MS + 5);
    const listing = await call(h.instance, "GET", "/api/approvals");
    expect(((await listing.json()) as { approvals: unknown[] }).approvals).toEqual([]);
    expect(approvals(h.instance)).toHaveLength(0);
    expect(h.kvState()?.seq).toBe(2);
    await h.settled();
    expect(h.flushRequests.at(-1)!.body.rows).toEqual([]);
  });

  it("marks dirty when a session teardown rejects its pending approvals", async () => {
    const h = sessionHost("shadow");
    await mint(h.instance);
    await h.settled();
    const before = h.kvState()!.seq;
    const response = await call(h.instance, "POST", "/internal/session-teardown?force=true");
    expect(response.status).toBe(200);
    expect(approvals(h.instance)[0]).toMatchObject({ status: "rejected", decidedBy: "system:session-deleted" });
    expect(h.kvState()!.seq).toBeGreaterThan(before);
    await h.settled();
    const rows = h.flushRequests.at(-1)!.body.rows as { status: string }[];
    expect(rows).toEqual([expect.objectContaining({ status: "rejected" })]);
  });

  it("does nothing when approvals did not change", async () => {
    const h = sessionHost("shadow");
    await mint(h.instance);
    await h.settled();
    const seq = h.kvState()!.seq;
    const requests = h.flushRequests.length;
    const calls = h.schedule.mock.calls.length;
    h.instance.setState({ ...h.instance.state, sessionDeletedAt: undefined });
    h.instance.setState({ ...h.instance.state, runs: [] });
    await h.settled();
    expect(h.kvState()!.seq).toBe(seq);
    expect(h.flushRequests).toHaveLength(requests);
    expect(h.schedule.mock.calls).toHaveLength(calls);
  });

  it("does not mark an empty session on its first unrelated write", async () => {
    const h = sessionHost("shadow");
    h.instance.setState({ ...h.instance.state, runs: [] });
    await h.settled();
    expect(h.kvState()).toBeUndefined();
    expect(h.flushRequests).toHaveLength(0);
  });

  it.each([undefined, "off", "garbage"])("is fully inert when the flag is %s", async (value) => {
    const h = sessionHost(value);
    await mint(h.instance);
    const [record] = approvals(h.instance);
    await decide(h.instance, record!.approvalId, false);
    await call(h.instance, "POST", "/internal/session-teardown?force=true");
    await h.settled();
    expect(h.storage.kvMap.size).toBe(0);
    expect(h.schedule).not.toHaveBeenCalled();
    expect(h.flushRequests).toHaveLength(0);
    expect(mocks.getAgentByName).not.toHaveBeenCalled();
  });

  it("treats on exactly like shadow", async () => {
    const h = sessionHost("on");
    await mint(h.instance);
    await h.settled();
    expect(h.kvState()).toMatchObject({ seq: 1, flushedSeq: 1 });
  });

  it("ignores non-session DOs (user, default, chat lanes)", async () => {
    for (const name of [OWNER, "default", "slack:T1:C1:1.2", `web:${SESSION}`]) {
      const h = sessionHost("shadow", name);
      await mint(h.instance);
      await h.settled();
      expect(h.storage.kvMap.size).toBe(0);
      expect(h.flushRequests).toHaveLength(0);
    }
  });

  it("keeps the dirty mark and arms a retry when the owner is unreachable, then flushes on the alarm", async () => {
    const h = sessionHost("shadow");
    h.ownerFetch.mockRejectedValueOnce(new Error("owner down"));
    await mint(h.instance);
    await h.settled();
    expect(h.kvState()).toMatchObject({ seq: 1, flushedSeq: 0 });
    expect(h.kvState()!.dirtyAt).toEqual(expect.any(Number));
    await h.instance.flushApprovalIndex();
    expect(h.kvState()).toMatchObject({ seq: 1, flushedSeq: 1, dirtyAt: null });
  });

  it("retries on 5xx but treats a 4xx rejection as terminal for that seq", async () => {
    const h = sessionHost("shadow");
    h.ownerFetch.mockImplementationOnce(async () => new Response("{}", { status: 503 }));
    await mint(h.instance);
    await h.settled();
    expect(h.kvState()?.flushedSeq).toBe(0);
    h.ownerFetch.mockImplementationOnce(async () => Response.json({ error: "Session not found." }, { status: 404 }));
    await h.instance.flushApprovalIndex();
    expect(h.kvState()).toMatchObject({ flushedSeq: 1 });
    const requests = h.ownerFetch.mock.calls.length;
    await h.instance.flushApprovalIndex();
    expect(h.ownerFetch.mock.calls).toHaveLength(requests);
  });

  it("re-flushes a durable dirty mark after a restart", async () => {
    const h = sessionHost("shadow");
    h.ownerFetch.mockRejectedValue(new Error("owner down"));
    await mint(h.instance);
    await h.settled();
    expect(h.kvState()?.flushedSeq).toBe(0);
    const revived = sessionHost("shadow");
    revived.storage.kvMap.set(APPROVAL_INDEX_STATE_KEY, h.kvState());
    (revived.instance as unknown as { state: OrchestratorState }).state = h.instance.state;
    (revived.instance as unknown as { resumeApprovalIndexFlush(): void }).resumeApprovalIndexFlush();
    await revived.settled();
    expect(revived.schedule).toHaveBeenCalledOnce();
    expect(revived.flushRequests).toHaveLength(1);
    expect(revived.flushRequests[0]!.body.seq).toBe(1);
  });

  it("coalesces concurrent changes into a monotonic seq with a single in-flight flush", async () => {
    const h = sessionHost("shadow");
    let release: (() => void) | undefined;
    h.ownerFetch.mockImplementationOnce(async (request: Request) => {
      h.flushRequests.push({ url: request.url, body: (await request.json()) as Record<string, unknown> });
      await new Promise<void>((resolve) => (release = resolve));
      return Response.json({ result: "applied" });
    });
    await mint(h.instance, "email_send");
    await mint(h.instance, "email_delete");
    expect(h.kvState()?.seq).toBe(2);
    expect(h.ownerFetch).toHaveBeenCalledTimes(1);
    release?.();
    await h.settled();
    expect(h.kvState()).toMatchObject({ seq: 2, flushedSeq: 2 });
    expect(h.flushRequests.map((r) => r.body.seq)).toEqual([1, 2]);
  });

  it("logs failures without the user-bearing Durable Object name", async () => {
    const lines: string[] = [];
    for (const method of ["log", "warn", "info", "error"] as const)
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void lines.push(String(args[0])));
    const h = sessionHost("shadow");
    h.ownerFetch.mockImplementationOnce(async () => new Response("{}", { status: 503 }));
    await mint(h.instance);
    await h.settled();
    h.ownerFetch.mockImplementationOnce(async () => Response.json({}, { status: 404 }));
    await h.instance.flushApprovalIndex();
    const indexLines = lines.filter((line) => line.includes("approval_index_"));
    expect(indexLines.length).toBeGreaterThanOrEqual(2);
    for (const line of indexLines) {
      expect(line).not.toContain(OWNER);
      expect(line).not.toContain(SESSION);
    }
    vi.restoreAllMocks();
  });

  it("logs a fixed code and the error class name, never the error message text", async () => {
    const lines: string[] = [];
    for (const method of ["log", "warn", "info", "error"] as const)
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void lines.push(String(args[0])));
    const h = sessionHost("shadow");
    const secretText = "owner unreachable for alice@example.test token=sk-SHOULD-NOT-APPEAR";
    h.ownerFetch.mockRejectedValueOnce(new TypeError(secretText));
    await mint(h.instance);
    await h.settled();
    const failure = lines.find((line) => line.includes("approval_index_flush_failed"));
    expect(failure).toBeDefined();
    expect(JSON.parse(failure as string)).toMatchObject({ reason: "transport", code: "flush_transport", errorName: "TypeError" });
    for (const line of lines.filter((l) => l.includes("approval_index_"))) {
      expect(line).not.toContain("SHOULD-NOT-APPEAR");
      expect(line).not.toContain("owner unreachable");
      expect(line).not.toMatch(/"error":/);
    }
    vi.restoreAllMocks();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrchestratorState } from "../src/agents/orchestrator.js";
import type { ApprovalIndexRow } from "../src/approval-index.js";
import { APPROVAL_INDEX_RECONCILE_INTERVAL_MS } from "../src/approval-index.js";
import { APPROVAL_TTL_MS } from "../src/pending-approvals.js";
import { buildSessionAgentName, WEB_SESSION_TTL_MS, type WebSessionRecord } from "../src/web-sessions.js";
import { closeSqliteStorages, sqliteStorage } from "./approval-index-host.js";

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
vi.mock("agents/routing", () => ({ getAgentByName: vi.fn() }));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));
vi.mock("@cloudflare/sandbox", () => ({ getSandbox: () => ({ destroy: async () => {} }) }));

import { WorkOrchestrator } from "../src/agents/orchestrator.js";

const OWNER = "alice@example.test";
const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
const FOREIGN = "44444444-4444-4444-8444-444444444444";
const UNLISTED = "55555555-5555-4555-8555-555555555555";

function record(userId: string, id: string, over: Partial<WebSessionRecord> = {}): WebSessionRecord {
  return { id, userId, name: `Session ${id.slice(0, 4)}`, agentName: buildSessionAgentName(userId, id), createdAt: Date.now(), updatedAt: Date.now(), ...over };
}

const row = (id: string, over: Partial<ApprovalIndexRow> = {}): ApprovalIndexRow => ({
  approvalId: id, status: "pending", createdAt: 1000, decidedAt: null, expiresAt: 1000 + APPROVAL_TTL_MS, ...over,
});

function ownerHost(flagValue: string | null = "shadow", sessions: WebSessionRecord[] = [record(OWNER, S1), record(OWNER, S2)], name = OWNER) {
  const storage = sqliteStorage();
  const instance = Object.assign(Object.create(WorkOrchestrator.prototype) as WorkOrchestrator, {
    env: { ...(flagValue === null ? {} : { SHIBA_APPROVAL_INDEX: flagValue }) },
    name,
    state: { runs: [], webSessions: sessions } as OrchestratorState,
    ctx: { waitUntil: () => undefined, storage },
  });
  const call = (method: string, path: string, body?: unknown) =>
    instance.onRequest(new Request(`https://internal${path}`, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  const flush = (sessionId: string, seq: number, rows: ApprovalIndexRow[], extra: Record<string, unknown> = {}) =>
    call("POST", "/internal/approval-index", { sessionId, seq, rows, ...extra });
  const read = async (reconcile = false) =>
    (await (await call("GET", `/internal/approval-index${reconcile ? "?reconcile=1" : ""}`)).json()) as {
      candidates: string[]; sessions: number; rows: number;
      reconcile?: { sessionIds: string[]; rows: (ApprovalIndexRow & { sessionId: string })[]; seqs: Record<string, number> };
    };
  return { instance, storage, call, flush, read };
}

beforeEach(() => vi.useRealTimers());
afterEach(() => {
  vi.useRealTimers();
  closeSqliteStorages();
});

describe("owner flush route", () => {
  it("stores light rows for a registered session and reports candidates", async () => {
    const h = ownerHost();
    const response = await h.flush(S1, 1, [row("a"), row("b", { status: "approved", decidedAt: 9 })]);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ result: "applied" });
    const read = await h.read(true);
    expect(read).toMatchObject({ candidates: [S1], sessions: 2, rows: 2 });
    expect(read.reconcile?.rows.map((r) => r.approvalId).sort()).toEqual(["a", "b"]);
    expect(Object.keys(read.reconcile!.rows[0]!).sort()).toEqual(["approvalId", "createdAt", "decidedAt", "expiresAt", "sessionId", "status"]);
  });

  it("logs flush lag and counts without the owner name", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void lines.push(String(args[0])));
    const h = ownerHost();
    await h.flush(S1, 1, [row("a")], { dirtyAt: Date.now() - 250 });
    const entry = JSON.parse(lines.find((l) => l.includes("approval_index_flush"))!) as Record<string, unknown>;
    expect(entry).toMatchObject({ result: "applied", rows: 1, threadId: "approval-index" });
    expect(entry.lagMs as number).toBeGreaterThanOrEqual(250);
    expect(JSON.stringify(entry)).not.toContain(OWNER);
    vi.restoreAllMocks();
  });

  it("keeps the newer flush when an older one arrives late, and ignores duplicates", async () => {
    const h = ownerHost();
    expect((await h.flush(S1, 3, [row("new")])).status).toBe(200);
    expect(await (await h.flush(S1, 2, [row("old")])).json()).toEqual({ result: "stale" });
    expect(await (await h.flush(S1, 3, [row("dup")])).json()).toEqual({ result: "stale" });
    expect((await h.read(true)).reconcile?.rows.map((r) => r.approvalId)).toEqual(["new"]);
    expect(await (await h.flush(S1, 4, [])).json()).toEqual({ result: "applied" });
    expect((await h.read()).rows).toBe(0);
  });

  it("rejects an unregistered session", async () => {
    const h = ownerHost();
    const response = await h.flush(UNLISTED, 1, [row("x")]);
    expect(response.status).toBe(404);
    expect((await h.read()).rows).toBe(0);
  });

  it("rejects a registry entry that belongs to another owner (forged record)", async () => {
    const h = ownerHost("shadow", [record(OWNER, S1), record("bob@example.test", FOREIGN)]);
    expect((await h.flush(FOREIGN, 1, [row("x")])).status).toBe(404);
    expect((await h.read()).rows).toBe(0);
  });

  it("rejects a tombstoned session and the synthetic default session", async () => {
    const h = ownerHost("shadow", [record(OWNER, S1, { deletingAt: Date.now() })]);
    expect((await h.flush(S1, 1, [row("x")])).status).toBe(404);
    expect((await h.flush("default", 1, [row("x")])).status).toBe(400);
  });

  it("never takes the owner from request input", async () => {
    const h = ownerHost();
    await h.flush(S1, 1, [row("a")], { owner: "bob@example.test", userId: "bob@example.test", ownerId: "bob@example.test" });
    expect((await h.read(true)).reconcile?.rows).toHaveLength(1);
    const other = ownerHost("shadow", [record("bob@example.test", S1)], "bob@example.test");
    expect((await other.read()).rows).toBe(0);
  });

  it("is refused on session DOs, shared and chat-lane DOs, and when the flag is off", async () => {
    const asSession = ownerHost("shadow", [record(OWNER, S1)], `web:${OWNER}:${S1}`);
    expect((await asSession.flush(S1, 1, [])).status).toBe(404);
    for (const name of ["default", "slack:T1:C1"]) expect((await ownerHost("shadow", [], name).flush(S1, 1, [])).status).toBe(404);
    for (const value of [null, "off"]) {
      const off = ownerHost(value);
      expect((await off.flush(S1, 1, [row("a")])).status).toBe(404);
      expect((await off.call("GET", "/internal/approval-index")).status).toBe(404);
      expect(off.storage.kvMap.size).toBe(0);
    }
  });

  it("rejects malformed payloads", async () => {
    const h = ownerHost();
    expect((await h.call("POST", "/internal/approval-index", { sessionId: S1, seq: "1", rows: [] })).status).toBe(400);
    expect((await h.call("POST", "/internal/approval-index", { sessionId: S1, seq: 1, rows: [{ approvalId: "a" }] })).status).toBe(400);
    expect((await h.call("POST", "/internal/approval-index", "nope")).status).toBe(400);
    expect((await h.call("DELETE", "/internal/approval-index")).status).toBe(405);
  });
});

describe("index cleanup when sessions leave the registry", () => {
  it("removes rows when a session is deleted", async () => {
    const h = ownerHost();
    await h.flush(S1, 1, [row("a")]);
    await h.flush(S2, 1, [row("b")]);
    expect((await h.call("DELETE", `/internal/web-sessions/${S1}`)).status).toBe(200);
    const read = await h.read(true);
    expect(read.reconcile?.rows.map((r) => r.approvalId)).toEqual(["b"]);
    expect((await h.flush(S1, 9, [row("late")])).status).toBe(404);
  });

  it("removes rows when a session is tombstoned for teardown and does not resurrect them on rollback", async () => {
    const h = ownerHost();
    await h.flush(S1, 1, [row("a")]);
    await h.call("POST", `/internal/web-sessions/${S1}/deleting`, { deleting: true });
    expect((await h.read()).rows).toBe(0);
    await h.call("POST", `/internal/web-sessions/${S1}/deleting`, { deleting: false });
    expect((await h.read()).rows).toBe(0);
    expect((await h.flush(S1, 2, [row("a")])).status).toBe(200);
    expect((await h.read()).rows).toBe(1);
  });

  it("removes rows for sessions the registry prunes as expired", async () => {
    const stale = record(OWNER, S1, { updatedAt: Date.now() - WEB_SESSION_TTL_MS - 1000 });
    const h = ownerHost("shadow", [record(OWNER, S2), stale]);
    h.storage.sql.exec("CREATE TABLE IF NOT EXISTS shiba_approval_index (session_id TEXT NOT NULL, approval_id TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, decided_at INTEGER, expires_at INTEGER NOT NULL, PRIMARY KEY (session_id, approval_id))");
    h.storage.sql.exec("INSERT INTO shiba_approval_index VALUES (?, 'ghost', 'pending', 1, NULL, 2)", S1);
    h.storage.sql.exec("CREATE TABLE IF NOT EXISTS shiba_approval_index_sessions (session_id TEXT PRIMARY KEY, seq INTEGER NOT NULL, flushed_at INTEGER NOT NULL)");
    h.storage.sql.exec("INSERT INTO shiba_approval_index_sessions VALUES (?, 1, 1)", S1);
    await h.call("GET", "/internal/web-sessions");
    expect(h.instance.state.webSessions?.map((s) => s.id)).toEqual([S2]);
    expect(h.storage.sql.exec("SELECT * FROM shiba_approval_index").toArray?.() ?? [...h.storage.sql.exec("SELECT * FROM shiba_approval_index")]).toEqual([]);
  });

  it("leaves the index untouched when the flag is off", async () => {
    const h = ownerHost(null);
    await h.call("DELETE", `/internal/web-sessions/${S1}`);
    expect(h.storage.kvMap.size).toBe(0);
    expect([...h.storage.sql.exec("SELECT name FROM sqlite_master WHERE name LIKE 'shiba_approval_index%'")]).toEqual([]);
  });
});

describe("reconcile claim and repair route", () => {
  it("hands out the full snapshot at most once per interval", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(10_000_000);
    const h = ownerHost();
    expect((await h.read(true)).reconcile).toBeDefined();
    expect((await h.read(true)).reconcile).toBeUndefined();
    vi.setSystemTime(10_000_000 + APPROVAL_INDEX_RECONCILE_INTERVAL_MS + 1);
    expect((await h.read(true)).reconcile?.sessionIds).toEqual([S1, S2].sort());
  });

  it("repairs a session with compare-and-set and skips when a flush landed first", async () => {
    const h = ownerHost();
    const repair = async (expectedSeq: number | null, rows: ApprovalIndexRow[]) =>
      (await (await h.call("POST", "/internal/approval-index/repair", { sessionId: S1, expectedSeq, rows })).json()) as { result: string };
    expect(await repair(null, [row("a")])).toEqual({ result: "repaired" });
    await h.flush(S1, 5, [row("fresh")]);
    expect(await repair(null, [row("stale-truth")])).toEqual({ result: "skipped" });
    expect((await h.read(true)).reconcile?.rows.map((r) => r.approvalId)).toEqual(["fresh"]);
    expect((await h.call("POST", "/internal/approval-index/repair", { sessionId: UNLISTED, expectedSeq: null, rows: [] })).status).toBe(404);
  });
});

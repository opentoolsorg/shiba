import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrchestratorState } from "../src/agents/orchestrator.js";
import type { ApprovalIndexRow } from "../src/approval-index.js";
import { APPROVAL_TTL_MS, type PendingApproval } from "../src/pending-approvals.js";
import { buildSessionAgentName, type WebSessionRecord } from "../src/web-sessions.js";
import { closeSqliteStorages, sqliteStorage } from "./approval-index-host.js";

const world = vi.hoisted(() => ({
  stubs: new Map<string, { fetch: (request: Request) => Promise<Response> }>(),
  requests: [] as { name: string; path: string }[],
  team: false,
}));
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
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));
vi.mock("@cloudflare/sandbox", () => ({ getSandbox: () => ({ destroy: async () => {} }) }));
vi.mock("agents/routing", () => ({
  getAgentByName: async (_namespace: unknown, name: string) => ({
    fetch: async (input: string | Request) => {
      const request = typeof input === "string" ? new Request(input) : input;
      world.requests.push({ name, path: `${new URL(request.url).pathname}${new URL(request.url).search}` });
      const stub = world.stubs.get(name);
      return stub ? stub.fetch(request) : Response.json({ approvals: [], decided: [] });
    },
  }),
}));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/request-auth.js")>()),
  isAuthorizedRequest: async () => true,
  resolveUserId: async () => "alice@example.test",
}));
vi.mock("../src/org-request-auth.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/org-request-auth.js")>()),
  resolveOrgForApiRequest: async () => ({ orgId: world.team ? "org_team" : "self-hosted", principal: null }),
}));
vi.mock("../src/slack-routes.js", () => ({ ORCHESTRATOR_NAME: "default" }));

import { WorkOrchestrator } from "../src/agents/orchestrator.js";
import { handleApprovals } from "../src/approvals-routes.js";
import type { Env } from "../src/env.js";

const OWNER = "alice@example.test";
const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
const S3 = "33333333-3333-4333-8333-333333333333";
const SECRET_TASK = "SECRET-TASK-TEXT rotate the prod keys";
const SECRET_REPO = "https://github.com/secret-org/secret-repo";
const SECRET_PAYLOAD = "SECRET-PAYLOAD-VALUE";
const SECRET_DECIDER = "decider@secret.example";

function approval(id: string, over: Partial<PendingApproval> = {}): PendingApproval {
  return {
    threadKey: "default", approvalId: id, repoUrl: SECRET_REPO, task: SECRET_TASK, status: "pending", createdAt: 1000 + id.length,
    payload: { note: SECRET_PAYLOAD } as never, ...over,
  };
}
const decidedApproval = (id: string, at: number) => approval(id, { status: "approved", decidedAt: at, decidedBy: SECRET_DECIDER });

interface Listing { approvals: PendingApproval[]; decided: PendingApproval[] }

function record(id: string): WebSessionRecord {
  const now = Date.now();
  return { id, userId: OWNER, name: "S", agentName: buildSessionAgentName(OWNER, id), createdAt: now, updatedAt: now };
}

function setup(listings: Record<string, Listing>, flagValue: string | null) {
  world.stubs.clear();
  world.requests.length = 0;
  world.team = false;
  const storage = sqliteStorage();
  const sessions = [S1, S2, S3].map(record);
  const owner = Object.assign(Object.create(WorkOrchestrator.prototype) as WorkOrchestrator, {
    env: flagValue === null ? {} : { SHIBA_APPROVAL_INDEX: flagValue },
    name: OWNER,
    state: { runs: [], webSessions: sessions } as OrchestratorState,
    ctx: { waitUntil: () => undefined, storage },
  });
  const listing = (name: string) => listings[name] ?? { approvals: [], decided: [] };
  world.stubs.set(OWNER, {
    fetch: async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/approvals") return Response.json(listing(OWNER));
      return owner.onRequest(request);
    },
  });
  for (const id of [S1, S2, S3]) {
    const name = buildSessionAgentName(OWNER, id);
    world.stubs.set(name, { fetch: async () => Response.json(listing(name)) });
  }
  world.stubs.set("default", { fetch: async () => Response.json(listing("default")) });
  const env = {
    WorkOrchestrator: {},
    ...(flagValue === null ? {} : { SHIBA_APPROVAL_INDEX: flagValue }),
    Automations: { idFromName: () => "default", get: () => ({ fetch: async () => Response.json({ automations: [] }) }) },
  } as unknown as Env;
  const flush = async (sessionId: string, seq: number, rows: ApprovalIndexRow[]) =>
    owner.onRequest(new Request("https://internal/internal/approval-index", { method: "POST", body: JSON.stringify({ sessionId, seq, rows }) }));
  const syncFromListing = async (sessionId: string, seq = 1) => {
    const name = buildSessionAgentName(OWNER, sessionId);
    const l = listing(name);
    const rows = [...l.approvals, ...l.decided].map((a): ApprovalIndexRow => ({
      approvalId: a.approvalId, status: a.status, createdAt: a.createdAt, decidedAt: a.decidedAt ?? null, expiresAt: a.createdAt + APPROVAL_TTL_MS,
    }));
    await flush(sessionId, seq, rows);
  };
  return { env, owner, flush, syncFromListing };
}

const sname = (id: string) => buildSessionAgentName(OWNER, id);

function captureLogs() {
  const lines: string[] = [];
  const grab = (...args: unknown[]) => void lines.push(String(args[0]));
  vi.spyOn(console, "log").mockImplementation(grab);
  vi.spyOn(console, "warn").mockImplementation(grab);
  vi.spyOn(console, "error").mockImplementation(grab);
  vi.spyOn(console, "info").mockImplementation(grab);
  vi.spyOn(console, "debug").mockImplementation(grab);
  const records = () =>
    lines.flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>];
      } catch {
        return [];
      }
    });
  return { lines, records, byMsg: (msg: string) => records().filter((r) => r.msg === msg) };
}

const get = (env: Env, ctx?: { waitUntil(p: Promise<unknown>): void }) =>
  handleApprovals(new Request("https://shiba.test/api/approvals"), env, ctx);

async function settle(pending: Promise<unknown>[]) {
  for (let i = 0; i < 5; i += 1) await Promise.all(pending.splice(0));
}

beforeEach(() => vi.restoreAllMocks());
afterEach(() => {
  vi.restoreAllMocks();
  closeSqliteStorages();
});

const LISTINGS = (): Record<string, Listing> => ({
  [sname(S1)]: { approvals: [approval("p1")], decided: [decidedApproval("d1", 5000)] },
  [sname(S2)]: { approvals: [approval("p2"), approval("p3")], decided: [] },
  [sname(S3)]: { approvals: [], decided: [] },
  default: { approvals: [approval("shared-1")], decided: [decidedApproval("shared-d", 6000)] },
});

describe("shadow mode", () => {
  it("serves a byte-identical response with the flag off, shadow and on, and off does no index work", async () => {
    const bodies: string[] = [];
    for (const flagValue of [null, "off", "shadow", "on"]) {
      const { env } = setup(LISTINGS(), flagValue);
      const pending: Promise<unknown>[] = [];
      const response = await get(env, { waitUntil: (p) => void pending.push(p) });
      expect(response?.status).toBe(200);
      bodies.push(await response!.text());
      await settle(pending);
      const indexCalls = world.requests.filter((r) => r.path.startsWith("/internal/approval-index"));
      if (flagValue === null || flagValue === "off") {
        expect(indexCalls).toEqual([]);
        expect(pending).toHaveLength(0);
      } else {
        expect(indexCalls.length).toBeGreaterThan(0);
      }
    }
    expect(new Set(bodies).size).toBe(1);
    const parsed = JSON.parse(bodies[0]!) as { approvals: { approvalId: string }[]; decided: { approvalId: string }[] };
    expect(parsed.approvals.map((a) => a.approvalId)).toEqual(["p1", "p2", "p3", "shared-1"].sort((a, b) => {
      const all = [...LISTINGS()[sname(S1)]!.approvals, ...LISTINGS()[sname(S2)]!.approvals, ...LISTINGS().default!.approvals];
      return all.find((x) => x.approvalId === a)!.createdAt - all.find((x) => x.approvalId === b)!.createdAt;
    }));
    expect(parsed.decided.map((a) => a.approvalId)).toEqual(["shared-d", "d1"]);
  });

  it("logs agreement with counts, probe counts and latency from an in-sync index, and no payload fields", async () => {
    const logs = captureLogs();
    const { env, syncFromListing } = setup(LISTINGS(), "shadow");
    for (const id of [S1, S2, S3]) await syncFromListing(id);
    const pending: Promise<unknown>[] = [];
    await get(env, { waitUntil: (p) => void pending.push(p) });
    await settle(pending);
    const [line] = logs.byMsg("approval_index_shadow");
    expect(line).toMatchObject({
      mode: "shadow", agree: true,
      legacyPending: 4, legacyDecided: 2, indexPending: 4, indexDecided: 2,
      pendingMissing: [], pendingExtra: [], decidedMissing: [], decidedExtra: [],
      legacyProbes: 1 + 5, indexProbes: 1 + 2 + 2, candidates: 2, indexedSessions: 3, indexedRows: 4,
    });
    expect(typeof line!.legacyMs).toBe("number");
    expect(typeof line!.indexMs).toBe("number");
    expect(line!.level).toBe("info");
    const raw = logs.lines.join("\n");
    for (const forbidden of [SECRET_TASK, SECRET_REPO, SECRET_PAYLOAD, SECRET_DECIDER, OWNER, "alice", "payload", "repoUrl", "task\""]) expect(raw).not.toContain(forbidden);
    expect(String(line!.owner)).toMatch(/^[0-9a-f]{12}$/);
  });

  it("reports missing ids when the index has not seen a session, with ids only", async () => {
    const logs = captureLogs();
    const { env, syncFromListing } = setup(LISTINGS(), "shadow");
    await syncFromListing(S1);
    const pending: Promise<unknown>[] = [];
    await get(env, { waitUntil: (p) => void pending.push(p) });
    await settle(pending);
    const [line] = logs.byMsg("approval_index_shadow");
    expect(line).toMatchObject({ agree: false, level: "warn", pendingMissing: ["p2", "p3"], pendingExtra: [], indexPending: 2, legacyPending: 4 });
    const raw = logs.lines.join("\n");
    for (const forbidden of [SECRET_TASK, SECRET_REPO, SECRET_PAYLOAD, SECRET_DECIDER, OWNER]) expect(raw).not.toContain(forbidden);
  });

  it("reports extra ids when only the index path saw an approval", async () => {
    const logs = captureLogs();
    const listings = LISTINGS();
    const { env, syncFromListing } = setup(listings, "shadow");
    for (const id of [S1, S2, S3]) await syncFromListing(id);
    let calls = 0;
    world.stubs.set(sname(S2), {
      fetch: async () => (++calls === 1 ? new Response("boom", { status: 500 }) : Response.json(listings[sname(S2)])),
    });
    const pending: Promise<unknown>[] = [];
    await get(env, { waitUntil: (p) => void pending.push(p) });
    await settle(pending);
    expect(logs.byMsg("approval_index_shadow")[0]).toMatchObject({ agree: false, pendingExtra: ["p2", "p3"], pendingMissing: [] });
  });

  it("never lets a shadow failure change or fail the response", async () => {
    const logs = captureLogs();
    const control = setup(LISTINGS(), null);
    const expected = await (await get(control.env))!.text();
    const { env } = setup(LISTINGS(), "shadow");
    world.stubs.set(OWNER, {
      fetch: async (request) => {
        const path = new URL(request.url).pathname;
        if (path === "/api/approvals") return Response.json(LISTINGS()[sname(S1)]);
        if (path === "/internal/web-sessions") return Response.json({ sessions: [record(S1)] });
        throw new Error("owner index exploded");
      },
    });
    const pending: Promise<unknown>[] = [];
    const response = await get(env, { waitUntil: (p) => void pending.push(p) });
    expect(response?.status).toBe(200);
    await expect(settle(pending)).resolves.toBeUndefined();
    expect(logs.byMsg("approval_index_shadow_failed")).toHaveLength(1);
    expect(expected).toContain("approvals");
    world.stubs.set(OWNER, { fetch: async (request) => (new URL(request.url).pathname === "/internal/approval-index" ? new Response("no", { status: 503 }) : Response.json({ approvals: [], decided: [], sessions: [] })) });
    await get(env, { waitUntil: (p) => void pending.push(p) });
    await settle(pending);
    expect(logs.byMsg("approval_index_shadow_skipped")[0]).toMatchObject({ reason: "owner_read_failed", status: 503 });
  });

  it("works without an execution context and still never throws", async () => {
    const logs = captureLogs();
    const { env, syncFromListing } = setup(LISTINGS(), "shadow");
    for (const id of [S1, S2, S3]) await syncFromListing(id);
    const response = await get(env);
    expect(response?.status).toBe(200);
    await vi.waitFor(() => expect(logs.byMsg("approval_index_shadow")).toHaveLength(1));
  });

  it("does not run for team scope, which keeps its single probe", async () => {
    const logs = captureLogs();
    const { env } = setup(LISTINGS(), "shadow");
    world.team = true;
    (env as unknown as Record<string, string>).SHIBA_SCOPED_DO = "1";
    const pending: Promise<unknown>[] = [];
    const response = await get(env, { waitUntil: (p) => void pending.push(p) });
    expect(response?.status).toBe(200);
    await settle(pending);
    expect(pending).toHaveLength(0);
    expect(world.requests.filter((r) => r.path.startsWith("/internal/approval-index"))).toEqual([]);
    expect(world.requests).toHaveLength(1);
    expect(logs.byMsg("approval_index_shadow")).toEqual([]);
  });

  it("never serves the listing from the index: a hidden or fabricated index row does not change the response", async () => {
    const baseline = await (await get(setup(LISTINGS(), null).env))!.text();
    const { env, flush } = setup(LISTINGS(), "on");
    await flush(S1, 1, [{ approvalId: "ghost", status: "pending", createdAt: 1, decidedAt: null, expiresAt: 2 }]);
    const pending: Promise<unknown>[] = [];
    const served = await (await get(env, { waitUntil: (p) => void pending.push(p) }))!.text();
    await settle(pending);
    expect(served).toBe(baseline);
    expect(served).not.toContain("ghost");
  });
});

describe("reconcile", () => {
  it("repairs a stale index from a full scan, logs approval_index_mismatch with ids only, then throttles", async () => {
    const logs = captureLogs();
    const listings = LISTINGS();
    const { env, owner } = setup(listings, "shadow");
    const readRows = async () => {
      const rows = (owner as unknown as { approvalIndexStore(): { rows(valid: Set<string>): { sessionId: string; approvalId: string }[] } })
        .approvalIndexStore().rows(new Set([S1, S2, S3]));
      return rows.map((r) => `${r.sessionId.slice(0, 1)}:${r.approvalId}`).sort();
    };
    const pending: Promise<unknown>[] = [];
    await get(env, { waitUntil: (p) => void pending.push(p) });
    await settle(pending);
    const [mismatch] = logs.byMsg("approval_index_mismatch");
    expect(mismatch).toMatchObject({
      level: "warn", sessions: 3, mismatchedSessions: 2, repaired: 2, skipped: 0,
      missingCount: 4, extraCount: 0, changedCount: 0, probes: 4,
      missing: ["d1", "p1", "p2", "p3"], extra: [], changed: [],
    });
    expect(await readRows()).toEqual(["1:d1", "1:p1", "2:p2", "2:p3"]);
    const raw = logs.lines.join("\n");
    for (const forbidden of [SECRET_TASK, SECRET_REPO, SECRET_PAYLOAD, SECRET_DECIDER, OWNER]) expect(raw).not.toContain(forbidden);

    await get(env, { waitUntil: (p) => void pending.push(p) });
    await settle(pending);
    expect(logs.byMsg("approval_index_mismatch")).toHaveLength(1);
    expect(logs.byMsg("approval_index_shadow").at(-1)).toMatchObject({ agree: true, candidates: 2 });
  });

  it("repairs extra and changed rows and logs a clean reconcile when nothing differs", async () => {
    const logs = captureLogs();
    const listings = LISTINGS();
    const { env, flush, syncFromListing } = setup(listings, "shadow");
    await syncFromListing(S1, 2);
    await flush(S2, 2, [
      { approvalId: "p2", status: "pending", createdAt: 1000 + 2, decidedAt: null, expiresAt: 1 },
      { approvalId: "phantom", status: "pending", createdAt: 1, decidedAt: null, expiresAt: 2 },
    ]);
    const pending: Promise<unknown>[] = [];
    await get(env, { waitUntil: (p) => void pending.push(p) });
    await settle(pending);
    expect(logs.byMsg("approval_index_mismatch")[0]).toMatchObject({
      mismatchedSessions: 1, repaired: 1, extra: ["phantom"], missing: ["p3"], changed: ["p2"],
    });
    const clean = setup(LISTINGS(), "shadow");
    for (const id of [S1, S2, S3]) await clean.syncFromListing(id);
    const p2: Promise<unknown>[] = [];
    await get(clean.env, { waitUntil: (p) => void p2.push(p) });
    await settle(p2);
    expect(logs.byMsg("approval_index_reconcile")[0]).toMatchObject({ mismatchedSessions: 0, sessions: 3, repaired: 0 });
  });

  it("skips a repair when the session flushed after the scan began", async () => {
    const logs = captureLogs();
    const listings = LISTINGS();
    const { env, flush, owner } = setup(listings, "shadow");
    const real = world.stubs.get(sname(S1))!;
    let probes = 0;
    world.stubs.set(sname(S1), {
      fetch: async (request) => {
        const response = await real.fetch(request);
        // Call 1 is the legacy fan-out; call 2 is the reconcile scan, after the snapshot was taken.
        if (++probes === 2) await flush(S1, 7, [{ approvalId: "newer", status: "pending", createdAt: 5, decidedAt: null, expiresAt: 9 }]);
        return response;
      },
    });
    const pending: Promise<unknown>[] = [];
    await get(env, { waitUntil: (p) => void pending.push(p) });
    await settle(pending);
    const [mismatch] = logs.byMsg("approval_index_mismatch");
    expect(mismatch).toMatchObject({ skipped: 1, repaired: 1 });
    const stored = (owner as unknown as { approvalIndexStore(): { rows(valid: Set<string>): { sessionId: string; approvalId: string }[] } })
      .approvalIndexStore().rows(new Set([S1]));
    expect(stored.map((r) => r.approvalId)).toEqual(["newer"]);
  });
});

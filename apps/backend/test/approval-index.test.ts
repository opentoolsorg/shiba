import { afterEach, describe, expect, it } from "vitest";
import {
  APPROVAL_INDEX_RECONCILE_INTERVAL_MS,
  ApprovalIndexStore,
  approvalDigest,
  approvalIndexActive,
  approvalIndexMode,
  approvalIndexRows,
  diffIds,
  diffRows,
  parseFlushBody,
  parseRepairBody,
  selectCandidateSessionIds,
  type ApprovalIndexRow,
} from "../src/approval-index.js";
import { closeSqliteStorages, sqliteStorage } from "./approval-index-host.js";
import { APPROVAL_TTL_MS, DECIDED_APPROVALS_LIMIT, type PendingApproval } from "../src/pending-approvals.js";

const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";

function approval(id: string, over: Partial<PendingApproval> = {}): PendingApproval {
  return { threadKey: "t", approvalId: id, repoUrl: "https://github.com/o/r", task: "secret task", status: "pending", createdAt: 1000, ...over };
}

afterEach(closeSqliteStorages);

const row = (id: string, over: Partial<ApprovalIndexRow> = {}): ApprovalIndexRow => ({
  approvalId: id, status: "pending", createdAt: 1000, decidedAt: null, expiresAt: 1000 + APPROVAL_TTL_MS, ...over,
});

describe("approval index flag", () => {
  it("defaults to off and treats on exactly like shadow", () => {
    expect(approvalIndexMode({})).toBe("off");
    expect(approvalIndexMode({ SHIBA_APPROVAL_INDEX: "bogus" })).toBe("off");
    expect(approvalIndexMode({ SHIBA_APPROVAL_INDEX: "shadow" })).toBe("shadow");
    expect(approvalIndexMode({ SHIBA_APPROVAL_INDEX: "ON" })).toBe("on");
    expect(approvalIndexActive({ SHIBA_APPROVAL_INDEX: "off" })).toBe(false);
    expect(approvalIndexActive({ SHIBA_APPROVAL_INDEX: "shadow" })).toBe(true);
    expect(approvalIndexActive({ SHIBA_APPROVAL_INDEX: "on" })).toBe(true);
  });
});

describe("approval projection and digest", () => {
  it("projects light rows only: no task, repo or payload fields", () => {
    const rows = approvalIndexRows([approval("a", { payload: { secret: "x" } as never })]);
    expect(rows).toEqual([row("a")]);
    expect(JSON.stringify(rows)).not.toMatch(/secret|github|task/);
  });

  it("keeps every pending row and only the newest decided tail", () => {
    const decided = Array.from({ length: DECIDED_APPROVALS_LIMIT + 5 }, (_, i) =>
      approval(`d${i}`, { status: "approved", decidedAt: 5000 + i }),
    );
    const rows = approvalIndexRows([approval("p"), ...decided]);
    expect(rows.filter((r) => r.status === "pending")).toHaveLength(1);
    expect(rows.filter((r) => r.status !== "pending")).toHaveLength(DECIDED_APPROVALS_LIMIT);
    expect(rows.map((r) => r.approvalId)).not.toContain("d0");
  });

  it("changes on status, decidedAt and membership, and ignores unindexed fields", () => {
    const base = [approval("a")];
    const digest = approvalDigest(base);
    expect(approvalDigest([approval("a", { task: "other", execution: { status: "executed" } as never })])).toBe(digest);
    expect(approvalDigest([approval("a", { status: "approved", decidedAt: 9 })])).not.toBe(digest);
    expect(approvalDigest([approval("a", { status: "approved", decidedAt: 10 })])).not.toBe(
      approvalDigest([approval("a", { status: "approved", decidedAt: 9 })]),
    );
    expect(approvalDigest([...base, approval("b")])).not.toBe(digest);
    expect(approvalDigest([approval("b"), approval("a")])).toBe(approvalDigest([approval("a"), approval("b")]));
  });
});

describe("ApprovalIndexStore", () => {
  it("applies newer seq, rejects stale and duplicate seq", () => {
    const store = new ApprovalIndexStore(sqliteStorage());
    expect(store.apply(S1, 2, [row("a")], 1)).toBe("applied");
    expect(store.apply(S1, 1, [row("old")], 2)).toBe("stale");
    expect(store.apply(S1, 2, [row("dup")], 3)).toBe("stale");
    expect(store.rows(new Set([S1])).map((r) => r.approvalId)).toEqual(["a"]);
    expect(store.apply(S1, 3, [], 4)).toBe("applied");
    expect(store.rows(new Set([S1]))).toEqual([]);
    expect(store.seqOf(S1)).toBe(3);
  });

  it("repairs only while the observed seq is still current", () => {
    const store = new ApprovalIndexStore(sqliteStorage());
    expect(store.repair(S1, null, [row("a")], 1)).toBe("repaired");
    expect(store.seqOf(S1)).toBe(0);
    expect(store.apply(S1, 4, [row("b")], 2)).toBe("applied");
    expect(store.repair(S1, 0, [row("a")], 3)).toBe("skipped");
    expect(store.rows(new Set([S1])).map((r) => r.approvalId)).toEqual(["b"]);
    expect(store.repair(S1, 4, [row("c")], 4)).toBe("repaired");
    expect(store.seqOf(S1)).toBe(4);
    expect(store.apply(S1, 4, [row("late")], 5)).toBe("stale");
  });

  it("drops rows and seq for sessions outside the kept set and hides unlisted ones from reads", () => {
    const store = new ApprovalIndexStore(sqliteStorage());
    store.apply(S1, 1, [row("a")], 1);
    store.apply(S2, 1, [row("b")], 1);
    expect(store.rows(new Set([S1])).map((r) => r.approvalId)).toEqual(["a"]);
    expect(store.retainSessions(new Set([S1]))).toBe(1);
    expect(store.seqOf(S2)).toBeNull();
    expect(store.rows(new Set([S1, S2])).map((r) => r.approvalId)).toEqual(["a"]);
  });

  it("claims the reconcile clock at most once per interval", () => {
    const store = new ApprovalIndexStore(sqliteStorage());
    expect(store.claimReconcile(1000, APPROVAL_INDEX_RECONCILE_INTERVAL_MS)).toBe(true);
    expect(store.claimReconcile(1001, APPROVAL_INDEX_RECONCILE_INTERVAL_MS)).toBe(false);
    expect(store.claimReconcile(1000 + APPROVAL_INDEX_RECONCILE_INTERVAL_MS, APPROVAL_INDEX_RECONCILE_INTERVAL_MS)).toBe(true);
  });
});

describe("candidates and diffs", () => {
  it("selects sessions with pending rows, including expired-unswept, plus the newest decided tail", () => {
    const rows = [
      { sessionId: S1, status: "pending" as const, createdAt: 1, decidedAt: null },
      { sessionId: S2, status: "approved" as const, createdAt: 1, decidedAt: 10 },
    ];
    expect(selectCandidateSessionIds(rows)).toEqual([S1, S2]);
    const old = Array.from({ length: DECIDED_APPROVALS_LIMIT }, (_, i) => ({
      sessionId: S1, status: "rejected" as const, createdAt: 1, decidedAt: 100 + i,
    }));
    expect(selectCandidateSessionIds([...old, { sessionId: S2, status: "approved", createdAt: 1, decidedAt: 5 }])).toEqual([S1]);
  });

  it("reports missing and extra ids, capped", () => {
    expect(diffIds(["a", "b"], ["b", "c"])).toEqual({ missing: ["a"], extra: ["c"], truncated: false });
    const many = Array.from({ length: 80 }, (_, i) => `id${i}`);
    const diff = diffIds(many, []);
    expect(diff.missing).toHaveLength(50);
    expect(diff.truncated).toBe(true);
  });

  it("diffs rows into missing, extra and changed", () => {
    expect(
      diffRows([row("a"), row("b"), row("c")], [row("a"), row("c", { status: "approved", decidedAt: 5 }), row("d")]),
    ).toEqual({ missing: ["d"], extra: ["b"], changed: ["c"] });
  });
});

describe("payload validation", () => {
  it("accepts a well-formed flush and rejects malformed ones", () => {
    expect(parseFlushBody({ sessionId: S1, seq: 1, rows: [row("a")] })).toMatchObject({ sessionId: S1, seq: 1 });
    expect(parseFlushBody({ sessionId: "default", seq: 1, rows: [] })).toBeNull();
    expect(parseFlushBody({ sessionId: S1, seq: 0, rows: [] })).toBeNull();
    expect(parseFlushBody({ sessionId: S1, seq: 1, rows: [{ ...row("a"), status: "weird" }] })).toBeNull();
    expect(parseFlushBody({ sessionId: S1, seq: 1, rows: [row("a"), row("a")] })).toBeNull();
    expect(parseRepairBody({ sessionId: S1, expectedSeq: null, rows: [] })).toMatchObject({ expectedSeq: null });
    expect(parseRepairBody({ sessionId: S1, expectedSeq: -1, rows: [] })).toBeNull();
  });

  it("drops unknown row fields so a flush cannot smuggle content", () => {
    const parsed = parseFlushBody({ sessionId: S1, seq: 1, rows: [{ ...row("a"), task: "leak", repoUrl: "https://x" }] });
    expect(JSON.stringify(parsed)).not.toMatch(/leak|https/);
  });
});

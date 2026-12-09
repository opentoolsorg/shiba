import { flag } from "./config/flags.js";
import { log } from "./obs/log.js";
import {
  APPROVAL_TTL_MS,
  DECIDED_APPROVALS_LIMIT,
  decidedApprovals,
  type PendingApproval,
} from "./pending-approvals.js";
import { SESSION_UUID_REGEX } from "./web-sessions.js";

/**
 * Pending-approvals candidate index.
 *
 * Approval records stay authoritative on the session Durable Object that holds
 * them. The index is a derived, payload-free projection kept in the owner
 * Durable Object's SQLite so a reader can learn which sessions *may* hold
 * pending or recently decided approvals without probing every session. It never
 * grants, resolves, or carries approval content; a missing or stale row can hide
 * or surface a card in a shadow comparison, never start a sandbox.
 *
 * SHIBA_APPROVAL_INDEX is off | shadow | on. In this change "on" behaves exactly
 * like "shadow": the index is maintained and compared in logs, and
 * /api/approvals is always served from the full fan-out.
 */
export type ApprovalIndexMode = "off" | "shadow" | "on";

export function approvalIndexMode(env: unknown): ApprovalIndexMode {
  const raw = flag(env, "SHIBA_APPROVAL_INDEX")?.trim().toLowerCase();
  return raw === "shadow" || raw === "on" ? raw : "off";
}

/** True for shadow and for "on" (which is shadow until serving ships separately). */
export function approvalIndexActive(env: unknown): boolean {
  return approvalIndexMode(env) !== "off";
}

/**
 * Index log lines carry counts and approval ids only. The ambient log context
 * stamps Durable Object lines with the DO name (a user id for session and owner
 * DOs), so index lines override it with a fixed, non-identifying value.
 */
export const approvalIndexLog = {
  info: (msg: string, fields: Record<string, unknown> = {}) =>
    log.info(msg, { ...fields, threadId: "approval-index" }),
  warn: (msg: string, fields: Record<string, unknown> = {}) =>
    log.warn(msg, { ...fields, threadId: "approval-index" }),
};

/** Index failure fields: a fixed code and the error class name, never free-text error messages. */
export function approvalIndexErrorFields(code: string, error: unknown): { code: string; errorName: string } {
  return { code, errorName: error instanceof Error ? error.name : typeof error };
}

export const APPROVAL_INDEX_RECONCILE_INTERVAL_MS = 5 * 60 * 1000;
export const APPROVAL_INDEX_RETRY_SECONDS = 30;
const MAX_INDEX_ROWS_PER_SESSION = 200;
const MAX_REPORTED_IDS = 50;

export type ApprovalIndexStatus = PendingApproval["status"];

/** Light row: identity, status and timestamps only. No task text, payloads, repo URLs or users. */
export interface ApprovalIndexRow {
  approvalId: string;
  status: ApprovalIndexStatus;
  createdAt: number;
  decidedAt: number | null;
  expiresAt: number;
}

export interface IndexedApprovalRow extends ApprovalIndexRow {
  sessionId: string;
}

/** What a session indexes: every pending record and the newest decided tail its listing serves. */
export function approvalIndexRows(approvals: readonly PendingApproval[]): ApprovalIndexRow[] {
  const keep = [
    ...approvals.filter((approval) => approval.status === "pending"),
    ...decidedApprovals([...approvals]),
  ];
  const seen = new Set<string>();
  const rows: ApprovalIndexRow[] = [];
  for (const approval of keep) {
    if (seen.has(approval.approvalId)) continue;
    seen.add(approval.approvalId);
    rows.push({
      approvalId: approval.approvalId,
      status: approval.status,
      createdAt: approval.createdAt,
      decidedAt: approval.decidedAt ?? null,
      expiresAt: approval.createdAt + APPROVAL_TTL_MS,
    });
  }
  return rows;
}

function mix(input: string, seed: number): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * Change detector over exactly the indexed fields:
 * (approvalId, status, createdAt, decidedAt, expiresAt). Order-independent.
 * Edits to other fields (execution stamps, task text) do not change it.
 */
export function approvalDigest(approvals: readonly PendingApproval[]): string {
  const canonical = approvalIndexRows(approvals)
    .map((row) => `${row.approvalId}|${row.status}|${row.createdAt}|${row.decidedAt ?? ""}|${row.expiresAt}`)
    .sort()
    .join("\n");
  return `${mix(canonical, 0).toString(16)}${mix(canonical, 0x9e3779b9).toString(16)}:${canonical.length}`;
}

/** Durable per-session write-side state, kept in the session DO's kv. */
export interface ApprovalIndexSessionState {
  digest: string;
  seq: number;
  flushedSeq: number;
  dirtyAt: number | null;
}

export const APPROVAL_INDEX_STATE_KEY = "approval-index:state";

export function parseApprovalIndexState(value: unknown): ApprovalIndexSessionState | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.digest !== "string" || !Number.isSafeInteger(v.seq) || !Number.isSafeInteger(v.flushedSeq))
    return undefined;
  return {
    digest: v.digest,
    seq: v.seq as number,
    flushedSeq: v.flushedSeq as number,
    dirtyAt: typeof v.dirtyAt === "number" ? v.dirtyAt : null,
  };
}

export interface ApprovalIndexFlushBody {
  sessionId: string;
  seq: number;
  dirtyAt?: number;
  rows: ApprovalIndexRow[];
}

export interface ApprovalIndexRepairBody {
  sessionId: string;
  expectedSeq: number | null;
  rows: ApprovalIndexRow[];
}

const STATUSES = new Set<string>(["pending", "approved", "rejected"]);

function parseRows(value: unknown): ApprovalIndexRow[] | null {
  if (!Array.isArray(value) || value.length > MAX_INDEX_ROWS_PER_SESSION) return null;
  const rows: ApprovalIndexRow[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "object" || item === null) return null;
    const r = item as Record<string, unknown>;
    if (
      typeof r.approvalId !== "string" ||
      r.approvalId.length === 0 ||
      r.approvalId.length > 200 ||
      seen.has(r.approvalId) ||
      typeof r.status !== "string" ||
      !STATUSES.has(r.status) ||
      typeof r.createdAt !== "number" ||
      !Number.isFinite(r.createdAt) ||
      typeof r.expiresAt !== "number" ||
      !Number.isFinite(r.expiresAt) ||
      !(r.decidedAt === null || (typeof r.decidedAt === "number" && Number.isFinite(r.decidedAt)))
    )
      return null;
    seen.add(r.approvalId);
    rows.push({
      approvalId: r.approvalId,
      status: r.status as ApprovalIndexStatus,
      createdAt: r.createdAt,
      decidedAt: r.decidedAt,
      expiresAt: r.expiresAt,
    });
  }
  return rows;
}

function validSessionId(value: unknown): value is string {
  return typeof value === "string" && SESSION_UUID_REGEX.test(value);
}

export function parseFlushBody(body: unknown): ApprovalIndexFlushBody | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  const rows = parseRows(b.rows);
  if (!validSessionId(b.sessionId) || !Number.isSafeInteger(b.seq) || (b.seq as number) < 1 || !rows)
    return null;
  return {
    sessionId: b.sessionId,
    seq: b.seq as number,
    ...(typeof b.dirtyAt === "number" && Number.isFinite(b.dirtyAt) ? { dirtyAt: b.dirtyAt } : {}),
    rows,
  };
}

export function parseRepairBody(body: unknown): ApprovalIndexRepairBody | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  const rows = parseRows(b.rows);
  const expectedOk =
    b.expectedSeq === null || (Number.isSafeInteger(b.expectedSeq) && (b.expectedSeq as number) >= 0);
  if (!validSessionId(b.sessionId) || !expectedOk || !rows) return null;
  return { sessionId: b.sessionId, expectedSeq: b.expectedSeq as number | null, rows };
}

type IndexStorage = Pick<DurableObjectStorage, "sql" | "transactionSync">;

interface RowRecord {
  session_id: string;
  approval_id: string;
  status: string;
  created_at: number;
  decided_at: number | null;
  expires_at: number;
}

/**
 * Owner-DO SQLite store. Separate tables, never part of broadcast
 * OrchestratorState. Callers pass only the registry's valid, non-tombstoned
 * session ids; the store itself never decides who owns a session.
 */
export class ApprovalIndexStore {
  constructor(private readonly storage: IndexStorage) {
    const sql = storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS shiba_approval_index (
      session_id TEXT NOT NULL, approval_id TEXT NOT NULL, status TEXT NOT NULL,
      created_at INTEGER NOT NULL, decided_at INTEGER, expires_at INTEGER NOT NULL,
      PRIMARY KEY (session_id, approval_id))`);
    sql.exec(`CREATE TABLE IF NOT EXISTS shiba_approval_index_sessions (
      session_id TEXT PRIMARY KEY, seq INTEGER NOT NULL, flushed_at INTEGER NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS shiba_approval_index_meta (
      key TEXT PRIMARY KEY, value INTEGER NOT NULL)`);
  }

  private query<T>(statement: string, ...bindings: (string | number | null)[]): T[] {
    return [...this.storage.sql.exec(statement, ...bindings)] as T[];
  }

  private replaceRows(sessionId: string, rows: readonly ApprovalIndexRow[]): void {
    this.storage.sql.exec("DELETE FROM shiba_approval_index WHERE session_id = ?", sessionId);
    for (const row of rows) {
      this.storage.sql.exec(
        `INSERT INTO shiba_approval_index
         (session_id, approval_id, status, created_at, decided_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        sessionId,
        row.approvalId,
        row.status,
        row.createdAt,
        row.decidedAt,
        row.expiresAt,
      );
    }
  }

  seqOf(sessionId: string): number | null {
    const [row] = this.query<{ seq: number }>(
      "SELECT seq FROM shiba_approval_index_sessions WHERE session_id = ?",
      sessionId,
    );
    return row ? row.seq : null;
  }

  /** Replace one session's rows iff `seq` is newer than what the index already holds. */
  apply(
    sessionId: string,
    seq: number,
    rows: readonly ApprovalIndexRow[],
    now: number,
  ): "applied" | "stale" {
    return this.storage.transactionSync(() => {
      const current = this.seqOf(sessionId);
      if (current !== null && current >= seq) return "stale";
      this.replaceRows(sessionId, rows);
      this.storage.sql.exec(
        `INSERT INTO shiba_approval_index_sessions (session_id, seq, flushed_at) VALUES (?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET seq = excluded.seq, flushed_at = excluded.flushed_at`,
        sessionId,
        seq,
        now,
      );
      return "applied" as const;
    });
  }

  /**
   * Compare-and-set repair from a full scan. Applies only when no flush landed
   * since the scan read the index (`expectedSeq` still current), so a repair
   * built from older truth can never overwrite a newer flush. Keeps seq.
   */
  repair(
    sessionId: string,
    expectedSeq: number | null,
    rows: readonly ApprovalIndexRow[],
    now: number,
  ): "repaired" | "skipped" {
    return this.storage.transactionSync(() => {
      if (this.seqOf(sessionId) !== expectedSeq) return "skipped" as const;
      this.replaceRows(sessionId, rows);
      this.storage.sql.exec(
        `INSERT INTO shiba_approval_index_sessions (session_id, seq, flushed_at) VALUES (?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET flushed_at = excluded.flushed_at`,
        sessionId,
        expectedSeq ?? 0,
        now,
      );
      return "repaired" as const;
    });
  }

  /** Drop rows and seq markers for every session not in `keep` (deleted, pruned, tombstoned). */
  retainSessions(keep: ReadonlySet<string>): number {
    return this.storage.transactionSync(() => {
      const known = new Set([
        ...this.query<{ session_id: string }>("SELECT DISTINCT session_id FROM shiba_approval_index").map(
          (r) => r.session_id,
        ),
        ...this.query<{ session_id: string }>("SELECT session_id FROM shiba_approval_index_sessions").map(
          (r) => r.session_id,
        ),
      ]);
      let removed = 0;
      for (const sessionId of known) {
        if (keep.has(sessionId)) continue;
        this.storage.sql.exec("DELETE FROM shiba_approval_index WHERE session_id = ?", sessionId);
        this.storage.sql.exec("DELETE FROM shiba_approval_index_sessions WHERE session_id = ?", sessionId);
        removed += 1;
      }
      return removed;
    });
  }

  rows(valid: ReadonlySet<string>): IndexedApprovalRow[] {
    return this.query<RowRecord>(
      "SELECT session_id, approval_id, status, created_at, decided_at, expires_at FROM shiba_approval_index",
    )
      .filter((row) => valid.has(row.session_id))
      .map((row) => ({
        sessionId: row.session_id,
        approvalId: row.approval_id,
        status: row.status as ApprovalIndexStatus,
        createdAt: row.created_at,
        decidedAt: row.decided_at,
        expiresAt: row.expires_at,
      }));
  }

  seqs(valid: ReadonlySet<string>): Record<string, number> {
    const out: Record<string, number> = {};
    for (const row of this.query<{ session_id: string; seq: number }>(
      "SELECT session_id, seq FROM shiba_approval_index_sessions",
    ))
      if (valid.has(row.session_id)) out[row.session_id] = row.seq;
    return out;
  }

  /** Atomically stamp the reconcile clock; true when a full scan is due. */
  claimReconcile(now: number, intervalMs: number): boolean {
    return this.storage.transactionSync(() => {
      const [row] = this.query<{ value: number }>(
        "SELECT value FROM shiba_approval_index_meta WHERE key = 'last_reconcile_at'",
      );
      if (row && now - row.value < intervalMs) return false;
      this.storage.sql.exec(
        `INSERT INTO shiba_approval_index_meta (key, value) VALUES ('last_reconcile_at', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        now,
      );
      return true;
    });
  }
}

type CandidateRow = Pick<IndexedApprovalRow, "sessionId" | "status" | "createdAt" | "decidedAt">;

/**
 * Sessions a reader must probe: any with a pending row (including expired but
 * unswept ones, whose probe triggers the DO's sweep) and any holding one of the
 * newest decided rows the merged listing could show.
 */
export function selectCandidateSessionIds(rows: readonly CandidateRow[]): string[] {
  const candidates = new Set<string>();
  for (const row of rows) if (row.status === "pending") candidates.add(row.sessionId);
  const decided = rows
    .filter((row) => row.status !== "pending")
    .sort((a, b) => (b.decidedAt ?? b.createdAt) - (a.decidedAt ?? a.createdAt))
    .slice(0, DECIDED_APPROVALS_LIMIT);
  for (const row of decided) candidates.add(row.sessionId);
  return [...candidates].sort();
}

export interface IdDiff {
  missing: string[];
  extra: string[];
  truncated: boolean;
}

/** `missing`: in the reference listing but not the candidate one. `extra`: the reverse. */
export function diffIds(reference: Iterable<string>, candidate: Iterable<string>): IdDiff {
  const ref = new Set(reference);
  const cand = new Set(candidate);
  const missing = [...ref].filter((id) => !cand.has(id)).sort();
  const extra = [...cand].filter((id) => !ref.has(id)).sort();
  return {
    missing: missing.slice(0, MAX_REPORTED_IDS),
    extra: extra.slice(0, MAX_REPORTED_IDS),
    truncated: missing.length > MAX_REPORTED_IDS || extra.length > MAX_REPORTED_IDS,
  };
}

export interface RowDiff {
  missing: string[];
  extra: string[];
  changed: string[];
}

function sameRow(a: ApprovalIndexRow, b: ApprovalIndexRow): boolean {
  return (
    a.status === b.status &&
    a.createdAt === b.createdAt &&
    a.decidedAt === b.decidedAt &&
    a.expiresAt === b.expiresAt
  );
}

/** Index rows of one session against that session's authoritative projection. */
export function diffRows(indexed: readonly ApprovalIndexRow[], truth: readonly ApprovalIndexRow[]): RowDiff {
  const index = new Map(indexed.map((row) => [row.approvalId, row]));
  const real = new Map(truth.map((row) => [row.approvalId, row]));
  return {
    missing: [...real.keys()].filter((id) => !index.has(id)),
    extra: [...index.keys()].filter((id) => !real.has(id)),
    changed: [...real.entries()]
      .filter(([id, row]) => {
        const held = index.get(id);
        return held !== undefined && !sameRow(held, row);
      })
      .map(([id]) => id),
  };
}

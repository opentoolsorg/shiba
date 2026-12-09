import { getAgentByName } from "agents/routing";
import { sha256Hex } from "./agent-tokens.js";
import {
  approvalIndexErrorFields,
  approvalIndexLog,
  approvalIndexMode,
  approvalIndexRows,
  diffIds,
  diffRows,
  type ApprovalIndexRow,
  type IndexedApprovalRow,
} from "./approval-index.js";
import type { Env } from "./env.js";
import { DECIDED_APPROVALS_LIMIT, type PendingApproval } from "./pending-approvals.js";
import { ORCHESTRATOR_NAME } from "./slack-routes.js";
import { buildSessionAgentName, isValidSessionId } from "./web-sessions.js";

/**
 * Shadow read for the pending-approvals candidate index.
 *
 * The full fan-out in approvals-routes.ts stays the authoritative response.
 * After it is built, this module re-derives the listing the way an indexed
 * reader would (one owner call, the three direct DOs, and only the candidate
 * sessions, in parallel), compares the two, and logs counts, approval ids,
 * probe counts and latency. Nothing here changes a response, and nothing here
 * serves from the index: "on" is handled exactly like "shadow".
 *
 * Log lines carry counts and approval ids only. No task text, payloads, repo
 * URLs or user identifiers; the owner appears only as a short hash.
 */
export interface ApprovalListing {
  approvals: PendingApproval[];
  decided: PendingApproval[];
}

export interface ApprovalIndexShadowInput {
  env: Env;
  userId: string;
  userStub: Pick<DurableObjectStub, "fetch">;
  sharedName: string;
  legacy: ApprovalListing & { probes: number; ms: number };
}

export interface ApprovalIndexShadowContext {
  waitUntil(promise: Promise<unknown>): void;
}

interface OwnerIndexRead {
  candidates?: string[];
  sessions?: number;
  rows?: number;
  reconcile?: {
    sessionIds?: string[];
    rows?: IndexedApprovalRow[];
    seqs?: Record<string, number>;
  };
}

const RECONCILE_PROBE_BATCH = 10;

async function probeListing(env: Env, name: string): Promise<ApprovalListing | null> {
  try {
    const stub = await getAgentByName(env.WorkOrchestrator, name);
    const response = await stub.fetch(new Request("https://internal/api/approvals"));
    if (!response.ok) return null;
    const body = (await response.json().catch(() => ({}))) as Partial<ApprovalListing>;
    return { approvals: body.approvals ?? [], decided: body.decided ?? [] };
  } catch {
    return null;
  }
}

/** Same merge the fan-out applies: id-keyed, pending oldest first, decided newest first and capped. */
function mergeListings(listings: readonly ApprovalListing[]): ApprovalListing {
  const seen = new Map<string, PendingApproval>();
  const decidedSeen = new Map<string, PendingApproval>();
  for (const listing of listings) {
    for (const approval of listing.approvals) seen.set(approval.approvalId, approval);
    for (const approval of listing.decided) decidedSeen.set(approval.approvalId, approval);
  }
  return {
    approvals: [...seen.values()].sort((a, b) => a.createdAt - b.createdAt),
    decided: [...decidedSeen.values()]
      .sort((a, b) => (b.decidedAt ?? b.createdAt) - (a.decidedAt ?? a.createdAt))
      .slice(0, DECIDED_APPROVALS_LIMIT),
  };
}

async function ownerHash(userId: string): Promise<string> {
  return (await sha256Hex(userId)).slice(0, 12);
}

export async function runApprovalIndexShadow(input: ApprovalIndexShadowInput): Promise<void> {
  const { env, userId, userStub, sharedName, legacy } = input;
  const mode = approvalIndexMode(env);
  const started = Date.now();
  const owner = await ownerHash(userId);
  const read = await userStub.fetch(new Request("https://internal/internal/approval-index?reconcile=1"));
  if (!read.ok) {
    approvalIndexLog.warn("approval_index_shadow_skipped", { mode, owner, reason: "owner_read_failed", status: read.status });
    return;
  }
  const index = (await read.json().catch(() => ({}))) as OwnerIndexRead;
  const candidateNames = (index.candidates ?? [])
    .filter((sessionId) => isValidSessionId(sessionId))
    .map((sessionId) => buildSessionAgentName(userId, sessionId));
  const names = [...new Set([userId, ORCHESTRATOR_NAME, sharedName, ...candidateNames])];
  const probed = await Promise.all(names.map((name) => probeListing(env, name)));
  const merged = mergeListings(probed.filter((listing): listing is ApprovalListing => listing !== null));
  const indexMs = Date.now() - started;

  const pending = diffIds(
    legacy.approvals.map((a) => a.approvalId),
    merged.approvals.map((a) => a.approvalId),
  );
  const decided = diffIds(
    legacy.decided.map((a) => a.approvalId),
    merged.decided.map((a) => a.approvalId),
  );
  const agree =
    pending.missing.length === 0 &&
    pending.extra.length === 0 &&
    decided.missing.length === 0 &&
    decided.extra.length === 0 &&
    probed.every((listing) => listing !== null);
  approvalIndexLog[agree ? "info" : "warn"]("approval_index_shadow", {
    mode,
    owner,
    agree,
    legacyPending: legacy.approvals.length,
    legacyDecided: legacy.decided.length,
    indexPending: merged.approvals.length,
    indexDecided: merged.decided.length,
    pendingMissing: pending.missing,
    pendingExtra: pending.extra,
    decidedMissing: decided.missing,
    decidedExtra: decided.extra,
    idsTruncated: pending.truncated || decided.truncated,
    indexProbeFailures: probed.filter((listing) => listing === null).length,
    legacyProbes: legacy.probes,
    legacyMs: legacy.ms,
    indexProbes: 1 + names.length,
    indexMs,
    candidates: candidateNames.length,
    indexedSessions: index.sessions ?? 0,
    indexedRows: index.rows ?? 0,
  });

  if (index.reconcile) await reconcileApprovalIndex(env, userId, userStub, owner, index.reconcile);
}

/**
 * Throttled full scan (the owner DO decides when one is due). Probes every
 * registered session, diffs each against its index rows, repairs differences
 * with a compare-and-set write, and logs approval_index_mismatch with counts
 * and approval ids when anything disagreed.
 */
async function reconcileApprovalIndex(
  env: Env,
  userId: string,
  userStub: Pick<DurableObjectStub, "fetch">,
  owner: string,
  snapshot: NonNullable<OwnerIndexRead["reconcile"]>,
): Promise<void> {
  const started = Date.now();
  const sessionIds = (snapshot.sessionIds ?? []).filter((id) => isValidSessionId(id));
  const indexedBySession = new Map<string, ApprovalIndexRow[]>();
  for (const row of snapshot.rows ?? []) {
    const rows = indexedBySession.get(row.sessionId) ?? [];
    rows.push(row);
    indexedBySession.set(row.sessionId, rows);
  }
  const missing: string[] = [];
  const extra: string[] = [];
  const changed: string[] = [];
  let mismatchedSessions = 0;
  let repaired = 0;
  let skipped = 0;
  let probeFailures = 0;
  for (let i = 0; i < sessionIds.length; i += RECONCILE_PROBE_BATCH) {
    const batch = sessionIds.slice(i, i + RECONCILE_PROBE_BATCH);
    await Promise.all(
      batch.map(async (sessionId) => {
        const listing = await probeListing(env, buildSessionAgentName(userId, sessionId));
        if (!listing) {
          probeFailures += 1;
          return;
        }
        const truth = approvalIndexRows([...listing.approvals, ...listing.decided]);
        const diff = diffRows(indexedBySession.get(sessionId) ?? [], truth);
        if (diff.missing.length + diff.extra.length + diff.changed.length === 0) return;
        mismatchedSessions += 1;
        missing.push(...diff.missing);
        extra.push(...diff.extra);
        changed.push(...diff.changed);
        try {
          const response = await userStub.fetch(
            new Request("https://internal/internal/approval-index/repair", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                sessionId,
                expectedSeq: snapshot.seqs?.[sessionId] ?? null,
                rows: truth,
              }),
            }),
          );
          const result = (await response.json().catch(() => ({}))) as { result?: string };
          if (result.result === "repaired") repaired += 1;
          else skipped += 1;
        } catch {
          skipped += 1;
        }
      }),
    );
  }
  const cap = (ids: string[]) => [...new Set(ids)].sort().slice(0, 50);
  const fields = {
    owner,
    sessions: sessionIds.length,
    probes: sessionIds.length + 1,
    probeFailures,
    mismatchedSessions,
    repaired,
    skipped,
    missingCount: missing.length,
    extraCount: extra.length,
    changedCount: changed.length,
    ms: Date.now() - started,
  };
  if (mismatchedSessions > 0) {
    approvalIndexLog.warn("approval_index_mismatch", {
      ...fields,
      missing: cap(missing),
      extra: cap(extra),
      changed: cap(changed),
    });
  } else {
    approvalIndexLog.info("approval_index_reconcile", fields);
  }
}

/** Fire the shadow comparison without ever affecting the caller's response. */
export function scheduleApprovalIndexShadow(
  input: ApprovalIndexShadowInput,
  ctx?: ApprovalIndexShadowContext,
): Promise<void> {
  const work = runApprovalIndexShadow(input).catch((error) => {
    approvalIndexLog.warn("approval_index_shadow_failed", approvalIndexErrorFields("shadow", error));
  });
  try {
    ctx?.waitUntil(work);
  } catch {
    // waitUntil unavailable: the caught promise above still settles on its own.
  }
  return work;
}

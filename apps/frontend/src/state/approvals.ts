import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { storedApprovalInputHash } from "@shiba/shared";
import type { StoredApproval } from "../types";
import { fetchSharedGet } from "../live-status";
import { createCompletionDrivenPoll, documentVisibilityPause } from "../polling";

/**
 * Which approval inbox a caller reads and decides in. The backend authorizes
 * a personal request (no workspace header) and a team-workspace request on
 * different branches, so the scope is always stated by the caller rather
 * than inferred from ambient state.
 */
export type ApprovalScope = { kind: "personal" } | { kind: "team"; workspaceId: string };

export const PERSONAL_APPROVAL_SCOPE: ApprovalScope = { kind: "personal" };

/** Another actor already holds the repo branch this approval would run on. */
export type ClaimConflict = { actorId: string; branch: string; repo: string; runId: string };

/** How the human resolves a {@link ClaimConflict} on retry. */
export type ClaimAction = "queue" | "new_branch" | "cancel";

/** What the server recorded for a decision taken here. */
export type StoredDecisionReceipt = { kind?: string; result: string };

export type StoredDecisionOutcome =
  | { status: "ignored" }
  | { status: "conflict"; conflict: ClaimConflict }
  | { status: "recorded"; result: string }
  | { status: "failed"; message: string };

export type DecideStoredApproval = (
  approval: StoredApproval,
  approved: boolean,
  claimAction?: ClaimAction,
) => Promise<StoredDecisionOutcome>;

/** Decision state for stored approvals, as consumed by approval cards and views. */
export interface StoredApprovalDecisions {
  /** Optimistic decision per approvalId while it is in flight or recorded. */
  decisions: Record<string, boolean>;
  /** A repo claim conflict waiting for the human to queue, branch, or cancel. */
  conflicts: Record<string, ClaimConflict>;
  receipts: Record<string, StoredDecisionReceipt>;
  decide: DecideStoredApproval;
}

export interface ApprovalsOwnerOptions {
  scope?: ApprovalScope;
  /** Called once per decision attempt that reached the server or failed; never for an ignored double-submit. */
  onDecisionOutcome?: (outcome: StoredDecisionOutcome, approval: StoredApproval, approved: boolean) => void;
  /** Keeps bookkeeping for an id that left both lists, e.g. a receipt still on screen. */
  isRetained?: (approvalId: string) => boolean;
}

function scopeHeaders(workspaceId: string | null, json: boolean): Record<string, string> {
  return {
    ...(json ? { "Content-Type": "application/json" } : {}),
    ...(workspaceId ? { "X-Shiba-Workspace": workspaceId } : {}),
  };
}

function withoutKey<T>(current: Record<string, T>, key: string): Record<string, T> {
  if (!(key in current)) return current;
  const next = { ...current };
  delete next[key];
  return next;
}

/**
 * Single owner for stored approval pointers (/api/approvals): the read
 * (GET + completion-driven poll) and every decision (POST with the frozen
 * input hash, repo claim conflicts, receipts, double-submit guard).
 * Tasks home, Approvals, Work, threads, Slack-mirrored cards and employee
 * goals share this hook.
 */
export function useApprovalsState(
  refreshToken: number,
  enabled: boolean,
  liveEventsConnected = false,
  options: ApprovalsOwnerOptions = {},
): {
  approvals: StoredApproval[];
  decided: StoredApproval[];
  error: string | null;
  /** The owner has answered once, so an unknown id means unknown, not unloaded. */
  settled: boolean;
  /** A read has succeeded since the owner was enabled; an error is never an authoritative empty list. */
  loaded: boolean;
  reload: () => void;
  decisions: StoredApprovalDecisions;
} {
  const scope = options.scope ?? PERSONAL_APPROVAL_SCOPE;
  const workspaceId = scope.kind === "team" ? scope.workspaceId : null;
  const [approvals, setApprovals] = useState<StoredApproval[]>([]);
  const [decided, setDecided] = useState<StoredApproval[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [settled, setSettled] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [tick, setTick] = useState(0);
  const instance = useId();

  useEffect(() => {
    if (!enabled) {
      setApprovals([]);
      setDecided([]);
      setError(null);
      setSettled(false);
      setLoaded(false);
      return;
    }
    let cancelled = false;
    let sent = 0;
    let applied = 0;
    const load = () => {
      const seq = ++sent;
      return fetchSharedGet("/api/approvals", undefined, { headers: scopeHeaders(workspaceId, false), generation: refreshToken === 0 && tick === 0 ? undefined : `approvals:${instance}:${refreshToken}:${tick}` })
        .then(async (response) => {
          if (!response.ok) throw new Error(`Approvals request failed: ${response.status}`);
          const body = (await response.json()) as { approvals?: StoredApproval[]; decided?: StoredApproval[] };
          if (!cancelled && seq > applied) {
            applied = seq;
            setApprovals(Array.isArray(body.approvals) ? body.approvals : []);
            setDecided(Array.isArray(body.decided) ? body.decided : []);
            setError(null);
            setSettled(true);
            setLoaded(true);
          }
        })
        .catch((fetchError: unknown) => {
          if (!cancelled && seq > applied) {
            setError(fetchError instanceof Error ? fetchError.message : String(fetchError));
            setSettled(true);
          }
        });
    };
    const poll = createCompletionDrivenPoll({
      intervalMs: liveEventsConnected ? 120_000 : 30_000,
      load,
      pause: documentVisibilityPause(),
    });
    return () => {
      cancelled = true;
      poll.stop();
    };
  }, [enabled, refreshToken, tick, liveEventsConnected, workspaceId, instance]);

  const decisions = useStoredApprovalDecisions(workspaceId, approvals, decided, options);

  return {
    approvals,
    decided,
    error,
    settled,
    loaded,
    reload: () => setTick((value) => value + 1),
    decisions,
  };
}

function useStoredApprovalDecisions(
  workspaceId: string | null,
  approvals: StoredApproval[],
  decided: StoredApproval[],
  options: ApprovalsOwnerOptions,
): StoredApprovalDecisions {
  const [decisions, setDecisions] = useState<Record<string, boolean>>({});
  const [conflicts, setConflicts] = useState<Record<string, ClaimConflict>>({});
  const [receipts, setReceipts] = useState<Record<string, StoredDecisionReceipt>>({});
  // Synchronous per-approvalId guard: a second click lands before React state does.
  const inFlight = useRef<Set<string>>(new Set());
  // Callers pass fresh closures every render; reading them through a ref keeps `decide` stable.
  const callbacks = useRef(options);
  callbacks.current = options;

  // Drop bookkeeping for approvals that left both lists, but never forget a
  // retained receipt: its linked run may not exist yet, and forgetting it
  // would clear the inspector and re-open the decision.
  useEffect(() => {
    const known = new Set([
      ...approvals.map((approval) => approval.approvalId),
      ...decided.map((approval) => approval.approvalId),
    ]);
    const isRetained = callbacks.current.isRetained;
    const keep = (id: string) => known.has(id) || Boolean(isRetained?.(id));
    for (const id of Array.from(inFlight.current)) {
      if (!keep(id)) inFlight.current.delete(id);
    }
    setDecisions((current) => {
      const next: Record<string, boolean> = {};
      let changed = false;
      for (const [id, approved] of Object.entries(current)) {
        if (keep(id)) {
          next[id] = approved;
        } else {
          changed = true;
        }
      }
      return changed ? next : current;
    });
    setReceipts((current) =>
      Object.keys(current).every(keep)
        ? current
        : Object.fromEntries(Object.entries(current).filter(([id]) => keep(id))),
    );
  }, [approvals, decided]);

  // POST resolves the pointer in place: the frozen payload executes or the
  // queued draft is released. The input hash binds the decision to the exact
  // inputs the card rendered.
  const decide = useCallback<DecideStoredApproval>(
    async (approval, approved, claimAction) => {
      const approvalId = approval.approvalId;
      if (inFlight.current.has(approvalId)) return { status: "ignored" };
      inFlight.current.add(approvalId);
      setDecisions((current) => ({ ...current, [approvalId]: approved }));
      let outcome: StoredDecisionOutcome;
      try {
        const expectedInputHash = storedApprovalInputHash(approval);
        const response = await fetch("/api/approvals", {
          method: "POST",
          headers: scopeHeaders(workspaceId, true),
          body: JSON.stringify({
            threadKey: approval.threadKey,
            approvalId,
            approved,
            ...(expectedInputHash ? { expectedInputHash } : {}),
            ...(claimAction ? { claimAction } : {}),
          }),
        });
        const body = (await response.json().catch(() => ({}))) as {
          result?: string;
          error?: string;
          code?: string;
          conflict?: ClaimConflict;
        };
        if (response.status === 409 && body.code === "repo_claim_conflict" && body.conflict) {
          const conflict = body.conflict;
          inFlight.current.delete(approvalId);
          setDecisions((current) => withoutKey(current, approvalId));
          setConflicts((current) => ({ ...current, [approvalId]: conflict }));
          outcome = { status: "conflict", conflict };
        } else {
          setConflicts((current) => withoutKey(current, approvalId));
          if (!response.ok) {
            throw new Error(body.error ?? `Approval request failed: ${response.status}`);
          }
          if (body.result === "unknown") {
            throw new Error("The approval is gone — it expired or was already decided elsewhere.");
          }
          const result = body.result ?? (approved ? "approved" : "rejected");
          setReceipts((current) => ({ ...current, [approvalId]: { kind: approval.kind, result } }));
          outcome = { status: "recorded", result };
        }
      } catch (decisionError) {
        inFlight.current.delete(approvalId);
        setDecisions((current) => withoutKey(current, approvalId));
        outcome = {
          status: "failed",
          message: decisionError instanceof Error ? decisionError.message : String(decisionError),
        };
      }
      callbacks.current.onDecisionOutcome?.(outcome, approval, approved);
      return outcome;
    },
    [workspaceId],
  );

  return useMemo(() => ({ decisions, conflicts, receipts, decide }), [decisions, conflicts, receipts, decide]);
}

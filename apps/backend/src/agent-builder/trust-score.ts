/**
 * Pure trust rules: when Shiba may offer trust, when a grant must stop, and
 * whether one action falls inside a grant. No I/O.
 */
import {
  isAlwaysApprovalAction,
  type ReplayRating,
  TRUST_RULES,
  type TrustFallbackReason,
  type TrustGrant,
  type TrustScope,
  type TrustableAction,
} from "@shiba/shared";

export interface OccurrenceLike {
  status: string;
  updatedAt: number;
}

export interface EditLike {
  changedShare: number;
  createdAt: number;
}

export interface TrustInputs {
  /** This routine's run history, any order. */
  occurrences: readonly OccurrenceLike[];
  /** This agent's owner edits, any order. */
  edits: readonly EditLike[];
  replayRatings: readonly ReplayRating[];
  now: number;
}

export interface TrustVerdict {
  eligible: boolean;
  /** Plain reasons for each rule that did not pass. Empty when eligible. */
  unmet: string[];
  stats: { approvedRuns: number; problemRuns: number; largeEdits: number; checkedRuns: number };
}

const GOOD = new Set(["completed"]);
const PROBLEM = new Set(["error", "aborted", "rejected"]);

/** Tools whose one-time approvals count toward trust for each action kind. */
export const ACTION_CAPABILITIES: Record<TrustableAction, readonly string[]> = {
  email_send_known: ["mcp:shiba:send_email"],
  slack_post: ["mcp:shiba:integrations.execute"],
  doc_create: ["mcp:shiba:integrations.execute"],
  crm_note: ["mcp:shiba:integrations.execute"],
};

export function evaluateRunTrust(inputs: TrustInputs): TrustVerdict {
  const since = inputs.now - TRUST_RULES.windowMs;
  const inWindow = inputs.occurrences.filter((item) => item.updatedAt >= since);
  const recent = [...inputs.occurrences].sort((a, b) => b.updatedAt - a.updatedAt)
    .filter((item) => GOOD.has(item.status) || PROBLEM.has(item.status))
    .slice(0, TRUST_RULES.recentRuns);
  const approvedRuns = inWindow.filter((item) => GOOD.has(item.status)).length;
  const problemRuns = recent.filter((item) => PROBLEM.has(item.status)).length;
  const recentEdits = [...inputs.edits].sort((a, b) => b.createdAt - a.createdAt).slice(0, TRUST_RULES.recentRuns);
  const largeEdits = recentEdits.filter((item) => item.changedShare > TRUST_RULES.largeEditShare).length;
  const unmet: string[] = [];
  if (approvedRuns < TRUST_RULES.minApprovedRuns) {
    unmet.push(`Needs ${TRUST_RULES.minApprovedRuns} approved runs in 30 days; has ${approvedRuns}.`);
  }
  if (problemRuns > 0) unmet.push(`Had ${problemRuns} failed or rejected runs in its last ${TRUST_RULES.recentRuns}.`);
  if (largeEdits > TRUST_RULES.maxLargeEdits) {
    unmet.push(`Had ${largeEdits} large edits in its last ${TRUST_RULES.recentRuns} drafts; the limit is ${TRUST_RULES.maxLargeEdits}.`);
  }
  if (inputs.replayRatings.length === 0) unmet.push("Has no rated replay test.");
  else if (inputs.replayRatings.includes("worse")) unmet.push("A replay case was rated worse than the team.");
  return { eligible: unmet.length === 0, unmet, stats: { approvedRuns, problemRuns, largeEdits, checkedRuns: recent.length } };
}

/** Action trust also needs a track record of approved actions of that kind. */
export function evaluateActionTrust(inputs: TrustInputs & { approvedActions: number }): TrustVerdict {
  const verdict = evaluateRunTrust(inputs);
  if (inputs.approvedActions < TRUST_RULES.minApprovedRuns) {
    verdict.unmet.push(`Needs ${TRUST_RULES.minApprovedRuns} approved actions of this kind; has ${inputs.approvedActions}.`);
    verdict.eligible = false;
  }
  return verdict;
}

export interface ActionRequest {
  actionKind: string;
  /** Slack channel id, email address, folder id or provider. */
  target: string;
}

/** True only when the action is trustable, matches the grant, and is inside its scope. */
export function actionInScope(scope: TrustScope | null, action: ActionRequest): boolean {
  if (!scope || isAlwaysApprovalAction(action.actionKind) || scope.action !== action.actionKind) return false;
  const target = action.target.trim();
  switch (scope.action) {
    case "slack_post": return target === scope.channelId;
    case "email_send_known": return scope.recipients.some((address) => address.toLowerCase() === target.toLowerCase());
    case "doc_create": return target === scope.folderId;
    case "crm_note": return target === scope.provider;
  }
}

export interface FallbackSignal {
  kind: "run_failed" | "write_refused" | "approval_rejected" | "owner_flagged" | "config_changed";
  grantId?: string;
}

/**
 * Which active grants a signal stops. A flag on one output stops that grant;
 * every other problem stops all grants of the agent.
 */
export function grantsToStop(grants: readonly TrustGrant[], signal: FallbackSignal): Array<{ id: string; reason: TrustFallbackReason }> {
  const active = grants.filter((grant) => grant.status === "active" || grant.status === "offered");
  if (signal.kind === "owner_flagged") {
    return active.filter((grant) => grant.id === signal.grantId).map((grant) => ({ id: grant.id, reason: "owner_flagged" }));
  }
  return active.map((grant) => ({ id: grant.id, reason: signal.kind }));
}

/** Grants that ended by time or volume, checked on read. */
export function expiredOrSpiking(
  grant: TrustGrant,
  usesToday: number,
  usualPerDay: number,
  now: number,
): TrustFallbackReason | null {
  if (grant.status !== "active") return null;
  const lastActivity = grant.lastUsedAt ?? grant.grantedAt ?? grant.offeredAt;
  if (now - lastActivity > TRUST_RULES.idleExpireMs) return "idle";
  if (usualPerDay > 0 && usesToday > usualPerDay * TRUST_RULES.volumeMultiplier) return "volume_spike";
  if (usesToday >= grant.dailyCap) return "volume_spike";
  return null;
}

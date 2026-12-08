import {
  APPROVAL_TTL_MS,
  isJsonObject,
  runInputHash,
  stableHash,
  type JsonValue,
  type PendingApproval,
  type RunInputFields,
} from "./approvals.js";

/** Canonical stale-input refusal shared by web and chat approval surfaces. */
export const APPROVAL_STALE_HASH_REFUSAL =
  "The frozen input changed. Request a new approval; this approval will not run.";

const EXACT_PAYLOAD_APPROVAL_KINDS = new Set<PendingApproval["kind"]>([
  "email_send",
  "email_delete",
  "pr_merge",
  "pr_publish",
  "meeting_summary_post",
]);

export function isExactPayloadApprovalKind(kind: PendingApproval["kind"]): boolean {
  return EXACT_PAYLOAD_APPROVAL_KINDS.has(kind);
}

/**
 * Hash of the exact frozen executor payload for side-effect approvals.
 * The versioned wrapper and kind prevent confusion with run-input hashes and
 * with content digests inside the payload (for example a publication artifact
 * SHA). Approval metadata such as approvalId, task, threadKey and timestamps
 * is deliberately outside the decision hash.
 */
export function exactPayloadApprovalInputHash(
  kind: PendingApproval["kind"],
  payload: PendingApproval["payload"],
): string | null {
  if (!EXACT_PAYLOAD_APPROVAL_KINDS.has(kind)) return null;
  try {
    if (!isJsonObject(payload)) return null;
    return stableHash({ exactPayloadApproval: 1, kind, payload } as JsonValue);
  } catch {
    return null;
  }
}

/** Input hash for approval kinds whose frozen input is hash-bound. */
export function storedApprovalInputHash(
  approval: Pick<PendingApproval, "kind"> & Omit<PendingApproval, "kind">,
): string | null {
  if (approval.kind === "budget_override") return budgetOverrideInputHash(approval);
  const exactPayloadHash = exactPayloadApprovalInputHash(approval.kind, approval.payload);
  if (exactPayloadHash) return exactPayloadHash;
  if (approval.kind !== undefined && approval.kind !== "run") return null;
  return runInputHash(runApprovalInput(approval));
}

/**
 * A run-kind approval's frozen input with the defaults the run mint applies.
 * Its `runInputHash` is the one hash of that approval: what the card shows,
 * what the resolver checks, and what the minted run carries as evidence. The
 * run decider re-hashes the run's own stored fields against that evidence, so
 * a mint that would store a different input is refused, never re-hashed.
 */
export function runApprovalInput(
  approval: Omit<RunInputFields, "baseBranch" | "publishPullRequest"> & {
    baseBranch?: string;
    publishPullRequest?: boolean;
  },
): RunInputFields {
  return {
    ...approval,
    baseBranch: approval.baseBranch ?? "main",
    publishPullRequest: approval.publishPullRequest ?? false,
  };
}

/**
 * Hash of exactly the immutable fields the override mint copies onto the
 * record (see mintBudgetOverrideApproval in the orchestrator), plus the kind
 * and the held run id. Deliberately NOT runInputHash: the override copies a
 * subset of run fields, so a run-input hash would be neither the held run's
 * original hash nor a truthful hash of this decision. Fields absent from the
 * record stay absent — no defaults are invented.
 */
function budgetOverrideInputHash(
  approval: Omit<PendingApproval, "kind">,
): string {
  return stableHash({
    kind: "budget_override",
    budgetHoldRunId: approval.budgetHoldRunId ?? null,
    repoUrl: approval.repoUrl,
    task: approval.task,
    ...(approval.executionTarget !== undefined ? { executionTarget: approval.executionTarget as unknown as JsonValue } : {}),
    ...(approval.baseBranch !== undefined ? { baseBranch: approval.baseBranch } : {}),
    ...(approval.publishPullRequest !== undefined ? { publishPullRequest: approval.publishPullRequest } : {}),
    ...(approval.route !== undefined ? { route: approval.route as unknown as JsonValue } : {}),
    ...(approval.authAccount !== undefined ? { authAccount: approval.authAccount } : {}),
    ...(approval.runtime !== undefined ? { runtime: approval.runtime } : {}),
    ...(approval.targetMachineId !== undefined ? { targetMachineId: approval.targetMachineId } : {}),
    ...(approval.testCommand !== undefined ? { testCommand: approval.testCommand } : {}),
    ...(approval.orgId !== undefined ? { orgId: approval.orgId } : {}),
    ...(approval.queuedBy !== undefined ? { queuedBy: approval.queuedBy } : {}),
  } as JsonValue);
}


/**
 * Which agent holds this approval — a routing/holding fact for "via" metadata
 * lines, NOT the canonical Actor (use storedApprovalRequester for that).
 * Email kinds ride the mailbox; run kinds name the queueing thread.
 */
export function storedApprovalAgent(
  approval: Pick<PendingApproval, "threadKey" | "repoUrl" | "payload"> & { kind?: PendingApproval["kind"] },
): string {
  const payload = approval.payload;
  if (typeof payload === "object" && payload !== null && !Array.isArray(payload)) {
    const mailbox = (payload as Record<string, unknown>).mailbox;
    if (typeof mailbox === "string" && mailbox.trim() !== "") return mailbox;
  }
  if (approval.kind === "email_send" || approval.kind === "email_delete") {
    return approval.repoUrl;
  }
  return approval.threadKey === "" ? "orchestrator" : approval.threadKey;
}

/**
 * The canonical requester shown as "Actor" on every approval surface (Slack
 * cards, Home, room review): who asked for the work, not which agent holds
 * the approval. `requestedBy` (trusted intake identity, e.g. the verified Slack user) wins first, then `queuedBy`; otherwise
 * the surface-specific fallbacks that already carry the requester contract:
 * the mailbox for email kinds (payload mailbox, falling back to the repoUrl
 * slot where the bridge parks the mailbox address), then the queueing thread
 * key (user identity, slack:… channel, or the shared orchestrator default).
 */
export function storedApprovalRequester(
  approval: Pick<PendingApproval, "threadKey" | "repoUrl" | "payload"> & { kind?: PendingApproval["kind"]; queuedBy?: string; requestedBy?: string },
): string {
  if (typeof approval.requestedBy === "string" && approval.requestedBy.trim() !== "") return approval.requestedBy;
  if (typeof approval.queuedBy === "string" && approval.queuedBy.trim() !== "") return approval.queuedBy;
  const payload = approval.payload;
  if (typeof payload === "object" && payload !== null && !Array.isArray(payload)) {
    const mailbox = (payload as Record<string, unknown>).mailbox;
    if (typeof mailbox === "string" && mailbox.trim() !== "") return mailbox;
  }
  if (approval.kind === "email_send" || approval.kind === "email_delete") {
    return approval.repoUrl;
  }
  return approval.threadKey === "" ? "orchestrator" : approval.threadKey;
}

/** Expiry shown to the approver, including the shorter personal-consent expiry when present. */
export function approvalExpiryAt(approval: Pick<PendingApproval, "createdAt" | "personalExecution">): number {
  return Math.min(approval.createdAt + APPROVAL_TTL_MS, approval.personalExecution?.expiresAt ?? Infinity);
}

/** Human-readable target shared by approval renderers. */
export function approvalTargetText(
  approval: Pick<PendingApproval, "repoUrl" | "baseBranch" | "executionTarget">,
): string {
  const target = approval.executionTarget;
  if (target?.kind === "artifact-workspace") {
    const name = target.workspaceName ?? target.workspaceId;
    return name ? `Artifact workspace · ${name}` : "Artifact workspace";
  }
  if (target?.kind === "repository") return `${target.repoUrl} · ${target.baseBranch}`;
  if (target?.kind === "connected-app") return `${target.connectionId} · ${target.action}`;
  return `${approval.repoUrl} · ${approval.baseBranch ?? "Branch not specified"}`;
}

export interface ApprovalPresentationInput {
  actor: string;
  target: string;
  action: string;
  inputHash?: string | null;
  expiresAt?: number | null;
}

export interface ApprovalPresentationField {
  id: "actor" | "target" | "action" | "hash" | "expiry";
  label: "Actor" | "Target" | "Action" | "Frozen input hash" | "Expires";
  value: string;
}

export interface ApprovalPresentation {
  fields: ApprovalPresentationField[];
  hashPrefix: string;
  approveLabel: "Approve";
  denyLabel: "Reject";
  staleHashRefusal: typeof APPROVAL_STALE_HASH_REFUSAL;
}

/** Deterministic timestamp so web, room and chat render the same semantic value. */
export function approvalExpiryText(expiresAt: number): string {
  return new Date(expiresAt).toISOString();
}

/**
 * Semantic approval-card contract. Renderers may differ visually, but these
 * fields, labels, values, button names and stale-hash refusal must not fork.
 */
export function approvalPresentation(input: ApprovalPresentationInput): ApprovalPresentation {
  const inputHash = typeof input.inputHash === "string" && /^[a-f0-9]{64}$/.test(input.inputHash)
    ? input.inputHash
    : null;
  const hashPrefix = inputHash?.slice(0, 12) ?? "Unavailable";
  const expiry = typeof input.expiresAt === "number" && Number.isFinite(input.expiresAt)
    ? approvalExpiryText(input.expiresAt)
    : "Unavailable";
  return {
    fields: [
      { id: "actor", label: "Actor", value: input.actor },
      { id: "target", label: "Target", value: input.target },
      { id: "action", label: "Action", value: input.action },
      { id: "hash", label: "Frozen input hash", value: hashPrefix },
      { id: "expiry", label: "Expires", value: expiry },
    ],
    hashPrefix,
    approveLabel: "Approve",
    denyLabel: "Reject",
    staleHashRefusal: APPROVAL_STALE_HASH_REFUSAL,
  };
}

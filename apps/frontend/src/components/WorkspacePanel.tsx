/**
 * Stored-approval cards shared by the Approvals surface. The old right-hand
 * WorkspacePanel shell (Runs/VM/Diff tabs) was dead code — nothing mounted
 * it after the views became full pages — and is deleted.
 */
import { type JSX, useRef } from "react";
import { approvalExpiryAt, approvalLifecycle, approvalPresentation, approvalTargetText, describeRoute, storedApprovalInputHash, storedApprovalAgent, storedApprovalRequester} from "@shiba/shared";
import { formatTimeAgo, statusChipClass, storedApprovalUsesCloudComputer } from "../ui-helpers";
import type { StoredApproval } from "../types";
import { RunOutputArchivePolicy } from "./RunOutputArchivePolicy";
import { RunStageRail, runStages } from "./RunStageRail";

const ACCENT_BUTTON =
  "text-sm bg-[var(--inverse)] hover:bg-[var(--inverse-hover)] text-[var(--inverse-text)] font-medium min-h-11 min-w-11 px-4 rounded-lg transition-colors disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";
const DANGER_BUTTON =
  "text-sm bg-[var(--secondary)] hover:bg-[var(--secondary-hover)] text-[var(--fg)] font-medium min-h-11 min-w-11 px-4 rounded-lg transition-colors disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";
const WORK_LINK =
  "ml-auto min-h-11 rounded px-2 text-xs text-[var(--muted-foreground-2)] underline-offset-2 hover:text-[var(--fg)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";

/** Kind-aware label for a stored approval pointer; unknown kinds render raw. */
export function storedApprovalKind(approval: StoredApproval): string {
  if (approval.kind === "email_send") return "Email send";
  if (approval.kind === "email_delete") return "Email delete";
  if (approval.kind === "pr_merge") return "Merge pull request";
  if (approval.kind === "pr_publish") return "Publish pull request";
  if (approval.kind === "budget_override") return "Budget approval";
  if (approval.kind === undefined || approval.kind === "run") return "Run task";
  return approval.kind;
}


/**
 * Card for an orchestrator-DO approval pointer: the frozen payload is
 * what executes on approve — shown verbatim, same discipline as the
 * chat-part ApprovalCard. Rejecting an email_send releases its queued
 * draft back to editing.
 */
export function StoredApprovalCard({
  approval,
  decided,
  decision,
  onDecide,
  conflict,
  onClaimChoice,
  onInspectDiff,
  onOpenEvidence,
  onOpenInWork,
  showStages = true,
}: {
  approval: StoredApproval;
  decided: boolean;
  /** Outcome when decided — mirrors the chat ApprovalCard. */
  decision?: boolean;
  onDecide: (approval: StoredApproval, ok: boolean) => void;
  conflict?: { actorId: string; branch: string; repo: string; runId: string } | null;
  onClaimChoice?: (choice: "queue" | "new_branch" | "cancel") => void;
  onInspectDiff?: (runId: string) => void;
  onOpenEvidence?: (runId: string) => void;
  /** Opens this approval's Work receipt; the link sits in the action row and hides when absent. */
  onOpenInWork?: () => void;
  /** Hosts that already show the stage rail (WorkPeek header) pass false. */
  showStages?: boolean;
}): JSX.Element {
  const lifecycle = approvalLifecycle(approval, Date.now());
  const inputHash = storedApprovalInputHash(approval);
  const frozen =
    approval.payload ??
    ({
      repoUrl: approval.repoUrl,
      task: approval.task,
      ...(approval.customAgentId ? { customAgentId: approval.customAgentId } : {}),
      ...(approval.customAgentVersion !== undefined ? { customAgentVersion: approval.customAgentVersion } : {}),
      ...(approval.baseBranch !== undefined ? { baseBranch: approval.baseBranch } : {}),
      ...(approval.publishPullRequest !== undefined
        ? { publishPullRequest: approval.publishPullRequest }
        : {}),
      ...(approval.reviewAfterPublish !== undefined
        ? { reviewAfterPublish: approval.reviewAfterPublish }
        : {}),
      ...(approval.runSetup !== undefined ? { runSetup: approval.runSetup } : {}),
      ...(approval.computer === true ? { computer: true } : {}),
      ...(approval.testCommand?.length ? { testCommand: approval.testCommand } : {}),
      ...(approval.expectedDeliverables !== undefined ? { expectedDeliverables: approval.expectedDeliverables } : {}),
      ...(approval.outputArchive !== undefined ? { outputArchive: approval.outputArchive } : {}),
    } satisfies Record<string, unknown>);
  const presentation = approvalPresentation({
    actor: storedApprovalRequester(approval),
    target: approvalTargetText(approval),
    action: approval.task,
    inputHash,
    expiresAt: approvalExpiryAt(approval),
  });
  // A run without a runtime executes in the sandbox; a local run executes on the operator's machine.
  const sandboxRun = (approval.kind === undefined || approval.kind === "run") && approval.runtime !== "local";
  // The decided buttons become disabled, so focus moves to the result line to keep the keyboard place.
  const statusRef = useRef<HTMLParagraphElement>(null);
  const decide = (ok: boolean) => {
    onDecide(approval, ok);
    statusRef.current?.focus();
  };
  return (
    <section tabIndex={-1} data-approval-id={approval.approvalId} aria-label={`${storedApprovalKind(approval)} approval`} className="bg-[var(--bg)] p-4 outline-none">
      {showStages && (approval.kind === undefined || approval.kind === "run") ? (
        <RunStageRail
          className="mb-3"
          stages={runStages({
            approval: decision !== undefined ? (decision ? "approved" : "rejected") : approval.status === "approved" ? "approved" : approval.status === "rejected" ? "rejected" : "waiting",
          })}
        />
      ) : null}
      <p ref={statusRef} tabIndex={-1} role="status" className="mb-3 text-xs text-[var(--muted-foreground-2)] outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">
        {decided && decision !== undefined
          ? decision
            ? sandboxRun ? "Approved. The sandbox is starting." : "Approved. Work is starting."
            : "Rejected. This can't be undone."
          : lifecycle.shouldRemind
            ? "Waiting for your approval — reminder due; this request expires at 24 hours"
            : "Waiting for your approval"}
      </p>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="text-xs font-medium text-[var(--warning-fg)]">
          {storedApprovalKind(approval)}
        </span>
        <span className="text-[12px] text-[var(--muted-foreground-2)] font-mono">
          {formatTimeAgo(approval.createdAt)}
        </span>
      </div>
      <dl className="mb-3 grid min-w-0 gap-2 text-xs" data-testid="approval-semantic-fields">
        {presentation.fields.map((field) => (
          <div key={field.id} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-2">
            <dt className="font-semibold text-[var(--fg)]">{field.label}</dt>
            <dd className="break-words text-[var(--muted-foreground-2)]">{field.value}</dd>
          </div>
        ))}
      </dl>
      {approval.routine ? <p className="mb-2 text-xs font-medium">Routine: {approval.routine.name}</p> : null}
      {approval.routineRun?.dryRun ? (
        <p className="mb-2 inline-block rounded border border-[var(--border-1)] px-2 py-0.5 text-xs">
          Test run — every write is blocked
        </p>
      ) : null}
      {storedApprovalUsesCloudComputer(approval) ? (
        <p className="mb-2 text-xs font-medium text-[var(--fg)]">Uses a cloud computer</p>
      ) : null}
      {approval.publishPullRequest ? <p className="text-xs text-[var(--fg)] mb-2">A pull request is requested. Publishing requires a separate approval after the changes are ready.</p> : null}
      {approval.outputArchive && <RunOutputArchivePolicy policy={approval.outputArchive} />}
      {approval.kind === "pr_publish" ? (() => {
        const payload = typeof approval.payload === "object" && approval.payload !== null && !Array.isArray(approval.payload) ? approval.payload as Record<string, unknown> : {};
        const runId = typeof payload.runId === "string" ? payload.runId : "";
        return <div className="mb-3 space-y-2 text-xs text-[var(--fg)]">
          <p>Approve pushing this frozen snapshot and publishing its pull request.</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-all">
            {([ ["Repository", payload.repoUrl], ["Base branch", payload.baseBranch], ["Run ID", payload.runId], ["SHA-256", payload.sha256], ["Bytes", payload.bytes], ["Files", payload.fileCount] ] as const).map(([label, value]) => typeof value === "string" || typeof value === "number" ? <div key={label} className="contents"><dt className="text-[var(--muted-foreground-2)]">{label}</dt><dd>{value}</dd></div> : null)}
          </dl>
          <div className="flex gap-3">{runId && onInspectDiff ? <button type="button" className="min-h-11 underline" onClick={() => onInspectDiff(runId)}>Inspect diff</button> : null}{runId && onOpenEvidence ? <button type="button" className="min-h-11 underline" onClick={() => onOpenEvidence(runId)}>Evidence</button> : null}</div>
        </div>;
      })() : null}
      {approval.customAgentVersion !== undefined ? <p className="text-xs text-[var(--muted-foreground-2)] mb-1">Employee profile v{approval.customAgentVersion}</p> : null}
      {approval.expectedDeliverables?.length ? (
        <div className="text-xs text-[var(--muted-foreground-2)] mb-2">
          <span className="font-semibold text-[var(--fg)]">Required files in this approval:</span>
          <ul aria-label="Frozen required deliverables" className="mt-1 flex flex-col gap-1">
            {approval.expectedDeliverables.map((path) => <li key={path} className="font-mono break-all">{path}</li>)}
          </ul>
        </div>
      ) : null}
      {approval.reviewAfterPublish ? (
        <p className="text-[12px] text-[var(--fg)] break-words mb-1">
          After the PR opens, a read-only review will run and Shiba will post its findings as a PR review.
        </p>
      ) : null}
      {approval.route ? (
        <p className="text-[12px] font-mono text-[var(--muted-foreground-2)] break-words mb-1">
          <span className="font-semibold text-[var(--fg)]">Model:</span> {describeRoute(approval.route)}
        </p>
      ) : null}
      {approval.envNames?.length ? (
        <p className="text-[12px] font-mono text-[var(--muted-foreground-2)] break-words mb-1">
          <span className="font-semibold text-[var(--fg)]">Env:</span> {approval.envNames.join(", ")}
        </p>
      ) : null}
      {approval.runSetup ? (
        <p className="text-[12px] font-mono text-[var(--muted-foreground-2)] break-words mb-1">
          <span className="font-semibold text-[var(--fg)]">Setup:</span> runs .shiba/setup.json initialize
        </p>
      ) : null}
      {approval.testCommand?.length ? (
        <p className="text-[12px] font-mono text-[var(--muted-foreground-2)] break-words mb-1">
          <span className="font-semibold text-[var(--fg)]">Tests:</span> {approval.testCommand.join(" ")}
        </p>
      ) : null}
      {conflict ? (
        <div className="border border-[var(--warning)] bg-[var(--warning-subtle)] p-3 text-sm mb-2" role="status">
          <p>{conflict.actorId} is already working on {conflict.branch} in {conflict.repo} (task {conflict.runId}).</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="min-h-11 border px-3" onClick={() => onClaimChoice?.("queue")}>Queue after it</button>
            <button type="button" className="min-h-11 border px-3" onClick={() => onClaimChoice?.("new_branch")}>Use a new branch</button>
            <button type="button" className="min-h-11 border px-3" onClick={() => onClaimChoice?.("cancel")}>Cancel</button>
          </div>
        </div>
      ) : null}
      <pre className="font-mono text-[12px] text-[var(--muted-foreground-2)] bg-[var(--card)] p-2 rounded-[var(--radius-button)] border border-[var(--border-1)] whitespace-pre-wrap break-words max-h-32 overflow-auto mb-2">
        {JSON.stringify(frozen, null, 2)}
      </pre>
      <p className="text-[12px] text-[var(--muted-foreground-2)] mb-2">
        {approval.kind === "pr_publish"
          ? "Approve to push the frozen snapshot above and publish its pull request. Reject to discard it — nothing is published."
          : "Approve to start the run with the frozen payload above. Reject to discard it — nothing executes."}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={ACCENT_BUTTON}
          disabled={decided}
          onClick={() => decide(true)}
        >
          {decided && decision === true ? "Approved" : "Approve"}
        </button>
        <button
          type="button"
          className={DANGER_BUTTON}
          disabled={decided}
          onClick={() => decide(false)}
        >
          {decided && decision === false ? "Rejected" : "Reject"}
        </button>
        {onOpenInWork ? (
          <button type="button" className={WORK_LINK} onClick={onOpenInWork}>
            Open in Work
          </button>
        ) : null}
      </div>
    </section>
  );
}

/**
 * Read-only row for a decided DO approval — the audit surface for what
 * the pending list drops once a pointer resolves. An approved email
 * approval's execution stamp lands here, so a failed send shows its
 * error instead of vanishing.
 */
export function DecidedApprovalRow({ approval }: { approval: StoredApproval }): JSX.Element {
  const chip =
    approval.status === "rejected"
      ? { label: "Rejected", cls: statusChipClass("rejected") }
      : approval.execution?.status === "failed"
        ? { label: "Failed", cls: statusChipClass("error") }
        : approval.execution?.status === "unknown"
          ? { label: "Outcome unknown", cls: statusChipClass("unknown") }
          : approval.execution?.status === "executing"
            ? { label: "Publishing", cls: statusChipClass("running") }
        : approval.execution?.status === "executed"
          ? { label: "Executed", cls: statusChipClass("completed") }
          : { label: "Approved", cls: statusChipClass("running") };
  return (
    <div className="min-h-11 bg-[var(--bg)] px-4 py-3">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="text-xs font-medium text-[var(--muted-foreground-2)]">
          {storedApprovalKind(approval)}
        </span>
        <span
          className={`text-xs font-medium border rounded-[var(--radius-button)] px-2 py-0.5 shrink-0 ${chip.cls}`}
        >
          {chip.label}
        </span>
      </div>
      <p className="text-[12px] font-mono text-[var(--muted-foreground-2)] truncate mb-1">
        via {storedApprovalAgent(approval)}
        {approval.decidedBy !== undefined ? ` · ${approval.decidedBy}` : ""}
      </p>
      <p className="text-[12px] text-[var(--fg)] font-medium break-words">{approval.task}</p>
      {approval.execution?.error !== undefined ? (
        <p className="text-[12px] text-[var(--destructive)] mt-1 break-words">{approval.execution.error}</p>
      ) : null}
      <p className="text-[12px] text-[var(--muted-foreground-2)] font-mono mt-1">
        {formatTimeAgo(approval.decidedAt ?? approval.createdAt)}
      </p>
    </div>
  );
}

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
  "text-sm bg-(--primary) text-(--primary-text) hover:bg-(--button-primary-hover) font-medium min-h-11 min-w-11 px-4 rounded-full transition-colors disabled:opacity-60 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";
const DANGER_BUTTON =
  "text-sm bg-(--secondary) hover:bg-(--secondary-hover) text-(--fg) font-medium min-h-11 min-w-11 px-4 rounded-full transition-colors disabled:opacity-60 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";
const WORK_LINK =
  "ml-auto min-h-11 rounded px-2 text-xs text-(--muted-foreground-2) underline-offset-2 hover:text-(--fg) hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";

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
    <section tabIndex={-1} data-approval-id={approval.approvalId} aria-label={`${storedApprovalKind(approval)} approval`} className="bg-(--bg) p-4 outline-hidden">
      {showStages && (approval.kind === undefined || approval.kind === "run") ? (
        <RunStageRail
          className="mb-3"
          stages={runStages({
            approval: decision !== undefined ? (decision ? "approved" : "rejected") : approval.status === "approved" ? "approved" : approval.status === "rejected" ? "rejected" : "waiting",
          })}
        />
      ) : null}
      <p ref={statusRef} tabIndex={-1} role="status" className="mb-3 text-xs text-(--muted-foreground-2) outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)">
        {decided && decision !== undefined
          ? decision
            ? sandboxRun ? "Approved. The sandbox is starting." : "Approved. Work is starting."
            : "Rejected. This can't be undone."
          : lifecycle.shouldRemind
            ? "Waiting for your approval — reminder due; this request expires at 24 hours"
            : "Waiting for your approval"}
      </p>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="text-xs font-medium text-(--warning-fg)">
          {storedApprovalKind(approval)}
        </span>
        <span className="text-[12px] text-(--muted-foreground-2) font-mono">
          {formatTimeAgo(approval.createdAt)}
        </span>
      </div>
      <dl className="mb-3 grid min-w-0 gap-2 text-xs" data-testid="approval-semantic-fields">
        {presentation.fields.map((field) => (
          <div key={field.id} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-2">
            <dt className="font-semibold text-(--fg)">{field.label}</dt>
            <dd className="wrap-break-word text-(--muted-foreground-2)">{field.value}</dd>
          </div>
        ))}
      </dl>
      {approval.routine ? <p className="mb-2 text-xs font-medium">Routine: {approval.routine.name}</p> : null}
      {approval.routineRun?.dryRun ? (
        <p className="mb-2 inline-block rounded border border-(--border-1) px-2 py-0.5 text-xs">
          Test run — every write is blocked
        </p>
      ) : null}
      {storedApprovalUsesCloudComputer(approval) ? (
        <p className="mb-2 text-xs font-medium text-(--fg)">Uses a cloud computer</p>
      ) : null}
      {approval.publishPullRequest ? <p className="text-xs text-(--fg) mb-2">A pull request is requested. Publishing requires a separate approval after the changes are ready.</p> : null}
      {approval.outputArchive && <RunOutputArchivePolicy policy={approval.outputArchive} />}
      {approval.kind === "pr_publish" ? (() => {
        const payload = typeof approval.payload === "object" && approval.payload !== null && !Array.isArray(approval.payload) ? approval.payload as Record<string, unknown> : {};
        const runId = typeof payload.runId === "string" ? payload.runId : "";
        return <div className="mb-3 space-y-2 text-xs text-(--fg)">
          <p>Approve pushing this frozen snapshot and publishing its pull request.</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-all">
            {([ ["Repository", payload.repoUrl], ["Base branch", payload.baseBranch], ["Run ID", payload.runId], ["SHA-256", payload.sha256], ["Bytes", payload.bytes], ["Files", payload.fileCount] ] as const).map(([label, value]) => typeof value === "string" || typeof value === "number" ? <div key={label} className="contents"><dt className="text-(--muted-foreground-2)">{label}</dt><dd>{value}</dd></div> : null)}
          </dl>
          <div className="flex gap-3">{runId && onInspectDiff ? <button type="button" className="min-h-11 underline" onClick={() => onInspectDiff(runId)}>Inspect diff</button> : null}{runId && onOpenEvidence ? <button type="button" className="min-h-11 underline" onClick={() => onOpenEvidence(runId)}>Evidence</button> : null}</div>
        </div>;
      })() : null}
      {approval.customAgentVersion !== undefined ? <p className="text-xs text-(--muted-foreground-2) mb-1">Employee profile v{approval.customAgentVersion}</p> : null}
      {approval.expectedDeliverables?.length ? (
        <div className="text-xs text-(--muted-foreground-2) mb-2">
          <span className="font-semibold text-(--fg)">Required files in this approval:</span>
          <ul aria-label="Frozen required deliverables" className="mt-1 flex flex-col gap-1">
            {approval.expectedDeliverables.map((path) => <li key={path} className="font-mono break-all">{path}</li>)}
          </ul>
        </div>
      ) : null}
      {approval.reviewAfterPublish ? (
        <p className="text-[12px] text-(--fg) wrap-break-word mb-1">
          After the PR opens, a read-only review will run and Shiba will post its findings as a PR review.
        </p>
      ) : null}
      {approval.route ? (
        <p className="text-[12px] font-mono text-(--muted-foreground-2) wrap-break-word mb-1">
          <span className="font-semibold text-(--fg)">Model:</span> {describeRoute(approval.route)}
        </p>
      ) : null}
      {approval.envNames?.length ? (
        <p className="text-[12px] font-mono text-(--muted-foreground-2) wrap-break-word mb-1">
          <span className="font-semibold text-(--fg)">Env:</span> {approval.envNames.join(", ")}
        </p>
      ) : null}
      {approval.runSetup ? (
        <p className="text-[12px] font-mono text-(--muted-foreground-2) wrap-break-word mb-1">
          <span className="font-semibold text-(--fg)">Setup:</span> runs .shiba/setup.json initialize
        </p>
      ) : null}
      {approval.testCommand?.length ? (
        <p className="text-[12px] font-mono text-(--muted-foreground-2) wrap-break-word mb-1">
          <span className="font-semibold text-(--fg)">Tests:</span> {approval.testCommand.join(" ")}
        </p>
      ) : null}
      {conflict ? (
        <div className="rounded-lg border border-(--warning-fg) bg-(--warning-subtle) p-3 text-sm mb-2" role="status">
          <p>{conflict.actorId} is already working on {conflict.branch} in {conflict.repo} (task {conflict.runId}).</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="min-h-11 rounded-full border px-4" onClick={() => onClaimChoice?.("queue")}>Queue after it</button>
            <button type="button" className="min-h-11 rounded-full border px-4" onClick={() => onClaimChoice?.("new_branch")}>Use a new branch</button>
            <button type="button" className="min-h-11 rounded-full border px-4" onClick={() => onClaimChoice?.("cancel")}>Cancel</button>
          </div>
        </div>
      ) : null}
      <pre className="font-mono text-[12px] text-(--muted-foreground-2) bg-(--card) p-2 rounded-button border border-(--border-1) whitespace-pre-wrap wrap-break-word max-h-32 overflow-auto mb-2">
        {JSON.stringify(frozen, null, 2)}
      </pre>
      <p className="text-[12px] text-(--muted-foreground-2) mb-2">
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
            Open in All tasks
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
    <div className="min-h-11 bg-(--bg) px-4 py-3">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="text-xs font-medium text-(--muted-foreground-2)">
          {storedApprovalKind(approval)}
        </span>
        <span
          className={`text-xs font-medium border rounded-button px-2 py-0.5 shrink-0 ${chip.cls}`}
        >
          {chip.label}
        </span>
      </div>
      <p className="text-[12px] font-mono text-(--muted-foreground-2) truncate mb-1">
        via {storedApprovalAgent(approval)}
        {approval.decidedBy !== undefined ? ` · ${approval.decidedBy}` : ""}
      </p>
      <p className="text-[12px] text-(--fg) font-medium wrap-break-word">{approval.task}</p>
      {approval.execution?.error !== undefined ? (
        <p className="text-[12px] text-(--destructive) mt-1 wrap-break-word">{approval.execution.error}</p>
      ) : null}
      <p className="text-[12px] text-(--muted-foreground-2) font-mono mt-1">
        {formatTimeAgo(approval.decidedAt ?? approval.createdAt)}
      </p>
    </div>
  );
}

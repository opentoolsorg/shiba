import type { JSX } from "react";
import { LoaderCircle, X } from "lucide-react";
import type { ExecutionTarget } from "@shiba/shared";
import type { RetainedRun, RunProgressRecord, StoredApproval } from "../types";
import { pullRequestChipClass, pullRequestLabel, pullRequestPhase, statusChipClass, statusLabel } from "../ui-helpers";
import { RunDeliverables } from "./RunDeliverables";
import { RunStageRail, runStages } from "./RunStageRail";
import { RunComputerPanel } from "./RunComputerPanel";
import { SaveRunSkill } from "./SaveRunSkill";
import { RunFailureDetails } from "./RunFailureDetails";

/** Latest retained run for the active task thread — honest status, not a spinner that never ends. */
export function RunProgressCard({
  run,
  sessionId,
  onCancel,
  cancelling = false,
  publicationApprovals,
  onReviewPublication,
}: {
  run: (RunProgressRecord & { executionTarget?: ExecutionTarget; approval?: RetainedRun["approval"] }) | undefined;
  sessionId?: string;
  onCancel?: (runId: string) => void;
  cancelling?: boolean;
  /** Approvals currently loaded; only a pending pr_publish for this run is treated as awaiting review. */
  publicationApprovals?: readonly StoredApproval[];
  /** Opens that publication approval for review. It never approves from this card. */
  onReviewPublication?: (approvalId: string) => void;
}): JSX.Element | null {
  if (!run) return null;
  const target = run.executionTarget;
  const destination = target?.kind === "repository" ? `${target.repoUrl} · ${target.baseBranch}`
    : target?.kind === "artifact-workspace" ? `Artifact workspace${target.workspaceName ? ` · ${target.workspaceName}` : ""}`
    : target?.kind === "connected-app" ? `${target.connectionId} · ${target.action}` : undefined;
  const publication = run.status === "completed" && !run.pullUrl
    ? publicationApprovals?.find((item) => item.kind === "pr_publish" && item.status === "pending" && item.approvalId === `pr-publish:${run.runId}`)
    : undefined;
  const inFlight = run.status === "pending" || run.status === "running";
  const failed = run.status === "error" || run.status === "aborted" || run.status === "cancelled" || run.status === "unknown";
  const bundle = run.artifactBundle;
  let bundleUrl: string | undefined;
  if (bundle && bundle.expiresAt > Date.now()) {
    try {
      const url = new URL(bundle.downloadUrl);
      if (url.protocol === "https:" && !url.username && !url.password) bundleUrl = url.toString();
    } catch { /* Invalid download capabilities are never rendered as links. */ }
  }
  return (
    <section
      data-testid="run-progress"
      data-run-status={run.status}
      className="border border-(--border-1) rounded-lg bg-(--bg) p-4 flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-(--fg)">Run progress</h3>
<div className="flex items-center gap-2">
          <span
            className={`text-xs font-medium border px-2 py-0.5 rounded-button ${statusChipClass(run.status)}`}
          >
            {statusLabel(run.status)}
          </span>
          {inFlight && onCancel ? (
            <button
              type="button"
              onClick={() => onCancel(run.runId)}
              disabled={cancelling}
              className="inline-flex items-center gap-1 rounded-full border border-(--border-1) px-2 py-1 text-[12px] font-medium text-(--muted-foreground-1) hover:text-(--destructive) hover:border-(--destructive) disabled:opacity-60 disabled:cursor-wait"
              aria-label={`Cancel run ${run.runId}`}
            >
              {cancelling ? <LoaderCircle className="size-3 animate-spin" aria-hidden="true" /> : <X className="size-3" aria-hidden="true" />}
              {cancelling ? "Requesting…" : "Cancel run"}
            </button>
          ) : null}
        </div>
      </div>
      <p className="text-xs text-(--muted-foreground-2) line-clamp-2">{run.task}</p>
      <RunStageRail stages={runStages({ approval: run.approval ? "approved" : undefined, runStatus: run.status })} />
      {destination ? <p className="text-xs text-(--muted-foreground-2) break-all" data-testid="run-destination">Destination: {destination}</p> : null}
      {run.customAgentVersion !== undefined ? <p className="text-xs text-(--muted-foreground-2)" data-testid="run-agent-version">Employee profile v{run.customAgentVersion}</p> : null}
      {run.computer === true ? <RunComputerPanel runId={run.runId} sessionId={sessionId} status={run.status} display={run.computerDisplay} /> : null}
      {inFlight ? (
        <p className="text-xs text-(--fg) flex items-center gap-2">
          <LoaderCircle className="w-3.5 h-3.5 animate-spin text-(--text-link)" aria-hidden="true" />
          {run.status === "pending"
            ? "Waiting for approval or dispatch. Refresh if you already approved."
            : "Sandbox run in progress. Status and deliverables update as work progresses."}
        </p>
      ) : null}
      {failed && run.error ? (
        <p className="text-xs text-(--destructive) wrap-break-word" role="alert">{run.error}</p>
      ) : null}
      {failed ? <RunFailureDetails detail={run.errorDetail} reason={run.error} /> : null}
      {run.pullUrl ? (
        <div className="flex flex-wrap items-center gap-3">
          <a
            className="min-h-11 inline-flex items-center text-xs font-medium text-(--text-link) underline underline-offset-4 break-all rounded-lg focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)"
            href={run.pullUrl}
            data-testid="run-pull-link"
          >
            Open pull request
          </a>
          <span
            data-testid="run-pull-state"
            data-pr-phase={pullRequestPhase(run.pullRequest)}
            className={`text-xs font-medium border px-2 py-0.5 rounded-button ${pullRequestChipClass(pullRequestPhase(run.pullRequest))}`}
          >
            {pullRequestLabel(pullRequestPhase(run.pullRequest))}
          </span>
        </div>
      ) : publication ? (
        <div className="flex flex-wrap items-center gap-3 text-xs text-(--muted-foreground-2)" data-testid="run-publication">
          <span>Publication: awaiting review</span>
          {onReviewPublication ? (
            <button type="button" onClick={() => onReviewPublication(publication.approvalId)} className="min-h-11 font-medium text-(--text-link) underline underline-offset-4">
              Review publication
            </button>
          ) : null}
        </div>
      ) : run.publishPullRequest && run.status === "completed" ? (
        <p className="text-xs text-(--muted-foreground-2)">
          The changes are ready. Review the separate publication approval before publishing the pull request.
        </p>
      ) : null}
      {run.status === "completed" && bundle ? (
        <div className="text-xs text-(--fg)">
          {bundleUrl ? <a href={bundleUrl} referrerPolicy="no-referrer" className="min-h-11 inline-flex items-center font-medium text-(--text-link) underline underline-offset-4">Download artifacts ZIP</a>
            : <p>The artifact download link has expired or is unavailable.</p>}
          <p>{bundle.fileCount} files. Links expire after seven days.</p>
        </div>
      ) : null}
      <RunDeliverables runId={run.runId} status={run.status} expected={run.expectedDeliverables} deliverables={run.deliverables} sessionId={sessionId} />
      <SaveRunSkill key={`${sessionId ?? "default"}:${run.runId}`} runId={run.runId} status={run.status} sessionId={sessionId} />
    </section>
  );
}

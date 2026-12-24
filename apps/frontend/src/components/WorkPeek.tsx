import { X } from "lucide-react";
import { type ReactNode, useId } from "react";
import type { RetainedRun, StoredApproval } from "../types";
import { extractCompletedDiff, formatDuration, type PendingApproval, pullRequestLabel, pullRequestPhase, statusLabel } from "../ui-helpers";
import type { WorkPeekTab } from "../work-search";
import { ApprovalCard } from "./ApprovalCard";
import { BrowserPanel } from "./BrowserPanel";
import { DiffViewer } from "./DiffViewer";
import { RunDeliverables } from "./RunDeliverables";
import { RunFailureDetails } from "./RunFailureDetails";
import { RunLivePanel } from "./RunLivePanel";
import { type RunStage, RunStageRail, runStages } from "./RunStageRail";
import { UiBlockQuestions } from "./UiBlockQuestions";
import { WorkDetailModal } from "./WorkDetailModal";
import { Tabs, TabsList, TabsPanel, TabsTab } from "./ui/Tabs";
import { budgetHoldPeriodLabel, isBudgetHeldRun, runVisibilityLabel } from "./run-visibility";
import { DecidedApprovalRow, StoredApprovalCard } from "./WorkspacePanel";
import type { WorkTask } from "./WorkView";
import { viewButtonClass } from "./ui/button-classes";

const FAILED_RUN_STATUSES = new Set<RetainedRun["status"]>(["error", "aborted", "cancelled", "unknown"]);

export interface WorkPeekProps {
  onRepeat?: () => void;
  task: WorkTask;
  run?: RetainedRun;
  storedApproval?: StoredApproval;
  pendingApproval?: PendingApproval;
  tab: WorkPeekTab;
  onTabChange(tab: WorkPeekTab): void;
  onClose(): void;
  onOpenFull?(): void;
  onReviewApproval?(): void;
  /** Opens the run a publication approval covers; the peek only holds runs selected as runs. */
  onOpenRun?(runId: string, tab: "diff" | "steps"): void;
  sessionId?: string;
  notice?: ReactNode;
  decisions?: Record<string, boolean>;
  /** False while the runs owner is still fetching full payloads; a summary is not a missing diff. */
  diffReady?: boolean;
  diffError?: string | null;
  /** Server answers for decisions taken here; `queued` must never read as started. */
  decisionResults?: Record<string, string>;
  onDecideApproval?: (id: string, approved: boolean) => void;
  onDecideStoredApproval?: (approval: StoredApproval, approved: boolean, claimAction?: "queue" | "new_branch" | "cancel") => void;
  claimConflict?: { actorId: string; branch: string; repo: string; runId: string } | null;
  /** Supply existing thread/live components for the selected task, with their original scope and handlers. */
  renderContent?: (task: WorkTask, tab: WorkPeekTab) => ReactNode;
}

const TABS = [
  { id: "steps", label: "Steps" },
  { id: "approval", label: "Approval" },
  { id: "diff", label: "Diff" },
  { id: "output", label: "Output" },
] as const;
const control = viewButtonClass;

/** Elapsed time of a finished run, from its recorded timestamps; running or timeless runs have none. */
function runWorkedFor(run: RetainedRun): string | null {
  if (run.status === "pending" || run.status === "running") return null;
  if (!(run.createdAt > 0) || !(run.updatedAt > run.createdAt)) return null;
  return formatDuration(run.updatedAt - run.createdAt);
}

/** Read-only Request → Approval → Execution → Evidence progress, derived only from recorded approval and run data. */
function flowSteps(props: WorkPeekProps): RunStage[] | null {
  const { task, run, storedApproval, pendingApproval } = props;
  if (task.kind === "session") return null;
  const local = props.decisions?.[task.id];
  const recorded = storedApproval && storedApproval.status !== "pending" ? storedApproval.status === "approved" : undefined;
  const approved = run?.approval ? true : (local ?? recorded);
  return runStages({
    approval: approved === true ? "approved" : approved === false ? "rejected" : storedApproval || pendingApproval ? "waiting" : undefined,
    runStatus: run?.status,
    queued: props.decisionResults?.[task.id] === "queued",
  });
}

export function WorkPeek(props: WorkPeekProps) {
  const {
    task,
    run,
    storedApproval,
    pendingApproval,
    tab,
    onTabChange,
    onClose,
    onOpenFull,
    onReviewApproval,
    decisions = {},
    diffReady = true,
  } = props;
  const id = useId();
  const diff = run ? (extractCompletedDiff(run) ?? run.diff) : undefined;
  const decision = decisions[task.id];
  // Restored after a refresh, a decided receipt has no local decision: show only
  // what the server recorded (decision and execution status), never a live card.
  const serverDecided = storedApproval && storedApproval.status !== "pending" && decision === undefined;
  const custom = props.renderContent?.(task, tab);
  const approval = storedApproval ?? pendingApproval;
  const steps = flowSteps(props);
  // A publication approval is selected as an approval, so the covered run is found via its frozen payload.
  const frozenRunId = storedApproval?.kind === "pr_publish" && typeof storedApproval.payload === "object" && storedApproval.payload !== null ? (storedApproval.payload as { runId?: unknown }).runId : undefined;
  const publicationRunId = typeof frozenRunId === "string" && frozenRunId ? frozenRunId : undefined;
  const frozen = storedApproval?.payload ?? pendingApproval?.input;
  const threadBrowser = task.kind === "session" && props.sessionId !== undefined ? (
    <BrowserPanel sessionId={props.sessionId} />
  ) : null;
  const baseContent =
    custom ??
    (tab === "approval" ? (
      storedApproval && props.decisionResults?.[task.id] === "queued" ? (
        <div className="flex flex-col gap-3">
          <p role="status">Approved — queued behind another run on this branch. It has not started yet.</p>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap wrap-break-word rounded-lg border border-(--border-1) p-3 font-mono text-xs">
            {JSON.stringify(storedApproval.payload ?? { repoUrl: storedApproval.repoUrl, task: storedApproval.task }, null, 2)}
          </pre>
        </div>
      ) : serverDecided ? (
        <div className="flex flex-col gap-3">
          <DecidedApprovalRow approval={storedApproval} />
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap wrap-break-word rounded-lg border border-(--border-1) p-3 font-mono text-xs">
            {JSON.stringify(storedApproval.payload ?? { repoUrl: storedApproval.repoUrl, task: storedApproval.task }, null, 2)}
          </pre>
        </div>
      ) : storedApproval && props.onDecideStoredApproval ? (
        <StoredApprovalCard
          approval={storedApproval}
          decided={decision !== undefined || storedApproval.status !== "pending"}
          decision={decision}
          onDecide={props.onDecideStoredApproval}
          conflict={props.claimConflict}
          onClaimChoice={(choice) => props.onDecideStoredApproval?.(storedApproval, choice !== "cancel", choice)}
          onInspectDiff={publicationRunId && props.onOpenRun ? (runId) => props.onOpenRun?.(runId, "diff") : run ? () => onTabChange("diff") : undefined}
          onOpenEvidence={publicationRunId && props.onOpenRun ? (runId) => props.onOpenRun?.(runId, "steps") : run ? () => onTabChange("steps") : undefined}
          showStages={false}
        />
      ) : pendingApproval && props.onDecideApproval ? (
        <ApprovalCard
          approval={pendingApproval}
          decided={decision !== undefined}
          decision={decision}
          onDecideApproval={props.onDecideApproval}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <p>
            {approval
              ? "Review the frozen request before deciding."
              : "No approval request is linked to this item."}
          </p>
          {frozen !== undefined ? (
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap wrap-break-word rounded-lg border border-(--border-1) p-3 font-mono text-xs">
              {typeof frozen === "string" ? frozen : JSON.stringify(frozen, null, 2)}
            </pre>
          ) : null}
          {onReviewApproval ? (
            <button type="button" className={control} onClick={onReviewApproval}>
              Open approval review
            </button>
          ) : null}
        </div>
      )
    ) : tab === "diff" ? (
      diff ? (
        <DiffViewer diff={diff} />
      ) : !run ? (
        <p role="status">No run is linked to this item, so no diff was captured for it.</p>
      ) : props.diffError ? (
        <p role="alert">Run details could not be loaded: {props.diffError}</p>
      ) : !diffReady ? (
        <p role="status">Loading the retained diff…</p>
      ) : run.hasDiff ? (
        <p role="status">
          A diff is retained for this run, but its patch is not in the loaded payload. Open the
          full thread to inspect it.
        </p>
      ) : run.status === "running" || run.status === "pending" ? (
        <p role="status">This run is still in progress. Its patch appears here when it finishes.</p>
      ) : run.status === "completed" ? (
        <p role="status">No repository patch was captured for this run.</p>
      ) : (
        <p role="status">
          This run ended as {statusLabel(run.status).toLowerCase()} without a captured patch.
        </p>
      )
    ) : tab === "output" ? (
      run ? (
        <div className="flex flex-col gap-4">
          {run.summary ? (
            <pre className="whitespace-pre-wrap wrap-break-word font-sans text-sm">{run.summary}</pre>
          ) : (
            <p>No output summary is loaded.</p>
          )}
          {run.pullUrl ? (
            <a
              href={run.pullUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`${control} w-fit`}
            >
              Open pull request
            </a>
          ) : null}
          <p className="text-xs text-(--muted-foreground-2)">
            Run status and PR links do not establish test results or merge status.
          </p>
          <RunDeliverables
            runId={run.runId}
            status={run.status}
            expected={run.expectedDeliverables}
            deliverables={run.deliverables}
            sessionId={props.sessionId}
            onOpenEvidence={props.onOpenRun ? (runId) => props.onOpenRun?.(runId, "steps") : undefined}
          />
        </div>
      ) : (
        <p>No run deliverables are linked to this item.</p>
      )
    ) : (
      <div className="flex flex-col gap-4">
        {task.kind === "run" && task.question ? (
          <section aria-label="Question from the employee" className="flex flex-col gap-2">
            <p className="text-xs font-medium text-(--muted-foreground-1)">Waiting for your answer</p>
            <UiBlockQuestions runId={task.id} sessionId={props.sessionId} />
          </section>
        ) : null}
        {run?.error ? (
          <p role="alert" className="wrap-break-word text-(--destructive)">
            {run.error}
          </p>
        ) : null}
        {run && FAILED_RUN_STATUSES.has(run.status) ? (
          <RunFailureDetails detail={run.errorDetail} reason={run.error} />
        ) : null}
        {run?.signals?.length ? (
          <ol aria-label="Recorded run steps" className="flex flex-col gap-3">
            {run.signals.map((signal, index) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: Signal order is persisted and append-only; repeated kinds and timestamps are valid.
                key={`${signal.kind}-${signal.at}-${index}`}
                className="border-l-2 border-(--border-1) pl-3"
              >
                <p className="font-mono text-xs">{signal.kind}</p>
                <time
                  dateTime={new Date(signal.at).toISOString()}
                  className="text-xs text-(--muted-foreground-2)"
                >
                  {new Date(signal.at).toLocaleString()}
                </time>
                {signal.detail ? (
                  <p className="whitespace-pre-wrap wrap-break-word text-xs">{signal.detail}</p>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <p>
            No recorded steps are loaded. Open the full thread for its conversation and live output.
          </p>
        )}
        {run && props.sessionId !== undefined ? (
          <RunLivePanel
            key={`${props.sessionId}:${run.runId}`}
            runId={run.runId}
            sessionId={props.sessionId}
            showDiff={false}
          />
        ) : null}
        {threadBrowser}
      </div>
    ));
  const content = custom && threadBrowser ? <>{custom}{threadBrowser}</> : baseContent;

  return (
    <WorkDetailModal label={`Work inspector: ${task.title}`} onClose={onClose}>
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-(--border-1) p-4">
        <div className="min-w-0">
          <p className="break-all font-mono text-[12px] uppercase text-(--muted-foreground-2)">
            {task.kind} · {task.id}
          </p>
          <h2 className="mt-1 wrap-break-word font-serif text-2xl">{task.title}</h2>
          <p className="mt-2 text-xs">
            {run ? runVisibilityLabel(run) : task.stateLabel}
            {run?.pullUrl ? ` · ${pullRequestLabel(pullRequestPhase(run.pullRequest))}` : ""}
            {run && runWorkedFor(run) !== null ? ` · Worked for ${runWorkedFor(run)}` : ""}
          </p>
          {run?.status === "completed" && props.onRepeat ? <button type="button" className={`${control} mt-3`} onClick={props.onRepeat}>Repeat this…</button> : null}
          {steps ? (
            <RunStageRail stages={steps} className="mt-3" />
          ) : null}
          {task.routine ? <p className="mt-2 text-xs">Routine: {task.routine.name}</p> : null}
          {task.repo ? (
            <p className="mt-1 break-all font-mono text-xs text-(--muted-foreground-2)">
              {task.repo}
              {run?.baseBranch && run.executionTarget?.kind !== "artifact-workspace" && run.executionTarget?.kind !== "connected-app" ? ` · base ${run.baseBranch}` : ""}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          aria-label="Close task"
          onClick={onClose}
          className={`${control} min-w-11 shrink-0 px-0`}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </header>
      <Tabs className="flex min-h-0 flex-1 flex-col" value={tab} onValueChange={(next) => { if (next) onTabChange(next as WorkPeekTab); }}>
        <TabsList aria-label="Work inspector sections" className="shrink-0 overflow-x-auto">
          {TABS.map((item) => (
            <TabsTab key={item.id} value={item.id} className={"inline-flex min-h-11 flex-1 items-center justify-center border-b-2 border-transparent px-3 text-xs focus-visible:outline-2 focus-visible:outline-(--ring) data-selected:border-(--primary) data-selected:font-semibold"}>
              {item.label}
            </TabsTab>
          ))}
        </TabsList>
      {run && isBudgetHeldRun(run) ? (
        <div role="status" className="shrink-0 border-b border-(--border-1) px-4 py-3 text-xs">
          Execution is paused because continuing would exceed the {budgetHoldPeriodLabel(run)}. Budget override
          approval <code className="font-mono">{run.budgetHold?.approvalId}</code> must resolve before this run can continue.
        </div>
      ) : null}
      {props.notice ? (
        <div role="status" className="shrink-0 border-b border-(--border-1) px-4 py-3 text-xs">
          {props.notice}
        </div>
      ) : null}
      <TabsPanel
        key={tab}
        value={tab}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: WAI-ARIA tabs make the panel focusable so keyboard users can read and scroll its content.
        tabIndex={0}
        className="min-h-0 flex-1 overflow-auto overscroll-contain p-4 text-sm text-(--fg)"
      >
        {content}
      </TabsPanel>
      </Tabs>
      {onOpenFull ? (
        <footer className="shrink-0 border-t border-(--border-1) p-3">
          <button type="button" className={control} onClick={onOpenFull}>
            {task.kind === "approval" ? "Open approval queue" : "Open full thread"}
          </button>
        </footer>
      ) : null}
    </WorkDetailModal>
  );
}

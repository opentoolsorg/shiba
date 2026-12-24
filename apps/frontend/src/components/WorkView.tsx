import { RoutinesList, useRoutines } from "./RoutinesView";
import { routineCadence, routineInfo, type RoutineInfo } from "../routines";
import { ListChecks, Search, X } from "lucide-react";
import { type JSX, memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isRoomTask, selectTeamWorkItems, type TeamWorkFilter, type TeamWorkItem, type TeamWorkReviewerCandidate, teamWorkOwnerConversationEmployeeId, teamWorkViewerMayComplete, teamWorkWaitsForAsk } from "../team-work-items";
import { TeamWorkspaceRequestError } from "../team-workspaces-client";
import { decideTaskReviewRequest, type TaskReviewDecision } from "../work-mutations";
import { useEmployeeSurfaces } from "../employee-surfaces";
import type { StoredApprovalDecisions } from "../state/approvals";
import { type PendingQuestion, usePendingQuestions } from "../state/pending-questions";
import type { RetainedRun, StoredApproval } from "../types";
import { type PendingApproval as ChatPendingApproval, parseRepoName, pullRequestLabel, pullRequestPhase, pullRequestWorkStatus, type PullRequestPhase, statusLabel } from "../ui-helpers";
import type { WorkTaskPatch } from "../work-mutations";
import { parseWorkSearch, updateWorkSearch, type WorkPeekTab, type WorkSearchState, type WorkTaskKind } from "../work-search";
import { useRowLimit } from "../row-limit";
import { reuseSame } from "../same-answer";
import type { SessionItem } from "./SessionsSidebar";
import { AskOwner, type TaskDetailAgent, TaskDetailPanel } from "./TaskDetailPanel";
import { ViewGroup, viewButtonClass } from "./ui/ViewChrome";
import { WorkBoardView } from "./WorkBoardView";
import { WorkDetailModal } from "./WorkDetailModal";
import { WorkFilters, WorkHeader, type WorkHeaderViewMode, type WorkProblems } from "./WorkHeader";
import { WORK_LIST_GROUPS, WorkListView, WorkStatusIcon, isFailedStatus, workListGroup, type WorkStatusGroup } from "./WorkListView";
import { type OrganizationEmployee, type OrganizationUser, WorkOrganizationView } from "./WorkOrganizationView";
import { WorkPeek, type WorkPeekProps } from "./WorkPeek";
import { isBudgetHeldRun, runVisibilityLabel } from "./run-visibility";
import { WorkQuickAdd } from "./WorkQuickAdd";
import { WorkTimelineView } from "./WorkTimelineView";
import { SegmentedControlItem, SegmentedControlRoot, SegmentedControlSelection } from "./ui/Tabs";

export type WorkViewMode = WorkHeaderViewMode;

const ambiguityNotice = "This approval is claimed by more than one run, so Work won't open either one. Compare them from the board.";

function workTargetLabel({ executionTarget, repoUrl }: Pick<StoredApproval, "executionTarget" | "repoUrl">): string {
  if (executionTarget?.kind === "artifact-workspace") {
    return executionTarget.workspaceName ? `Artifact workspace · ${executionTarget.workspaceName}` : "Artifact workspace";
  }
  if (executionTarget?.kind === "connected-app") return "Connected app";
  const repository = executionTarget?.repoUrl ?? repoUrl;
  return repository?.trim() ? parseRepoName(repository) : "";
}

export interface WorkTask {
  id: string;
  kind: WorkTaskKind;
  title: string;
  repo: string;
  group: "ready" | "needs-approval" | "queued" | "running" | "pr-open" | "attention" | "done";
  stateLabel: string;
  updatedAt: number;
  createdAt?: number;
  /** Original run/session status, used to keep failure kinds distinct on the board. */
  rawStatus?: string;
  routine?: RoutineInfo;
  /** The prompt of an unanswered question the employee asked on this run. */
  question?: string;
  /** Where this run's pull request stands, when the run produced one. */
  prPhase?: PullRequestPhase;
}

export interface WorkViewProps {
  routinesEnabled?: boolean;
  routinesRefreshToken?: number;
  onRepeatTask?: (run: RetainedRun) => void;
  runs?: RetainedRun[];
  sessions?: SessionItem[];
  storedApprovals?: StoredApproval[];
  /** Polls the viewer's unanswered employee questions (personal Work only). */
  questionsEnabled?: boolean;
  /** Explicit questions; takes precedence over polling. */
  pendingQuestions?: PendingQuestion[];
  /** Already-decided approvals: a receipt stays addressable after it leaves the pending queue. */
  decidedApprovals?: StoredApproval[];
  /** The runs owner has landed a full payload, so a summary is not a missing diff. */
  runsDetailReady?: boolean;
  /** Approvals and runs have both answered once; only then is an id genuinely unknown. */
  selectionResolved?: boolean;
  /** Neither owner knows the selected id — the caller replaces the URL and explains. */
  onMissingSelection?: (task: string) => void;
  pendingApprovals?: ChatPendingApproval[];
  onSelectTask?: (id: string, kind: WorkTask["kind"]) => void;
  /** Opens a run on a given peek tab (used by publication approvals, which only know the run id). */
  onOpenRunTab?: (runId: string, tab: "diff" | "steps") => void;
  onNewTask?: () => void;
  /** Why task creation is unavailable while onNewTask is absent. */
  newTaskBlockedReason?: string;
  onQuickAddTask?: (task: string) => Promise<boolean>;
  onReviewApproval?: (approvalId: string) => void;
  /** Supplied only after current workspace membership has been verified. */
  workspaceId?: string;
  workspaceName?: string;
  currentActorId?: string;
  sharedTasks?: readonly TeamWorkItem[];
  sharedTasksLoading?: boolean;
  sharedTasksError?: string;
  /** The last refresh failed, and the tasks are the ones from before it. */
  sharedTasksStale?: boolean;
  sharedTaskMutationError?: string;
  onDismissTaskMutationError?: () => void;
  workspaceHumanReviewers?: readonly TeamWorkReviewerCandidate[];
  /** Reloads shared tasks after a failed load; the list shows Retry only when given. */
  onRetrySharedTasks?: () => void;
  onOpenSharedTask?: (task: TeamWorkItem) => void;
  /** Opens the approval review for a task; the detail panel itself never decides. Falls back to onOpenSharedTask. */
  onReviewDecision?: (task: TeamWorkItem) => void;
  onOpenTeam?: () => void;
  view?: WorkViewMode;
  onViewChange?: (view: WorkViewMode) => void;
  /** Puts the cursor in "Describe a task" once, for a New task from another page. */
  focusNewTask?: boolean;
  onNewTaskFocused?: () => void;
  /** Opens the guided setup of a team task. */
  onSetUpTeamTask?: () => void;
  employees?: OrganizationEmployee[];
  onOpenEmployee?: (id: string) => void;
  onOpenApprovals?: () => void;
  /** Problems on the Needs you page; the Needs you filter names them. */
  problems?: WorkProblems;
  onOpenChief?: () => void;
  onOpenChiefPage?: () => void;
  onHireEmployee?: () => void;
  onOpenOutputs?: () => void;
  /** Workspace scope: resolves to the created task, or null on failure (draft is kept). `patch` holds only optional fields the user filled in. */
  onCreateTask?: (title: string, patch?: WorkTaskPatch) => Promise<TeamWorkItem | null>;
  onUpdateTask?: (id: string, patch: WorkTaskPatch, expectedVersion?: number) => unknown;
  onArchiveTask?: (id: string) => unknown;
  onCommentTask?: (id: string, text: string) => unknown;
  /** Opens an employee owner's page with the task brief; only offered for tasks whose owner the viewer may chat with. */
  onOpenOwnerConversation?: (task: TeamWorkItem, employeeId: string) => void;
  /** Opens an employee owner's chat with this task as the message; the person sends it. */
  onAskOwner?: (task: TeamWorkItem, employeeId: string) => void;
  /** Owner/reviewer candidates for the task detail panel. */
  agents?: readonly TaskDetailAgent[];
  /** Signed-in user for the Organization chart heading. */
  user?: OrganizationUser;
  /** Existing approval handlers are passed through unchanged to the existing cards. */
  onDecideApproval?: WorkPeekProps["onDecideApproval"];
  /** Decisions on tool-call approvals taken in this session. */
  toolApprovalDecisions?: Record<string, boolean>;
  /** The approvals owner's decision state: optimistic decisions, claim conflicts and server receipts. */
  storedApprovalDecisions?: StoredApprovalDecisions;
  /** The runs owner's load error, so the inspector never mistakes a failed load for no diff. */
  runsError?: string | null;
  /** Scope used by existing deliverable links; never guessed from a run id. */
  peekSessionId?: string;
  /** Existing app feedback must remain visible above the modal's inert background. */
  peekNotice?: ReactNode;
  /** Embed the selected thread's existing StepTimeline/RunLivePanel or fully loaded diff. */
  renderPeekContent?: (task: WorkTask, tab: WorkPeekTab) => ReactNode;
  /** Router adapter: receive the complete next Work state, preserving caller-owned search keys. */
  onSearchChange?: (state: WorkSearchState) => void;
  /** Normalizes an address the browser just loaded or restored; it must not add a history entry. */
  onSearchRestore?: (state: WorkSearchState) => void;
  /** A new server-confirmed handoff may select an item without changing sessions. */
  requestedState?: WorkSearchState;
}

// replaceState keeps the app router's own history steps (one per page) untouched.
function writeWorkUrl(state: WorkSearchState): void {
  const params = updateWorkSearch(new URLSearchParams(window.location.search), state);
  const search = params.toString();
  const next = `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`;
  if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(window.history.state, "", next);
  }
}

const personalTaskKey = (task: WorkTask) => `${task.kind}:${task.id}`;
function recordedDay(timestamp?: number): string | undefined {
  if (!timestamp) return undefined;
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return undefined;
  // Match the Timeline's local calendar and the inspector's local step timestamps.
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// The shell is nested inside the app frame, so it fills its parent instead of the viewport.
const SHELL_STYLE = { height: "100%", padding: 0, background: "transparent" } as const;

function workShell(card: JSX.Element, detail?: { panel: JSX.Element; onClose: () => void }): JSX.Element {
  return (
    <div className="shiba-work-shell min-w-0 flex-1" style={SHELL_STYLE} data-work-surface tabIndex={-1} data-detail={detail ? "open" : undefined}>
      {card}
      {detail ? (
        <WorkDetailModal label="Task inspector" onClose={detail.onClose} compact>{detail.panel}</WorkDetailModal>
      ) : null}
    </div>
  );
}

const STATUS_GROUPS = [
  { id: "ready", name: "Ready", dotClass: "bg-(--muted-foreground-3)" },
  { id: "needs-approval", name: "Needs approval", dotClass: "bg-(--warning-fg)" },
  { id: "queued", name: "Queued", dotClass: "bg-(--muted-foreground-2)" },
  { id: "running", name: "Running", dotClass: "bg-(--primary) animate-pulse-subtle" },
  { id: "pr-open", name: "PR linked", dotClass: "bg-(--success)" },
  { id: "attention", name: "Needs attention", dotClass: "bg-(--destructive)" },
  { id: "done", name: "Completed", dotClass: "bg-(--muted-foreground-3)" },
] as const;

/** One status mapping for Board and Timeline so cancelled, PR open and needs-provider read the same in both. */
function workStatus(task: WorkTask, approvalStatus: "needs-approval" | "waiting-approval"): string {
  if (task.group === "ready") return "ready";
  if (task.group === "needs-approval") return approvalStatus;
  if (task.group === "running") return "running";
  if (task.group === "queued") return "pending";
  if (task.group === "pr-open") return pullRequestWorkStatus(task.prPhase ?? "linked");
  if (task.prPhase === "merged" || task.prPhase === "closed") return pullRequestWorkStatus(task.prPhase);
  if (task.group === "attention") return task.rawStatus ?? "unknown";
  return "completed";
}


const PERSONAL_LIST_GROUPS: readonly { id: WorkStatusGroup; label: string }[] = [
  { id: "failed", label: "Failed" },
  ...WORK_LIST_GROUPS,
];

function personalListGroup(task: WorkTask): WorkStatusGroup {
  if (task.group === "done") return "done";
  if (task.group === "attention" && isFailedStatus(task.rawStatus)) return "failed";
  if (task.group === "needs-approval" || task.group === "pr-open" || task.group === "attention") return "in_review";
  if (task.group === "running") return "in_progress";
  if (task.group === "ready" || task.group === "queued") return "todo";
  return "backlog";
}

export function WorkView(props: WorkViewProps): JSX.Element {
  const { view: controlledView, onViewChange } = props;
  // Read browser state after hydration so the first client paint matches the server.
  const [internalView, setInternalView] = useState<WorkViewMode>("list");
  const [selection, setSelection] = useState<Pick<WorkSearchState, "task" | "taskKind" | "tab">>({ task: null, tab: "steps" });
  const [urlReady, setUrlReady] = useState(false);
  const view = controlledView ?? internalView;
  const setView = useCallback((mode: WorkViewMode) => {
    setInternalView(mode);
    onViewChange?.(mode);
  }, [onViewChange]);
  const onViewChangeRef = useRef(onViewChange);
  onViewChangeRef.current = onViewChange;
  const urlRestore = useRef(false);
  useEffect(() => {
    const read = (initial = false) => {
      urlRestore.current = true;
      const state = parseWorkSearch(new URLSearchParams(window.location.search));
      setInternalView(state.view);
      setSelection({ task: state.task, taskKind: state.taskKind, tab: state.tab });
      if (!initial || new URLSearchParams(window.location.search).has("view")) onViewChangeRef.current?.(state.view);
      setUrlReady(true);
    };
    read(true);
    const onPop = () => read();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    if (!props.requestedState) return;
    const state = props.requestedState;
    setInternalView(state.view);
    onViewChangeRef.current?.(state.view);
    setSelection({ task: state.task, taskKind: state.taskKind, tab: state.tab });
    setUrlReady(true);
  }, [props.requestedState]);
  const onSearchChangeRef = useRef(props.onSearchChange);
  onSearchChangeRef.current = props.onSearchChange;
  const onSearchRestoreRef = useRef(props.onSearchRestore);
  onSearchRestoreRef.current = props.onSearchRestore;
  useEffect(() => {
    if (!urlReady) return;
    const state = { view, ...selection };
    const restore = urlRestore.current;
    urlRestore.current = false;
    const writer = (restore ? onSearchRestoreRef.current : undefined) ?? onSearchChangeRef.current;
    if (writer) writer(state);
    else writeWorkUrl(state);
  }, [view, selection, urlReady]);
  const setTaskId = useCallback((task: string | null) => setSelection({ task, tab: "steps" }), []);
  const setPersonalTask = useCallback((task: WorkTask, tab: WorkPeekTab = task.kind === "approval" ? "approval" : "steps") => {
    setSelection({ task: task.id, taskKind: task.kind, tab });
  }, []);
  const previousScope = useRef(props.workspaceId);
  useEffect(() => {
    if (previousScope.current === props.workspaceId) return;
    previousScope.current = props.workspaceId;
    setSelection({ task: null, tab: "steps" });
  }, [props.workspaceId]);

  const scoped = { ...props, view, onViewChange: setView };
  // A distinct component/key prevents personal drafts and team filters crossing scopes.
  return props.workspaceId ? (
    <TeamWorkView key={props.workspaceId} {...scoped} workspaceId={props.workspaceId} taskId={selection.task} onTaskChange={setTaskId} />
  ) : (
    <PersonalWorkView {...scoped} selection={selection} onOpenPeek={setPersonalTask} onClosePeek={() => setTaskId(null)} onPeekTabChange={(tab) => setSelection((current) => ({ ...current, tab }))} />
  );
}

interface PersonalWorkViewProps extends WorkViewProps {
  selection: Pick<WorkSearchState, "task" | "taskKind" | "tab">;
  onOpenPeek(task: WorkTask, tab?: WorkPeekTab): void;
  onClosePeek(): void;
  onPeekTabChange(tab: WorkPeekTab): void;
}

/** Shown in place of the list, board and timeline when runs failed to load and nothing is cached, so a failure never reads as "no tasks". */
function TasksLoadFailed(): JSX.Element {
  return (
    <div role="alert" className="flex min-h-[280px] flex-1 flex-col items-center justify-center p-8 text-center">
      <h3 className="text-sm font-bold text-(--fg)">Tasks couldn't load</h3>
      <p className="mt-1 max-w-sm wrap-break-word text-sm text-(--muted-foreground-1)">
        Reload the page to try again.
      </p>
    </div>
  );
}

/** Memoized: this list can hold hundreds of runs, and most updates change none of them. */
const PersonalTaskRow = memo(function PersonalTaskRow({ task, canReview, onOpenPeek }: { task: WorkTask; canReview: boolean; onOpenPeek: PersonalWorkViewProps["onOpenPeek"] }): JSX.Element {
  return (
    <div className="border-b border-(--border-1) last:border-b-0">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => onOpenPeek(task)}
          aria-haspopup="dialog"
          className="grid min-h-11 min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 rounded px-3 py-2 text-left hover:bg-(--card-hover) focus-visible:outline-2 focus-visible:outline-(--ring) sm:flex"
        >
          <WorkStatusIcon group={personalListGroup(task)} className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 text-[13px] text-(--fg) wrap-anywhere">{task.title}</span>
          <span className="col-start-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 sm:justify-end">
            {task.routine ? <span title={`Routine: ${task.routine.name}`} className="rounded border border-(--border-1) px-2 py-0.5 text-[12px]">Routine · {routineCadence(task.routine.schedule, task.routine.timezone)}</span> : null}
            {task.repo ? <span className="min-w-0 text-xs text-(--muted) wrap-anywhere">{task.repo}</span> : null}
            <span className="rounded-full bg-(--section) px-2 py-0.5 text-[12px] text-(--muted-foreground-1)">{task.stateLabel}</span>
          </span>
        </button>
        {task.group === "needs-approval" && task.rawStatus !== "needs-provider" && canReview ? (
          <button type="button" onClick={() => onOpenPeek(task, "approval")} className={viewButtonClass}>
            Review
          </button>
        ) : null}
      </div>
    </div>
  );
});

function PersonalWorkView(props: PersonalWorkViewProps): JSX.Element {
  const {
    runs = [],
    sessions = [],
    storedApprovals = [],
    decidedApprovals = [],
    pendingApprovals = [],
    onSelectTask,
    onNewTask,
    onQuickAddTask,
    onReviewApproval,
    view: activeView = "list",
    onViewChange: setView = () => {},
    employees = [],
    onOpenEmployee,
    onOpenApprovals,
    onOpenChief,
    onOpenChiefPage,
    onHireEmployee,
    onOpenOutputs,
  } = props;

  const routineState = useRoutines(Boolean(props.routinesEnabled), props.routinesRefreshToken);
  const polledQuestions = usePendingQuestions(Boolean(props.questionsEnabled) && props.pendingQuestions === undefined);
  const questions = props.pendingQuestions ?? polledQuestions;
  const [showRoutines, setShowRoutines] = useState(false);
  const [filterQuery, setFilterQuery] = useState("");
  const [filter, setFilter] = useState<TeamWorkFilter>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const focusSearch = useCallback((input: HTMLInputElement | null) => { input?.focus(); }, []);

  /** A row whose task did not change keeps its object, so it is not drawn again. */
  const lastTasks = useRef<WorkTask[]>([]);
  const tasks = useMemo(() => {
    const map = new Map<string, WorkTask>();
    for (const a of storedApprovals) {
      if (a.status !== "pending") continue;
      map.set(`approval-${a.approvalId}`, { id: a.approvalId, kind: "approval", title: a.task || "Pending approval request", repo: workTargetLabel(a), group: "needs-approval", stateLabel: "Needs approval", updatedAt: a.createdAt, routine: a.routine });
    }
    // Chat approval metadata has no timestamp or repository; keep unknown values undated.
    for (const p of pendingApprovals) {
      const key = `approval-${p.approvalId}`;
      if (!map.has(key)) map.set(key, { id: p.approvalId, kind: "approval", title: `Approve tool: ${p.tool}`, repo: "", group: "needs-approval", stateLabel: "Needs approval", updatedAt: 0 });
    }
    for (const r of runs) {
      if (r.archivedAt !== undefined) continue;
      const prPhase = r.status === "completed" && r.pullUrl ? pullRequestPhase(r.pullRequest) : undefined;
      const prSettled = prPhase === "merged" || prPhase === "closed";
      const group: WorkTask["group"] = r.status === "pending" ? "queued" : r.status === "running" ? "running" : r.status !== "completed" ? "attention" : prPhase && !prSettled ? "pr-open" : "done";
      const stateLabel = isBudgetHeldRun(r) ? runVisibilityLabel(r) : group === "attention" ? statusLabel(r.status) : prPhase ? pullRequestLabel(prPhase) : STATUS_GROUPS.find((g) => g.id === group)!.name;
      map.set(`run-${r.runId}`, { id: r.runId, kind: "run", title: r.task || "Untitled run", repo: workTargetLabel(r), group, stateLabel, createdAt: r.createdAt, updatedAt: r.updatedAt || r.createdAt, rawStatus: r.status, routine: r.routine, ...(prPhase ? { prPhase } : {}) });
    }
    const runIds = new Set(runs.map((r) => r.runId));
    for (const s of sessions) {
      if (s.id === "default" || runIds.has(s.id)) continue;
      const group: WorkTask["group"] = s.status === "waiting-approval" || s.status === "needs-approval" ? "needs-approval" : s.status === "running" || s.status === "live" || s.live ? "running" : s.status === "pending" || s.status === "queued" ? "queued" : s.status === "completed" ? "done" : s.status === "ready" ? "ready" : "attention";
      map.set(`session-${s.id}`, { id: s.id, kind: "session", title: s.title || "Untitled thread", repo: s.repoName || "", group, stateLabel: statusLabel(s.status), updatedAt: s.updatedAt, rawStatus: s.status });
    }
    for (const record of routineState.routines) {
      const info = routineInfo(record);
      for (const task of map.values()) {
        if (record.occurrences?.some((item) => task.kind === "run" ? item.runId === task.id || Boolean(item.approvalId && `agent-tool:${item.approvalId}` === task.id) : item.approvalId === task.id) ||
            task.kind === "approval" && storedApprovals.some((item) => item.approvalId === task.id && item.threadKey === `automation:${record.id}`)) task.routine = info;
      }
    }
    for (const question of questions) {
      const task = map.get(`run-${question.runId}`);
      // A finished run no longer waits on its question, even if the card was never answered.
      if (!task || task.rawStatus === "completed" || task.group === "done" || isFailedStatus(task.rawStatus)) continue;
      task.question = question.prompt;
      task.stateLabel = "Question for you";
      task.updatedAt = Math.max(task.updatedAt, question.updatedAt);
    }
    lastTasks.current = reuseSame(lastTasks.current, Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt));
    return lastTasks.current;
  }, [runs, sessions, storedApprovals, pendingApprovals, routineState.routines, questions]);

  const q = filterQuery.trim().toLowerCase();
  const needsYou = tasks.filter((task) => task.group === "needs-approval" || task.question);
  const filteredTasks = (filter === "needs-you" ? needsYou : tasks).filter((t) => !q || `${t.title} ${t.repo} ${t.stateLabel}`.toLowerCase().includes(q));
  const openCount = tasks.filter((task) => personalListGroup(task) !== "done").length;
  const selectedTask = tasks.find((task) => task.id === props.selection.task && (!props.selection.taskKind || task.kind === props.selection.taskKind));
  // A decided approval leaves the pending queue, but its receipt stays
  // addressable — resolved only from the authorized decided list, never guessed.
  const decidedReceipt = useMemo<WorkTask | undefined>(() => {
    const id = props.selection.task;
    if (!id || (props.selection.taskKind && props.selection.taskKind !== "approval")) return undefined;
    const approval = decidedApprovals.find((item) => item.approvalId === id);
    if (!approval) return undefined;
    const rejected = approval.status === "rejected";
    return {
      id: approval.approvalId,
      kind: "approval",
      title: approval.task || "Decided approval",
      repo: workTargetLabel(approval),
      group: rejected ? "attention" : "done",
      stateLabel: rejected ? "Rejected" : "Approved",
      createdAt: approval.createdAt,
      updatedAt: approval.decidedAt ?? approval.createdAt,
      routine: approval.routine,
    };
  }, [decidedApprovals, props.selection.task, props.selection.taskKind]);
  const selected = selectedTask ?? decidedReceipt;
  // Two runs claiming one approval is evidence of nothing: show the receipt, open neither.
  const ambiguousRun =
    props.selection.taskKind !== "run" && props.selection.taskKind !== "session" && Boolean(props.selection.task) &&
    runs.filter((item) => item.approval?.approvalId === props.selection.task).length > 1;
  const storedDecisions = props.storedApprovalDecisions?.decisions;
  const storedReceipts = props.storedApprovalDecisions?.receipts;
  const approvalDecisions = useMemo(
    () => ({ ...props.toolApprovalDecisions, ...storedDecisions }),
    [props.toolApprovalDecisions, storedDecisions],
  );
  const approvalDecisionResults = useMemo(
    () => Object.fromEntries(Object.entries(storedReceipts ?? {}).map(([id, receipt]) => [id, receipt.result])),
    [storedReceipts],
  );
  // A decision taken in this session is itself a receipt: the approval leaves
  // the pending queue before its run exists, so the selection must survive
  // that gap instead of being cleared as unknown.
  const decidedLocally = props.selection.task
    ? approvalDecisions[props.selection.task] !== undefined
    : false;
  // Ambiguous run linkage is a known state too: keep the selector and its notice.
  const selectionKnown = Boolean(selected) || decidedLocally || ambiguousRun;
  const resolvedSelection = useRef<string | null>(null);
  const selectionKey = JSON.stringify([props.selection.taskKind, props.selection.task]);
  useEffect(() => {
    if (selectionKnown) resolvedSelection.current = selectionKey;
    else if (resolvedSelection.current === selectionKey) props.onClosePeek();
  }, [selectionKnown, selectionKey, props.onClosePeek]);
  // Lists that settled before this selection appeared cannot prove it unknown:
  // both owners must answer again after it was selected.
  const [answeredBaseline, setAnsweredBaseline] = useState({ key: selectionKey, decided: props.decidedApprovals, runs: props.runs });
  if (answeredBaseline.key !== selectionKey) setAnsweredBaseline({ key: selectionKey, decided: props.decidedApprovals, runs: props.runs });
  const answeredSinceSelection =
    answeredBaseline.key === selectionKey &&
    answeredBaseline.decided !== props.decidedApprovals &&
    answeredBaseline.runs !== props.runs;
  // An id neither owner knows is not a task to show: report it so the caller
  // replaces the URL instead of leaving a stale selector behind.
  const missingSelectionKey =
    props.selection.task && !selectionKnown && props.selectionResolved && answeredSinceSelection
      ? selectionKey
      : null;
  const reportedMissingSelection = useRef<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (selected) setUnavailable(false);
  }, [selected]);
  useEffect(() => {
    if (!missingSelectionKey) {
      reportedMissingSelection.current = null;
      return;
    }
    if (reportedMissingSelection.current === missingSelectionKey) return;
    reportedMissingSelection.current = missingSelectionKey;
    setUnavailable(true);
    props.onMissingSelection?.(props.selection.task!);
  }, [missingSelectionKey, props.selection.task, props.onMissingSelection]);

  const handleOpenTask = useCallback((id: string) => {
    const task = tasks.find((t) => personalTaskKey(t) === id);
    if (task) {
      props.onOpenPeek(task);
    }
  }, [tasks, props.onOpenPeek]);
  const handleReviewTask = (id: string) => {
    const task = tasks.find((item) => personalTaskKey(item) === id);
    if (task) props.onOpenPeek(task, "approval");
  };

  const rowLimit = useRowLimit(filteredTasks.length);
  const boardTasks = useMemo(() => {
    return filteredTasks.map((t) => ({
      id: personalTaskKey(t),
      title: t.title,
      status: t.group === "attention" ? "attention" : workStatus(t, "needs-approval"),
      updatedAt: t.updatedAt,
      repoName: t.repo,
    }));
  }, [filteredTasks]);

  const timelineTasks = useMemo(() => {
    return filteredTasks.map((t) => ({
      id: personalTaskKey(t),
      title: t.title,
      status: workStatus(t, "waiting-approval"),
      updatedAt: t.updatedAt,
      repoName: t.repo,
      startDate: recordedDay(t.createdAt),
      endDate: recordedDay(t.updatedAt),
    }));
  }, [filteredTasks]);

  // A failed runs load with nothing cached is not an empty list: never show "No tasks yet" or "0 open" for it.
  const tasksLoadFailed = Boolean(props.runsError) && tasks.length === 0;
  const card = (
    <div className="shiba-main-card h-full text-(--fg)">
      <WorkHeader
        countLabel={tasksLoadFailed ? undefined : `${openCount} open`}
        searchOpen={searchOpen}
        onSearch={() => {
          setSearchOpen((prev) => !prev);
          if (searchOpen) setFilterQuery("");
        }}
        newTask={{ onNewTask: onNewTask ?? (() => {}), disabled: !onNewTask, disabledReason: props.newTaskBlockedReason }}
        activeView={activeView}
        onViewChange={setView}
      />
      {activeView !== "organization" && !showRoutines ? <WorkFilters filter={filter} onFilterChange={setFilter} needsYou={needsYou.length} problems={props.problems} /> : null}
      {ambiguousRun && !selected ? <div role="status" className="border-b border-(--border-1) px-4 py-2 text-xs">{ambiguityNotice}</div> : null}
      {unavailable ? <div role="status" className="flex items-center justify-between gap-3 border-b border-(--border-1) px-4 py-2 text-xs">
        <p>That item isn't available in this workspace. It may belong to another workspace or have been removed.</p>
        <button type="button" className={viewButtonClass} onClick={() => setUnavailable(false)}>Dismiss</button>
      </div> : null}
      {props.selection.task && !selectionKnown ? <div role="status" className="flex items-center justify-between gap-3 border-b border-(--border-1) px-4 py-2 text-xs">
        <p>The selected item is not in the currently loaded work list.</p>
        <button type="button" className={viewButtonClass} onClick={props.onClosePeek}>Clear selection</button>
      </div> : null}

      {searchOpen ? (
        <div className="px-4 py-2 border-b border-(--border-1) flex items-center gap-2 shrink-0 bg-zinc-50/50 dark:bg-zinc-800/40">
          <Search className="size-4 text-(--muted-foreground-3) shrink-0" aria-hidden="true" />
          <input
            id="work-search"
            type="search"
            aria-label="Filter tasks"
            placeholder="Filter tasks…"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            ref={focusSearch}
            className="min-h-11 lg:min-h-8 w-full bg-transparent text-base sm:text-sm outline-hidden placeholder:text-(--muted-foreground-3) text-(--fg)"
          />
          <button
            type="button"
            aria-label="Close search"
            onClick={() => {
              setSearchOpen(false);
              setFilterQuery("");
            }}
            className="size-11 lg:size-7 rounded-md flex items-center justify-center text-(--muted-foreground-3) hover:text-(--muted-foreground-1)"
          >
            <X className="size-4" />
          </button>
        </div>
      ) : null}

      {props.routinesEnabled ? <div className="border-b border-(--border-1) px-4 py-1 sm:py-2">
        <SegmentedControlRoot aria-label="Tasks filter" value={showRoutines ? "routines" : "tasks"} onValueChange={(next) => setShowRoutines(next === "routines")}>
          <SegmentedControlSelection />
          <SegmentedControlItem value="tasks" className={`${viewButtonClass} text-sm!`}>Tasks</SegmentedControlItem>
          <SegmentedControlItem value="routines" className={`${viewButtonClass} text-sm!`}>Routines</SegmentedControlItem>
        </SegmentedControlRoot>
      </div> : null}
      {showRoutines ? <RoutinesList {...routineState} onChanged={routineState.refresh} showReminders employees={employees.map((employee) => ({ id: employee.id, name: employee.name }))} /> : <>
      {/* Main body by view */}
      {activeView === "list" ? (
        <section aria-label="List view" className="flex-1 overflow-y-auto px-4 pb-4 min-h-0 flex flex-col">
          {tasksLoadFailed ? (
            <TasksLoadFailed />
          ) : tasks.length === 0 ? (
            <div className="flex min-h-[280px] flex-1 flex-col items-center justify-center p-8 text-center select-none">
              <ListChecks
                className="mb-2 h-8 w-8 stroke-[1.5] text-(--muted-foreground-3)"
                aria-hidden="true"
              />
              <h3 className="text-sm font-bold text-(--fg)">
                No tasks yet
              </h3>
              {onNewTask ? (
                <>
                  <p className="mt-1 text-sm text-(--muted-foreground-1)">
                    Each task starts its own thread.
                  </p>
                  <button type="button" onClick={onNewTask} className={`mt-3 ${viewButtonClass}`}>
                    Describe a new task
                  </button>
                </>
              ) : null}
            </div>
          ) : filteredTasks.length === 0 ? (
            <WorkEmptyState searching={q.length > 0} filter={filter} />
          ) : (
            <div className="flex flex-col gap-4">
              {PERSONAL_LIST_GROUPS.map((group) => {
                const grouped = filteredTasks.filter((t) => personalListGroup(t) === group.id);
                if (!grouped.length) return null;
                return (
                  <section key={group.id} aria-label={`${group.label} - ${grouped.length}`}>
                    <ViewGroup title={group.label} count={grouped.length} icon={<WorkStatusIcon group={group.id} className="size-3.5" />}>
                      {grouped.slice(0, rowLimit).map((task) => <PersonalTaskRow key={`${task.kind}-${task.id}`} task={task} canReview={onReviewApproval !== undefined} onOpenPeek={props.onOpenPeek} />)}
                    </ViewGroup>
                  </section>
                );
              })}
            </div>
          )}
        </section>
      ) : activeView === "board" ? (
        <section aria-label="Board view" className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {tasksLoadFailed ? (
            <TasksLoadFailed />
          ) : (
            <WorkBoardView
              execution
              agents={props.agents}
              tasks={boardTasks}
              onOpen={handleOpenTask}
              onReview={handleReviewTask}
              className="h-full"
            />
          )}
        </section>
      ) : activeView === "timeline" ? (
        <section aria-label="Timeline view" className="flex-1 flex flex-col min-h-0 overflow-y-auto px-4 pb-4">
          {tasksLoadFailed ? (
            <TasksLoadFailed />
          ) : (
            <>
              <p className="py-2 text-xs text-(--muted-foreground-2)">Recorded activity dates, from creation to last update. Bars do not indicate scheduled duration or progress.</p>
              <WorkTimelineView
                tasks={timelineTasks}
                onOpen={handleOpenTask}
                onReview={handleReviewTask}
                className="h-full"
              />
            </>
          )}
        </section>
      ) : (
        <section aria-label="Organization view" className="flex-1 flex flex-col min-h-0 overflow-y-auto">
          <WorkOrganizationView
            employees={employees}
            onOpen={onOpenEmployee}
            onOpenApprovals={onOpenApprovals}
            onOpenChief={onOpenChief}
            onOpenChiefPage={onOpenChiefPage}
            onHireEmployee={onHireEmployee}
            onOpenOutputs={onOpenOutputs}
            user={props.user}
          />
        </section>
      )}
      {/* Bottom-docked task composer for the work surface. */}
      <div className="shrink-0 px-3 pb-3 sm:px-4 sm:pb-4">
        <WorkQuickAdd
          onSubmit={(text, patch) => onQuickAddTask?.(patch?.objective ? `${text}\n${patch.objective}` : text)}
          disabled={!onQuickAddTask}
        />
      </div>
      </>}
    </div>
  );
  return <>
    {workShell(card)}
    {selected ? <WorkPeek
      key={`${selected.kind}:${selected.id}`}
      task={selected}
      onRepeat={props.onRepeatTask && selected.kind === "run" ? () => {
        const run = runs.find((item) => item.runId === selected.id);
        if (run) { props.onClosePeek(); props.onRepeatTask?.(run); }
      } : undefined}
      run={selected.kind === "run" ? runs.find((run) => run.runId === selected.id) : undefined}
      storedApproval={selected.kind === "approval" ? (storedApprovals.find((approval) => approval.approvalId === selected.id) ?? decidedApprovals.find((approval) => approval.approvalId === selected.id)) : undefined}
      pendingApproval={selected.kind === "approval" ? pendingApprovals.find((approval) => approval.approvalId === selected.id) : undefined}
      tab={props.selection.tab}
      onTabChange={props.onPeekTabChange}
      onClose={props.onClosePeek}
      onOpenFull={onSelectTask ? () => onSelectTask(selected.id, selected.kind) : undefined}
      onReviewApproval={onReviewApproval ? () => onReviewApproval(selected.id) : undefined}
      onOpenRun={props.onOpenRunTab}
      sessionId={props.peekSessionId}
      notice={ambiguousRun ? ambiguityNotice : props.peekNotice}
      decisions={approvalDecisions}
      decisionResults={approvalDecisionResults}
      diffReady={props.runsDetailReady !== false}
      diffError={props.runsError}
      onDecideApproval={props.onDecideApproval}
      onDecideStoredApproval={props.storedApprovalDecisions?.decide}
      claimConflict={selected.kind === "approval" ? props.storedApprovalDecisions?.conflicts[selected.id] ?? null : null}
      renderContent={props.renderPeekContent}
    /> : null}
  </>;
}

const EMPTY_TITLE: Record<TeamWorkFilter, string> = {
  all: "No tasks yet",
  assigned: "No tasks are assigned to you",
  "needs-you": "No tasks need you",
};

function WorkEmptyState({ searching, filter }: { searching: boolean; filter: TeamWorkFilter }): JSX.Element {
  return (
    <div className="flex flex-1 items-center justify-center px-6 py-16" data-testid="work-empty">
      <div className="max-w-sm text-center select-none">
        <ListChecks className="mx-auto mb-3 size-[22px] text-(--muted-foreground-3)" strokeWidth={1.5} aria-hidden="true" />
        <h2 className="text-sm font-medium text-(--fg)">{searching ? "Nothing matches" : EMPTY_TITLE[filter]}</h2>
        <p className="mt-1 text-sm leading-6 text-(--muted-foreground-1)">
          {searching ? "Try another search." : filter === "all" ? "Tasks added to the workspace are shared with its members." : "Choose All to see every task."}
        </p>
      </div>
    </div>
  );
}

interface TeamWorkViewProps extends WorkViewProps {
  workspaceId: string;
  taskId: string | null;
  onTaskChange: (id: string | null) => void;
}

function TeamWorkView(props: TeamWorkViewProps): JSX.Element {
  const {
    workspaceId,
    currentActorId,
    sharedTasks = [],
    sharedTasksLoading = false,
    sharedTasksError,
    sharedTasksStale = false,
    sharedTaskMutationError,
    onDismissTaskMutationError,
    workspaceHumanReviewers = [],
    onRetrySharedTasks,
    view = "list",
    onViewChange = () => {},
    onCreateTask,
    onUpdateTask: saveTask,
    onArchiveTask,
    onCommentTask,
    agents = [],
    employees = [],
    onOpenEmployee,
    onOpenApprovals,
    onOpenChief,
    onOpenChiefPage,
    onHireEmployee,
    onOpenOutputs,
    user,
    taskId,
    onTaskChange,
  } = props;
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [filter, setFilter] = useState<TeamWorkFilter>("all");
  /** The task that was just made for or given to an AI employee: one note says that it does not start. */
  const [askTaskId, setAskTaskId] = useState<string | null>(null);
  const quickAddRef = useRef<HTMLDivElement>(null);
  const focusSearch = useCallback((input: HTMLInputElement | null) => { input?.focus(); }, []);
  useEffect(() => {
    const newTaskKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "c" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (typeof target?.closest === "function" && target.closest("input, textarea, select, [contenteditable='true']")) return;
      const input = quickAddRef.current?.querySelector("textarea");
      if (!input) return;
      event.preventDefault();
      input.focus();
    };
    document.addEventListener("keydown", newTaskKey);
    return () => document.removeEventListener("keydown", newTaskKey);
  }, []);
  const { focusNewTask, onNewTaskFocused } = props;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the box is on screen only outside Organization, so a view change tries again.
  useEffect(() => {
    if (!focusNewTask) return;
    // After the search dialog has given focus back.
    const timer = window.setTimeout(() => {
      const input = quickAddRef.current?.querySelector("textarea");
      if (!input) return;
      input.focus();
      onNewTaskFocused?.();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [focusNewTask, onNewTaskFocused, view]);

  // An authorization/loading failure must never leave cached room data visible.
  const agentNames = new Map(agents.map((agent) => [agent.id, agent.name]));
  const [decided, setDecided] = useState<ReadonlyMap<string, TeamWorkItem>>(new Map());
  const withDecisions = sharedTasks.map((task) => {
    const local = decided.get(task.id);
    if (!local || local.updatedAt < task.updatedAt || (local.version ?? 0) < (task.version ?? 0)) return task;
    return { ...task, ...local, viewerIsAdmin: task.viewerIsAdmin };
  });
  const decideReview = async (selected: TeamWorkItem, decision: TaskReviewDecision) => {
    if (selected.version === undefined && onRetrySharedTasks) {
      onRetrySharedTasks();
      throw new Error("Task details are refreshing. Review the latest version and retry.");
    }
    try {
      const task = await decideTaskReviewRequest(workspaceId, selected.id, decision, selected.version);
      setDecided((previous) => new Map(previous).set(task.id, task));
    } catch (error) {
      if (error instanceof TeamWorkspaceRequestError && error.status === 409) onRetrySharedTasks?.();
      throw error;
    }
  };
  const select = (next: TeamWorkFilter) => selectTeamWorkItems(sharedTasksError ? [] : withDecisions, workspaceId, next, currentActorId).map((task) => {
    const actorId = task.assigneeActorId ?? task.ownerId;
    const name = actorId ? agentNames.get(actorId) : undefined;
    return !task.assigneeName && name ? { ...task, assigneeName: name } : task;
  });
  const isOpen = (task: TeamWorkItem) => !task.archived && workListGroup(task.status) !== "done";
  const all = select("all");
  const q = query.trim().toLowerCase();
  const active = all.filter((task) => !task.archived);
  const tasks = select(filter).filter((task) => !task.archived && (!q || `${task.title} ${task.assigneeName ?? ""}`.toLowerCase().includes(q)));
  const selected = taskId ? all.find((task) => task.id === taskId) : undefined;
  const assignable = [...workspaceHumanReviewers, ...agents];
  const onUpdateTask: WorkViewProps["onUpdateTask"] = saveTask && ((id, patch, ...version) => {
    if (patch.ownerId?.startsWith("agent:")) setAskTaskId(id);
    return saveTask(id, patch, ...version);
  });
  const askTask = all.find((task) => task.id === askTaskId && teamWorkWaitsForAsk(task));
  // A live event brings the owner without the server's chat link, so the viewer's own access answers until the next full read.
  const listedOwner = (task: TeamWorkItem | undefined) =>
    task && teamWorkWaitsForAsk(task) && !teamWorkOwnerConversationEmployeeId(task) && agents.some((agent) => agent.id === task.ownerId)
      ? task.ownerId?.slice("agent:".length) : undefined;
  const surfaces = useEmployeeSurfaces(workspaceId, Boolean(props.onAskOwner && (listedOwner(askTask) || listedOwner(selected))));
  const askOwner = (task: TeamWorkItem) => {
    const listed = listedOwner(task);
    const access = listed && surfaces.data?.employees.find((surface) => surface.employeeId === listed)?.access;
    const employeeId = teamWorkOwnerConversationEmployeeId(task) ?? (access === "chat" || access === "manage" ? listed : undefined);
    return employeeId && props.onAskOwner ? () => props.onAskOwner?.(task, employeeId) : undefined;
  };
  const mutationNotice = sharedTaskMutationError && !sharedTasksError ? (
    <div className="mx-4 my-2 flex min-w-0 items-center justify-between gap-2 rounded-lg border border-(--border-1) px-3 text-sm text-(--destructive-fg)">
      <p role="alert" className="min-w-0 wrap-break-word py-2">{sharedTaskMutationError}</p>
      <button type="button" onClick={onDismissTaskMutationError} aria-label="Dismiss task error"
        className="grid size-11 shrink-0 place-items-center rounded-md hover:bg-(--secondary) focus-visible:outline-2 focus-visible:outline-(--ring)">
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  ) : null;

  const mayComplete = (task: TeamWorkItem) => teamWorkViewerMayComplete(task, currentActorId);
  const toggleDone = (id: string) => {
    const task = all.find((item) => item.id === id);
    if (!task) return;
    const reopening = workListGroup(task.status) === "done";
    if (!reopening && !mayComplete(task)) return;
    onUpdateTask?.(id, { status: reopening ? "todo" : "done" });
  };
  const card = (
    <div className="shiba-main-card h-full text-(--fg)">
      <WorkHeader
        countLabel={`${active.filter(isOpen).length} open`}
        searchOpen={searchOpen}
        onSearch={() => {
          setSearchOpen((prev) => !prev);
          if (searchOpen) setQuery("");
        }}
        activeView={view}
        onViewChange={onViewChange}
      />
      {view !== "organization" ? (
        <WorkFilters filter={filter} onFilterChange={setFilter} assigned={select("assigned").filter(isOpen).length} needsYou={select("needs-you").length} problems={props.problems}>
          {props.onSetUpTeamTask ? (
            <button type="button" onClick={props.onSetUpTeamTask} className="min-h-11 rounded-md px-3 text-[13px] text-(--muted-foreground-2) hover:text-(--fg) focus-visible:outline-2 focus-visible:outline-(--ring) lg:min-h-8 touch:min-h-11">
              Set up a team task
            </button>
          ) : null}
        </WorkFilters>
      ) : null}
      {searchOpen ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-(--border-1) bg-zinc-50/50 px-4 py-2 dark:bg-zinc-800/40">
          <Search className="size-4 shrink-0 text-(--muted-foreground-3)" aria-hidden="true" />
          <input
            id="work-search"
            type="search"
            aria-label="Filter tasks"
            placeholder="Filter tasks…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            ref={focusSearch}
            className="min-h-11 w-full bg-transparent text-base sm:text-sm text-(--fg) outline-hidden placeholder:text-(--muted-foreground-3) lg:min-h-8"
          />
          <button
            type="button"
            aria-label="Close search"
            onClick={() => {
              setSearchOpen(false);
              setQuery("");
            }}
            className="flex size-11 items-center justify-center rounded-md text-(--muted-foreground-3) hover:text-(--muted-foreground-1) lg:size-7"
          >
            <X className="size-4" />
          </button>
        </div>
      ) : null}
      {/* The list view renders its own loading and error states. */}
      {selected ? null : mutationNotice}
      {sharedTasksError && view !== "list" ? <p role="alert" className="px-4 pt-3 text-sm text-(--destructive-fg)">{sharedTasksError}</p> : null}
      {sharedTasksStale ? <p role="status" className="px-4 pt-3 text-sm text-(--muted-foreground-2)">Shiba could not refresh the tasks. It tries again.</p> : null}
      {sharedTasksLoading && view !== "list" ? <p role="status" className="px-4 pt-3 text-sm text-(--muted-foreground-2)">Loading work…</p> : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!sharedTasksLoading && !sharedTasksError && view !== "organization" && tasks.length === 0 ? (
            <WorkEmptyState searching={q.length > 0} filter={filter} />
          ) : view === "list" ? (
            <section aria-label="List view" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              <div className="mx-auto w-full max-w-4xl px-3 sm:px-4">
                <WorkListView
                  agents={agents}
                  owners={assignable}
                  tasks={tasks}
                  selectedId={selected?.id}
                  viewerActorId={currentActorId}
                  onOpen={onTaskChange}
                  onToggleDone={toggleDone}
                  onUpdateTask={onUpdateTask}
                  canComplete={mayComplete}
                  loading={sharedTasksLoading}
                  error={sharedTasksError}
                  onRetry={onRetrySharedTasks}
                  query={query}
                  onClearQuery={() => setQuery("")}
                />
              </div>
            </section>
          ) : sharedTasksError && view !== "organization" ? (
            // The error line above already reports the failure; an empty board or timeline would read as "no tasks".
            null
          ) : view === "board" ? (
            <section aria-label="Board view" className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {onUpdateTask ? <p className="shrink-0 px-4 pt-2 text-xs text-(--muted-foreground-2)">Moving a card changes planning status only; execution approval stays separate.</p> : null}
              <div className="mx-auto min-h-0 w-full max-w-4xl flex-1 overflow-x-auto overflow-y-hidden">
                <WorkBoardView
                  agents={agents}
                  tasks={tasks}
                  onOpen={onTaskChange}
                  viewerActorId={currentActorId}
                  selectedId={selected?.id}
                  onMove={onUpdateTask ? (id, status, position) => onUpdateTask(id, { status, ...(position ?? {}) }) : undefined}
                  canComplete={(id) => { const task = all.find((item) => item.id === id); return !task || mayComplete(task); }}
                  className="h-full"
                />
              </div>
            </section>
          ) : view === "timeline" ? (
            <section aria-label="Timeline view" className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-4">
              <div className="mx-auto w-full max-w-4xl px-3 sm:px-4">
                <WorkTimelineView
                  tasks={tasks.map((task) => ({ ...task, canSchedule: !isRoomTask(task) && !task.archived }))}
                  selectedId={selected?.id}
                  onOpen={onTaskChange}
                  onUpdateDates={onUpdateTask ? (id, patch, expectedVersion) => onUpdateTask(id, patch, expectedVersion) : undefined}
                  className="h-full"
                />
              </div>
            </section>
          ) : (
            <section aria-label="Organization view" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              <WorkOrganizationView employees={employees} onOpen={onOpenEmployee} onOpenApprovals={onOpenApprovals} onOpenChief={onOpenChief} onOpenChiefPage={onOpenChiefPage} onHireEmployee={onHireEmployee} onOpenOutputs={onOpenOutputs} user={user} />
            </section>
          )}
          {view !== "organization" ? (
            <div ref={quickAddRef} className="shrink-0 px-3 pb-3 sm:px-4 sm:pb-4">
              {askTask && !selected ? <AskOwner name={agentNames.get(askTask.ownerId ?? "")} onAsk={askOwner(askTask)} onDismiss={() => setAskTaskId(null)} className="mx-auto mb-2 max-w-4xl" /> : null}
              <WorkQuickAdd
                workspaceId={workspaceId}
                onSubmit={async (title, patch) => {
                  const task = onCreateTask ? await (patch ? onCreateTask(title, patch) : onCreateTask(title)) : null;
                  if (!task) return false;
                  // A new task is not always in the chosen filter, and a person must see it.
                  setFilter("all");
                  setAskTaskId(teamWorkWaitsForAsk(task) ? task.id : null);
                  return true;
                }}
                fields={{ owners: assignable, reviewers: assignable, tasks: active }}
                disabled={!onCreateTask}
                      failureMessage="Retry with your saved draft and settings."
              />
            </div>
          ) : null}
      </div>
    </div>
  );

  const closeTask = () => onTaskChange(null);
  const reviewDecision = props.onReviewDecision ?? props.onOpenSharedTask;
  const ownerConversationEmployeeId = selected ? teamWorkOwnerConversationEmployeeId(selected) : null;
  const detail = selected
    ? {
        onClose: closeTask,
        panel: (
          <TaskDetailPanel
            task={selected}
            agents={agents}
            owners={assignable}
            reviewers={assignable}
            notice={mutationNotice}
            tasks={all}
            onChange={(patch) => onUpdateTask?.(selected.id, patch)}
            onComment={onCommentTask ? (text) => onCommentTask(selected.id, text) : undefined}
            onArchive={async () => {
              await onArchiveTask?.(selected.id);
              closeTask();
            }}
            onClose={closeTask}
            onReviewDecision={reviewDecision ? () => reviewDecision(selected) : undefined}
            canComplete={mayComplete(selected)}
            currentActorId={currentActorId}
            onAskOwner={askOwner(selected)}
            onDecideReview={
              selected.status === "in-review" && !!currentActorId && selected.reviewerId === currentActorId
                ? (decision) => decideReview(selected, decision)
                : undefined
            }
            onOpenOwnerConversation={ownerConversationEmployeeId && props.onOpenOwnerConversation
              ? () => props.onOpenOwnerConversation?.(selected, ownerConversationEmployeeId)
              : undefined}
            onOpenConversation={props.onOpenSharedTask && isRoomTask(selected) ? () => props.onOpenSharedTask?.(selected) : undefined}
          />
        ),
      }
    : undefined;

  return workShell(card, detail);
}

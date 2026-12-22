/** Workspace home. Review cards reuse the canonical approval components; secondary actions navigate to their owning surfaces. */
import { useMemo, type JSX, type ReactNode } from "react";
import {
  Activity,
  ArrowRight,
  Blocks,
  BookOpen,
  Check,
  ChevronRight,
  CircleCheck,
  Clock3,
  PanelLeft,
  Plus,
  ShieldCheck,
  Terminal,
  Users,
} from "lucide-react";
import {
  ERROR_FAMILY_STATUSES,
  formatDuration,
  formatTimeAgo,
  parseRepoName,
  statusChipClass,
  statusLabel,
} from "../ui-helpers";
import type { StoredApprovalDecisions } from "../state/approvals";
import type { AgentPrincipal, RetainedRun, StoredApproval } from "../types";
import type { PendingApproval } from "../ui-helpers";
import type { AppNavView } from "./AppNavRail";
import { MainCard, EmptyState, type Scope } from "./ui/ContextPanel";
import { ApprovalCard } from "./ApprovalCard";
import { StoredApprovalCard } from "./WorkspacePanel";
import { AgentAvatar } from "./AgentAvatar";
import { AppRequestsNotice } from "./apps/AppRequestsNotice";
import type { OrganizationEmployee } from "./WorkOrganizationView";
import { teamWorkNeedsViewer, type TeamWorkItem } from "../team-work-items";

export interface DashboardViewProps {
  runs: RetainedRun[];
  pendingApprovals: PendingApproval[];
  storedApprovals: StoredApproval[];
  decisions?: Record<string, boolean>;
  onDecideApproval?: (approvalId: string, approved: boolean) => void;
  /** The approvals owner's decision state; stored cards decide through it. */
  storedApprovalDecisions?: StoredApprovalDecisions;
  orchestratorName?: string | null;
  agents: AgentPrincipal[];
  connectionLabel: string;
  connectionTone: "ok" | "pending" | "error";
  launchBlocked?: boolean;
  runsError: string | null;
  onNavigate: (view: AppNavView) => void;
  onNewTask: () => void;
  onInspectRun: (runId: string) => void;
  employees?: readonly OrganizationEmployee[];
  workspaceId?: string;
  workspaceName?: string;
  currentActorId?: string;
  sharedTasks?: readonly TeamWorkItem[];
  sharedTasksLoading?: boolean;
  onOpenEmployee?: (employeeId: string) => void;
  onOpenSharedTask?: (task: TeamWorkItem) => void;
  scope?: Scope;
  /** First steps, shown above the numbers while a workspace is new. */
  start?: ReactNode;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  className?: string;
}

const TONE_DOT = {
  ok: "bg-(--success)",
  pending: "bg-(--warning-fg)",
  error: "bg-(--destructive)",
};

export function DashboardView({
  runs,
  pendingApprovals,
  storedApprovals,
  decisions = {},
  onDecideApproval,
  storedApprovalDecisions,
  orchestratorName,
  agents,
  connectionLabel,
  connectionTone,
  launchBlocked = false,
  runsError,
  onNavigate,
  onNewTask,
  onInspectRun,
  employees = [],
  workspaceId,
  workspaceName,
  currentActorId,
  sharedTasks = [],
  sharedTasksLoading = false,
  onOpenEmployee,
  onOpenSharedTask,
  scope = "personal",
  start,
  sidebarCollapsed = false,
  onToggleSidebar,
  className = "",
}: DashboardViewProps): JSX.Element {
  const workspaceScope = scope === "workspace";
  const scopeLabel = scope === "workspace" ? "Workspace" : "Personal";
  const stats = useMemo(() => {
    const active = runs.filter((run) => run.status === "running" || run.status === "pending");
    const completedRuns = runs.filter((run) => run.status === "completed");
    const errors = runs.filter((run) => ERROR_FAMILY_STATUSES.has(run.status)).length;
    const terminal = completedRuns.length + errors;
    const durations = completedRuns
      .map((run) => run.updatedAt - run.createdAt)
      .filter((duration) => duration > 0)
      .sort((a, b) => a - b);
    return {
      active,
      errors,
      completed: completedRuns.length,
      successRate: terminal > 0 ? Math.round((completedRuns.length / terminal) * 100) : null,
      medianMs: durations[Math.floor(durations.length / 2)] ?? null,
      prRequested: runs.filter((run) => run.publishPullRequest).length,
    };
  }, [runs]);
  const recentRuns = useMemo(
    () =>
      [...runs]
        .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
        .slice(0, 6),
    [runs],
  );
  const liveAgents = agents.filter((agent) => agent.live).length;
  const openSharedTasks = useMemo(
    () => sharedTasks.filter((task) => !task.archived && !["done", "completed", "cancelled"].includes(task.status)),
    [sharedTasks],
  );
  const employeeRows = useMemo(() => employees.map((employee) => {
    const actorId = `agent:${employee.id}`;
    const assigned = openSharedTasks.filter((task) => task.assigneeActorId === actorId || task.assigneeName === employee.name);
    const needsViewer = assigned.filter(teamWorkNeedsViewer).length;
    const sharedWorking = assigned.filter((task) => ["in-progress", "running", "queued"].includes(task.status)).length;
    const activeRunWorking = workspaceScope ? 0 : runs.filter((run) => run.customAgentId === employee.id && ["running", "pending", "queued"].includes(run.status)).length;
    const working = sharedWorking + activeRunWorking;
    return { employee, assigned, needsViewer, working, status: working ? "working" as const : needsViewer ? "needs-approval" as const : "idle" as const };
  }), [employees, openSharedTasks, runs, workspaceScope]);
  const visibleSharedTasks = openSharedTasks.slice(0, 6);
  const workspaceReviewTasks = openSharedTasks.filter(teamWorkNeedsViewer);
  const approvalCount = workspaceScope ? workspaceReviewTasks.length : pendingApprovals.length + storedApprovals.length;
  const reviewView: AppNavView = workspaceScope ? "work" : "approvals";
  const homePendingApprovals = workspaceScope
    ? []
    : pendingApprovals.filter((approval) => decisions[approval.approvalId] === undefined);
  const homeStoredApprovals = workspaceScope
    ? []
    : [...storedApprovals]
        .filter((approval) => storedApprovalDecisions?.decisions[approval.approvalId] === undefined)
        .sort((a, b) => b.createdAt - a.createdAt);
  const needsYouCount = workspaceScope ? workspaceReviewTasks.length : homePendingApprovals.length + homeStoredApprovals.length;
  const workingEmployees = employeeRows.filter((row) => row.working > 0).length;
  const workspaceActiveTasks = openSharedTasks.filter((task) => ["queued", "running", "in-progress", "needs-approval"].includes(task.status)).length;
  const workspaceCompletedTasks = sharedTasks.filter((task) => task.status === "done" || task.status === "completed").length;
  const workspaceTerminalTasks = sharedTasks.filter((task) => ["done", "completed", "blocked", "cancelled"].includes(task.status)).length;
  const workspaceCompletionRate = workspaceTerminalTasks > 0 ? Math.round((workspaceCompletedTasks / workspaceTerminalTasks) * 100) : null;
  const title = workspaceScope ? workspaceName?.trim() || "Workspace" : "Home";
  const inMotionTasks = openSharedTasks.filter((task) => ["queued", "running", "in-progress"].includes(task.status)).length;
  const inMotion = workspaceScope
    ? { count: inMotionTasks, detail: `${inMotionTasks} shared task${inMotionTasks === 1 ? " is" : "s are"} queued or in progress. Open Work to follow progress and next steps.` }
    : { count: stats.active.length, detail: `${stats.active.length} run${stats.active.length === 1 ? " is" : "s are"} running or pending. Open Work to follow progress and next steps.` };
  const nextStep =
    approvalCount > 0
      ? {
          label: "Your review comes first",
          detail: `${approvalCount} request${approvalCount === 1 ? " is" : "s are"} waiting for your decision. Review the details before any approved action runs.`,
          action: "Review approvals",
          view: reviewView,
          icon: ShieldCheck,
        }
      : launchBlocked && !workspaceScope
        ? {
            label: "Connect a provider to get started",
            detail: "Choose your coding provider, then return here to delegate your first task.",
            action: "Open providers",
            view: "providers" as const,
            icon: Terminal,
          }
        : {
            label: inMotion.count > 0 ? "Work is in motion" : "Make room for your next idea",
            detail:
              inMotion.count > 0
                ? inMotion.detail
                : "Plan a task, choose an agent, and review the request before execution starts.",
            action: "Open work",
            view: "work" as const,
            icon: Activity,
          };
  const NextIcon = nextStep.icon;
  const teamSafeView = (view: AppNavView): AppNavView => {
    if (!workspaceId) return view;
    if (view === "analytics") return "work";
    if (view === "approvals") return "threads";
    if (view === "memory") return "skills";
    if (view === "agents") return "custom-agents";
    return view;
  };

  return (
    <MainCard className={`shiba-dashboard ${className}`}>
      <header className="shiba-dashboard-toolbar">
        <div className="flex min-w-0 items-center gap-2">
          {onToggleSidebar ? (
            <button
              type="button"
              onClick={onToggleSidebar}
              aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!sidebarCollapsed}
              className="shiba-overview-icon-button hidden lg:flex"
            >
              <PanelLeft className="size-4" aria-hidden="true" />
            </button>
          ) : null}
          <nav aria-label="Breadcrumb" className="min-w-0">
            <ol className="flex min-w-0 items-center gap-2 text-xs text-(--muted-foreground-2)">
              <li>{scopeLabel}</li>
              <li aria-hidden="true">
                <ChevronRight className="size-3.5" />
              </li>
              <li>Home</li>
            </ol>
          </nav>
        </div>
        <span className="shiba-connection-status" title={connectionLabel}>
          <span
            className={`size-1.5 shrink-0 rounded-full ${TONE_DOT[connectionTone]}`}
            aria-hidden="true"
          />
          <span className="truncate">{connectionLabel}</span>
        </span>
      </header>
      <div className="shiba-dashboard-scroll">
        <div className="shiba-dashboard-body">
          <section className="shiba-dashboard-heading" aria-labelledby="dashboard-title">
            <div className="min-w-0">
              <p className="shiba-overview-eyebrow">Home</p>
              <h1 id="dashboard-title" tabIndex={-1} className="outline-hidden">{title}</h1>
              <p className="shiba-overview-description">
                Your work, decisions, and agents. One place to see what happens next.
              </p>
            </div>
            <button
              type="button"
              onClick={onNewTask}
              aria-label="New task"
              className="shiba-overview-primary"
            >
              <Plus className="size-4" aria-hidden="true" />
              New task
            </button>
          </section>

          {start}
          {/* Coding providers are personal: a team's AI key has its own step above. */}
          {launchBlocked && !workspaceScope ? (
            <div data-testid="launch-blocked-banner" className="shiba-overview-notice">
              <Terminal className="size-4 shrink-0" aria-hidden="true" />
              <p className="min-w-0 flex-1">
                Can&apos;t launch yet: connect a provider. Open Providers and finish Codex or Claude
                sign-in, or set AI_GATEWAY_TOKEN.
              </p>
              <button
                type="button"
                onClick={() => onNavigate("providers")}
                className="shiba-overview-link"
              >
                Open providers <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}
          {runsError ? (
            <p
              role="alert"
              className="rounded-lg border border-(--destructive) bg-(--destructive-soft) px-4 py-3 text-sm text-(--destructive-fg)"
            >
              Run history is unavailable: {runsError}
            </p>
          ) : null}

          {workspaceId ? <AppRequestsNotice workspaceId={workspaceId} onReview={() => onNavigate("marketplace")} /> : null}

          {!workspaceScope && needsYouCount > 0 ? (
            <section aria-labelledby="home-needs-you" className="rounded-xl border border-(--border-1) bg-(--card)">
              <div className="border-b border-(--border-1) px-4 py-3">
                <p className="shiba-overview-eyebrow">Needs you</p>
                <h2 id="home-needs-you" className="text-lg font-semibold text-(--fg)">Review before anything runs</h2>
                <p className="text-sm text-(--muted-foreground-2)">Newest requests first. Approving or rejecting happens here; nothing executes before your decision.</p>
              </div>
              <div className="divide-y divide-(--border-1)">
                {homePendingApprovals.map((approval) => (
                  <ApprovalCard
                    key={approval.approvalId}
                    approval={approval}
                    decided={decisions[approval.approvalId] !== undefined}
                    decision={decisions[approval.approvalId]}
                    onDecideApproval={onDecideApproval ?? (() => {})}
                    agentName={orchestratorName ?? undefined}
                  />
                ))}
                {homeStoredApprovals.map((approval) => (
                  <StoredApprovalCard
                    key={approval.approvalId}
                    approval={approval}
                    decided={storedApprovalDecisions?.decisions[approval.approvalId] !== undefined}
                    decision={storedApprovalDecisions?.decisions[approval.approvalId]}
                    onDecide={(item, approved) => void storedApprovalDecisions?.decide(item, approved)}
                    conflict={storedApprovalDecisions?.conflicts[approval.approvalId] ?? null}
                    onClaimChoice={(choice) => void storedApprovalDecisions?.decide(approval, choice !== "cancel", choice)}
                  />
                ))}
              </div>
            </section>
          ) : null}

          <section aria-label="Run summary" className="shiba-overview-stats">
            {(workspaceScope
              ? ([
                {
                  label: "Shared tasks",
                  value: openSharedTasks.length,
                  detail: `${workspaceActiveTasks} active in this workspace`,
                  icon: Activity,
                  view: "work",
                },
                {
                  label: "AI employees",
                  value: employees.length,
                  detail: `${workingEmployees} working on shared tasks`,
                  icon: Terminal,
                  view: "custom-agents",
                },
                {
                  label: "Pending approvals",
                  value: approvalCount,
                  detail: approvalCount ? "Ready for your review" : "You’re all caught up",
                  icon: ShieldCheck,
                  view: reviewView,
                },
                {
                  label: "Completion rate",
                  value: workspaceCompletionRate === null ? "—" : `${workspaceCompletionRate}%`,
                  detail: workspaceTerminalTasks ? `${workspaceCompletedTasks}/${workspaceTerminalTasks} finished` : "No finished shared tasks yet",
                  icon: CircleCheck,
                  view: "work",
                },
              ] as const)
              : [
                {
                  label: "Total runs",
                  value: runs.length,
                  detail: `${stats.prRequested} requested a PR`,
                  icon: Activity,
                  view: "analytics",
                },
                {
                  label: "Active sandboxes",
                  value: stats.active.length,
                  detail: stats.active.length ? "Running or pending now" : "Nothing in flight",
                  icon: Terminal,
                  view: "tasks",
                },
                {
                  label: "Pending approvals",
                  value: approvalCount,
                  detail: approvalCount ? "Ready for your review" : "You’re all caught up",
                  icon: ShieldCheck,
                  view: reviewView,
                },
                {
                  label: "Success rate",
                  value: stats.successRate === null ? "—" : `${stats.successRate}%`,
                  detail:
                    stats.medianMs === null
                      ? "No completed runs yet"
                      : `${formatDuration(stats.medianMs)} median cycle`,
                  icon: CircleCheck,
                  view: "analytics",
                },
              ] as const
            ).map((metric) => (
              <button
                type="button"
                key={metric.label}
                className="shiba-overview-stat"
                onClick={() => onNavigate(teamSafeView(metric.view))}
              >
                <span className="flex items-center justify-between gap-2">
                  <span>{metric.label}</span>
                  <metric.icon className="size-4 text-(--icon-muted)" aria-hidden="true" />
                </span>
                <strong>{runsError && metric.view !== "approvals" ? "—" : metric.value}</strong>
                <span className="shiba-overview-stat-detail">
                  {runsError && metric.view !== "approvals"
                    ? "Run history unavailable"
                    : metric.detail}
                </span>
              </button>
            ))}
          </section>

          <section className="shiba-overview-next" aria-labelledby="dashboard-next-title">
            <span className="shiba-overview-next-icon">
              <NextIcon className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 id="dashboard-next-title">{nextStep.label}</h2>
              <p>{nextStep.detail}</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate(teamSafeView(nextStep.view))}
              className="shiba-overview-secondary"
            >
              {nextStep.action}
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </section>

          {workspaceId ? (
            <section className="shiba-overview-panel" aria-labelledby="dashboard-work-title">
              <header className="shiba-overview-section-header">
                <div>
                  <h2 id="dashboard-work-title">Shared work queue</h2>
                  <p>{workspaceName ? `${workspaceName} · ` : ""}{openSharedTasks.length} open item{openSharedTasks.length === 1 ? "" : "s"} across the employee workspace</p>
                </div>
                <button type="button" onClick={() => onNavigate("work")} className="shiba-overview-link">
                  Open work <ArrowRight className="size-3.5" aria-hidden="true" />
                </button>
              </header>
              {sharedTasksLoading ? (
                <p className="px-5 py-4 text-sm text-(--muted-foreground-2)">Loading shared work…</p>
              ) : visibleSharedTasks.length === 0 ? (
                <div className="flex items-center gap-3 p-5 text-sm">
                  <span className="shiba-overview-clear-icon"><Check className="size-4" aria-hidden="true" /></span>
                  <span>No shared work is waiting.<span className="mt-1 block text-xs text-(--muted-foreground-2)">Assign work to an employee and it will appear here.</span></span>
                </div>
              ) : (
                <ul className="shiba-overview-run-list">
                  {visibleSharedTasks.map((task) => (
                    <li key={task.id}>
                      <button type="button" onClick={() => onOpenSharedTask ? onOpenSharedTask(task) : onNavigate("work")} className="shiba-overview-run">
                        <span className="shiba-overview-run-icon"><Activity className="size-4" aria-hidden="true" /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium" title={task.title}>{task.title}</span>
                          <span className="mt-1 block truncate text-xs text-(--muted-foreground-2)">
                            {task.assigneeName ?? (task.assigneeKind === "agent" ? "Employee" : "Member")} · {task.roomTitle || "Workspace"}
                          </span>
                        </span>
                        <span className="shiba-overview-run-meta">
                          <span className={`rounded border px-2 py-0.5 text-[12px] font-medium ${statusChipClass(task.status)}`}>{statusLabel(task.status)}</span>
                          <span className="text-[12px] text-(--muted-foreground-2)">{formatTimeAgo(task.updatedAt)}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <footer className="shiba-overview-panel-footer">
                <span>{visibleSharedTasks.length} shown</span>
                <span>{openSharedTasks.filter(teamWorkNeedsViewer).length} need review</span>
              </footer>
            </section>
          ) : null}

          <div className="shiba-overview-columns">
            {workspaceScope ? null : (
            <section className="shiba-overview-panel" aria-labelledby="dashboard-recent-title">
              <header className="shiba-overview-section-header">
                <div>
                  <h2 id="dashboard-recent-title">Recent activity</h2>
                  <p>The latest updates from your runs</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate("analytics")}
                  className="shiba-overview-link"
                >
                  View all <ArrowRight className="size-3.5" aria-hidden="true" />
                </button>
              </header>
              {recentRuns.length === 0 ? (
                <div className="shiba-overview-empty">
                  <EmptyState
                    icon={Clock3}
                    title={runsError ? "Run history unavailable" : "No runs yet"}
                    description={
                      runsError
                        ? "Your saved runs will appear when the connection recovers."
                        : "Your first task starts a history of progress here."
                    }
                    action={
                      <button type="button" onClick={onNewTask} className="shiba-overview-link">
                        Delegate your first task{" "}
                        <ArrowRight className="size-3.5" aria-hidden="true" />
                      </button>
                    }
                  />
                </div>
              ) : (
                <ul className="shiba-overview-run-list">
                  {recentRuns.map((run) => (
                    <li key={run.runId}>
                      <button
                        type="button"
                        onClick={() => onInspectRun(run.runId)}
                        className="shiba-overview-run"
                      >
                        <span className="shiba-overview-run-icon">
                          <Terminal className="size-4" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className="block truncate font-medium"
                            title={run.task || "Untitled run"}
                          >
                            {run.task || "Untitled run"}
                          </span>
                          <span className="mt-1 block truncate text-xs text-(--muted-foreground-2)">
                            {parseRepoName(run.repoUrl)} · {run.baseBranch}
                          </span>
                        </span>
                        <span className="shiba-overview-run-meta">
                          <span
                            className={`rounded border px-2 py-0.5 text-[12px] font-medium ${statusChipClass(run.status)}`}
                          >
                            {statusLabel(run.status)}
                          </span>
                          <span className="text-[12px] text-(--muted-foreground-2)">
                            {formatTimeAgo(run.updatedAt || run.createdAt)}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <footer className="shiba-overview-panel-footer">
                <span>{recentRuns.length} shown</span>
                <span>
                  {stats.active.length} in flight · {stats.errors} errors
                </span>
              </footer>
            </section>
            )}

            <div className="flex min-w-0 flex-col gap-4">
              <section className="shiba-overview-panel" aria-labelledby="dashboard-approvals-title">
                <header className="shiba-overview-section-header">
                  <div>
                    <h2 id="dashboard-approvals-title">Needs your review</h2>
                    <p>Approval stays in your hands</p>
                  </div>
                  <ShieldCheck
                    className="size-4 shrink-0 text-(--icon-muted)"
                    aria-hidden="true"
                  />
                </header>
                {approvalCount === 0 ? (
                  <div className="flex items-center gap-3 p-5 text-sm">
                    <span className="shiba-overview-clear-icon">
                      <Check className="size-4" aria-hidden="true" />
                    </span>
                    <span>
                      Nothing waiting on you.
                      <span className="mt-1 block text-xs text-(--muted-foreground-2)">
                        New requests will appear here.
                      </span>
                    </span>
                  </div>
                ) : (
                  <>
                    <ul className="shiba-overview-approval-list">
                      {workspaceScope ? workspaceReviewTasks.slice(0, 3).map((task) => (
                        <li key={task.id}>
                          <span className="block truncate font-medium">{task.title}</span>
                          <span className="mt-1 block truncate text-xs text-(--muted-foreground-2)">
                            {task.assigneeName ?? (task.assigneeKind === "agent" ? "Employee" : "Member")} · {task.roomTitle || "Workspace"}
                          </span>
                        </li>
                      )) : null}
                      {workspaceScope ? null : pendingApprovals.slice(0, 3).map((approval) => (
                        <li key={approval.approvalId}>
                          <span className="block truncate font-medium">{approval.tool}</span>
                          <span className="mt-1 block text-xs text-(--muted-foreground-2)">
                            Chat session · pending review
                          </span>
                        </li>
                      ))}
                      {workspaceScope ? null : storedApprovals
                        .slice(0, Math.max(0, 3 - pendingApprovals.length))
                        .map((approval) => (
                          <li key={approval.approvalId}>
                            <span className="block truncate font-medium">{approval.task}</span>
                            <span className="mt-1 block truncate text-xs text-(--muted-foreground-2)">
                              {parseRepoName(approval.repoUrl)} · {approval.kind ?? "run"}
                            </span>
                          </li>
                        ))}
                    </ul>
                    <div className="shiba-overview-panel-footer">
                      <span>{approvalCount} pending</span>
                      <button
                        type="button"
                        onClick={() => onNavigate(reviewView)}
                        className="shiba-overview-link"
                      >
                        Review all <ArrowRight className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </>
                )}
              </section>
              <section className="shiba-overview-panel" aria-labelledby="dashboard-agents-title">
                <header className="shiba-overview-section-header">
                  <div>
                    <h2 id="dashboard-agents-title">AI employees</h2>
                    <p>
                      {employees.length ? `${workingEmployees}/${employees.length} working · your employee roster` : workspaceScope ? "Build your workspace roster" : `${liveAgents}/${agents.length} MCP principals live`}
                    </p>
                  </div>
                </header>
                {employees.length === 0 ? (
                  <div className="flex items-center gap-3 p-5 text-sm">
                    <span className="shiba-overview-clear-icon"><Plus className="size-4" aria-hidden="true" /></span>
                    <span>No employees yet.<span className="mt-1 block text-xs text-(--muted-foreground-2)">Create one from a role, then assign work from the queue.</span></span>
                  </div>
                ) : (
                  <ul className="shiba-overview-agent-list">
                    {employeeRows.slice(0, 5).map(({ employee, assigned, needsViewer, working, status }) => (
                      <li key={employee.id}>
                        <button type="button" onClick={() => onOpenEmployee ? onOpenEmployee(employee.id) : onNavigate("custom-agents")} className="flex min-h-11 w-full min-w-0 items-center gap-2 text-left">
                          <AgentAvatar id={employee.id} name={employee.name} size={30} status={status} mascotPreset={employee.config?.mascotPreset} look={employee.config?.look} avatar={employee.config ? null : undefined} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{employee.name}</span>
                            <span className="block truncate text-[12px] text-(--muted-foreground-2)">{employee.role}</span>
                          </span>
                          <span className="text-right text-[12px] text-(--muted-foreground-2)">
                            {working ? `${working} working` : needsViewer ? `${needsViewer} review` : `${assigned.length} open`}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="shiba-overview-panel-footer">
                  <button
                    type="button"
                    onClick={() => onNavigate("custom-agents")}
                    className="shiba-overview-link"
                  >
                    {employees.length ? "Open roster" : "Create employee"} <ArrowRight className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </section>
            </div>
          </div>

          <section aria-labelledby="dashboard-shortcuts-title">
            <div className="mb-3">
              <h2 id="dashboard-shortcuts-title" className="text-sm font-semibold">
                Build your workspace
              </h2>
              <p className="mt-1 text-xs text-(--muted-foreground-2)">
                Tools and context for your next task
              </p>
            </div>
            <div className="shiba-overview-shortcuts">
              {(
                [
                  {
                    id: "integrations",
                    title: "Connect your tools",
                    detail: "Browse apps and account connections",
                    icon: Blocks,
                  },
                  workspaceScope ? {
                    id: "team" as const,
                    title: "Manage people",
                    detail: "Members, invitations, and workspace roles",
                    icon: Users,
                  } : {
                    id: "memory" as const,
                    title: "Add useful context",
                    detail: "Manage memory and source documents",
                    icon: BookOpen,
                  },
                  {
                    id: "custom-agents",
                    title: "Meet your agents",
                    detail: "Instructions, defaults, and tool access",
                    icon: Terminal,
                  },
                ] as const
              ).map((shortcut) => (
                <button
                  type="button"
                  key={shortcut.id}
                  onClick={() => onNavigate(teamSafeView(shortcut.id))}
                  className="shiba-overview-shortcut"
                >
                  <shortcut.icon
                    className="size-4 shrink-0 text-(--icon-muted)"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{shortcut.title}</span>
                    <span className="mt-1 block text-xs text-(--muted-foreground-2)">
                      {shortcut.detail}
                    </span>
                  </span>
                  <ChevronRight
                    className="size-4 shrink-0 text-(--icon-muted)"
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </MainCard>
  );
}

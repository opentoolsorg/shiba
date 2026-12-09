import { useEffect, useRef, useState, type FormEvent, type JSX } from "react";
import { ArrowUp, Check, ChevronDown, CircleDot, LoaderCircle, Mic, PanelLeft, SquareArrowOutUpRight } from "lucide-react";
import type { AgentMascotLook, CustomAgentMascotPreset } from "@shiba/shared";
import type { RetainedRun, StoredApproval } from "../types";
import type { EmployeeRole } from "../employee-templates";
import { formatTimeAgo, type PendingApproval as ChatPendingApproval } from "../ui-helpers";
import { AgentAvatar } from "./AgentAvatar";
import { useSetupStatus } from "../live-status";
import { ModelRouteCard } from "./SetupCards";
import { taskReadiness, type TaskRouteSelection } from "../task-readiness";
import { normalizeRepositoryInput, REPOSITORY_INPUT_ERROR } from "../repository-input";

export interface TasksHomeAgent {
  id: string;
  name: string;
  slug: string;
  emoji?: string;
  defaultRepoUrl?: string;
  mascotPreset?: CustomAgentMascotPreset;
  look?: AgentMascotLook;
  role?: EmployeeRole;
}

export interface TasksHomeItem {
  id: string;
  title: string;
  repoUrl: string;
  updatedAt: number;
  bucket: "needs-you" | "working" | "waiting";
  status: string;
  progressText?: string;
  ownerLabel?: string;
  href?: string;
  source: { kind: "run"; runId: string } | { kind: "approval"; approvalId: string } | { kind: "question"; runId: string; askId: string } | { kind: "link"; href: string };
}

export interface TasksHomeBuckets {
  needsYou: TasksHomeItem[];
  working: TasksHomeItem[];
  waiting: TasksHomeItem[];
  recentlyAnswered: TasksHomeItem[];
}

function runProgressLabel(run: RetainedRun): string | undefined {
  const latest = [...(run.signals ?? [])].reverse().find((signal) =>
    signal.kind === "pr.opened" || signal.kind === "checkpoint.captured" || signal.kind === "e2e.failed" || signal.kind === "ask_user.pending",
  );
  if (latest?.detail?.trim()) return latest.detail.trim();
  return run.summary?.trim();
}

/** Adapt the existing run and approval APIs to the Tasks home queues. */
export interface TasksHomeQuestion {
  runId: string;
  askId: string;
  prompt: string;
  updatedAt: number;
  ownerLabel?: string;
  progressText?: string | null;
}

export function buildTasksHomeBuckets(
  runs: RetainedRun[],
  approvals: StoredApproval[],
  chatApprovals: ChatPendingApproval[] = [],
  questions: TasksHomeQuestion[] = [],
): TasksHomeBuckets {
  const buckets: TasksHomeBuckets = { needsYou: [], working: [], waiting: [], recentlyAnswered: [] };
  const pendingApprovals = approvals.filter((approval) => approval.status === "pending");
  const approvalIds = new Set<string>();

  for (const approval of pendingApprovals) {
    if (approvalIds.has(approval.approvalId)) continue;
    approvalIds.add(approval.approvalId);
    buckets.needsYou.push({
      id: `approval:${approval.approvalId}`,
      title: approval.task,
      repoUrl: approval.repoUrl,
      updatedAt: approval.createdAt,
      bucket: "needs-you",
      status: "Approval",
      progressText: "Waiting for you to approve",
      ownerLabel: "You",
      source: { kind: "approval", approvalId: approval.approvalId },
    });
  }

  for (const approval of chatApprovals) {
    if (approvalIds.has(approval.approvalId)) continue;
    approvalIds.add(approval.approvalId);
    buckets.needsYou.push({
      id: `approval:${approval.approvalId}`,
      title: `Approve tool: ${approval.tool}`,
      repoUrl: "",
      updatedAt: 0,
      bucket: "needs-you",
      status: "Approval",
      progressText: "Waiting for you to approve",
      ownerLabel: "You",
      source: { kind: "approval", approvalId: approval.approvalId },
    });
  }

  for (const question of questions) {
    buckets.needsYou.push({
      id: `question:${question.runId}:${question.askId}`,
      title: question.prompt,
      repoUrl: "",
      updatedAt: question.updatedAt,
      bucket: "needs-you",
      status: "Question",
      progressText: "Pick one option to continue",
      ownerLabel: question.ownerLabel ?? "Agent",
      source: { kind: "question", runId: question.runId, askId: question.askId },
    });
  }

  for (const run of runs) {
    if (run.archivedAt) continue;
    const base = {
      id: `run:${run.runId}`,
      title: run.task,
      repoUrl: run.repoUrl,
      updatedAt: run.updatedAt || run.createdAt,
      source: { kind: "run", runId: run.runId } as const,
      ownerLabel: run.queuedBy ? `Agent ${run.queuedBy}` : "Agent",
    };
    if (run.status === "running") {
      buckets.working.push({
        ...base,
        bucket: "working",
        status: "Working",
        progressText: runProgressLabel(run) || "Working…",
      });
    } else if (run.status === "pending") {
      buckets.waiting.push({ ...base, bucket: "waiting", status: "Queued", progressText: run.summary?.trim() || "Waiting to start" });
    } else if (run.status === "completed") {
      buckets.recentlyAnswered.push({ ...base, bucket: "waiting", status: "Answered" });
    } else {
      buckets.needsYou.push({
        ...base,
        bucket: "needs-you",
        status: run.status === "unknown" ? "Check status" : run.status === "error" ? "Failed" : "Stopped",
      });
    }
  }

  for (const items of Object.values(buckets)) {
    items.sort((left: TasksHomeItem, right: TasksHomeItem) => right.updatedAt - left.updatedAt);
  }
  return buckets;
}

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

function TaskRow({
  item,
  onOpenRun,
  onOpenApproval,
}: {
  item: TasksHomeItem;
  onOpenRun?: (runId: string) => void;
  onOpenApproval?: (approvalId: string) => void;
}): JSX.Element {
  const open = () => {
    const href = item.href ?? (item.source.kind === "link" ? item.source.href : undefined);
    if (href) { window.location.assign(href); return; }
    if (item.source.kind === "approval") onOpenApproval?.(item.source.approvalId);
    else if (item.source.kind !== "link") onOpenRun?.(item.source.runId);
  };
  const isWorking = item.bucket === "working";
  const tone = item.status === "Answered"
    ? "bg-[var(--success-subtle)] text-[var(--success-fg)]"
    : item.status === "Approval"
      ? "bg-[var(--warning-subtle)] text-[var(--warning-fg)]"
      : item.status === "Failed" || item.status === "Stopped" || item.status === "Check status"
        ? "bg-[var(--destructive-soft)] text-[var(--destructive-fg)]"
        : "bg-[var(--section)] text-[var(--muted-foreground-1)]";

  return (
    <article className="rounded-lg px-3 py-3 transition-colors hover:bg-[var(--secondary)]" data-testid={`task-row-${item.id}`}>
      <div className="flex items-start gap-2.5">
        <span className={`mt-1.5 size-2 shrink-0 rounded-full ${isWorking ? "bg-[var(--primary)]" : "bg-[var(--muted-foreground-3)]"}`} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          {/* The status pill sits in the meta row so a narrow queue column never squeezes the title to a few characters. */}
          <button type="button" onClick={open} className="block max-w-full rounded text-left text-[13px] font-medium leading-5 text-[var(--fg)] hover:text-[var(--text-link)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] focus-visible:outline-offset-2">
            <span className="line-clamp-2 [overflow-wrap:anywhere]">{item.title || "Untitled task"}</span>
          </button>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[12px] tabular-nums text-[var(--muted-foreground-2)]">
            <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 ${tone}`}>
              <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
              {item.status}
            </span>
            {item.repoUrl ? (
              <span className="inline-flex min-w-0 max-w-full items-center gap-2">
                <span className="min-w-0 truncate">{item.repoUrl.replace(/^https:\/\/github\.com\//, "")}</span>
                <span aria-hidden="true">·</span>
              </span>
            ) : null}
            {item.updatedAt > 0 ? <span className="whitespace-nowrap">{formatTimeAgo(item.updatedAt)}</span> : null}
            {item.ownerLabel ? <span className="whitespace-nowrap">Owner {item.ownerLabel}</span> : null}
          </div>
          {item.progressText ? (
            <div className="mt-2 flex items-center gap-1.5 text-[12px] leading-4 text-[var(--muted-foreground-2)]" data-testid="task-progress">
              <LoaderCircle className={`size-3 shrink-0 text-[var(--text-link)] ${isWorking ? "motion-safe:animate-spin" : ""}`} aria-hidden="true" />
              <span className="min-w-0 truncate">{item.progressText}</span>
            </div>
          ) : null}
        </div>
        <button type="button" onClick={open} aria-label={`Open ${item.title || "task"}`} className="-mr-1 inline-flex size-8 shrink-0 items-center justify-center rounded-full text-[var(--muted-foreground-2)] transition-colors hover:bg-[var(--section)] hover:text-[var(--fg)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] touch:size-11">
          <SquareArrowOutUpRight className="size-3.5" aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}

function TaskQueue({
  title,
  items,
  emptyText = "Nothing here yet.",
  onOpenRun,
  onOpenApproval,
}: {
  title: string;
  items: TasksHomeItem[];
  emptyText?: string;
  onOpenRun?: (runId: string) => void;
  onOpenApproval?: (approvalId: string) => void;
}): JSX.Element {
  return (
    <section aria-label={title} className="py-2">
      <header className="flex items-baseline justify-between px-2 pb-2 pt-1.5">
        <h2 className="text-xs font-semibold text-[var(--muted-foreground-1)]">{title}</h2>
        <span className="font-mono text-[12px] tabular-nums text-[var(--muted-foreground-3)]">{items.length}</span>
      </header>
      {items.length > 0 ? (
        <div className="divide-y divide-[var(--border-1)]">
          {items.map((item) => (
            <TaskRow key={item.id} item={item} onOpenRun={onOpenRun} onOpenApproval={onOpenApproval} />
          ))}
        </div>
      ) : (
        <p className="px-2 pb-2 text-[12px] leading-5 text-[var(--muted-foreground-3)]">{emptyText}</p>
      )}
    </section>
  );
}

export interface NeedsYouSuggestion {
  id: string; kind: string; title: string; detail: string;
  action: { kind: "compose" | "open"; payload: Record<string, string> };
}

function SuggestionCards({ items, onDo, onDismiss }: { items: NeedsYouSuggestion[]; onDo: (item: NeedsYouSuggestion) => void; onDismiss: (id: string) => void }): JSX.Element | null {
  if (items.length === 0) return null;
  return (
    <section aria-label="Suggestions" className="mx-auto mt-6 w-full max-w-[760px] border-t border-[var(--border-1)] px-2 py-3">
      <header className="flex items-center px-2 pb-1 pt-1">
        <h2 className="text-xs font-semibold text-[var(--muted-foreground-1)]">Suggestions</h2>
      </header>
      <div className="space-y-1.5">
        {items.map((item) => (
          <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[var(--panel)] px-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm text-[var(--fg)]">{item.title}</p>
              <p className="text-xs text-[var(--muted-foreground-2)]">{item.detail}</p>
            </div>
            <div className="flex shrink-0 gap-1.5">
              <button type="button" onClick={() => onDo(item)} className="inline-flex min-h-8 items-center rounded-full bg-[var(--primary)] px-3 text-xs font-medium text-[var(--primary-text)] transition hover:bg-[var(--accent-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] touch:min-h-11">Do it</button>
              <button type="button" onClick={() => onDismiss(item.id)} className="inline-flex min-h-8 items-center rounded-full px-3 text-xs text-[var(--muted-foreground-1)] transition hover:bg-[var(--section)] hover:text-[var(--fg)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] touch:min-h-11">Dismiss</button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function TasksHomeView({
  task,
  onTaskChange,
  agents,
  agentsLoading = false,
  selectedAgentId,
  onAgentChange,
  repoUrl,
  repoSuggestions = [],
  onRepoUrlChange,
  runs,
  approvals,
  pendingApprovals = [],
  busy = false,
  onSubmit,
  onOpenRun,
  onOpenApproval,
  onToggleAgents,
  agentsOpen = true,
  route = {},
  onOpenModels,
  onOpenProviders,
  submitError,
  submitNotice,
  workspaceId,
  onOpenSuggestion,
  onAutomationDraft,
}: {
  task: string;
  onTaskChange: (value: string) => void;
  agents: TasksHomeAgent[];
  agentsLoading?: boolean;
  selectedAgentId: string;
  onAgentChange: (id: string) => void;
  repoUrl: string;
  repoSuggestions?: string[];
  onRepoUrlChange: (value: string) => void;
  runs: RetainedRun[];
  approvals: StoredApproval[];
  pendingApprovals?: ChatPendingApproval[];
  busy?: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>, agentId: string) => void | Promise<void>;
  route?: TaskRouteSelection;
  onOpenModels?: () => void;
  onOpenProviders?: () => void;
  submitError?: string | null;
  submitNotice?: string | null;
  workspaceId?: string;
  onOpenSuggestion?: (item: NeedsYouSuggestion) => void;
  onAutomationDraft?: (prompt: string) => void;
  onOpenRun?: (runId: string) => void;
  onOpenApproval?: (approvalId: string) => void;
  onToggleAgents?: () => void;
  agentsOpen?: boolean;
}): JSX.Element {
  const [liveQuestions, setLiveQuestions] = useState<TasksHomeQuestion[]>([]);
  const [liveExtras, setLiveExtras] = useState<TasksHomeItem[]>([]);
  const [statusText, setStatusText] = useState<Record<string, string>>({});
  const [suggestions, setSuggestions] = useState<NeedsYouSuggestion[]>([]);
  useEffect(() => {
    let cancelled = false;
    void fetch("/api/needs-you", { credentials: "same-origin", headers: workspaceId ? { "X-Shiba-Workspace": workspaceId } : {} })
      .then((response) => (response.ok ? response.json() : null))
      .then((raw) => {
        const body = raw as {
          questions?: TasksHomeQuestion[];
          suggestions?: NeedsYouSuggestion[];
          progress?: Record<string, string>;
          blocked?: Array<{ runId: string; title?: string; updatedAt?: number; progressText?: string; roomId?: string; threadId?: string }>;
          mentions?: Array<{ id?: string; title?: string; text?: string; roomId?: string; threadId?: string; createdAt?: number }>;
          handoffs?: Array<{ id?: string; title?: string; text?: string; roomId?: string; threadId?: string; createdAt?: number }>;
        } | null;
        if (cancelled || !body) return;
        setLiveQuestions(body.questions ?? []);
        setSuggestions(body.suggestions ?? []);
        setStatusText(body.progress ?? {});
        const threadHref = (roomId?: string, threadId?: string) => {
          if (!roomId) return undefined;
          const params = new URLSearchParams({ view: "chat", room: roomId });
          if (threadId) params.set("thread", threadId);
          return `/?${params.toString()}`;
        };
        const extras: TasksHomeItem[] = [];
        for (const row of body.blocked ?? []) {
          extras.push({
            id: `blocked:${row.runId}`,
            title: row.title || "Blocked run",
            repoUrl: "",
            updatedAt: row.updatedAt ?? 0,
            bucket: "needs-you",
            status: "Blocked",
            progressText: row.progressText,
            ownerLabel: "You",
            href: threadHref(row.roomId, row.threadId),
            source: { kind: "run", runId: row.runId },
          });
        }
        for (const row of [...(body.mentions ?? []), ...(body.handoffs ?? [])]) {
          const href = threadHref(row.roomId, row.threadId);
          extras.push({
            id: `note:${row.id ?? row.title ?? href ?? "item"}`,
            title: row.title || row.text || "Needs you",
            repoUrl: "",
            updatedAt: row.createdAt ?? 0,
            bucket: "needs-you",
            status: "Needs you",
            ownerLabel: "You",
            href,
            source: href ? { kind: "link", href } : { kind: "run", runId: row.id ?? "" },
          });
        }
        setLiveExtras(extras);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [workspaceId, runs.length, approvals.length]);
  const doSuggestion = (item: NeedsYouSuggestion) => {
    const { kind, payload } = item.action;
    // Compose only prefills the composer; the run still goes through approval.
    if (kind === "compose") {
      if (payload.automation === "1") onAutomationDraft?.(payload.task ?? "");
      else onTaskChange(payload.task ?? "");
      return;
    }
    if (onOpenSuggestion) { onOpenSuggestion(item); return; }
    window.location.assign(!payload.view || payload.view === "home" ? "/" : `/?view=${encodeURIComponent(payload.view)}`);
  };
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const dismissSuggestion = (id: string) => {
    setSuggestionError(null);
    void fetch("/api/needs-you/dismiss", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(workspaceId ? { "X-Shiba-Workspace": workspaceId } : {}) },
      body: JSON.stringify({ id }),
    }).then((response) => {
      if (!response.ok) throw new Error("Dismissal failed");
      setSuggestions((current) => current.filter((item) => item.id !== id));
    }).catch(() => setSuggestionError("Could not dismiss suggestion. Please try again."));
  };
  const decoratedRuns = runs.map((run) => statusText[run.runId] ? { ...run, summary: statusText[run.runId] } : run);
  const built = buildTasksHomeBuckets(decoratedRuns, approvals, pendingApprovals, liveQuestions);
  const buckets = { ...built, needsYou: [...liveExtras, ...built.needsYou] };
  const setup = useSetupStatus();
  const readiness = taskReadiness(setup.state, route);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const submitLock = useRef(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || submitLock.current || readiness.blocked || !task.trim() || agentsLoading) return;
    if (!normalizeRepositoryInput(repoUrl)) { setRepoError(REPOSITORY_INPUT_ERROR); return; }
    setRepoError(null);
    setSubmissionError(null);
    submitLock.current = true;
    setSubmitting(true);
    try { await onSubmit(event, selectedAgentId); } catch { setSubmissionError("Unable to hand off this task. Check its status before retrying."); } finally { submitLock.current = false; setSubmitting(false); }
  };
  const selectedAgent = agents.find((agent) => agent.id === selectedAgentId);
  const repositoryNeeded = !selectedAgent?.defaultRepoUrl || !repoUrl.trim();
  const [listening, setListening] = useState(false);
  const recognizer = useRef<SpeechRecognitionLike | null>(null);
  const speechConstructor = typeof window === "undefined"
    ? undefined
    : (window as SpeechWindow).SpeechRecognition ?? (window as SpeechWindow).webkitSpeechRecognition;

  useEffect(() => () => recognizer.current?.stop(), []);

  const toggleVoiceInput = () => {
    if (!speechConstructor) return;
    if (listening) {
      recognizer.current?.stop();
      return;
    }
    const instance = new speechConstructor();
    instance.lang = navigator.language || "en-US";
    instance.interimResults = false;
    instance.onresult = (event) => {
      const transcript = event.results[event.results.length - 1]?.[0]?.transcript?.trim();
      if (transcript) onTaskChange([task.trim(), transcript].filter(Boolean).join(" "));
    };
    instance.onerror = () => setListening(false);
    instance.onend = () => setListening(false);
    recognizer.current = instance;
    setListening(true);
    instance.start();
  };

  return (
    <main className="min-h-0 flex-1 overflow-y-auto bg-[var(--paper)]">
      {/* Top Header Bar for the tasks page */}
      <header className="sticky top-0 z-20 flex h-11 shrink-0 items-center justify-between border-b border-[var(--border-1)] bg-[var(--bg)] px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          {onToggleAgents ? (
            <button
              type="button"
              onClick={onToggleAgents}
              aria-label={agentsOpen ? "Hide employees sidebar" : "Show employees sidebar"}
              title={agentsOpen ? "Hide employees sidebar" : "Show employees sidebar"}
              className="inline-flex size-7 touch:size-11 items-center justify-center rounded text-[var(--muted-foreground-2)] hover:bg-[var(--secondary)] hover:text-[var(--fg)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
            >
              <PanelLeft className="size-4" aria-hidden="true" />
            </button>
          ) : null}
          <span className="font-display text-[15px] text-[var(--fg)] font-medium">Shiba Workspace</span>
          <span className="text-[var(--muted-foreground-3)] font-mono text-xs">/</span>
          <span className="text-xs text-[var(--muted-foreground-2)] font-medium">Tasks</span>
        </div>
        <div className="flex items-center gap-3 text-[12px] font-mono text-[var(--muted-foreground-2)]">
          <span className="inline-flex items-center gap-1.5">
            <span className={`size-1.5 rounded-full ${buckets.working.length > 0 ? "bg-[var(--primary)]" : "bg-[var(--muted-foreground-3)]"}`} aria-hidden="true" />
            <span>{buckets.working.length} active</span>
          </span>
          {buckets.needsYou.length > 0 ? (
            <span className="inline-flex items-center gap-1.5 text-[var(--warning-fg)]">
              <span className="size-1.5 rounded-full bg-[var(--warning-fg)]" aria-hidden="true" />
              <span>{buckets.needsYou.length} need review</span>
            </span>
          ) : null}
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-[1180px] flex-col px-4 pb-16 pt-8 sm:px-8 sm:pt-10">
        <section className="mx-auto w-full max-w-[720px] text-center">
          <div className="sr-only mb-4 items-center justify-center gap-2 font-mono text-[12px] text-[var(--muted-foreground-3)]">
            <CircleDot className="size-3 text-[var(--text-link)]" aria-hidden="true" />
            <span>Shiba team workspace</span>
          </div>
          <h1 className="shiba-agent-display text-[clamp(1.8rem,3.4vw,2.4rem)] leading-[1.08] text-[var(--fg)]">
            Hand off the work.<br />Come back to an answer.
          </h1>
          <p className="mx-auto mt-3 max-w-[34rem] text-[13px] leading-6 text-[var(--muted-foreground-2)]">
            Put your agents side by side. They can work while you focus on what comes next.
          </p>
        </section>

        {setup.state.kind === "data" && route.runTarget !== "local" ? (
          <div className="mx-auto mt-6 w-full max-w-[760px]">
            <ModelRouteCard modelRoute={setup.state.data.modelRoute} onConnect={onOpenProviders} />
          </div>
        ) : null}
        <form onSubmit={(event) => { void submit(event); }} aria-label="Hand off work" aria-busy={busy || submitting} className="mx-auto mt-7 w-full max-w-[760px] rounded-[var(--radius-card-lg)] border border-[var(--border-1)] bg-[var(--card)] shadow-composer transition-colors focus-within:border-[var(--accent-border)]">
          <label htmlFor="tasks-home-prompt" className="sr-only">What do you want done?</label>
          <textarea
            id="tasks-home-prompt"
            value={task}
            onChange={(event) => onTaskChange(event.target.value)}
            placeholder="What do you want done?"
            rows={2}
            required
            className="block min-h-16 w-full resize-y border-0 bg-transparent px-4 pb-2 pt-4 text-[15px] leading-6 text-[var(--fg)] outline-none placeholder:text-[var(--muted-foreground-3)] focus:ring-0 sm:px-5"
          />
          <div className="flex flex-wrap items-center gap-1.5 px-3 pb-3 pt-1 sm:px-4">
            <label htmlFor="tasks-home-agent" className="sr-only">Choose an employee</label>
            <div className="flex min-w-0 items-center gap-1 rounded-full bg-[var(--panel)] p-1">
              <AgentAvatar id={selectedAgentId || "shiba"} name={selectedAgent?.name || "Shiba"} mascotPreset={selectedAgent?.mascotPreset} look={selectedAgent?.look} role={selectedAgent?.role} size={24} decorative />
              <div className="relative flex min-w-0 items-center">
                <select
                  id="tasks-home-agent"
                  aria-label="Choose an employee"
                  value={selectedAgentId}
                  onChange={(event) => onAgentChange(event.target.value)}
                  disabled={agentsLoading}
                  className="min-h-9 max-w-[9rem] appearance-none bg-transparent py-1 pl-1 pr-6 text-xs text-[var(--fg)] outline-none focus-visible:rounded-full focus-visible:outline-2 focus-visible:outline-[var(--ring)] disabled:opacity-50 touch:min-h-11"
                >
                  <option value="">Shiba</option>
                  {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.emoji ? `${agent.emoji} ` : ""}{agent.name}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2 size-3 text-[var(--muted-foreground-3)]" aria-hidden="true" />
              </div>
            </div>
            {repositoryNeeded ? (
              <input
                type="text"
                aria-label="GitHub repository"
                aria-invalid={Boolean(repoError)}
                aria-describedby={repoError ? "tasks-home-repo-error" : undefined}
                required
                list="tasks-home-repositories"
                value={repoUrl}
                onChange={(event) => { setRepoError(null); onRepoUrlChange(event.target.value); }}
                placeholder="owner/repo or GitHub URL"
                className="min-h-9 min-w-[10rem] flex-1 rounded-full border border-transparent bg-[var(--panel)] px-3 text-xs text-[var(--fg)] outline-none transition placeholder:text-[var(--muted-foreground-3)] focus:border-[var(--accent-border)] focus:bg-[var(--input)] touch:min-h-11 sm:w-56 sm:flex-none"
              />
            ) : (
              <span className="inline-flex min-h-9 max-w-[220px] items-center truncate rounded-full bg-[var(--panel)] px-3 font-mono text-[12px] text-[var(--muted-foreground-2)] touch:min-h-11" title={repoUrl}>
                {repoUrl.replace(/^https:\/\/github\.com\//, "") || selectedAgent?.slug}
              </span>
            )}
            <datalist id="tasks-home-repositories">{repoSuggestions.map((repo) => <option key={repo} value={repo} />)}</datalist>
            <div className="ml-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleVoiceInput}
                disabled={!speechConstructor}
                aria-label={listening ? "Stop voice input" : "Start voice input"}
                title={speechConstructor ? (listening ? "Stop voice input" : "Voice input") : "Voice input is unavailable in this browser"}
                className={`inline-flex size-9 items-center justify-center rounded-full text-[var(--muted-foreground-1)] transition-colors hover:bg-[var(--panel)] hover:text-[var(--fg)] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] touch:size-11 ${listening ? "bg-[var(--primary-soft)] text-[var(--text-link)] hover:bg-[var(--primary-soft)]" : ""}`}
              >
                {listening ? <Check className="size-4" aria-hidden="true" /> : <Mic className="size-4" aria-hidden="true" />}
              </button>
              <button
                type="submit"
                disabled={busy || submitting || readiness.blocked || !task.trim() || agentsLoading || !repoUrl.trim()}
                aria-describedby="tasks-home-readiness"
                aria-label="Send task"
                title={readiness.blocked ? readiness.message : undefined}
                className="inline-flex size-9 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-text)] transition hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] touch:size-11"
              >
                {busy || submitting ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <ArrowUp className="size-4" aria-hidden="true" />}
              </button>
            </div>
          </div>
        </form>

        <div className="mx-auto mt-2 w-full max-w-[760px] px-2 text-[12px] leading-5 text-[var(--muted-foreground-2)]">
          <div className="flex min-h-7 items-start gap-2">
            <p id="tasks-home-readiness" role="status" className="min-w-0 flex-1" title={readiness.message}>{readiness.message}</p>
            <details className="relative shrink-0">
              <summary className="flex min-h-7 cursor-pointer list-none items-center gap-1 rounded-full px-2 text-[12px] font-medium text-[var(--muted-foreground-2)] transition hover:bg-[var(--panel)] hover:text-[var(--fg)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] touch:min-h-11 [&::-webkit-details-marker]:hidden">
                Details
                <ChevronDown className="size-3" aria-hidden="true" />
              </summary>
              <div className="absolute right-0 top-[calc(100%+4px)] z-30 w-64 rounded-lg border border-[var(--border-1)] bg-[var(--popover)] p-1.5 shadow-overlay">
                <div className="flex flex-col gap-0.5">
                  {onOpenModels ? <button type="button" onClick={onOpenModels} className="flex min-h-9 w-full items-center rounded-button px-2.5 text-left text-xs text-[var(--fg)] transition hover:bg-[var(--secondary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] touch:min-h-11">Open Settings → Models</button> : null}
                  <button type="button" onClick={setup.reload} disabled={setup.inFlight} className="flex min-h-9 w-full items-center rounded-button px-2.5 text-left text-xs text-[var(--fg)] transition hover:bg-[var(--secondary)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ring)] touch:min-h-11">Recheck setup</button>
                </div>
              </div>
            </details>
          </div>
          {submitNotice ? <p role="status" className="mt-1 text-[12px] leading-5 text-[var(--fg)]">{submitNotice}</p> : null}
          {submitError || submissionError ? <p role="alert" className="mt-1 text-[12px] leading-5 text-[var(--destructive-fg)]">{submitError || submissionError}</p> : null}
          {repoError ? <p id="tasks-home-repo-error" role="alert" className="mt-1 text-[12px] leading-5 text-[var(--destructive-fg)]">{repoError}</p> : null}
        </div>

        {suggestionError ? <p role="status" className="mx-auto mt-4 max-w-[760px] text-xs text-[var(--destructive-fg)]">{suggestionError}</p> : null}
        <SuggestionCards items={suggestions} onDo={doSuggestion} onDismiss={dismissSuggestion} />

        <div role="group" className="mt-12 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4" aria-label="Task queues">
          <TaskQueue title="Needs you" items={buckets.needsYou} emptyText="Nothing waiting for review." onOpenRun={onOpenRun} onOpenApproval={onOpenApproval} />
          <TaskQueue title="Working" items={buckets.working} emptyText="No employees currently running." onOpenRun={onOpenRun} onOpenApproval={onOpenApproval} />
          <TaskQueue title="Waiting" items={buckets.waiting} emptyText="No tasks in queue." onOpenRun={onOpenRun} onOpenApproval={onOpenApproval} />
          <TaskQueue title="Recently answered" items={buckets.recentlyAnswered} emptyText="No completed runs yet." onOpenRun={onOpenRun} onOpenApproval={onOpenApproval} />
        </div>
      </div>
    </main>
  );
}

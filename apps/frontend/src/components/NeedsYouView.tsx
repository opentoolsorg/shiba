import { CheckCheck, Search } from "lucide-react";
import { type JSX, type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { OperationalInboxItem } from "@shiba/shared";
import { navigationLabel } from "../app-navigation";
import type { StoredApprovalDecisions } from "../state/approvals";
import { byNewest, countOpen, type NeedsYouItem, problemWords } from "../state/needs-you";
import type { TeamWorkItem } from "../team-work-items";
import type { StoredApproval } from "../types";
import { formatTimeAgo } from "../ui-helpers";
import { ApprovalCard } from "./ApprovalCard";
import { AuditPanel } from "./AuditPanel";
import { decideRuntimeApproval, requestTitle, type RuntimeApproval, RuntimeApprovalRequest } from "./bot/RuntimeApprovals";
import { HarnessSessionPanel } from "./HarnessSessionPanel";
import { LoadErrorState } from "./LoadErrorState";
import { RoomApprovalReview } from "./RoomApprovalReview";
import { UiBlockQuestions } from "./UiBlockQuestions";
import { DecidedApprovalRow, StoredApprovalCard } from "./WorkspacePanel";
import { viewButtonClass } from "./ui/button-classes";
import { MainCard } from "./ui/ContextPanel";
import { EmptyState } from "./ui/EmptyState";
import { ListGroup } from "./ui/ListRow";

export interface NeedsYouViewProps {
  /** Newest first, from `buildNeedsYouItems`; the menu counts the same list. */
  items: readonly NeedsYouItem[];
  loading?: boolean;
  /** Plain names of the lists that could not be read. */
  failed?: readonly string[];
  /** The server cut a long list. */
  truncated?: boolean;
  /** Reads every list again. */
  onRefresh: () => void;
  workspaceId?: string;
  workspaceName?: string;
  /** The signed-in email; a team approval is shown only to the person who asked for the run. */
  actorEmail?: string | null;
  employeeName?: (employeeId: string) => string | undefined;
  onOpenProblem: (problem: OperationalInboxItem) => void;
  onOpenTask: (task: TeamWorkItem) => void;
  onOpenRun: (runId: string) => void;
  onOpenToolPolicy?: () => void;
  /** The personal approval queue. A team decides its approvals in the list. */
  approvals: {
    decisions: Record<string, boolean>;
    onDecide: (id: string, ok: boolean) => void;
    /** The approvals owner's decision state; cards decide through it. */
    stored: StoredApprovalDecisions;
    decided: StoredApproval[];
    orchestratorName?: string | null;
    reviewAfterPublishById?: Record<string, boolean>;
    /** Exact Work receipt URL for this approval; the list itself has no selection key. */
    onOpenInWork?: (approval: StoredApproval) => void;
    /** Open a run's diff or evidence from a publication snapshot; links hide when absent. */
    onInspectRunDiff?: (runId: string) => void;
    onOpenRunEvidence?: (runId: string) => void;
    /** Poll the live session only when this page is active. */
    liveHarness?: boolean;
  } | null;
}

type OutcomeFilter = "all" | "approved" | "rejected" | "executed";

const focusRing = "focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";
const workLinkClass = `min-h-11 rounded px-2 text-xs text-(--muted-foreground-2) underline-offset-2 hover:underline hover:text-(--fg) ${focusRing}`;
/** These cards read their own content, so only the newest ones open by themselves. */
const OPEN_BY_DEFAULT = 3;
const TASK_WORDS = {
  proposal: "Task idea: approve or dismiss it.",
  review: "The work is ready for your review.",
  blocked: "This task is blocked.",
} as const;

function matches(value: unknown, query: string): boolean {
  return JSON.stringify(value).toLowerCase().includes(query.toLowerCase());
}

function andList(words: readonly string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** What the entry is about, with at most one action at its end. */
function Row({ label, at, title, detail, action }: { label: string; at: number; title: string; detail?: string; action: ReactNode }): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-[12px] leading-5 text-(--muted-foreground-2)">{label} · {formatTimeAgo(at)}</p>
        <p className="text-[13px] font-medium text-(--fg) wrap-anywhere">{title}</p>
        {detail ? <p className="text-[12px] leading-5 text-(--muted-foreground-2) wrap-anywhere">{detail}</p> : null}
      </div>
      {action}
    </div>
  );
}

function OpenButton({ about, children, onClick }: { about: string; children: string; onClick: () => void }): JSX.Element {
  return <button type="button" aria-label={`${children}: ${about}`} onClick={onClick} className={`${viewButtonClass} shrink-0`}>{children}</button>;
}

/** An entry whose content loads when it opens: a team approval or a question. */
function Expandable({ label, at, title, detail, action, defaultOpen, onOpened, children }: { label: string; at: number; title: string; detail?: string; action: string; defaultOpen: boolean; onOpened: () => void; children: ReactNode }): JSX.Element {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();
  useEffect(() => { if (open) onOpened(); }, [open, onOpened]);
  return (
    <>
      <Row label={label} at={at} title={title} detail={detail} action={
        <button type="button" aria-expanded={open} aria-controls={contentId} aria-label={`${open ? "Close" : action}: ${title}`} onClick={() => setOpen(!open)} className={`${viewButtonClass} shrink-0`}>{open ? "Close" : action}</button>
      } />
      <div id={contentId} className={open ? "px-3 pb-3" : undefined}>{open ? children : null}</div>
    </>
  );
}

function EmployeeRequest({ approval, name, workspaceId, onSettled }: { approval: RuntimeApproval; name: string; workspaceId?: string; onSettled: () => void }): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ saved: boolean; notice: string } | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  // The pressed button goes away, so the keyboard and the screen reader move to the result.
  useEffect(() => { if (result) noticeRef.current?.focus(); }, [result]);
  const decide = async (approved: boolean) => {
    setBusy(true);
    const next = await decideRuntimeApproval(approval, approved, { name, workspaceId, here: false });
    setResult(next);
    setBusy(false);
    onSettled();
  };
  return (
    <div className="flex flex-col gap-2 px-4 py-3 text-[13px] leading-5 text-(--fg)">
      {result?.saved ? null : <RuntimeApprovalRequest approval={approval} name={name} busy={busy} onDecide={(approved) => void decide(approved)} />}
      {result ? <p ref={noticeRef} tabIndex={-1} className="focus:outline-hidden">{result.notice}</p> : null}
    </div>
  );
}

/** One list of approvals, questions and problems for this viewer, in a personal or a team workspace. */
export function NeedsYouView({
  items,
  loading = false,
  failed = [],
  truncated = false,
  onRefresh,
  workspaceId,
  workspaceName,
  actorEmail,
  employeeName,
  onOpenProblem,
  onOpenTask,
  onOpenRun,
  onOpenToolPolicy,
  approvals,
}: NeedsYouViewProps): JSX.Element {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [liveWaiting, setLiveWaiting] = useState(false);
  // An answered entry leaves the list at the next read. It stays on screen with its result until the page closes.
  const [kept, setKept] = useState<readonly NeedsYouItem[]>([]);
  const keep = useCallback((item: NeedsYouItem) => {
    setKept((previous) => previous.some((other) => other.key === item.key) ? previous : [...previous, item]);
  }, []);
  const rows = useMemo(
    () => [...items, ...kept.filter((item) => !items.some((other) => other.key === item.key))].sort(byNewest),
    [items, kept],
  );
  const visible = rows.filter((item) => matches(item, query));
  const open = countOpen(items);
  const settle = (item: NeedsYouItem) => { keep(item); onRefresh(); };

  const renderItem = (item: NeedsYouItem, index: number): JSX.Element => {
    const defaultOpen = index < OPEN_BY_DEFAULT;
    switch (item.kind) {
      case "tool-approval":
        return (
          <div className="p-3">
            <ApprovalCard
              approval={item.approval}
              decided={approvals?.decisions[item.approval.approvalId] !== undefined}
              decision={approvals?.decisions[item.approval.approvalId]}
              onDecideApproval={(id, ok) => approvals?.onDecide(id, ok)}
              agentName={approvals?.orchestratorName ?? undefined}
              reviewAfterPublish={approvals?.reviewAfterPublishById?.[item.approval.approvalId]}
            />
          </div>
        );
      case "stored-approval": {
        const { approval } = item;
        const stored = approvals?.stored;
        const publication = approval.kind === "pr_publish";
        return (
          <StoredApprovalCard
            approval={approval}
            decided={stored?.decisions[approval.approvalId] !== undefined}
            decision={stored?.decisions[approval.approvalId]}
            onDecide={(target, ok) => void stored?.decide(target, ok)}
            conflict={stored?.conflicts[approval.approvalId] ?? null}
            onClaimChoice={(choice) => void stored?.decide(approval, choice !== "cancel", choice)}
            onInspectDiff={publication ? approvals?.onInspectRunDiff : undefined}
            onOpenEvidence={publication ? approvals?.onOpenRunEvidence : undefined}
            onOpenInWork={approvals?.onOpenInWork ? () => approvals.onOpenInWork?.(approval) : undefined}
          />
        );
      }
      case "room-approval":
        return (
          <Expandable label="Approval" at={item.at} title={item.task.title || "Untitled task"} detail={[item.task.assigneeName, item.task.roomTitle].filter(Boolean).join(" · ")} action="Review" defaultOpen={defaultOpen} onOpened={noop}>
            <RoomApprovalReview
              workspaceId={item.task.workspaceId}
              workspaceName={workspaceName}
              roomId={item.task.roomId}
              handoffId={item.task.id}
              actorId={actorEmail?.trim().toLowerCase() ?? null}
              onSettled={() => settle(item)}
            />
          </Expandable>
        );
      case "employee-request": {
        const { approval } = item;
        const name = employeeName?.(approval.employeeContext?.employeeId ?? approval.employeeId) ?? "An AI employee";
        if (approval.employeeContext) {
          const place = navigationLabel("employee-tools");
          return <Row label="Approval" at={item.at} title={requestTitle(approval)} detail={`${name} needs your approval. Decide it in ${place}.`}
            action={onOpenToolPolicy ? <OpenButton about={requestTitle(approval)} onClick={onOpenToolPolicy}>Review</OpenButton> : null} />;
        }
        return <EmployeeRequest approval={approval} name={name} workspaceId={workspaceId} onSettled={() => settle(item)} />;
      }
      case "question":
        return (
          <Expandable label="Question" at={item.at} title={item.question.prompt} action="Answer" defaultOpen={defaultOpen} onOpened={() => keep(item)}>
            <UiBlockQuestions runId={item.question.runId} blockId={item.question.askId} />
            <button type="button" className={workLinkClass} onClick={() => onOpenRun(item.question.runId)}>Open task</button>
          </Expandable>
        );
      case "task":
        return <Row label="Task" at={item.at} title={item.task.title || "Untitled task"} detail={TASK_WORDS[item.reason]}
          action={<OpenButton about={item.task.title} onClick={() => onOpenTask(item.task)}>Open task</OpenButton>} />;
      case "problem": {
        const words = problemWords(item.problem);
        return <Row label="Problem" at={item.at} title={words.title} detail={words.detail}
          action={<OpenButton about={words.title} onClick={() => onOpenProblem(item.problem)}>{words.action}</OpenButton>} />;
      }
    }
  };

  return (
    <MainCard>
      <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-(--border-1) px-4 py-2 select-none sm:py-0">
        <div className="flex min-w-0 items-baseline gap-2">
          <h1 className="text-[15px] font-semibold text-(--fg)">Needs you</h1>
          {open > 0 ? <span className="whitespace-nowrap text-xs text-(--muted-foreground-2) tabular-nums">{open} open</span> : null}
        </div>
        <div className={`ml-auto flex min-w-0 items-center gap-2 ${searchOpen ? "max-sm:w-full" : ""}`}>
          {searchOpen ? (
            <input
              type="search"
              aria-label="Search Needs you"
              placeholder="Search…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              // biome-ignore lint/a11y/noAutofocus: field is revealed by an explicit user action
              autoFocus
              className={`min-h-11 min-w-0 flex-1 rounded-lg border border-(--border-1) bg-(--input) px-2.5 text-xs text-(--fg) sm:w-56 ${focusRing}`}
            />
          ) : null}
          <button
            type="button"
            aria-label={searchOpen ? "Close search" : "Search"}
            aria-expanded={searchOpen}
            onClick={() => {
              setSearchOpen(!searchOpen);
              setQuery("");
            }}
            className={`flex min-h-11 min-w-11 items-center justify-center rounded-lg text-(--muted-foreground-2) transition-colors hover:bg-(--secondary) hover:text-(--fg) ${focusRing}`}
          >
            <Search className="size-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={onRefresh} className={`flex min-h-11 items-center rounded-lg px-2.5 text-[13px] font-medium text-(--fg) transition-colors hover:bg-(--secondary) ${focusRing}`}>
            Refresh
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 text-(--fg) lg:p-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-6">
          {approvals ? <HarnessSessionPanel enabled={approvals.liveHarness} onWaitingChange={setLiveWaiting} /> : null}
          {failed.length > 0 ? (
            <LoadErrorState message={`We could not load your ${andList(failed)}. This list may miss something.`} onRetry={onRefresh} retryLabel="Try again" />
          ) : null}
          {visible.length > 0 ? (
            <ListGroup aria-label="Needs you">
              {visible.map((item, index) => <li key={item.key}>{renderItem(item, index)}</li>)}
            </ListGroup>
          ) : rows.length > 0 ? (
            <EmptyState variant="filtered" title="Nothing matches your search" onClearFilters={() => setQuery("")} clearFiltersLabel="Clear search" />
          ) : loading ? (
            <div role="status" aria-busy="true" className="flex flex-col gap-4">
              <span className="sr-only">Loading…</span>
              {[0, 1].map((row) => (
                <div key={row} className="flex flex-col gap-3 rounded-card border border-(--border-1) bg-(--card) p-4" aria-hidden="true">
                  <div className="skeleton h-4 w-1/3" />
                  <div className="skeleton h-3 w-4/5" />
                </div>
              ))}
            </div>
          ) : failed.length > 0 || truncated || liveWaiting ? null : (
            <EmptyState icon={CheckCheck} title="Nothing needs you" description="Approvals, questions and problems appear here." headingLevel={2} className="py-16" />
          )}
          {truncated ? <p className="text-xs text-(--muted-foreground-2)">There can be more than this list shows. Look in Work and Chats too.</p> : null}
          {approvals ? <History decided={approvals.decided.filter((approval) => matches(approval, query))} onOpenInWork={approvals.onOpenInWork} /> : null}
        </div>
      </div>
    </MainCard>
  );
}

const noop = () => {};

function History({ decided, onOpenInWork }: { decided: StoredApproval[]; onOpenInWork?: (approval: StoredApproval) => void }): JSX.Element {
  const [outcome, setOutcome] = useState<OutcomeFilter>("all");
  const shown = decided.filter((approval) => {
    if (outcome === "rejected") return approval.status === "rejected";
    if (outcome === "executed") return approval.execution?.status === "executed";
    if (outcome === "approved") return approval.status === "approved" && approval.execution?.status !== "failed";
    return true;
  });
  return (
    <details>
      <summary className={`flex min-h-11 cursor-pointer items-center rounded-lg px-2 text-[13px] text-(--muted-foreground-2) hover:text-(--fg) ${focusRing}`}>History</summary>
      <div className="flex flex-col gap-6 pt-2">
        {decided.length > 0 ? (
          <section aria-labelledby="decided-heading">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--border-1) pb-3">
              <h2 id="decided-heading" className="text-sm font-medium text-(--fg)">Decided</h2>
              <div className="flex flex-wrap items-center gap-0.5 rounded-lg bg-(--secondary) p-0.5">
                {(["all", "approved", "rejected", "executed"] as const).map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    onClick={() => setOutcome(filter)}
                    aria-pressed={outcome === filter}
                    className={`min-h-11 rounded px-3 text-xs capitalize transition-colors ${focusRing} ${outcome === filter ? "bg-(--surface-muted) font-medium text-(--fg) shadow-card" : "text-(--muted-foreground-2) hover:text-(--fg)"}`}
                  >
                    {filter}
                  </button>
                ))}
              </div>
            </div>
            {shown.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-(--muted-foreground-2)">No decided actions match the “{outcome}” filter.</p>
            ) : (
              <div className="divide-y divide-(--border-1) pt-2">
                {shown.map((approval) => (
                  <div key={approval.approvalId} className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1"><DecidedApprovalRow approval={approval} /></div>
                    {onOpenInWork ? (
                      <button type="button" className={`${workLinkClass} mt-3 mr-4 shrink-0`} onClick={() => onOpenInWork(approval)}>Open in Work</button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : null}
        <section aria-label="Audit log"><AuditPanel /></section>
      </div>
    </details>
  );
}

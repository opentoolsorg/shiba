import type { OperationalInboxItem } from "@shiba/shared";
import { type JSX, type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { navigationLabel } from "../app-navigation";
import type { StoredApprovalDecisions } from "../state/approvals";
import { byNewest, type NeedsYouItem, problemWords } from "../state/needs-you";
import type { TeamWorkItem } from "../team-work-items";
import type { StoredApproval } from "../types";
import { formatTimeAgo } from "../ui-helpers";
import { ApprovalCard } from "./ApprovalCard";
import { decideRuntimeApproval, requestTitle, type RuntimeApproval, RuntimeApprovalRequest } from "./bot/RuntimeApprovals";
import { RoomApprovalReview } from "./RoomApprovalReview";
import { UiBlockQuestions } from "./UiBlockQuestions";
import { StoredApprovalCard } from "./WorkspacePanel";
import { viewButtonClass } from "./ui/button-classes";

/** What a person can do with an entry. The Needs you page and Home get the same ones, so they always agree. */
export interface NeedsYouActions {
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

const workLinkClass = "min-h-11 rounded px-2 text-xs text-(--muted-foreground-2) underline-offset-2 hover:underline hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";
const TASK_WORDS = {
  proposal: "Task idea: approve or dismiss it.",
  review: "The work is ready for your review.",
  blocked: "This task is blocked.",
} as const;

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
function Expandable({ label, at, title, detail, action, defaultOpen, onOpened, children }: { label: string; at: number; title: string; detail?: string; action: string; defaultOpen: boolean; onOpened?: () => void; children: ReactNode }): JSX.Element {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();
  useEffect(() => { if (open) onOpened?.(); }, [open, onOpened]);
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

/** The entries to show. An answered entry leaves the list at the next read, so it stays here with its result until the page closes. */
export function useNeedsYouRows(items: readonly NeedsYouItem[]): { rows: NeedsYouItem[]; kept: readonly NeedsYouItem[]; keep: (item: NeedsYouItem) => void } {
  const [kept, setKept] = useState<readonly NeedsYouItem[]>([]);
  const keep = useCallback((item: NeedsYouItem) => {
    setKept((previous) => previous.some((other) => other.key === item.key) ? previous : [...previous, item]);
  }, []);
  const rows = useMemo(
    () => [...items, ...kept.filter((item) => !items.some((other) => other.key === item.key))].sort(byNewest),
    [items, kept],
  );
  return { rows, kept, keep };
}

/** One approval, question, task or problem, with the exact content before any decision. */
export function NeedsYouEntry({ item, defaultOpen, onKeep, onRefresh, workspaceId, workspaceName, actorEmail, employeeName, onOpenProblem, onOpenTask, onOpenRun, onOpenToolPolicy, approvals }: NeedsYouActions & { item: NeedsYouItem; defaultOpen: boolean; onKeep: (item: NeedsYouItem) => void }): JSX.Element {
  const kept = useCallback(() => onKeep(item), [onKeep, item]);
  const settle = () => { kept(); onRefresh(); };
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
        <Expandable label="Approval" at={item.at} title={item.task.title || "Untitled task"} detail={[item.task.assigneeName, item.task.roomTitle].filter(Boolean).join(" · ")} action="Review" defaultOpen={defaultOpen}>
          <RoomApprovalReview
            workspaceId={item.task.workspaceId}
            workspaceName={workspaceName}
            roomId={item.task.roomId}
            handoffId={item.task.id}
            actorId={actorEmail?.trim().toLowerCase() ?? null}
            onSettled={settle}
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
      return <EmployeeRequest approval={approval} name={name} workspaceId={workspaceId} onSettled={settle} />;
    }
    case "question":
      return (
        <Expandable label="Question" at={item.at} title={item.question.prompt} action="Answer" defaultOpen={defaultOpen} onOpened={kept}>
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
}

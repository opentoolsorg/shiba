import type { JSX } from "react";
import { CircleCheck, ListTodo } from "lucide-react";
import type { ChipTone } from "../ToneChip";
import { viewButtonClass } from "../ui/button-classes";
import { WorkCard } from "./WorkCard";

const HANDOFF_STATUSES = ["pending approval", "working", "reported", "cancelled"] as const;
export type HandoffCardStatus = (typeof HANDOFF_STATUSES)[number];

const STATUS: Record<HandoffCardStatus, { tone: ChipTone; label: string }> = {
  "pending approval": { tone: "pending", label: "Waiting for approval" },
  working: { tone: "navy", label: "Working" },
  reported: { tone: "ok", label: "Done" },
  cancelled: { tone: "neutral", label: "Cancelled" },
};
const QUIET_ACTION = "inline-flex min-h-11 items-center rounded-full px-2 text-[13px] font-medium text-(--text-link) hover:bg-(--secondary) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)";

export function handoffReason(body: string): string | null {
  const marker = " · because ";
  const index = body.indexOf(marker);
  if (index < 0) return null;
  const reason = body.slice(index + marker.length).trim();
  return reason || null;
}

export function parseHandoffBody(
  body: string,
  fromLabel?: string,
  toLabel?: string,
): { from: string; to: string; task: string } {
  const main = body.split(" · because ")[0]?.trim() || body.trim();
  const match = /^(.+?) → (.+?): ([\s\S]+)$/.exec(main);
  const from = match?.[1]?.trim();
  const to = match?.[2]?.trim();
  const task = match?.[3]?.trim();
  if (from && to && task) return { from, to, task };
  return {
    from: fromLabel?.trim() || "A",
    to: toLabel?.trim() || "B",
    task: main,
  };
}

export function resolveHandoffStatus(input: {
  handoffStatus?: "active" | "cancelled";
  reported: boolean;
  runStarted: boolean;
}): HandoffCardStatus {
  if (input.handoffStatus === "cancelled") return "cancelled";
  if (input.reported) return "reported";
  if (input.runStarted) return "working";
  return "pending approval";
}

/** A task somebody handed over. Its main action is the approval while it waits, then the thread. */
export function HandoffCard({
  body,
  fromLabel,
  toLabel,
  status,
  onOpenThread,
  review,
}: {
  body: string;
  fromLabel?: string;
  toLabel?: string;
  status: HandoffCardStatus;
  onOpenThread?: () => void;
  review?: { label: string; onOpen: () => void };
}): JSX.Element {
  const parsed = parseHandoffBody(body, fromLabel, toLabel);
  const showReview = review && status === "pending approval";
  return (
    <WorkCard
      icon={ListTodo}
      label={`Task for ${parsed.to}`}
      status={STATUS[status]}
      title={parsed.task}
      meta={`Asked by ${parsed.from}`}
      action={showReview || onOpenThread ? (
        <>
          {onOpenThread ? (
            <button type="button" onClick={onOpenThread} aria-label={`Open thread for ${parsed.from} → ${parsed.to}: ${parsed.task}`} className={showReview ? QUIET_ACTION : viewButtonClass}>Open thread</button>
          ) : null}
          {showReview ? <button type="button" onClick={review.onOpen} className={viewButtonClass}>{review.label}</button> : null}
        </>
      ) : undefined}
    />
  );
}

/** The result of a child thread, posted back where the task was asked. */
export function HandoffReport({
  body,
  fromLabel,
  onOpenThread,
}: {
  body: string;
  fromLabel?: string;
  onOpenThread?: () => void;
}): JSX.Element {
  return (
    <WorkCard
      icon={CircleCheck}
      label="Result"
      status={STATUS.reported}
      title={body}
      meta={fromLabel ? `From ${fromLabel}` : undefined}
      action={onOpenThread ? <button type="button" onClick={onOpenThread} aria-label={`Open thread for reported result: ${body}`} className={viewButtonClass}>Open thread</button> : undefined}
    />
  );
}

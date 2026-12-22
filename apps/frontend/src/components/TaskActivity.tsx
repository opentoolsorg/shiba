import { useState } from "react";
import { isImeComposing } from "../ime";
import type { TeamWorkActivity, TeamWorkItem } from "../team-work-items";
import { formatTimeAgo } from "../ui-helpers";

type ActivityTask = Pick<TeamWorkItem, "activity" | "updatedAt"> & { createdAt?: number };

const FIELD_NAMES: Record<string, string> = {
  ownerId: "owner", reviewerId: "reviewer", parentId: "parent task", startDate: "start date", endDate: "due date",
  waitingOn: "tasks it depends on", doneWhen: "done-when list",
};

/** The server stores a change with its field and id, such as "Changed ownerId to agent:cag-1". People read names. */
function changeText(text: string, nameOf: (id: string) => string): string {
  const [, verb, field, value] = /^(Changed|Cleared|Updated) (\w+)(?: to ([\s\S]*))?$/.exec(text) ?? [];
  if (!verb || !field) return text;
  if (field === "blocked" && value !== undefined) return value === "true" ? "marked it as blocked" : "marked it as not blocked";
  const shown = value === undefined ? "" : ` to ${field === "status" ? value.replaceAll("-", " ") : /Id$/.test(field) ? nameOf(value) : value}`;
  return `${verb.toLowerCase()} the ${FIELD_NAMES[field] ?? field}${shown}`;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? "?") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "")
  ).toUpperCase();
}

function Avatar({ name }: { name: string }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-200 text-[12px] font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-100"
    >
      {initials(name)}
    </span>
  );
}

function When({ at }: { at: number }) {
  return (
    <time
      dateTime={new Date(at).toISOString()}
      className="text-xs text-slate-400 dark:text-slate-500"
    >
      {formatTimeAgo(at)}
    </time>
  );
}

export function TaskActivity({
  task,
  onComment,
  currentActorId,
  actorNames = {},
}: {
  task: ActivityTask;
  onComment: (text: string) => void;
  currentActorId?: string;
  /** Names by actor id, and task titles by task id, for the people, employees and tasks that a change names. */
  actorNames?: Record<string, string>;
}) {
  const [draft, setDraft] = useState("");
  const nameOf = (id: string) =>
    actorNames[id] ?? (id.startsWith("human:") ? id.slice("human:".length) : id.startsWith("agent:") ? "an AI employee" : id.startsWith("task_") ? "another task" : id);
  const actorLabel = (actorId?: string) =>
    !actorId || actorId === currentActorId ? "You" : nameOf(actorId);

  const activity = [...(task.activity ?? [])].sort((a, b) => a.at - b.at);
  const entries: TeamWorkActivity[] = activity.some((entry) => entry.kind === "created")
    ? activity
    : [
        {
          id: "created",
          kind: "created",
          at: task.createdAt ?? task.updatedAt,
          text: "created this task",
        },
        ...activity,
      ];

  const send = () => {
    const text = draft.trim();
    if (!text) return;
    onComment(text);
    setDraft("");
  };

  return (
    <section aria-labelledby="task-activity-heading" className="flex flex-col">
      <h3
        id="task-activity-heading"
        className="mb-3 text-[12px] font-semibold text-slate-500 dark:text-slate-400"
      >
        Activity
      </h3>
      <ol className="relative ml-3 border-l border-slate-200 dark:border-slate-700">
        {entries.map((entry) => {
          const who = actorLabel(entry.actorId);
          return entry.kind === "comment" ? (
            <li key={entry.id} className="relative mb-4 flex gap-2 pl-5 last:mb-0">
              <span className="absolute -left-3.5 top-0">
                <Avatar name={who} />
              </span>
              <div className="ml-2 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900">
                <div className="flex items-baseline gap-2 text-sm">
                  <span className="font-medium text-slate-900 dark:text-slate-100">{who}</span>
                  <When at={entry.at} />
                </div>
                <p className="whitespace-pre-wrap wrap-break-word text-sm text-slate-700 dark:text-slate-300">
                  {entry.text}
                </p>
              </div>
            </li>
          ) : (
            <li key={entry.id} className="relative mb-4 pl-5 text-sm last:mb-0">
              <span
                aria-hidden="true"
                className="absolute left-[-5px] top-1.5 size-2.5 rounded-full border-2 border-white bg-slate-400 dark:border-slate-900 dark:bg-slate-500"
              />
              <span className="font-medium text-slate-900 dark:text-slate-100">{who}</span>{" "}
              <span className="text-slate-600 dark:text-slate-300">{entry.kind === "change" ? changeText(entry.text, nameOf) : entry.text}</span>{" "}
              <When at={entry.at} />
            </li>
          );
        })}
      </ol>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        className="sticky bottom-0 mt-4 flex items-end gap-2 border-t border-slate-200 bg-white py-3 dark:border-slate-700 dark:bg-slate-950"
      >
        <Avatar name="You" />
        <textarea
          aria-label="Leave a comment"
          placeholder="Leave a comment"
          rows={1}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !isImeComposing(event.nativeEvent)) {
              event.preventDefault();
              send();
            }
          }}
          className="min-h-9 flex-1 resize-none rounded-lg border border-slate-200 bg-transparent px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:text-slate-100"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-sky-500 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900"
        >
          Comment
        </button>
      </form>
    </section>
  );
}

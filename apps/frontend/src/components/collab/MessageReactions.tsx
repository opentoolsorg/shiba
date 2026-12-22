import type { JSX } from "react";

export interface MessageReaction {
  emoji: string;
  count: number;
  mine: boolean;
}

export function MessageReactions({ reactions }: { reactions?: readonly MessageReaction[] }): JSX.Element | null {
  if (!reactions?.length) return null;
  return (
    <ul aria-label="Reactions" className="mt-1 flex flex-wrap gap-1">
      {reactions.map(({ emoji, count, mine }) => (
        <li key={emoji} className={`inline-flex min-h-6 items-center gap-1 rounded-full border px-2 text-[12px] ${mine ? "border-(--accent-border) bg-(--primary-soft) text-(--text-link)" : "border-(--border-1) bg-(--card) text-(--muted-foreground-1)"}`}>
          <span>{emoji}</span>
          <span className="tabular-nums">{count}</span>
          {mine ? <span className="sr-only">, including you</span> : null}
        </li>
      ))}
    </ul>
  );
}

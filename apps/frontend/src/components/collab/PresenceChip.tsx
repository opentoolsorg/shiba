import type { JSX } from "react";

export type PresenceState = "online" | "away" | "working" | "waiting-on-approval" | "idle";

const DOT: Record<PresenceState, string> = {
  online: "bg-(--success)",
  away: "bg-(--muted-foreground-2)",
  working: "bg-(--success)",
  "waiting-on-approval": "bg-(--warning-fg)",
  idle: "bg-(--muted-foreground-2)",
};

export function PresenceChip({ state, label }: { state: PresenceState; label: string }): JSX.Element {
  return (
    <span className="inline-flex min-h-6 items-center gap-1 text-[12px] text-(--muted-foreground-2)">
      <span className={`inline-block size-2 rounded-full ${DOT[state]}`} aria-hidden="true" />
      <span className="sr-only">{state}</span>
      <span className="truncate">{label}</span>
    </span>
  );
}

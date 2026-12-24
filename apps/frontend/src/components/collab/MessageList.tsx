import type { JSX, ReactNode, Ref, UIEventHandler, WheelEventHandler } from "react";
import { ChevronDown } from "lucide-react";

export function MessageList({ children, ref, busy, onScroll, onWheel, away, newCount = 0, onJumpToLatest }: {
  children: ReactNode;
  ref?: Ref<HTMLDivElement>;
  busy?: boolean;
  onScroll?: UIEventHandler<HTMLDivElement>;
  onWheel?: WheelEventHandler<HTMLDivElement>;
  /** The reader scrolled up. New messages then wait behind the button instead of moving the list. */
  away?: boolean;
  newCount?: number;
  onJumpToLatest?: () => void;
}): JSX.Element {
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={ref}
        role="log"
        aria-label="Conversation messages"
        aria-busy={busy || undefined}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll area needs a keyboard stop.
        tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)"
        onScroll={onScroll}
        onWheel={onWheel}
      >
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-2 pb-4 pt-3 @3xl:px-4">{children}</div>
      </div>
      {away && onJumpToLatest ? (
        <button
          type="button"
          onClick={onJumpToLatest}
          className="absolute bottom-3 left-1/2 z-10 inline-flex min-h-11 -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-(--border-1) bg-(--popover) px-4 text-[13px] font-medium text-(--fg) shadow-overlay hover:bg-(--secondary) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
        >
          <ChevronDown aria-hidden="true" className="size-4" />
          Jump to latest
          {newCount > 0 ? <span className="rounded-full bg-(--primary) px-1.5 text-[12px] leading-5 tabular-nums text-(--primary-text)">{newCount > 99 ? "99+" : newCount} new</span> : null}
        </button>
      ) : null}
    </div>
  );
}

const RULE = "flex items-center gap-3 text-xs before:h-px before:flex-1 after:h-px after:flex-1";

export function DayDivider({ timestamp }: { timestamp: number }): JSX.Element {
  const date = new Date(timestamp);
  return (
    <p className={`${RULE} mt-5 px-2 font-medium text-(--muted-foreground-2) before:bg-(--border-1) after:bg-(--border-1)`}>
      <time dateTime={date.toISOString()}>{dayFormatter.format(date)}</time>
    </p>
  );
}

const dayFormatter = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });

export function NewMessagesDivider(): JSX.Element {
  return (
    // biome-ignore lint/a11y/useSemanticElements: an hr cannot hold the visible word.
    <div role="separator" aria-label="New messages" className={`${RULE} mt-4 px-2 font-semibold text-(--text-link) before:bg-(--accent-border) after:bg-(--accent-border)`}>New</div>
  );
}

/** What stands above the first loaded message: a button for the page before it, or the start of the conversation. */
export function EarlierMessages({ olderCursor, olderLoad, loadOlderMessages }: {
  olderCursor: string | null;
  olderLoad: "idle" | "loading" | "failed";
  loadOlderMessages: () => Promise<void>;
}): JSX.Element {
  return olderCursor ? (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        className="min-h-11 rounded-full px-3 text-[13px] font-medium text-(--text-link) hover:bg-(--secondary) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) disabled:text-(--muted-foreground-2)"
        disabled={olderLoad === "loading"}
        onClick={() => void loadOlderMessages()}
      >
        {olderLoad === "loading" ? "Loading earlier messages…" : olderLoad === "failed" ? "Try loading earlier messages again" : "Load earlier messages"}
      </button>
      {olderLoad === "failed" ? <p role="alert" className="text-xs text-(--danger-fg)">Earlier messages couldn't be loaded.</p> : null}
    </div>
  ) : (
    <p data-testid="conversation-start" className="text-center text-xs text-(--muted-foreground-3)">
      Beginning of conversation
    </p>
  );
}

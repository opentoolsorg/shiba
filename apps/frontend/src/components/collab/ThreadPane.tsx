import { useLayoutEffect, useRef, type JSX, type ReactNode } from "react";
import { X } from "lucide-react";

/** This close to the end counts as reading the latest reply. */
const END_EDGE = 80;

export function ThreadPane({ title, subtitle, latest, onClose, children }: {
  title: string;
  subtitle?: string;
  /** Changes when a reply arrives or its text changes. A reader at the end then stays at the end. */
  latest?: string;
  onClose: () => void;
  children: ReactNode;
}): JSX.Element {
  const list = useRef<HTMLElement>(null);
  const atEnd = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `latest` is the reason to move.
  useLayoutEffect(() => {
    if (list.current && atEnd.current) list.current.scrollTop = list.current.scrollHeight;
  }, [latest]);
  return (
    <aside aria-label="Thread" className="flex h-1/2 min-h-0 shrink-0 flex-col border-t border-(--border-1) bg-(--surface-subtle) @2xl/chat:h-auto @2xl/chat:w-80 @2xl/chat:border-l @2xl/chat:border-t-0">
      <div className="flex shrink-0 items-center gap-2 py-1 pl-4 pr-1">
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-(--fg)">
          {title}
          {subtitle ? <span className="ml-2 text-[12px] font-normal text-(--muted-foreground-2)">{subtitle}</span> : null}
        </h3>
        <button type="button" aria-label="Close thread" title="Close thread" onClick={onClose} className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-(--muted-foreground-1) hover:bg-(--secondary) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)">
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>
      <section
        ref={list}
        aria-label="Thread messages"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll area needs a keyboard stop.
        tabIndex={0}
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          atEnd.current = scrollHeight - scrollTop - clientHeight <= END_EDGE;
        }}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)"
      >
        {children}
      </section>
    </aside>
  );
}

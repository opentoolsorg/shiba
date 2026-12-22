import type { JSX, ReactNode } from "react";
import { X } from "lucide-react";

export function ThreadPane({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }): JSX.Element {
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
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4">{children}</div>
    </aside>
  );
}

import type { ComponentType, JSX, ReactNode } from "react";
import { ToneChip, type ChipTone } from "../ToneChip";

/** The one card for work in a room: what it is, its plain status, who asked, and one main action. */
export function WorkCard({ icon: Icon, label, status, title, meta, action, children }: {
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>;
  label: string;
  status?: { tone: ChipTone; label: string };
  title?: string;
  meta?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}): JSX.Element {
  return (
    <section aria-label={label} className="mt-1 w-full max-w-lg rounded-xl border border-(--border-1) bg-(--card) p-3 text-sm text-(--fg) shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-(--muted-foreground-2)">
          <Icon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">{label}</span>
        </p>
        {status ? <ToneChip tone={status.tone} label={status.label} /> : null}
      </div>
      {title ? <p className="mt-1.5 whitespace-pre-wrap wrap-anywhere leading-6">{title}</p> : null}
      {children}
      {meta || action ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p className="min-w-0 wrap-anywhere text-[12px] text-(--muted-foreground-2)">{meta}</p>
          {action ? <div className="flex flex-wrap items-center gap-1">{action}</div> : null}
        </div>
      ) : null}
    </section>
  );
}

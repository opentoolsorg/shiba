import type { JSX } from "react";

export function personInitials(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1]?.[0] ?? "" : "")).toUpperCase();
}

/** Initials for a person. AI employees keep their mascot, so the two never look alike. */
export function PersonAvatar({ label, className = "size-8 text-xs" }: { label: string; className?: string }): JSX.Element {
  return (
    <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-full bg-(--secondary) font-semibold text-(--muted-foreground-1) ${className}`}>
      {personInitials(label)}
    </span>
  );
}

export function AiEmployeeMark(): JSX.Element {
  return <span className="shrink-0 rounded-full bg-(--primary-soft) px-1.5 text-[12px] font-medium leading-5 text-(--text-link)">AI employee</span>;
}

import type { JSX } from "react";

export function OwnerChip({ owner }: { owner: string }): JSX.Element {
  return (
    <span className="inline-flex min-h-6 max-w-full items-center rounded-full border border-(--border-1) px-2 text-[12px] text-(--muted-foreground-1)">
      <span className="truncate">Owns this · {owner}</span>
    </span>
  );
}

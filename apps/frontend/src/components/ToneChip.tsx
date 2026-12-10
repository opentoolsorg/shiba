/**
 * ToneChip — the small status pill shared by the Integrations / Settings /
 * Analytics surfaces. Same palette as AgentsView's CHIP_TONES (that map is
 * private to AgentsView; this is the reusable component form).
 */
import type { JSX } from "react";

const TONE_CLASSES = {
  ok: "border-[color-mix(in_oklch,var(--success)_30%,transparent)] bg-[color-mix(in_oklch,var(--success)_12%,transparent)] text-(--success-fg)",
  danger: "border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] bg-(--destructive-soft) text-(--destructive)",
  pending: "border-[color-mix(in_oklch,var(--warning)_30%,transparent)] bg-(--warning-subtle) text-(--warning-fg)",
  navy: "border-[color-mix(in_oklch,var(--accent-border)_30%,transparent)] bg-(--primary-soft) text-(--text-link)",
  neutral: "border-(--border-2) bg-(--secondary) text-(--muted-foreground-2)",
} as const;

const TONE_DOTS = {
  ok: "bg-(--success)",
  danger: "bg-(--destructive)",
  pending: "bg-(--warning-fg)",
  navy: "bg-(--primary)",
  neutral: "bg-(--muted-foreground-3)",
} as const;

export type ChipTone = keyof typeof TONE_CLASSES;

export function ToneChip({ tone, label }: { tone: ChipTone; label: string }): JSX.Element {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-button border px-2 py-0.5 text-[12px] font-medium ${TONE_CLASSES[tone]}`}
    >
      <span className={`size-1.5 rounded-full ${TONE_DOTS[tone]}`} />
      {label}
    </span>
  );
}

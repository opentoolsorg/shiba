export const MUTED = "text-(--muted-foreground-2)";
export const FIELD =
  "bg-(--panel) border border-(--border-1) rounded-(--radius-button) text-(--fg) px-2.5 py-1.5 text-xs focus:outline-hidden focus:border-(--accent-border) focus:ring-1 focus:ring-[color-mix(in_oklch,var(--primary)_40%,transparent)] placeholder-(--muted-foreground-3)/60 transition-colors w-full";
export const ACTION =
  "inline-flex min-h-11 items-center justify-center rounded-button border border-(--border-1) bg-(--card) px-4 text-xs font-medium text-(--fg) hover:bg-(--card-hover) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) disabled:cursor-not-allowed disabled:opacity-50";
export const PRIMARY =
  "inline-flex min-h-11 items-center justify-center rounded-button border border-(--accent-border) bg-(--primary) px-4 text-xs font-medium text-(--primary-text) hover:opacity-90 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) disabled:cursor-not-allowed disabled:opacity-50";
export const INTERACTIVE_APPROVAL = "Interactive tasks need your approval of the exact task before anything runs.";
export const AUTOMATION_APPROVAL = "Automated runs also require human approval.";

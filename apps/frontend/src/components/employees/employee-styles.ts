export const MUTED = "text-[var(--muted-foreground-2)]";
export const FIELD =
  "bg-[var(--panel)] border border-[var(--border-1)] rounded-[var(--radius-button)] text-[var(--fg)] px-2.5 py-1.5 text-xs focus:outline-none focus:border-[var(--accent-border)] focus:ring-1 focus:ring-[color-mix(in_oklch,var(--primary)_40%,transparent)] placeholder-[var(--muted-foreground-3)]/60 transition-colors w-full";
export const ACTION =
  "inline-flex min-h-11 items-center justify-center rounded-button border border-[var(--border-1)] bg-[var(--card)] px-4 text-xs font-medium text-[var(--fg)] hover:bg-[var(--card-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50";
export const PRIMARY =
  "inline-flex min-h-11 items-center justify-center rounded-button border border-[var(--accent-border)] bg-[var(--primary)] px-4 text-xs font-medium text-[var(--primary-text)] hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50";
export const INTERACTIVE_APPROVAL = "Interactive tasks need your approval of the exact task before anything runs.";
export const AUTOMATION_APPROVAL = "Automated runs also require human approval.";

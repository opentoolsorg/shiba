/** Secondary view button: 44px target, token border and fill, visible focus ring. */
export const viewButtonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-(--border-1) bg-(--secondary) px-3 text-[13px] font-medium text-(--fg) transition-colors hover:bg-(--secondary-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";

/** Primary view button: the one main action on a surface, on the primary token pair. */
export const primaryButtonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-(--primary) px-3 text-[13px] font-medium text-(--primary-text) transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) disabled:opacity-50";

/** The rounded box every chat composer draws around its text and controls. */
export const composerBoxClass = "w-full rounded-[24px] border border-(--input-border) bg-(--input) shadow-composer transition-[border-color,box-shadow] focus-within:border-[color-mix(in_oklch,var(--ring)_60%,var(--input-border))] focus-within:shadow-[0_0_0_4px_color-mix(in_oklch,var(--ring)_14%,transparent),0_8px_24px_-12px_color-mix(in_oklch,var(--fg)_18%,transparent)]";

/** Round icon control inside a composer. */
export const composerIconButtonClass = "inline-flex size-9 shrink-0 items-center justify-center rounded-full text-(--muted-foreground-1) transition-colors hover:bg-(--secondary) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) touch:size-11";

/** Round submit control at the end of a composer. */
export const composerSendButtonClass = "inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-(--primary) text-(--primary-text) transition hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";

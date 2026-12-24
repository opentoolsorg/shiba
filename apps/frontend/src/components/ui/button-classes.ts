/** Secondary view button: 44px target, token border and fill, visible focus ring. */
export const viewButtonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-(--border-1) bg-(--secondary) px-4 text-[13px] font-medium text-(--fg) transition-colors hover:bg-(--secondary-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) disabled:cursor-not-allowed disabled:opacity-50";

/** Primary view button: the one main action on a surface, on the primary token pair. */
export const primaryButtonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-(--primary) px-4 text-[13px] font-medium text-(--primary-text) transition-colors hover:bg-(--button-primary-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) disabled:opacity-50";

/** Secondary view button for an action that removes something. */
export const dangerButtonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-[color-mix(in_oklch,var(--destructive)_40%,transparent)] bg-(--card) px-4 text-[13px] font-medium text-(--destructive) transition-colors hover:bg-(--destructive-soft) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) disabled:cursor-not-allowed disabled:opacity-50";

/** Text box, list and text area of a form. Sixteen pixels on a phone, so that the page does not zoom. */
export const fieldClass = "min-h-11 w-full min-w-0 rounded-(--radius-control) border border-(--input-border) bg-(--input) px-3 py-2 text-base text-(--fg) placeholder:text-(--muted-foreground-2) focus-visible:outline-2 focus-visible:outline-(--ring) disabled:opacity-60 sm:text-sm";

/** A rounded box that shows the focus of the message in it. `shiba-message-box` (styles.css) takes the second outline off the text. */
export const messageBoxFocusClass = "shiba-message-box transition-[border-color,box-shadow] focus-within:border-[color-mix(in_oklch,var(--ring)_60%,var(--input-border))] focus-within:shadow-[0_0_0_4px_color-mix(in_oklch,var(--ring)_14%,transparent),0_8px_24px_-12px_color-mix(in_oklch,var(--fg)_18%,transparent)]";

/** The rounded box every chat composer draws around its text and controls. */
export const composerBoxClass = `w-full rounded-[24px] border border-(--input-border) bg-(--input) shadow-composer ${messageBoxFocusClass}`;

/** Round icon control inside a composer. */
export const composerIconButtonClass = "inline-flex size-9 shrink-0 items-center justify-center rounded-full text-(--muted-foreground-1) transition-colors hover:bg-(--secondary) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) touch:size-11";

/** Round submit control at the end of a composer. */
export const composerSendButtonClass = "inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-(--primary) text-(--primary-text) transition hover:bg-(--button-primary-hover) active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";

/** The same submit control while another button on the screen is the main one. */
export const composerSendQuietButtonClass = "inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-(--border-1) bg-(--secondary) text-(--fg) transition hover:bg-(--secondary-hover) active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";
/** Borderless control inside employee panels and chat cards. */
export const QUIET_BUTTON =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-full px-2 text-(--muted-foreground-2) hover:bg-(--secondary) hover:text-(--fg) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";

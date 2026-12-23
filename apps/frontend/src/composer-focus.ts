/**
 * Every thread composer textarea (task, chat, and employee runtime chat) carries
 * this attribute. Several can be mounted at once — the chat composer stays
 * mounted under `display: none` while an employee runtime thread is open — so
 * focus must go to the one the person can actually see.
 */
export const COMPOSER_INPUT_ATTRIBUTE = "data-composer-input";

function isRendered(element: HTMLElement): boolean {
  if (typeof element.checkVisibility === "function") return element.checkVisibility();
  // jsdom has no layout; inline `display: none` and `hidden` are what the app uses to park a composer.
  return !element.closest('[hidden], [style*="display: none"]');
}

/** The composer textarea currently on screen, if any. */
export function visibleComposerInput(): HTMLTextAreaElement | null {
  // A disabled composer cannot take focus, so picking it would make "/" a silent no-op.
  const inputs = document.querySelectorAll<HTMLTextAreaElement>(
    `textarea[${COMPOSER_INPUT_ATTRIBUTE}]:not(:disabled)`,
  );
  return Array.from(inputs).find(isRendered) ?? null;
}

/** Focuses the visible composer after the current render commits. */
export function focusVisibleComposerSoon(): void {
  window.setTimeout(() => visibleComposerInput()?.focus(), 0);
}

/** Puts a picked prompt in the composer, focused at its end, without sending it. */
export function focusComposerDraft(setDraft: (prompt: string) => void, prompt: string): void {
  setDraft(prompt);
  window.setTimeout(() => {
    const composer = visibleComposerInput();
    composer?.focus();
    composer?.setSelectionRange(prompt.length, prompt.length);
  }, 0);
}

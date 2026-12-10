/**
 * Main's own check on a screenshot a page asks for. The preload's user
 * activation check runs in the renderer, so main also requires trusted input
 * on the asking window moments before, allows one page request at a time, and
 * at most one per interval.
 */

export const PAGE_CAPTURE_INTERVAL_MS = 10_000;
export const USER_INPUT_WINDOW_MS = 1_000;

/** Input types that carry a person's intent; a page cannot synthesize them in the browser process. */
const ACTIVATING_INPUT = new Set([
  "mouseDown",
  "mouseUp",
  "rawKeyDown",
  "keyDown",
  "touchStart",
  "touchEnd",
  "gestureTap",
  "pointerDown",
  "pointerUp",
]);

export type PageCaptureRefusal = "busy" | "needs_user_action" | "rate_limited";

export interface PageCaptureGate {
  /** Records trusted input that reached one window's contents. */
  noteInput(source: object, type: string, at: number): void;
  /** Admits a page request, or says why not. An admitted request holds the gate until settle(). */
  admit(source: object, at: number): PageCaptureRefusal | null;
  settle(): void;
}

export function createPageCaptureGate(): PageCaptureGate {
  const lastInput = new WeakMap<object, number>();
  let pending = false;
  let lastAdmitted = Number.NEGATIVE_INFINITY;
  return {
    noteInput(source, type, at) {
      if (ACTIVATING_INPUT.has(type)) lastInput.set(source, at);
    },
    admit(source, at) {
      if (pending) return "busy";
      const input = lastInput.get(source);
      if (input === undefined || at - input < 0 || at - input > USER_INPUT_WINDOW_MS) return "needs_user_action";
      if (at - lastAdmitted < PAGE_CAPTURE_INTERVAL_MS) return "rate_limited";
      pending = true;
      lastAdmitted = at;
      lastInput.delete(source);
      return null;
    },
    settle() {
      pending = false;
    },
  };
}

export type CaptureRequester = "Shiba dashboard" | "Shiba quick panel";

/** The overlay line that names who asked; native shortcut, tray and menu captures show none. */
export function captureRequesterLabel(requester: CaptureRequester): string {
  return `${requester} is requesting a screenshot.`;
}

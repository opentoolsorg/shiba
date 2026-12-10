import type { QuickPanelIntent } from "@shiba/shared";

/**
 * Holds intents until the panel page subscribes. The page is a dashboard route
 * that may still be loading when a shortcut fires, so a dictation toggle or a
 * screenshot waits here instead of being dropped.
 */
export interface PanelIntentQueue {
  push(intent: QuickPanelIntent): void;
  /** The page subscribed: deliver everything held, in order. */
  ready(): void;
  /** The page is gone or reloading: hold intents again. */
  reset(): void;
  pending(): number;
}

const MAX_PENDING = 8;

export function createPanelIntentQueue(send: (intent: QuickPanelIntent) => void): PanelIntentQueue {
  let isReady = false;
  let held: QuickPanelIntent[] = [];
  return {
    push(intent) {
      if (isReady) {
        send(intent);
        return;
      }
      // The panel holds one attachment, so only the newest held screenshot matters.
      if (intent.kind === "attach") held = held.filter((item) => item.kind !== "attach");
      held.push(intent);
      if (held.length > MAX_PENDING) held = held.slice(-MAX_PENDING);
    },
    ready() {
      isReady = true;
      const flush = held;
      held = [];
      for (const intent of flush) send(intent);
    },
    reset() {
      isReady = false;
    },
    pending: () => held.length,
  };
}

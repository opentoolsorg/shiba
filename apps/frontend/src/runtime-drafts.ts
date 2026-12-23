/** Unsent text of each employee chat, kept while the app is open, so another page can put a message in a chat for the person to send. */
export const runtimeDrafts = new Map<string, string>();
/** Messages that a person sent from another page. The chat sends each one when it opens. */
const queuedMessages = new Map<string, { text: string; at: number }>();
/** A message that waited longer does not go out by itself: the person may have changed their mind. */
const QUEUE_LIMIT_MS = 30_000;

export const runtimeDraftKey = (workspaceId: string | undefined, employeeId: string, conversationId = "default"): string =>
  `${workspaceId ?? "personal"}:${employeeId}:${conversationId}`;

/** Text the person already typed stays first. */
export function joinDraft(typed: string | undefined, text: string): string {
  const first = typed?.trim();
  return first && first !== text ? `${first}\n\n${text}` : text;
}

/** Leaves `text` in the message box of a chat that opens next. The person reads it and presses Send. */
export function leaveRuntimeDraft(workspaceId: string | undefined, employeeId: string, text: string): void {
  const key = runtimeDraftKey(workspaceId, employeeId);
  runtimeDrafts.set(key, joinDraft(runtimeDrafts.get(key), text));
}

/** Gives `text` to the chat that opens next, which sends it. */
export function queueRuntimeMessage(workspaceId: string | undefined, employeeId: string, text: string): void {
  queuedMessages.set(runtimeDraftKey(workspaceId, employeeId), { text, at: Date.now() });
}

/** The message that waits for this chat, once. `late` means that it belongs in the message box instead. */
export function takeQueuedMessage(key: string): { text: string; late: boolean } | null {
  const queued = queuedMessages.get(key);
  if (!queued) return null;
  queuedMessages.delete(key);
  return { text: queued.text, late: Date.now() - queued.at > QUEUE_LIMIT_MS };
}

/** Unsent text of each employee chat, kept while the app is open, so another page can put a message in a chat for the person to send. */
export const runtimeDrafts = new Map<string, string>();

export const runtimeDraftKey = (workspaceId: string | undefined, employeeId: string, conversationId = "default"): string =>
  `${workspaceId ?? "personal"}:${employeeId}:${conversationId}`;

/** Leaves `text` in the message box of a chat that opens next. Text the person already typed there stays first. */
export function leaveRuntimeDraft(workspaceId: string | undefined, employeeId: string, text: string): void {
  const key = runtimeDraftKey(workspaceId, employeeId);
  const typed = runtimeDrafts.get(key)?.trim();
  runtimeDrafts.set(key, typed && typed !== text ? `${typed}\n\n${text}` : text);
}

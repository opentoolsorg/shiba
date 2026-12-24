export function handoffElementId(workspaceId: string | undefined, roomId: string, handoffId: string): string {
  return `collaboration-handoff-${encodeURIComponent(workspaceId ?? "personal")}-${encodeURIComponent(roomId)}-${encodeURIComponent(handoffId)}`;
}

export function messageElementId(workspaceId: string | undefined, roomId: string, messageId: string, reply = false): string {
  return `collaboration-${reply ? "reply" : "message"}-${encodeURIComponent(workspaceId ?? "personal")}-${encodeURIComponent(roomId)}-${encodeURIComponent(messageId)}`;
}

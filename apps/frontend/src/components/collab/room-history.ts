interface RoomOrdered {
  createdAt: number;
  messageId: string;
}

/** Room order: created time, then message id, matching the server's page order. */
export function compareRoomOrder(a: RoomOrdered, b: RoomOrdered): number {
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.messageId < b.messageId ? -1 : a.messageId > b.messageId ? 1 : 0;
}

/**
 * Joins earlier pages with the room's latest window. The window is the server's
 * current view of every message from its oldest entry on, so history only
 * supplies what came before that entry.
 */
export function foldRoomHistory<T extends RoomOrdered>(history: readonly T[], window: readonly T[]): T[] {
  const start = window[0];
  if (!start) return [...history];
  return [...history.filter((message) => compareRoomOrder(message, start) < 0), ...window];
}

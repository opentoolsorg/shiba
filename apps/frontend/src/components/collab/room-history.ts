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

/** Puts live messages the room's latest window does not hold yet in room order; the window's own copy wins. */
export function addRoomMessages<T extends RoomOrdered>(window: readonly T[], live: readonly T[]): T[] {
  const known = new Set(window.map((message) => message.messageId));
  const missing = live.filter((message) => !known.has(message.messageId));
  return missing.length ? [...window, ...missing].sort(compareRoomOrder) : [...window];
}

/** Puts a page that was read again over the same stretch of history. Messages the server no longer returns there go. */
export function replaceRoomHistory<T extends RoomOrdered>(history: readonly T[], page: readonly T[]): T[] {
  const first = page[0];
  const last = page.at(-1);
  if (!first || !last) return [...history];
  return [
    ...history.filter((message) => compareRoomOrder(message, first) < 0),
    ...page,
    ...history.filter((message) => compareRoomOrder(message, last) > 0),
  ];
}

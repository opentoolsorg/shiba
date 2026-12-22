export interface TimelineMessage {
  messageId: string;
  senderActorId: string;
  senderUserId: string;
  senderKind: "human" | "agent";
  createdAt: number;
  threadRootId?: string | null;
  sourceSlackUserId?: string;
}

const GROUP_WINDOW_MS = 5 * 60 * 1000;

export function messageDayKey(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** True when a message continues the block above it: same author, same thread, same day, minutes apart. */
export function continuesGroup(previous: TimelineMessage | undefined, item: TimelineMessage): boolean {
  return previous !== undefined &&
    previous.senderKind === item.senderKind &&
    previous.senderActorId === item.senderActorId &&
    previous.sourceSlackUserId === item.sourceSlackUserId &&
    (previous.threadRootId ?? null) === (item.threadRootId ?? null) &&
    item.createdAt - previous.createdAt <= GROUP_WINDOW_MS &&
    messageDayKey(previous.createdAt) === messageDayKey(item.createdAt);
}

/** `count` unread messages end at `anchorId`, the last message the room held when they were counted. */
export interface UnreadMark {
  anchorId: string;
  count: number;
}

/** The first unread message somebody else wrote. Null until the page that holds it is loaded. */
export function firstUnreadId(messages: readonly TimelineMessage[], mark: UnreadMark | null, isOwn: (message: TimelineMessage) => boolean): string | null {
  if (!mark) return null;
  const end = messages.findIndex((message) => message.messageId === mark.anchorId);
  const start = end - mark.count + 1;
  if (end < 0 || start < 0) return null;
  return messages.slice(start, end + 1).find((message) => !isOwn(message))?.messageId ?? null;
}

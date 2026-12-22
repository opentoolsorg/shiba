/**
 * Unsent text of the group chat that is open, so a reload of the page keeps it.
 * It holds tokens, not names: a name can change, or a second person can take it, before the page is back.
 */
const KEY = "shiba-room-draft-v1";

export interface RoomDraftOwner { workspaceId?: string; roomId: string; userId: string }

const ownerKey = ({ workspaceId, roomId, userId }: RoomDraftOwner): string => JSON.stringify([workspaceId ?? "personal", roomId, userId]);

/** By thread; "" is the chat itself. Another chat, or another person, gets nothing. */
export function readRoomDrafts(owner: RoomDraftOwner): Map<string, string> {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { owner?: unknown; drafts?: unknown } | null;
    if (saved?.owner !== ownerKey(owner) || !Array.isArray(saved.drafts)) return new Map();
    return new Map(saved.drafts.filter((entry): entry is [string, string] =>
      Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string" && entry[1] !== ""));
  } catch {
    return new Map();
  }
}

export function writeRoomDrafts(owner: RoomDraftOwner, drafts: ReadonlyMap<string, string>): void {
  try {
    if (drafts.size > 0) sessionStorage.setItem(KEY, JSON.stringify({ owner: ownerKey(owner), drafts: [...drafts] }));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Storage is full or blocked: the text lives only on this page.
  }
}

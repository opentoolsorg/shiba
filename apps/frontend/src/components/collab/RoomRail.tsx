import { useEffect, useRef, useState, type FormEvent, type JSX } from "react";
import type { CollabRoomKind } from "@shiba/shared";
import { Archive, Hash, Lock, Plus, RotateCcw, Users, X } from "../../icons";
import { SegmentedControlItem, SegmentedControlRoot, SegmentedControlSelection } from "../ui/Tabs";
import { primaryButtonClass } from "../ui/button-classes";
import { PersonAvatar } from "./PersonAvatar";

type RoomListTab = CollabRoomKind | "saved";

const SECTION_LABELS: Record<RoomListTab, string> = {
  channel: "Channels",
  dm: "Direct messages",
  room: "Group chats",
  saved: "Saved messages",
};

interface RailRoom {
  roomId: string;
  title: string;
  visibility: "private" | "shared";
  memberCount?: number;
  unreadCount?: number;
  archivedAt?: number | null;
}

const FOCUS = "focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)";
/** Unread count: filled brand blue, the same on a tab and on a row. */
const BADGE = "inline-flex shrink-0 items-center justify-center rounded-full bg-(--primary) px-1 font-semibold leading-none tabular-nums text-(--primary-text)";
const FIELD = "min-h-11 min-w-0 rounded-md border border-(--input-border) bg-(--input) px-2 py-2 text-base text-(--fg) sm:text-sm";

interface SavedRef {
  roomId: string;
  messageId: string;
  savedAt: number;
}

export function RoomRail({
  roomListTab,
  hasChannels = true,
  tabUnread,
  rooms,
  savedItems,
  activeRoomId,
  activePresenceCount = 0,
  roomTitle,
  roomVisibility,
  busy,
  onTab,
  onCreate,
  onTitle,
  onVisibility,
  onOpenSaved,
  onSetRoomArchived,
  onSelectRoom,
}: {
  roomListTab: RoomListTab;
  /** False hides the Channels tab: nobody can make a channel here, so the tab shows only when one exists. */
  hasChannels?: boolean;
  tabUnread: Record<CollabRoomKind, number>;
  rooms: RailRoom[];
  savedItems: SavedRef[];
  activeRoomId: string;
  activePresenceCount?: number;
  roomTitle: string;
  roomVisibility: "private" | "shared";
  busy: boolean;
  onTab: (tab: RoomListTab) => void;
  onCreate: (event: FormEvent) => void;
  onTitle: (value: string) => void;
  onVisibility: (value: "private" | "shared") => void;
  onOpenSaved: (roomId: string, messageId: string) => void;
  onSetRoomArchived?: (room: RailRoom, archived: boolean) => void;
  onSelectRoom: (roomId: string) => void;
}): JSX.Element {
  const [creating, setCreating] = useState(false);
  const titleInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (creating) titleInput.current?.focus(); }, [creating]);
  // A title that came back after a failed create opens the form again, so the text is not lost.
  const formOpen = creating || roomTitle !== "";
  const visibleRooms = rooms.filter((room) => !room.archivedAt);
  const archivedRooms = rooms.filter((room) => room.archivedAt);
  const renderRoom = (room: RailRoom, archived: boolean): JSX.Element => {
    const pending = room.roomId.startsWith("pending_");
    const active = room.roomId === activeRoomId;
    const unread = room.unreadCount ?? 0;
    const Kind = roomListTab === "channel" ? Hash : room.visibility === "private" ? Lock : Users;
    return (
      <li key={room.roomId} className={pending ? "opacity-60" : undefined}>
        <div className={`group/room flex min-w-0 items-stretch rounded-xl ${active ? "bg-(--primary-soft)" : "hover:bg-(--secondary)"}`}>
          <button
            type="button"
            disabled={pending}
            onClick={() => onSelectRoom(room.roomId)}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 py-1.5 text-left text-sm text-(--fg) ${FOCUS}`}
          >
            {roomListTab === "dm" ? <PersonAvatar label={room.title} className="size-7 text-[12px]" /> : (
              <span aria-hidden="true" className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${active ? "bg-(--card) text-(--text-link)" : "bg-(--secondary) text-(--muted-foreground-1)"}`}><Kind className="size-3.5" /></span>
            )}
            <span className="min-w-0 flex-1">
              <span className={`flex items-center gap-2 ${unread > 0 || active ? "font-semibold" : "font-medium"}`}>
                <span className="truncate" title={room.title}>{room.title}</span>
                {active && activePresenceCount > 0 ? (
                  <span role="img" aria-label={`${activePresenceCount} online`} className="flex shrink-0 items-center gap-1 text-[12px] font-medium tabular-nums text-(--muted-foreground-2)">
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-(--success)" />{activePresenceCount}
                  </span>
                ) : null}
                {unread > 0 ? (
                  <span className={`${BADGE} ml-auto h-5 min-w-5 text-[12px]`}>{unread}<span className="sr-only"> unread</span></span>
                ) : null}
              </span>
              <span className="block truncate text-[12px] leading-4 text-(--muted-foreground-2)">
                {room.visibility === "private" ? "Private" : "Shared"} · {room.memberCount ?? 0} {room.memberCount === 1 ? "member" : "members"}
              </span>
            </span>
          </button>
          {!pending && onSetRoomArchived ? (
            <button
              type="button"
              disabled={busy}
              aria-label={`${archived ? "Unarchive" : "Archive"} ${room.title}`}
              title={`${archived ? "Unarchive" : "Archive"} ${room.title}`}
              onClick={() => onSetRoomArchived(room, !archived)}
              className={`inline-flex min-h-11 w-9 shrink-0 items-center justify-center rounded-lg text-(--muted-foreground-2) opacity-0 hover:text-(--fg) focus-visible:opacity-100 group-hover/room:opacity-100 disabled:opacity-50 touch:w-11 touch:opacity-100 ${FOCUS}`}
            >
              {archived ? <RotateCcw aria-hidden="true" className="size-4" /> : <Archive aria-hidden="true" className="size-4" />}
            </button>
          ) : null}
        </div>
      </li>
    );
  };
  return (
    <aside aria-label="Conversations" className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 bg-(--card) p-3">
      <SegmentedControlRoot aria-label="Conversation kinds" value={roomListTab} onValueChange={(next) => { if (next) onTab(next as RoomListTab); }} className="flex w-full shrink-0 overflow-x-auto [scrollbar-width:none]">
        <SegmentedControlSelection />
          {(
            [
              { id: "channel" as const, label: "Channels" },
              { id: "dm" as const, label: "DMs" },
              { id: "room" as const, label: SECTION_LABELS.room },
              { id: "saved" as const, label: "Saved" },
            ] as const
          ).filter((tab) => tab.id !== "channel" || hasChannels || roomListTab === "channel").map((tab) => {
            const unread = tab.id === "saved" ? 0 : tabUnread[tab.id] ?? 0;
            return (
              <SegmentedControlItem
                key={tab.id}
                value={tab.id}
                className="min-h-11 shrink-0 grow gap-1 whitespace-nowrap px-1! text-xs font-medium focus-visible:-outline-offset-2!"
              >
                {tab.label}{" "}
                {unread > 0 ? <span className={`${BADGE} h-4 min-w-4 text-[10px]`}>{unread > 99 ? "99+" : unread}<span className="sr-only"> unread</span></span> : null}
              </SegmentedControlItem>
            );
          })}
      </SegmentedControlRoot>
      <div className="flex min-h-9 items-center gap-2">
        <h2 className="min-w-0 truncate text-xs font-medium text-(--muted-foreground-2)">
          {SECTION_LABELS[roomListTab]}
        </h2>
        <span className="text-xs tabular-nums text-(--muted-foreground-2)">
          {roomListTab === "saved" ? savedItems.length : visibleRooms.length}
        </span>
        {roomListTab !== "saved" ? (
          <button
            type="button"
            aria-expanded={formOpen}
            onClick={() => { setCreating(!formOpen); if (formOpen) onTitle(""); }}
            className={`ml-auto inline-flex min-h-9 shrink-0 whitespace-nowrap items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-(--text-link) hover:bg-(--primary-soft) touch:min-h-11 ${FOCUS}`}
          >
            {formOpen ? <X aria-hidden="true" className="size-3.5" /> : <Plus aria-hidden="true" className="size-3.5" />}
            {formOpen ? "Cancel" : "New chat"}
          </button>
        ) : null}
      </div>
      {roomListTab !== "saved" && formOpen ? (
        <form onSubmit={(event) => { setCreating(false); onCreate(event); }} className="flex flex-col gap-2">
          <input
            ref={titleInput}
            aria-label="Group chat name"
            value={roomTitle}
            onChange={(event) => onTitle(event.target.value)}
            placeholder="Name a group chat"
            maxLength={120}
            className={FIELD}
          />
          <div className="flex gap-2">
            <select
              aria-label="Group chat visibility"
              value={roomVisibility}
              onChange={(event) => onVisibility(event.target.value as "private" | "shared")}
              className={`${FIELD} flex-1`}
            >
              <option value="private">Private</option>
              <option value="shared">Shared (membership required)</option>
            </select>
            <button
              type="submit"
              disabled={busy || !roomTitle.trim()}
              className={primaryButtonClass}
            >
              Create
            </button>
          </div>
        </form>
      ) : null}
      {roomListTab === "saved" ? (
        <ul aria-label="Saved messages" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
          {savedItems.map((item) => (
            <li key={`${item.roomId}-${item.messageId}`}>
              <button
                type="button"
                onClick={() => onOpenSaved(item.roomId, item.messageId)}
                className="min-h-11 w-full rounded-lg px-2 py-2 text-left text-sm hover:bg-(--secondary) focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)"
              >
                <span className="block truncate font-mono text-xs text-(--fg)">{item.messageId}</span>
                <span className="block text-[12px] text-(--muted-foreground-2)">
                  Conversation {item.roomId} · {new Date(item.savedAt).toLocaleString()}
                </span>
              </button>
            </li>
          ))}
          {savedItems.length === 0 ? (
            <li className="px-2 py-4 text-xs text-(--muted-foreground-2)">Save messages from a conversation to find them here.</li>
          ) : null}
        </ul>
      ) : (
        <>
        <ul aria-label={SECTION_LABELS[roomListTab]} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
          {visibleRooms.map((room) => renderRoom(room, false))}
          {visibleRooms.length === 0 ? (
            <li className="px-2 py-4 text-xs text-(--muted-foreground-2)">{roomListTab === "dm" ? "To message one person, open a chat and find them under People." : "Talk with people and AI employees here. Start with New chat, then choose who can join."}</li>
          ) : null}
        </ul>
        {archivedRooms.length > 0 ? (
          <div className="shrink-0 border-t border-(--border-1) pt-2">
            <h3 className="px-1 pb-1 text-xs font-medium text-(--muted-foreground-2)">Archived</h3>
            <ul aria-label="Archived group chats" className="flex max-h-40 flex-col gap-1 overflow-y-auto">
              {archivedRooms.map((room) => renderRoom(room, true))}
            </ul>
          </div>
        ) : null}
        </>
      )}
    </aside>
  );
}

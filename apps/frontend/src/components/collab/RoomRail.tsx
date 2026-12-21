import type { FormEvent, JSX } from "react";
import type { CollabRoomKind } from "@shiba/shared";
import { Archive, RotateCcw } from "../../icons";
import { SegmentedControlItem, SegmentedControlRoot, SegmentedControlSelection } from "../ui/Tabs";
import { primaryButtonClass } from "../ui/button-classes";

type RoomListTab = CollabRoomKind | "saved";

const SECTION_LABELS: Record<RoomListTab, string> = {
  channel: "Channels",
  dm: "Direct messages",
  room: "Rooms",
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

interface SavedRef {
  roomId: string;
  messageId: string;
  savedAt: number;
}

export function RoomRail({
  roomListTab,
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
  const visibleRooms = rooms.filter((room) => !room.archivedAt);
  const archivedRooms = rooms.filter((room) => room.archivedAt);
  const renderRoom = (room: RailRoom, archived: boolean): JSX.Element => {
    const pending = room.roomId.startsWith("pending_");
    return (
      <li key={room.roomId} className={pending ? "opacity-60" : undefined}>
        <div className="flex min-w-0 items-stretch">
          <button
            type="button"
            disabled={pending}
            onClick={() => onSelectRoom(room.roomId)}
            aria-current={room.roomId === activeRoomId ? "page" : undefined}
            className={`min-h-11 min-w-0 flex-1 border-l-2 px-3 py-2 text-left text-sm focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--navy) ${room.roomId === activeRoomId ? "border-(--navy) bg-(--panel-2) text-(--ink)" : "border-transparent text-(--ink-2) hover:bg-(--panel-2)"}`}
          >
            <span className="flex items-center gap-2 truncate font-medium">
              <span className="truncate">{room.title}</span>
              {room.roomId === activeRoomId && activePresenceCount > 0 ? (
                <span role="img" aria-label={`${activePresenceCount} online`} className="flex shrink-0 items-center gap-1 text-[12px]">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-(--success)" />{activePresenceCount}
                </span>
              ) : null}
              {(room.unreadCount ?? 0) > 0 ? (
                <span className="shrink-0 font-mono text-[12px] text-(--navy)">{room.unreadCount}<span className="sr-only"> unread</span></span>
              ) : null}
            </span>
            <span className="block text-[12px] text-(--ink-2)">
              {room.visibility} · {room.memberCount ?? 0} members
            </span>
          </button>
          {!pending && onSetRoomArchived ? (
            <button
              type="button"
              disabled={busy}
              aria-label={`${archived ? "Unarchive" : "Archive"} ${room.title}`}
              title={`${archived ? "Unarchive" : "Archive"} ${room.title}`}
              onClick={() => onSetRoomArchived(room, !archived)}
              className="inline-flex min-h-11 w-11 shrink-0 items-center justify-center border-l border-(--line) text-(--ink-2) hover:bg-(--panel-2) hover:text-(--ink) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--navy) disabled:opacity-50"
            >
              {archived ? <RotateCcw aria-hidden="true" className="size-4" /> : <Archive aria-hidden="true" className="size-4" />}
            </button>
          ) : null}
        </div>
      </li>
    );
  };
  return (
    <aside aria-label="Group chats" className="flex min-w-0 flex-col gap-3 border border-(--line) bg-(--card) p-3">
      <SegmentedControlRoot aria-label="Conversation kinds" value={roomListTab} onValueChange={(next) => { if (next) onTab(next as RoomListTab); }} className="flex w-full">
        <SegmentedControlSelection />
          {(
            [
              { id: "channel" as const, label: "Channels" },
              { id: "dm" as const, label: "DMs" },
              { id: "room" as const, label: "Rooms" },
              { id: "saved" as const, label: "Saved" },
            ] as const
          ).map((tab) => {
            const unread = tab.id === "saved" ? 0 : tabUnread[tab.id] ?? 0;
            return (
              <SegmentedControlItem
                key={tab.id}
                value={tab.id}
                className="min-h-11 min-w-0 flex-auto flex-wrap content-center gap-x-1 px-1.5 text-xs font-medium leading-4"
              >
                {tab.label}
                {unread > 0 ? <span className="text-xs tabular-nums text-(--navy)">({unread > 99 ? "99+" : unread})</span> : null}
              </SegmentedControlItem>
            );
          })}
      </SegmentedControlRoot>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-medium text-(--ink-2)">
          {SECTION_LABELS[roomListTab]}
        </h2>
        <span className="text-xs tabular-nums text-(--ink-2)">
          {roomListTab === "saved" ? savedItems.length : visibleRooms.length}
        </span>
      </div>
      {roomListTab !== "saved" ? (
        <form onSubmit={onCreate} className="flex flex-col gap-2">
          <input
            aria-label="New room title"
            value={roomTitle}
            onChange={(event) => onTitle(event.target.value)}
            placeholder="Name a group chat"
            maxLength={120}
            className="min-h-11 min-w-0 rounded-md border border-(--line) bg-(--card) px-2 py-2 text-base sm:text-sm"
          />
          <div className="flex gap-2">
            <select
              aria-label="Room visibility"
              value={roomVisibility}
              onChange={(event) => onVisibility(event.target.value as "private" | "shared")}
              className="min-h-11 min-w-0 flex-1 rounded-md border border-(--line) bg-(--card) px-2 py-2 text-base sm:text-sm"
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
        <ul aria-label="Saved messages" className="flex max-h-60 flex-col gap-1 overflow-y-auto lg:max-h-none">
          {savedItems.map((item) => (
            <li key={`${item.roomId}-${item.messageId}`}>
              <button
                type="button"
                onClick={() => onOpenSaved(item.roomId, item.messageId)}
                className="min-h-11 w-full border-l-2 border-transparent px-3 py-2 text-left text-sm hover:bg-(--panel-2) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--navy)"
              >
                <span className="block truncate font-mono text-xs text-(--ink)">{item.messageId}</span>
                <span className="block text-[12px] text-(--ink-2)">
                  Room {item.roomId} · {new Date(item.savedAt).toLocaleString()}
                </span>
              </button>
            </li>
          ))}
          {savedItems.length === 0 ? (
            <li className="px-2 py-4 text-xs text-(--ink-2)">Save messages from a conversation to find them here.</li>
          ) : null}
        </ul>
      ) : (
        <>
        <ul aria-label="Rooms" className="flex max-h-60 flex-col gap-1 overflow-y-auto lg:max-h-none">
          {visibleRooms.map((room) => renderRoom(room, false))}
          {visibleRooms.length === 0 ? (
            <li className="px-2 py-4 text-xs text-(--ink-2)">Create a group chat, then choose who can join.</li>
          ) : null}
        </ul>
        {archivedRooms.length > 0 ? (
          <div className="border-t border-(--line) pt-2">
            <h3 className="px-1 pb-1 text-xs font-medium text-(--ink-2)">Archived</h3>
            <ul aria-label="Archived rooms" className="flex max-h-40 flex-col gap-1 overflow-y-auto">
              {archivedRooms.map((room) => renderRoom(room, true))}
            </ul>
          </div>
        ) : null}
        </>
      )}
    </aside>
  );
}

import type { JSX, ReactNode, Ref } from "react";
import { ArrowLeft, Link2, ListTodo, MoreHorizontal, PanelRight, Users } from "lucide-react";
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "../ui/Menu";
import { viewButtonClass } from "../ui/button-classes";

const ICON = "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-sm text-(--muted-foreground-1) transition-colors hover:bg-(--secondary) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)";

/** Goes back to the list on a narrow screen, also while a conversation loads or cannot load. */
export function AllConversationsButton({ onClick, className = "" }: { onClick: () => void; className?: string }): JSX.Element {
  return (
    <button type="button" aria-label="All conversations" title="All conversations" onClick={onClick} className={`${ICON} ${className} @3xl/view:hidden`}>
      <ArrowLeft aria-hidden="true" className="size-4" />
    </button>
  );
}

/** Room name, who is here now, and the way to everything that is not the chat itself. */
export function RoomHeader({ title, visibility, memberCount, onlineCount, connected, presence, detailsOpen, detailsRef, cursorsShown, onShowRooms, onShowPeople, workLabel = "Request employee work", onRequestWork, onCopyLink, onCursorsShownChange, onDetailsOpenChange, onOpenNotes, onOpenSlack }: {
  title: string;
  visibility: "private" | "shared";
  memberCount: number;
  onlineCount: number;
  connected: boolean;
  presence?: ReactNode;
  detailsOpen: boolean;
  detailsRef?: Ref<HTMLButtonElement>;
  cursorsShown: boolean;
  onShowRooms: () => void;
  onShowPeople: () => void;
  workLabel?: string;
  onRequestWork: () => void;
  onCopyLink?: () => void;
  onCursorsShownChange: (shown: boolean) => void;
  onDetailsOpenChange: (open: boolean) => void;
  onOpenNotes: () => void;
  onOpenSlack: () => void;
}): JSX.Element {
  const members = `${memberCount} ${memberCount === 1 ? "member" : "members"}`;
  return (
    <div className="flex min-h-14 shrink-0 items-center gap-1 border-b border-(--border-1) py-1 px-1 @3xl/view:pl-4 @3xl/view:pr-2">
      <AllConversationsButton onClick={onShowRooms} />
      <div className="min-w-0 flex-1 pr-2">
        <h2 title={title} className="truncate text-[15px] font-semibold leading-5 text-(--fg)">{title}</h2>
        <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[12px] leading-4 text-(--muted-foreground-2)">
          <span className="hidden capitalize @xl/room:inline">{visibility} ·</span>
          <span>{members}</span>
          <p role="status" aria-label="Room live connection" className="min-w-0 truncate">
            {connected ? <span className="sr-only">Live updates connected</span> : "· Checking for updates"}
            {onlineCount > 0 ? ` · ${onlineCount} online` : null}
          </p>
        </div>
      </div>
      {presence}
      <button type="button" aria-label={`Show ${members}`} title="People in this room" onClick={onShowPeople} className={`${ICON} @max-xl/room:hidden`}>
        <Users aria-hidden="true" className="size-4" />
        <span className="text-xs tabular-nums">{memberCount}</span>
      </button>
      {onCopyLink ? (
        <button type="button" aria-label="Copy room link" title="Copy room link" onClick={onCopyLink} className={`${ICON} @max-xl/room:hidden`}>
          <Link2 aria-hidden="true" className="size-4" />
        </button>
      ) : null}
      <button type="button" onClick={onRequestWork} className={`${viewButtonClass} shrink-0 whitespace-nowrap @max-3xl/room:hidden`}>
        <ListTodo aria-hidden="true" className="size-4" />
        {workLabel}
      </button>
      <Menu>
        <MenuTrigger aria-label="Room options" title="Room options" className={ICON}>
          <MoreHorizontal aria-hidden="true" className="size-4" />
        </MenuTrigger>
        <MenuContent align="end" className="w-60 max-w-[calc(100vw-2rem)]">
          <MenuItem value="people" onSelect={onShowPeople}>People</MenuItem>
          <MenuItem value="work" onSelect={onRequestWork}>{workLabel}</MenuItem>
          <MenuItem value="notes" onSelect={onOpenNotes}>Shared notes</MenuItem>
          <MenuItem value="slack" onSelect={onOpenSlack}>Linked Slack threads</MenuItem>
          <MenuSeparator />
          {onCopyLink ? <MenuItem value="copy" onSelect={onCopyLink}>Copy room link</MenuItem> : null}
          <MenuCheckboxItem value="cursors" checked={cursorsShown} onCheckedChange={onCursorsShownChange}>Show live cursors</MenuCheckboxItem>
        </MenuContent>
      </Menu>
      <button ref={detailsRef} type="button" aria-label={detailsOpen ? "Hide room details" : "Show room details"} title={detailsOpen ? "Hide room details" : "Show room details"} aria-expanded={detailsOpen} onClick={() => onDetailsOpenChange(!detailsOpen)} className={`${ICON} @max-md/room:hidden`}>
        <PanelRight aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

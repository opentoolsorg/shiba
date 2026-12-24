import type { JSX } from "react";
import type { CollaborationRoomViewer } from "../../collaboration-room-realtime";

/** The pointers of the other people who have this room open. */
export function RoomCursors({ realtime, currentUserId, personName }: {
  realtime: { viewers: CollaborationRoomViewer[]; viewerId: string | null };
  currentUserId: string;
  personName: (label: string) => string;
}): JSX.Element {
  return (
    <div aria-hidden="true" data-testid="collaboration-cursors" className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {realtime.viewers.map((viewer) => {
        const cursor = viewer.cursor;
        if (!cursor || viewer.viewerId === realtime.viewerId || viewer.label === currentUserId) return null;
        return <div key={viewer.viewerId} data-room-cursor-viewer={viewer.viewerId} className="absolute text-(--accent)" style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }}><svg aria-hidden="true" width="16" height="19" viewBox="0 0 16 19" className="block"><path d="M1 1V14L5 10L8 17L11 15L7 9H14Z" fill="currentColor" stroke="var(--card)" strokeWidth="1" /></svg><span className="ml-3 block max-w-40 truncate rounded-md border border-(--border-1) bg-(--popover) px-1.5 py-0.5 text-[12px] text-(--fg)">{personName(viewer.label)}</span></div>;
      })}
    </div>
  );
}

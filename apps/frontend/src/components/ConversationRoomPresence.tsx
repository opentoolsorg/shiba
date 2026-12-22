import type { JSX } from "react";
import type {
  ConversationRoomStream,
  ConversationRoomViewer,
  ConversationRoomStatus,
} from "../conversation-room-realtime.js";

export interface ConversationRoomPresenceProps {
  status: ConversationRoomStatus;
  viewers: readonly ConversationRoomViewer[];
  viewerId: string;
  className?: string;
}

/** The part before the `@`, or the whole address when two viewers would read the same. */
function viewerName(label: string | undefined, viewers: readonly ConversationRoomViewer[]): string {
  if (!label) return "Viewer";
  const short = (value: string) => value.split("@")[0] || value;
  const shared = viewers.some((other) => other.label && other.label !== label && short(other.label) === short(label));
  return shared ? label : short(label);
}

/**
 * ConversationRoomPresence — Live multiplayer presence indicator for conversation rooms.
 * Shows connected viewers count, active viewer labels, and typing indicators.
 */
export function ConversationRoomPresence({
  status,
  viewers,
  viewerId,
  className = "",
}: ConversationRoomPresenceProps): JSX.Element | null {
  if (status === "offline") return null;
  const ownLabel = viewers.find((viewer) => viewer.viewerId === viewerId)?.label;
  const typing = viewers.filter((viewer) => viewer.viewerId !== viewerId && viewer.typing);
  const otherTyping = typing.length;
  // The reader's own second tab has no name worth telling.
  const typist = otherTyping === 1 && typing[0]?.label && typing[0].label !== ownLabel ? viewerName(typing[0].label, viewers) : "Another viewer";
  const count =
    status === "connected" ? Math.max(1, viewers.length) : viewers.length;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex min-h-8 flex-wrap items-center gap-2 border-b border-(--border-1) px-3 py-1.5 text-[12px] text-(--muted-foreground-1) select-none bg-(--card) ${className}`.trim()}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${
          status === "connected" ? "bg-(--success)" : "bg-(--warning-fg)"
        }`}
      />
      <span className="font-medium">
        {status === "connected"
          ? `${count} viewer${count === 1 ? "" : "s"} here`
          : status === "connecting"
            ? "Connecting live room…"
            : "Reconnecting live room…"}
      </span>
      {status === "connected" && viewers.some((viewer) => viewer.label) ? (
        <ul aria-label="Room viewers" className="flex min-w-0 flex-wrap gap-x-2">
          {viewers.map((viewer) => (
            <li key={viewer.viewerId} title={viewer.label || undefined} className="max-w-48 truncate text-[12px]">
              {viewerName(viewer.label, viewers)}
              {viewer.viewerId === viewerId ? " (this tab)" : viewer.label === ownLabel ? " (another tab)" : ""}
            </li>
          ))}
        </ul>
      ) : null}
      {otherTyping > 0 ? (
        <span className="text-(--text-link) font-medium">
          {otherTyping === 1
            ? `${typist} is typing`
            : `${otherTyping} viewers are typing`}
        </span>
      ) : null}
    </div>
  );
}

export function RemoteAgentStream({
  stream,
}: {
  stream: ConversationRoomStream | null;
}): JSX.Element | null {
  if (!stream) return null;
  return (
    <section
      aria-label="Live agent response from another viewer"
      aria-live="polite"
      role="status"
      className="mb-4 rounded-xl border border-[color-mix(in_oklch,var(--primary)_35%,transparent)] bg-(--card) px-4 py-3 shadow-card"
    >
      <p className="mb-1 text-[12px] font-semibold text-(--text-link)">
        Shiba is replying · live
      </p>
      <p className="whitespace-pre-wrap wrap-break-word text-sm text-(--fg)">
        {stream.text || "Thinking…"}
      </p>
    </section>
  );
}

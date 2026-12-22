import type { JSX, ReactNode } from "react";
import type { CollaborationRoomViewer } from "../../collaboration-room-realtime";

const MAX_AVATARS = 4;
const initial = (label: string) => (label.replace(/^(human|agent):/, "").trim()[0] ?? "?").toUpperCase();
const DOT: Record<CollaborationRoomViewer["status"], string> = {
  online: "border-(--card) bg-(--success)",
  working: "border-(--card) bg-(--success)",
  "waiting-on-approval": "border-(--card) bg-(--warning-fg)",
  // Hollow, so idle does not depend on color alone.
  away: "border-(--muted-foreground-2) bg-(--card)",
  idle: "border-(--muted-foreground-2) bg-(--card)",
};
const address = (label: string) => label.replace(/^(human|agent):/, "");
const name = (label: string) => label.replace(/^(human|agent):/, "").split("@")[0] ?? label;

/** "Asha is typing…", "Asha and Ben are typing…", "3 people are typing…". */
export function typingSummary(viewers: CollaborationRoomViewer[], selfViewerId: string | null, legacyWorking: string[] = [], nameOf: (label: string) => string = name): string {
  const selfLabel = viewers.find((viewer) => viewer.viewerId === selfViewerId)?.label;
  const serverAgentPresence = viewers.some((viewer) => viewer.actorKind === "agent");
  const working = serverAgentPresence
    ? viewers.filter((viewer) => viewer.actorKind === "agent" && viewer.status === "working").map((viewer) => viewer.label)
    : legacyWorking;
  const names = [...[...new Set(viewers.filter((viewer) => viewer.typing && viewer.viewerId !== selfViewerId && viewer.label !== selfLabel).map((viewer) => viewer.label))].map(nameOf),
    ...[...new Set(working)].map((label) => `${nameOf(label)} is working`)];
  const typers = names.filter((item) => !item.endsWith(" is working"));
  const workers = names.filter((item) => item.endsWith(" is working"));
  const parts: string[] = [];
  if (typers.length === 1) parts.push(`${typers[0]} is typing`);
  else if (typers.length === 2) parts.push(`${typers[0]} and ${typers[1]} are typing`);
  else if (typers.length > 2) parts.push(`${typers.length} people are typing`);
  parts.push(...workers);
  return parts.length ? `${parts.join(" · ")}…` : "";
}

/** Stacked avatars of who is in the room, with a status dot per person. */
export function PresenceStack({ viewers, selfViewerId, nameOf = name, renderAgent }: {
  viewers: CollaborationRoomViewer[];
  selfViewerId: string | null;
  nameOf?: (label: string) => string;
  /** Draws an employee's own mascot; without it the employee shows an initial. */
  renderAgent?: (viewer: CollaborationRoomViewer) => ReactNode;
}): JSX.Element | null {
  if (viewers.length === 0) return null;
  const people = new Map<string, CollaborationRoomViewer>();
  for (const viewer of viewers) {
    // Humans may appear once per device/tab, so they group by label; agents
    // are distinct actors even when they share a display label, so they key
    // by viewer identity and never collapse.
    const key = viewer.actorKind === "agent" ? `agent:${viewer.viewerId}` : `${viewer.actorKind}:${viewer.label}`;
    const previous = people.get(key);
    people.set(key, previous?.actorKind === "human" && viewer.actorKind === "human" ? {
      ...viewer,
      viewerId: previous.viewerId === selfViewerId ? previous.viewerId : viewer.viewerId,
      status: previous.status === "online" || viewer.status === "online" ? "online" : "away",
      typing: previous.typing || viewer.typing,
    } : viewer);
  }
  const shown = [...people.values()].slice(0, MAX_AVATARS);
  const extra = people.size - shown.length;
  return (
    <ul aria-label="Room members and employee status" className="flex shrink-0 items-center -space-x-1.5">
      {shown.map((viewer) => (
        <li
          key={viewer.viewerId}
          title={`${nameOf(viewer.label)}${viewer.actorKind === "human" && address(viewer.label) !== nameOf(viewer.label) ? ` · ${address(viewer.label)}` : ""}${viewer.viewerId === selfViewerId ? " (you)" : ""} · ${viewer.status}`}
          className="relative grid size-7 place-items-center rounded-full bg-(--secondary) text-[12px] font-semibold text-(--muted-foreground-1) ring-2 ring-(--card)"
        >
          {viewer.actorKind === "agent" && renderAgent ? renderAgent(viewer) : <span aria-hidden="true">{initial(nameOf(viewer.label))}</span>}
          <span className="sr-only">{nameOf(viewer.label)}, {viewer.status}{viewer.typing ? ", typing" : ""}</span>
          <span aria-hidden="true" className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 ${DOT[viewer.status]}`} />
        </li>
      ))}
      {extra > 0 ? <li className="relative grid size-7 place-items-center rounded-full bg-(--secondary) text-[12px] font-medium text-(--muted-foreground-1) ring-2 ring-(--card)">+{extra}</li> : null}
    </ul>
  );
}

export interface PresenceChipInput {
  actorId: string;
  label: string;
  state: import("./PresenceChip").PresenceState;
}

/**
 * Compose the room presence chips. When the server emits agent viewers
 * (SHIBA_AGENT_PRESENCE_V2 on) they replace the legacy /presence agent
 * entries; with the flag off no agent viewers exist and the legacy chips
 * must render unchanged.
 */
export function presenceChipsFor(
  presence: readonly PresenceChipInput[],
  viewers: readonly { viewerId: string; label: string; status: string; actorKind?: string }[],
): PresenceChipInput[] {
  const serverAgentPresence = viewers.some((viewer) => viewer.actorKind === "agent");
  return [
    ...presence.filter((person) => !serverAgentPresence || !person.actorId.startsWith("agent:")),
    ...viewers.filter((viewer) => viewer.actorKind === "agent").map((viewer) => ({
      actorId: `realtime:${viewer.viewerId}`,
      label: viewer.label,
      state: viewer.status as import("./PresenceChip").PresenceState,
    })),
  ];
}

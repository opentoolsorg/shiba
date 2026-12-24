import { useEffect, useState } from "react";
import type { CollaborationApi } from "../../collaboration-client";
import type { CollaborationRoomViewer } from "../../collaboration-room-realtime";
import type { PresenceState } from "./PresenceChip";

/** The last time each person was in the open room, while this view shows that room. */
export function useMemberLastSeen({ workspaceId, activeRoomId, realtime }: {
  workspaceId?: string;
  activeRoomId: string;
  realtime: { viewers: CollaborationRoomViewer[] };
}) {
  const presenceScope = JSON.stringify([workspaceId ?? "default", activeRoomId]);
  const [memberLastSeen, setMemberLastSeen] = useState<{ scope: string; seen: Record<string, number> }>({ scope: "", seen: {} });
  useEffect(() => {
    setMemberLastSeen((current) => {
      const seen = current.scope === presenceScope ? { ...current.seen } : {};
      let changed = current.scope !== presenceScope;
      for (const viewer of realtime.viewers) {
        if (viewer.actorKind !== "human") continue;
        if (viewer.lastSeenAt > (seen[viewer.label] ?? 0)) {
          seen[viewer.label] = viewer.lastSeenAt;
          changed = true;
        }
      }
      return changed ? { scope: presenceScope, seen } : current;
    });
  }, [presenceScope, realtime.viewers]);
  return { presenceScope, memberLastSeen };
}

/** The presence that the server keeps for the open room, and the owner of its first open task. */
export function useRoomPresence(api: CollaborationApi, activeRoomId: string) {
  const [presence, setPresence] = useState<Array<{ actorId: string; label: string; state: PresenceState }>>([]);
  const [roomOwner, setRoomOwner] = useState("");
  useEffect(() => {
    if (!activeRoomId) return;
    let cancelled = false;
    const loadPresence = () => {
      void api<{ presence?: Array<{ actorId: string; label: string; state: PresenceState }> }>(
        `/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/presence`,
      )
        .then((body) => {
          if (!cancelled && Array.isArray(body.presence)) setPresence(body.presence);
        })
        .catch(() => {});
      void api<{ tasks?: Array<{ ownerActorId?: string; status?: string }> }>(
        `/api/collaboration/rooms/${encodeURIComponent(activeRoomId)}/tasks`,
      )
        .then((body) => {
          if (cancelled || !Array.isArray(body.tasks)) return;
          const open = body.tasks.find((task) => task.status !== "done" && task.ownerActorId);
          setRoomOwner(open?.ownerActorId ?? "");
        })
        .catch(() => {});
    };
    loadPresence();
    return () => {
      cancelled = true;
    };
  }, [activeRoomId, api]);
  return { presence, roomOwner };
}

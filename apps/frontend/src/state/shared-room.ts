import { useCallback, useEffect, useState } from "react";

/** The room, task and employee that a team's chat opens. A choice counts only for the person and workspace that made it. */
export function useSharedRoom(orchestratorName: string | null, teamWorkspaceId: string) {
  const sharedRoomScope = JSON.stringify([orchestratorName, teamWorkspaceId]);
  const [sharedRoom, setSharedRoom] = useState<{ id: string; scope: string }>();
  const sharedRoomId = sharedRoom?.scope === sharedRoomScope ? sharedRoom.id : undefined;
  const [roomMention, setRoomMention] = useState<{
    id: string;
    roomId: string;
    agentId: string;
    scope: string;
  }>();
  const incomingRoomMention = roomMention?.scope === sharedRoomScope ? roomMention : undefined;
  const setSharedRoomId = useCallback(
    (id: string | undefined) => {
      setSharedRoom((current) => {
        if (!id) return undefined;
        return current?.id === id && current.scope === sharedRoomScope
          ? current
          : { id, scope: sharedRoomScope };
      });
    },
    [sharedRoomScope],
  );
  const [sharedHandoffId, setSharedHandoffId] = useState<string | undefined>();
  const [sharedEmployeeId, setSharedEmployeeId] = useState<string | undefined>();
  useEffect(() => {
    setSharedHandoffId(undefined);
    setSharedEmployeeId(undefined);
  }, [teamWorkspaceId, orchestratorName]);
  return {
    sharedRoomScope,
    sharedRoomId,
    setSharedRoomId,
    incomingRoomMention,
    setRoomMention,
    sharedHandoffId,
    setSharedHandoffId,
    sharedEmployeeId,
    setSharedEmployeeId,
  };
}

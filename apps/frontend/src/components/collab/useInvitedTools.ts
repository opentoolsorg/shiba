import { useEffect, useState } from "react";
import { SharedComputerClient } from "../../shared-computer-client";
import { TeamModelClient } from "../../team-model-client";

// Funded sessions and the shared computer are for invited people too, but only when somebody set them up.
export function useInvitedTools({ canStartRuns, workspaceId, workTabOpen, activeRoomId, currentUserId }: {
  canStartRuns: boolean;
  workspaceId?: string;
  workTabOpen: boolean;
  activeRoomId: string;
  currentUserId: string;
}) {
  /** The room that these answers are for, and what an invited person can use there. */
  const [invitedTools, setInvitedTools] = useState({ roomId: "", textSessions: false, sharedComputer: false });
  useEffect(() => {
    if (canStartRuns || !workspaceId || !workTabOpen || !activeRoomId.startsWith("room_") || !currentUserId) return;
    const controller = new AbortController();
    const usable = (read: () => Promise<boolean>) => Promise.resolve().then(read).catch(() => false);
    void Promise.all([
      usable(async () => (await new TeamModelClient(workspaceId, activeRoomId, currentUserId).state(controller.signal)).grants.length > 0),
      usable(async () => {
        const state = await new SharedComputerClient({ workspaceId, roomId: activeRoomId, actorId: currentUserId }).state(controller.signal);
        return state.available || state.sessions.length > 0;
      }),
    ]).then(([textSessions, sharedComputer]) => {
      if (!controller.signal.aborted) setInvitedTools({ roomId: activeRoomId, textSessions, sharedComputer });
    });
    return () => controller.abort();
  }, [canStartRuns, workspaceId, workTabOpen, activeRoomId, currentUserId]);
  const invitedHere = invitedTools.roomId === activeRoomId ? invitedTools : null;
  const canUseTextSessions = canStartRuns || Boolean(invitedHere?.textSessions);
  const canUseSharedComputer = canStartRuns || Boolean(invitedHere?.sharedComputer);
  return { canUseTextSessions, canUseSharedComputer };
}

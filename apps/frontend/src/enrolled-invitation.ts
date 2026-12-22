import { useEffect, useRef } from "react";
import type { TeamWorkspaceSummary } from "@shiba/shared";
import { teamWorkspaceRequest } from "./team-workspaces-client";

/**
 * Joins the workspace an account signed up for. The mail that confirms the address opens a new tab
 * without the invitation link, so the server keeps the link's invitation with the account.
 * `actorId` is set only while an invited person belongs to no workspace, and it stays set during a refresh.
 */
export function useEnrolledInvitation(actorId: string | null, onJoined: (workspaceId: string) => void): void {
  const joined = useRef(onJoined);
  joined.current = onJoined;
  useEffect(() => {
    if (!actorId) return;
    let current = true;
    void teamWorkspaceRequest<{ workspace: TeamWorkspaceSummary | null }>("/api/workspaces/invitations/enrolled", {
      method: "POST",
      body: "{}",
    }).then(({ workspace }) => {
      if (current && workspace) joined.current(workspace.workspaceId);
    }).catch(() => {
      // The team screen stays, and says how to join.
    });
    return () => { current = false; };
  }, [actorId]);
}

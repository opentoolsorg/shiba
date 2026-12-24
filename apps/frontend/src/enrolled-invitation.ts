import { useEffect, useRef } from "react";
import type { TeamWorkspaceSummary } from "@shiba/shared";
import { toast } from "sonner";
import { TeamWorkspaceRequestError, teamWorkspaceRequest } from "./team-workspaces-client";

const ENDED_NOTICE = "enrolled-invitation-ended";
/** Stays until the person closes it or joins: the page behind it offers a new, empty workspace. */
function sayInvitationEnded(): void {
  toast.warning("You are not in a workspace yet", {
    id: ENDED_NOTICE,
    description: "The invitation for your account is over. Open the newest invitation email. If you have none, ask the person who invited you for a new link. You do not need to create a workspace.",
    duration: Number.POSITIVE_INFINITY,
    closeButton: true,
  });
}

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
      if (!current) return;
      if (workspace) joined.current(workspace.workspaceId);
      else sayInvitationEnded();
    }).catch((error: unknown) => {
      // 404 means that the invitation is over. After another problem, the next visit tries again.
      if (current && error instanceof TeamWorkspaceRequestError && error.status === 404) sayInvitationEnded();
    });
    return () => { current = false; toast.dismiss(ENDED_NOTICE); };
  }, [actorId]);
}

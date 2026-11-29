import { useEffect, useState } from "react";
import { isTeamWorkspaceId, type TeamWorkspaceSummary } from "@shiba/shared";
import { readRoomLink } from "./room-links";

export interface ProjectLink {
  projectId: string;
  workspaceId: string | null;
}

/**
 * A project deep link pairs the project selector with the workspace it was copied
 * from. Without the workspace the copy would open in whatever workspace the reader
 * last used, where the project does not exist.
 */
export function readProjectLink(search: string): ProjectLink | null {
  const params = new URLSearchParams(search);
  const projectId = params.get("project");
  if (!projectId) return null;
  const workspaceId = params.get("workspace");
  return { projectId, workspaceId: workspaceId && isTeamWorkspaceId(workspaceId) ? workspaceId : null };
}

interface Directory {
  verified: boolean;
  loading: boolean;
  error: string | null;
  selectedWorkspaceId: string;
  workspaces: TeamWorkspaceSummary[];
  selectWorkspace: (id: string) => void;
}

/**
 * Routes the workspace half of a project deep link. Verified membership may select
 * the named workspace — the param never grants access by itself. A workspace the
 * reader cannot open is stripped with the project selector, so the view falls back
 * in the current context instead of stranding a dead selector in the address.
 */
export function useProjectWorkspaceRoute(directory: Directory) {
  // Browser traversal is the one signal to re-read; every other change is
  // observed through the directory. The link itself is always read fresh from
  // the address so a manual workspace switch — which strips the selector —
  // is never fought.
  const [traversals, setTraversals] = useState(0);
  useEffect(() => {
    const onPop = () => setTraversals((count) => count + 1);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    const link = typeof window === "undefined" ? null : readProjectLink(window.location.search);
    if (!link || !directory.verified || directory.error || directory.loading) return;
    // A room link owns its workspace selection; never compete with it.
    if (readRoomLink(window.location.search) !== null) return;
    if (!link.workspaceId) {
      // Copied team links always carry their workspace. No workspace half is the
      // personal-project form, so browser traversal must leave any team context.
      if (directory.selectedWorkspaceId !== "") directory.selectWorkspace("");
      return;
    }
    const workspaceId = link.workspaceId;
    const member = directory.workspaces.some((workspace) => workspace.workspaceId === workspaceId);
    if (!member) {
      const url = new URL(window.location.href);
      url.searchParams.delete("workspace");
      url.searchParams.delete("project");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
      return;
    }
    if (directory.selectedWorkspaceId !== workspaceId) directory.selectWorkspace(workspaceId);
  }, [
    traversals,
    directory.verified,
    directory.error,
    directory.loading,
    directory.workspaces,
    directory.selectedWorkspaceId,
    directory.selectWorkspace,
  ]);
}

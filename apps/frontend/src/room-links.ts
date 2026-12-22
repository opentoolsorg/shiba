import { useCallback, useEffect, useRef, useState } from "react";
import { isTeamWorkspaceId, type TeamWorkspaceSummary } from "@shiba/shared";
import { TEAM_WORKSPACE_REVOKED_ERROR } from "./team-workspaces-client";

export interface RoomLink { workspaceId: string; roomId: string }
/** A link to a team workspace can leave the room out. The chat then opens at its own first room. */
export interface WorkspaceLink { workspaceId: string; roomId?: string }
export type RoomLinkIntent = WorkspaceLink | "invalid" | null;
/** Why a link cannot open: its address is broken, or this account is not a member of its workspace. */
export type RoomLinkProblem = "invalid" | "no-access";
const isRoomId = (value: string): boolean => /^room_[a-f0-9]{24}$/.test(value);

export function readRoomLink(search: string): RoomLinkIntent {
  const params = new URLSearchParams(search);
  if (!params.has("room") && !params.has("workspace")) return null;
  // A workspace paired with a project selector is a project deep link, not a
  // malformed room link; the project route owns that workspace context.
  if (!params.has("room") && params.has("project")) return null;
  // Likewise an employee selector owns the workspace it was copied from.
  if (!params.has("room") && params.has("employee")) return null;
  const workspaceId = params.get("workspace");
  const roomId = params.get("room") ?? "";
  if (!params.has("room")) return params.getAll("workspace").length === 1 && isTeamWorkspaceId(workspaceId) ? { workspaceId } : "invalid";
  if (params.getAll("workspace").length !== 1 || params.getAll("room").length !== 1 ||
    !isTeamWorkspaceId(workspaceId) || !isRoomId(roomId)) return "invalid";
  return { workspaceId, roomId };
}

export function roomLinkUrl(link: RoomLink, origin: string): string {
  if (!isTeamWorkspaceId(link.workspaceId) || !isRoomId(link.roomId)) throw new Error("Invalid room link.");
  const url = new URL("/threads/", origin);
  url.search = new URLSearchParams({ workspace: link.workspaceId, room: link.roomId }).toString();
  return url.toString();
}

interface Directory {
  verified: boolean;
  loading: boolean;
  error: string | null;
  selectedWorkspaceId: string;
  workspaces: TeamWorkspaceSummary[];
  selectWorkspace: (id: string) => void;
}

/** URL selectors never establish membership; even a verified selection still needs a room read. */
export function useRoomLinkRoute(actorId: string | null, directory: Directory) {
  const [intent, setIntent] = useState<RoomLinkIntent>(() =>
    typeof window === "undefined" ? null : readRoomLink(window.location.search));
  const pendingRoom = useRef<(RoomLink & { actorId: string }) | null>(null);
  useEffect(() => {
    const onPop = () => {
      pendingRoom.current = null;
      setIntent(readRoomLink(window.location.search));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const target = intent && intent !== "invalid" ? intent : null;
  const revocationNotice = directory.error === TEAM_WORKSPACE_REVOKED_ERROR;
  const membership = Boolean(target && actorId && ((directory.verified && !directory.error) || revocationNotice) &&
    directory.workspaces.some((workspace) => workspace.workspaceId === target.workspaceId &&
      workspace.membership.workspaceId === target.workspaceId && workspace.membership.userId === actorId));
  const ready = !intent || Boolean(membership && directory.selectedWorkspaceId === target?.workspaceId);
  // Said only after the directory answered. Before that, or while it reports an error, the link can still open.
  const problem: RoomLinkProblem | null = directory.loading || ready ? null
    : intent === "invalid" ? "invalid"
      : directory.verified && !directory.error && !membership ? "no-access" : null;
  useEffect(() => {
    if (membership && !directory.loading && target && directory.selectedWorkspaceId !== target.workspaceId) directory.selectWorkspace(target.workspaceId);
  }, [membership, target, directory.loading, directory.selectedWorkspaceId, directory.selectWorkspace]);
  const clearIntent = useCallback(() => {
    pendingRoom.current = null;
    setIntent(null);
  }, []);
  const clear = useCallback(() => {
    clearIntent();
    const url = new URL(window.location.href);
    url.searchParams.delete("room");
    url.searchParams.delete("workspace");
    url.searchParams.delete("project");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [clearIntent]);
  const clearForWorkspaceSelection = useCallback((targetWorkspaceId: string) => {
    const preserveActiveRoom = Boolean(intent && intent !== "invalid" && membership &&
      targetWorkspaceId === intent.workspaceId && directory.selectedWorkspaceId === intent.workspaceId);
    if (!preserveActiveRoom && (targetWorkspaceId !== directory.selectedWorkspaceId || intent)) clear();
  }, [clear, directory.selectedWorkspaceId, intent, membership]);
  const onRoomChange = useCallback((roomId: string, options: { push?: boolean } = {}) => {
    if (!actorId || !directory.verified || directory.error || !isRoomId(roomId) ||
      !directory.workspaces.some((workspace) => workspace.workspaceId === directory.selectedWorkspaceId && workspace.membership.workspaceId === directory.selectedWorkspaceId && workspace.membership.userId === actorId)) return;
    const link = { workspaceId: directory.selectedWorkspaceId, roomId };
    if (directory.loading) {
      pendingRoom.current = { ...link, actorId };
      return;
    }
    pendingRoom.current = null;
    setIntent((current) => current && current !== "invalid" && current.workspaceId === link.workspaceId && current.roomId === roomId ? current : link);
    const url = new URL(roomLinkUrl(link, window.location.origin));
    if (window.location.pathname + window.location.search !== url.pathname + url.search)
      (options.push ? window.history.pushState : window.history.replaceState).call(window.history, window.history.state, "", url.pathname + url.search);
  }, [actorId, directory.verified, directory.loading, directory.error, directory.workspaces, directory.selectedWorkspaceId]);
  useEffect(() => {
    if (directory.loading || !pendingRoom.current) return;
    const pending = pendingRoom.current;
    pendingRoom.current = null;
    if (pending.actorId === actorId && pending.workspaceId === directory.selectedWorkspaceId) onRoomChange(pending.roomId);
  }, [actorId, directory.loading, directory.selectedWorkspaceId, onRoomChange]);
  return { ready, problem, pending: Boolean(intent && !ready && directory.loading), roomId: ready ? target?.roomId : undefined, clear, clearForWorkspaceSelection, clearIntent, onRoomChange };
}

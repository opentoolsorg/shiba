import { useCallback, useEffect, useRef, useState } from "react";
import { isTeamWorkspaceId, type TeamStartStatus, type TeamWorkspaceDetail, type TeamWorkspaceMember, type TeamWorkspaceSummary } from "@shiba/shared";
import { fetchEarly } from "./early-reads";
import { createCompletionDrivenPoll, documentVisibilityPause, POLL_REQUEST_TIMEOUT_MS } from "./polling";

/** An explicit selector, never an authority claim. Every route rechecks membership. */
export function teamWorkspaceHeaders(workspaceId?: string): Record<string, string> {
  return workspaceId ? { "X-Shiba-Workspace": workspaceId } : {};
}

export class TeamWorkspaceRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

/**
 * The network or the server failed, so the answer says nothing about access. What a page
 * shows can stay. A refusal is not temporary, and neither is an answer of an unknown form.
 */
export function isTemporaryFailure(cause: unknown): boolean {
  return cause instanceof TypeError || (cause instanceof Error && cause.name === "TimeoutError") || (cause instanceof TeamWorkspaceRequestError && ![401, 403, 404].includes(cause.status));
}

export async function teamWorkspaceRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  const response = await fetchEarly(path, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    headers,
  });
  const body = (await response.json().catch(() => {
    // A body that stops halfway is no answer. A refusal counts without its body.
    if (response.ok) init.signal?.throwIfAborted();
    return {};
  })) as T & { error?: unknown };
  if (!response.ok)
    throw new TeamWorkspaceRequestError(
      typeof body.error === "string"
        ? body.error
        : `Workspace request failed (${response.status}).`,
      response.status,
    );
  return body;
}

/** The state of the setup of a workspace. Every member may read it. */
export async function readTeamStart(workspaceId: string, signal: AbortSignal): Promise<TeamStartStatus> {
  return (await teamWorkspaceRequest<{ start: TeamStartStatus }>(`/api/workspaces/${workspaceId}/start`, { signal, headers: teamWorkspaceHeaders(workspaceId) })).start;
}

/** Tokens stay in the fragment so neither the request URL nor its referrer contains them. */
export function teamWorkspaceInvitationUrl(token: string, origin: string): string {
  const url = new URL("/app/?view=team&invite=1", origin);
  url.hash = `invite=${encodeURIComponent(token)}`;
  return url.toString();
}

export const TEAM_WORKSPACE_REVOKED_ERROR = "Access to the selected workspace was removed. Choose another workspace or explicitly open your personal workspace.";
const NO_WORKSPACE_MEMBERS: readonly TeamWorkspaceMember[] = [];

export function useTeamWorkspaceMembers(workspaceId: string, actorId: string | null, enabled: boolean): readonly TeamWorkspaceMember[] {
  const actor = actorId?.trim().toLowerCase();
  const scope = enabled && workspaceId && actor ? `${workspaceId}|${actor}` : "";
  const [current, setCurrent] = useState<{ scope: string; members: TeamWorkspaceMember[] } | null>(null);
  useEffect(() => {
    if (!scope) {
      setCurrent(null);
      return;
    }
    const controller = new AbortController();
    void teamWorkspaceRequest<{ workspace: TeamWorkspaceDetail }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}`,
      { signal: controller.signal, headers: teamWorkspaceHeaders(workspaceId) },
    ).then(({ workspace }) => {
      if (controller.signal.aborted) return;
      const valid = workspace?.workspaceId === workspaceId && workspace.membership?.userId === actor;
      setCurrent({ scope, members: valid ? workspace.members.filter((member) => member.workspaceId === workspaceId) : [] });
    }).catch(() => { if (!controller.signal.aborted) setCurrent({ scope, members: [] }); });
    return () => controller.abort();
  }, [actor, scope, workspaceId]);
  return scope && current?.scope === scope ? current.members : NO_WORKSPACE_MEMBERS;
}

export function memberIdentityLabel(displayName: string | undefined, userId: string): string {
  const name = displayName?.trim();
  return name && name.toLowerCase() !== userId.trim().toLowerCase() ? `${name} (${userId})` : userId;
}

export function teamMemberIdentity(members: readonly TeamWorkspaceMember[], userId: string): string | undefined {
  const member = members.find((item) => item.userId === userId.trim().toLowerCase());
  return member ? memberIdentityLabel(member.displayName, member.userId) : undefined;
}

const selectionKey = (actorId: string) => `shiba:team-workspace:${encodeURIComponent(actorId)}`;
const personalKey = (actorId: string) => `shiba:personal-workspace:${encodeURIComponent(actorId)}`;
function remembered(actorId: string): string {
  try {
    const id = localStorage.getItem(selectionKey(actorId));
    return isTeamWorkspaceId(id) ? id : "";
  } catch {
    return "";
  }
}
function remember(actorId: string, id: string, options: { explicitPersonal?: boolean } = {}): void {
  try {
    if (id) {
      localStorage.setItem(selectionKey(actorId), id);
      localStorage.removeItem(personalKey(actorId));
    } else {
      localStorage.removeItem(selectionKey(actorId));
      if (options.explicitPersonal) localStorage.setItem(personalKey(actorId), "1");
      else localStorage.removeItem(personalKey(actorId));
    }
  } catch {
    /* Storage is optional. */
  }
}
function explicitlyPersonal(actorId: string): boolean {
  try {
    return localStorage.getItem(personalKey(actorId)) === "1";
  } catch {
    return false;
  }
}
const revokedKey = (actorId: string) => `shiba:team-workspace-revoked:${encodeURIComponent(actorId)}`;
function rememberRevoked(actorId: string, id: string): void {
  try {
    if (id) localStorage.setItem(revokedKey(actorId), id);
    else localStorage.removeItem(revokedKey(actorId));
  } catch {
    /* Storage is optional. */
  }
}
function revokedWorkspace(actorId: string): string {
  try {
    const id = localStorage.getItem(revokedKey(actorId));
    return isTeamWorkspaceId(id) ? id : "";
  } catch {
    return "";
  }
}
const lastKey = (actorId: string) => `shiba:last-team-workspace:${encodeURIComponent(actorId)}`;
/** The last non-empty team workspace, which survives switching to the personal workspace. */
export function lastTeamWorkspace(actorId: string): string {
  try {
    const id = localStorage.getItem(lastKey(actorId));
    return isTeamWorkspaceId(id) ? id : "";
  } catch {
    return "";
  }
}
export function rememberLastTeamWorkspace(actorId: string, id: string): void {
  try {
    if (id) localStorage.setItem(lastKey(actorId), id);
  } catch {
    /* Storage is optional. */
  }
}
/**
 * Only an explicit personal choice can skip the membership round trip. Organization workspaces
 * are the default when the server lists them; every route still rechecks membership.
 */
function personalOnly(actorId: string): boolean {
  return !remembered(actorId) && explicitlyPersonal(actorId) && !revokedWorkspace(actorId);
}
/** The last team that this person used, or else the first one. */
function defaultWorkspace(actorId: string, workspaces: readonly TeamWorkspaceSummary[]): string {
  const last = lastTeamWorkspace(actorId);
  return workspaces.some((item) => item.workspaceId === last) ? last : workspaces[0]?.workspaceId ?? "";
}
interface DirectoryState {
  verified: boolean;
  scope: string;
  workspaces: TeamWorkspaceSummary[];
  selectedWorkspaceId: string;
  loading: boolean;
  /** The last answer listed the workspaces of this account. A later check that fails for a moment does not undo that. */
  checked: boolean;
  error: string | null;
}

export function useTeamWorkspaceDirectory({
  actorId,
  enabled,
  personalAllowed = true,
}: {
  actorId: string | null;
  enabled: boolean;
  /** False for an invited account: it has no personal workspace, so a team is always selected while one exists. */
  personalAllowed?: boolean;
}) {
  const scope = enabled && actorId ? actorId.trim().toLowerCase() : "";
  const current = useRef(scope);
  current.current = scope;
  const epoch = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const [state, setState] = useState<DirectoryState>({
    verified: false,
    scope: "",
    workspaces: [],
    selectedWorkspaceId: "",
    loading: false,
    checked: false,
    error: null,
  });

  const refresh = useCallback(async () => {
    if (!scope || current.current !== scope) return;
    controller.current?.abort();
    const request = new AbortController();
    const timeout = AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS);
    controller.current = request;
    const requestEpoch = ++epoch.current;
    const active = () =>
      !request.signal.aborted && current.current === scope && epoch.current === requestEpoch;
    // Hide old authority until the current membership has been checked again.
    setState((previous) => ({
      verified:
        previous.scope === scope ? previous.verified && !previous.error : personalAllowed && personalOnly(scope),
      scope,
      workspaces: previous.scope === scope ? previous.workspaces : [],
      selectedWorkspaceId:
        previous.scope === scope ? previous.selectedWorkspaceId : remembered(scope),
      loading: true,
      checked: previous.scope === scope && previous.checked,
      error: null,
    }));
    try {
      const body = await teamWorkspaceRequest<{ workspaces: TeamWorkspaceSummary[] }>(
        "/api/workspaces",
        { signal: AbortSignal.any([request.signal, timeout]) },
      );
      if (!active()) return;
      if (!Array.isArray(body.workspaces)) throw new Error("Invalid workspace directory response.");
      const workspaces = body.workspaces.filter(
        (item) =>
          isTeamWorkspaceId(item.workspaceId) &&
          item.membership?.workspaceId === item.workspaceId &&
          item.membership.userId === scope,
      );
      setState((previous) => {
        const rememberedSelection =
          previous.scope === scope ? previous.selectedWorkspaceId : remembered(scope);
        const unavailable = Boolean(rememberedSelection && !workspaces.some((item) => item.workspaceId === rememberedSelection));
        if (unavailable) {
          remember(scope, "");
          rememberRevoked(scope, rememberedSelection);
          try { localStorage.removeItem(lastKey(scope)); } catch { /* Storage is optional. */ }
        }
        const revoked = !rememberedSelection && revokedWorkspace(scope);
        let selected = rememberedSelection;
        if (!selected && !revoked && !(personalAllowed && explicitlyPersonal(scope))) {
          selected = defaultWorkspace(scope, workspaces);
          if (selected) {
            remember(scope, selected);
            rememberLastTeamWorkspace(scope, selected);
          }
        }
        return { verified: !unavailable && !revoked, scope, workspaces, selectedWorkspaceId: selected, loading: false, checked: !unavailable && !revoked,
          error: unavailable || revoked ? TEAM_WORKSPACE_REVOKED_ERROR : null };
      });
    } catch (cause) {
      // No answer is not a refusal: an open workspace stays, and the next read decides.
      const noAnswer = timeout.aborted && !(cause instanceof TeamWorkspaceRequestError);
      if (active())
        setState((previous) => previous.scope === scope && (noAnswer ? previous.verified : previous.checked && isTemporaryFailure(cause)) ? { ...previous, loading: false } : ({
          verified: false,
          scope,
          workspaces: [],
          selectedWorkspaceId: previous.scope === scope ? previous.selectedWorkspaceId : remembered(scope),
          loading: false,
          checked: false,
          error: !noAnswer && cause instanceof Error ? cause.message : "Workspace directory unavailable.",
        }));
    }
  }, [scope, personalAllowed]);

  useEffect(() => {
    if (!scope) return;
    const poll = createCompletionDrivenPoll({ intervalMs: 30_000, load: refresh, pause: documentVisibilityPause() });
    // The whole dashboard waits for the first read, so a hidden tab makes it too.
    poll.refresh();
    window.addEventListener("focus", poll.refresh);
    return () => {
      poll.stop();
      controller.current?.abort();
      epoch.current++;
      window.removeEventListener("focus", poll.refresh);
    };
  }, [scope, refresh]);

  const selectWorkspace = useCallback(
    (requested: string) => {
      if (!scope || current.current !== scope) return;
      setState((previous) => {
        const id = requested || personalAllowed ? requested : defaultWorkspace(scope, previous.workspaces);
        if (
          previous.scope !== scope ||
          (previous.loading && !previous.checked) ||
          (id && !previous.workspaces.some((item) => item.workspaceId === id))
        )
          return previous;
        remember(scope, id, { explicitPersonal: !id });
        if (id) rememberLastTeamWorkspace(scope, id);
        rememberRevoked(scope, "");
        return { ...previous, verified: true, selectedWorkspaceId: id, error: null };
      });
    },
    [scope, personalAllowed],
  );
  const visible =
    state.scope === scope && scope
      ? state
      : {
          verified: Boolean(scope) && personalAllowed && personalOnly(scope),
          workspaces: [],
          selectedWorkspaceId: "",
          loading: Boolean(scope),
          error: null,
        };
  return {
    workspaces: visible.workspaces,
    selectedWorkspaceId: visible.selectedWorkspaceId,
    selectWorkspace,
    refresh,
    loading: visible.loading,
    verified: visible.verified,
    error: visible.error,
  };
}

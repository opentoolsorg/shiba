import { useCallback, useEffect, useState } from "react";
import type { EmployeeSurfaceConversations, EmployeeSurfacePlace, EmployeeSurfacesOverview, EmployeeSurfaceTranscript } from "@shiba/shared";
import { createCompletionDrivenPoll, documentVisibilityPause, POLL_REQUEST_TIMEOUT_MS } from "./polling";
import { TeamWorkspaceRequestError, teamWorkspaceHeaders, teamWorkspaceRequest } from "./team-workspaces-client";

export interface PolledRead<T> {
  data: T | null;
  /** The last read failed. `data` may still hold the answer before it. */
  failed: boolean;
  /** The server says that this is not there, or not for this reader. No older answer is kept. */
  gone: boolean;
  refresh: () => void;
}

/**
 * Reads one address again and again while the page is visible. An answer never
 * outlives its address or workspace. `list` names the list that every answer
 * has: an answer without it is a failure, so it cannot break the page.
 */
export function usePolledRead<T>(path: string | null, workspaceId: string | undefined, intervalMs: number, list: keyof T): PolledRead<T> {
  const [state, setState] = useState<{ key: string; data: T | null; failed: boolean; gone: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${workspaceId ?? ""} ${path ?? ""}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` starts the read again.
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    const poll = createCompletionDrivenPoll({
      intervalMs,
      pause: documentVisibilityPause(),
      load: async () => {
        try {
          const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS)]);
          const data = await teamWorkspaceRequest<T>(path, { headers: teamWorkspaceHeaders(workspaceId), signal });
          if (!Array.isArray(data[list])) throw new Error("The answer has an unknown form.");
          if (!abort.signal.aborted) setState({ key, data, failed: false, gone: false });
        } catch (error) {
          if (abort.signal.aborted) return;
          const gone = error instanceof TeamWorkspaceRequestError && (error.status === 403 || error.status === 404);
          setState((previous) => ({ key, data: !gone && previous?.key === key ? previous.data : null, failed: true, gone }));
        }
      },
    });
    return () => { abort.abort(); poll.stop(); };
  }, [path, workspaceId, intervalMs, list, key, attempt]);
  const refresh = useCallback(() => setAttempt((value) => value + 1), []);
  const current = path && state?.key === key ? state : null;
  return { data: current?.data ?? null, failed: current?.failed ?? false, gone: current?.gone ?? false, refresh };
}

/** Where each employee works outside the dashboard, as far as the reader may know. */
export function useEmployeeSurfaces(workspaceId: string | undefined, enabled = true): PolledRead<EmployeeSurfacesOverview> {
  return usePolledRead(enabled ? "/api/custom-agents/surfaces" : null, workspaceId, 60_000, "employees");
}

const conversationsPath = (employeeId: string) => `/api/custom-agents/${encodeURIComponent(employeeId)}/surfaces/slack/conversations`;

export function useSlackConversations(employeeId: string, workspaceId: string | undefined): PolledRead<EmployeeSurfaceConversations> {
  return usePolledRead(conversationsPath(employeeId), workspaceId, 20_000, "conversations");
}

export function useSlackTranscript(employeeId: string, workspaceId: string | undefined, conversationId: string | null): PolledRead<EmployeeSurfaceTranscript> {
  return usePolledRead(conversationId && `${conversationsPath(employeeId)}/${encodeURIComponent(conversationId)}`, workspaceId, 10_000, "messages");
}

function placeName(place: EmployeeSurfacePlace): string {
  return place.kind === "app" ? place.workspaceName ?? "own app" : place.channelName ?? "1 channel";
}

/** `short` fits on a badge. `full` names every place, for a tooltip and a screen reader. */
export function surfacePlacesText(places: readonly EmployeeSurfacePlace[]): { short: string; full: string } | null {
  const [first, ...others] = places;
  if (!first) return null;
  const full = places.map((place) => place.kind === "app"
    ? `its own app${place.workspaceName ? ` in ${place.workspaceName}` : ""}`
    : place.channelName ?? "a channel that is private or not checked");
  return { short: `${placeName(first)}${others.length ? ` +${others.length}` : ""}`, full: `Works in Slack: ${full.join(", ")}` };
}

import type { TeamRoutine, TeamRoutineInput, TeamRoutineList, TeamRoutineResult } from "@shiba/shared";
import { type PolledRead, usePolledRead } from "./employee-surfaces";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "./team-workspaces-client";

const path = (employeeId: string, routineId?: string) =>
  `/api/custom-agents/${encodeURIComponent(employeeId)}/team-routines${routineId ? `/${encodeURIComponent(routineId)}` : ""}`;

/** Reads faster while a run is open, so its result shows soon. */
export function useTeamRoutines(employeeId: string, workspaceId: string, waiting: boolean): PolledRead<TeamRoutineList> {
  return usePolledRead(path(employeeId), workspaceId, waiting ? 4_000 : 60_000, "routines");
}

export function useRoutineResults(workspaceId: string | undefined): PolledRead<{ results: TeamRoutineResult[] }> {
  return usePolledRead(workspaceId ? "/api/custom-agents/team-routine-results" : null, workspaceId, 60_000, "results");
}

const change = (workspaceId: string, address: string, method: string, body?: unknown) =>
  teamWorkspaceRequest<TeamRoutineList>(address, { method, headers: teamWorkspaceHeaders(workspaceId), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export const createRoutine = (employeeId: string, workspaceId: string, routine: TeamRoutineInput) => change(workspaceId, path(employeeId), "POST", routine);
export const saveRoutine = (current: TeamRoutine, workspaceId: string, routine: TeamRoutineInput) =>
  change(workspaceId, path(current.employeeId, current.id), "PATCH", { expectedVersion: current.version, routine });
export const deleteRoutine = (current: TeamRoutine, workspaceId: string) => change(workspaceId, path(current.employeeId, current.id), "DELETE");
export const runRoutine = (current: TeamRoutine, workspaceId: string) => change(workspaceId, `${path(current.employeeId, current.id)}/run`, "POST", {});

/** The fields that a person sets, without what the server adds. */
export const routineInput = ({ name, prompt, mode, hour, minute, weekday, timezone, enabled }: TeamRoutine): TeamRoutineInput =>
  ({ name, prompt, mode, hour, minute, weekday, timezone, enabled });

// 4 January 1970 was a Sunday.
const weekdayName = new Intl.DateTimeFormat("en", { weekday: "long", timeZone: "UTC" });
export const WEEKDAYS = Array.from({ length: 7 }, (_, day) => weekdayName.format((3 + day) * 86_400_000));

export const localTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** "Every weekday at 9:00 AM". The time zone shows only when it is not the reader's own. */
export function scheduleText({ mode, hour, minute, weekday, timezone }: TeamRoutineInput, ownZone = localTimeZone()): string {
  const time = new Intl.DateTimeFormat(undefined, { timeStyle: "short", timeZone: "UTC" }).format(Date.UTC(1970, 0, 1, hour, minute));
  const day = mode === "daily" ? "day" : mode === "weekdays" ? "weekday" : WEEKDAYS[weekday ?? 1];
  return `Every ${day} at ${time}${timezone === ownZone ? "" : ` (${timezone})`}`;
}

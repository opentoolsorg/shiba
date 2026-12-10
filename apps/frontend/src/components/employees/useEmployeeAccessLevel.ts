import { useEffect, useState } from "react";
import type { EmployeeAccessLevel } from "@shiba/shared";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";

export type EmployeeAccess = { status: "loading" } | { status: "ready"; level: EmployeeAccessLevel };

/** The viewer's own level on one team employee. A refused or failed read is "none", never a guess. Personal scope has no level. */
export function useEmployeeAccessLevel(employeeId: string, workspaceId: string | undefined): [EmployeeAccess, (level: EmployeeAccessLevel) => void] {
  const [state, setState] = useState<{ key: string; access: EmployeeAccess }>({ key: "", access: { status: "loading" } });
  const key = workspaceId ? `${workspaceId}|${employeeId}` : "";
  useEffect(() => {
    if (!workspaceId) return;
    const controller = new AbortController();
    setState({ key, access: { status: "loading" } });
    void fetch(`/api/governance/employees/${encodeURIComponent(employeeId)}/access`, { headers: teamWorkspaceHeaders(workspaceId), credentials: "same-origin", signal: controller.signal })
      .then(async (response) => {
        const body = response.ok ? await response.json() as { level: EmployeeAccessLevel } : null;
        if (!controller.signal.aborted) setState({ key, access: { status: "ready", level: body?.level ?? "none" } });
      })
      .catch(() => { if (!controller.signal.aborted) setState({ key, access: { status: "ready", level: "none" } }); });
    return () => controller.abort();
  }, [employeeId, workspaceId, key]);
  const update = (level: EmployeeAccessLevel) => setState({ key, access: { status: "ready", level } });
  return [state.key === key ? state.access : { status: "loading" }, update];
}

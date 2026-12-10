import { useEffect, useState } from "react";
import type { EmployeeAccessSettings } from "@shiba/shared";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";

export type EmployeeAccess = { status: "loading" } | ({ status: "ready" } & EmployeeAccessSettings);

/** The viewer's own level on one team employee. A refused or failed read is "none", never a guess. Personal scope has no level. */
export function useEmployeeAccessLevel(employeeId: string, workspaceId: string | undefined, actorId: string | undefined): [EmployeeAccess, () => void] {
  const [state, setState] = useState<{ key: string; access: EmployeeAccess }>({ key: "", access: { status: "loading" } });
  const [revision, setRevision] = useState(0);
  const key = workspaceId ? `${workspaceId}|${employeeId}|${actorId ?? ""}|${revision}` : "";
  useEffect(() => {
    if (!workspaceId) return;
    const controller = new AbortController();
    setState({ key, access: { status: "loading" } });
    void fetch(`/api/governance/employees/${encodeURIComponent(employeeId)}/access`, { headers: teamWorkspaceHeaders(workspaceId), credentials: "same-origin", signal: controller.signal })
      .then(async (response) => {
        const body = response.ok ? await response.json() as EmployeeAccessSettings : null;
        const level = body?.level ?? "none";
        if (!controller.signal.aborted) setState({ key, access: { status: "ready", level, grants: level === "manage" ? (body?.grants ?? []) : [] } });
      })
      .catch(() => { if (!controller.signal.aborted) setState({ key, access: { status: "ready", level: "none", grants: [] } }); });
    return () => controller.abort();
  }, [employeeId, workspaceId, key]);
  return [state.key === key ? state.access : { status: "loading" }, () => setRevision((value) => value + 1)];
}

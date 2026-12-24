import { useEffect, useState } from "react";
import type { CollaborationApi, EmployeeProfile, PairedComputer } from "../../collaboration-client";

/** The employees and computers of the workspace that a room can use. */
export function useWorkspaceDirectory(api: CollaborationApi, canStartRuns: boolean) {
  const [profiles, setProfiles] = useState<EmployeeProfile[]>([]);
  const [computers, setComputers] = useState<PairedComputer[]>([]);
  useEffect(() => {
    let cancelled = false;
    void api<{ agents: EmployeeProfile[] }>("/api/custom-agents")
      .then((result) => {
        if (!cancelled) setProfiles(result.agents);
      })
      .catch(() => {
        // Profile listing is ancillary: room reading remains available.
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  // The server lists computers only for the people who run this installation.
  useEffect(() => {
    if (!canStartRuns) return;
    let cancelled = false;
    void api<{ computers?: PairedComputer[] }>("/api/computers")
      .then((result) => {
        if (!cancelled)
          setComputers(
            (result.computers ?? []).filter(
              (item) => typeof item.machineId === "string" && typeof item.hostname === "string",
            ),
          );
      })
      .catch(() => {
        if (!cancelled) setComputers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [api, canStartRuns]);
  return { profiles, computers };
}

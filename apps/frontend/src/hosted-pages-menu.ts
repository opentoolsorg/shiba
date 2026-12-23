import { useEffect, useState } from "react";
import { teamWorkspaceHeaders } from "./team-workspaces-client";

/**
 * Whether the menu offers Pages. The deployment decides, so one answer is enough. False while
 * unknown and where hosted pages are off. A failed read is no proof of that, so the link stays then.
 */
export function useHostedPagesAvailable(wanted: boolean, workspaceId?: string): boolean {
  const [available, setAvailable] = useState<boolean | null>(null);
  const ask = wanted && available === null;
  useEffect(() => {
    if (!ask) return;
    const controller = new AbortController();
    void fetch("/api/pages", { credentials: "same-origin", cache: "no-store", headers: teamWorkspaceHeaders(workspaceId), signal: controller.signal })
      .then((response) => response.status !== 404, () => true)
      .then((answer) => { if (!controller.signal.aborted) setAvailable(answer); });
    return () => controller.abort();
  }, [ask, workspaceId]);
  return available === true;
}

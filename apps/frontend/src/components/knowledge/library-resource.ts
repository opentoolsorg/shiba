import { useEffect, useState } from "react";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";

/** Bare URLs cannot carry X-Shiba-Workspace, so a team workspace fetches bytes and serves them from an object URL. */
export function useResourceUrl(path: string | null, workspaceId?: string | null): string | null {
  const [blobUrl, setBlobUrl] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (!path || !workspaceId) return;
    let active = true;
    let created: string | null = null;
    void fetch(path, { credentials: "same-origin", headers: teamWorkspaceHeaders(workspaceId) }).then(async (response) => {
      if (!response.ok) return;
      created = URL.createObjectURL(await response.blob());
      if (active) setBlobUrl({ path, url: created });
      else URL.revokeObjectURL(created);
    }).catch(() => undefined);
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [path, workspaceId]);
  if (!path) return null;
  if (!workspaceId) return path;
  return blobUrl?.path === path ? blobUrl.url : null;
}

export async function downloadResource(path: string, filename: string, workspaceId: string): Promise<void> {
  const response = await fetch(path, { credentials: "same-origin", headers: teamWorkspaceHeaders(workspaceId) });
  if (!response.ok) throw new Error(`Download failed (${response.status}).`);
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export async function saveResource(path: string, filename: string, workspaceId?: string | null): Promise<void> {
  if (workspaceId) return downloadResource(path, filename, workspaceId);
  const anchor = document.createElement("a");
  anchor.href = path;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

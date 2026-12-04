import { useEffect, useState } from "react";
import type { OperationalInboxResponse } from "@shiba/shared";

/**
 * Stalled and orphaned work waiting on the user (everything in the operational
 * inbox except approvals, which Work already lists as tasks). Returns 0 until
 * the server answers or when disabled, so a failed load never invents a count.
 */
export function useOperationalInboxCount(enabled: boolean, workspaceId?: string): number {
  const [state, setState] = useState<{ key: string; count: number } | null>(null);
  const key = workspaceId ?? "";
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void fetch("/api/operational-inbox", {
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
      headers: workspaceId ? { "X-Shiba-Workspace": workspaceId } : {},
    })
      .then(async (response) => {
        if (!response.ok) return;
        const data = (await response.json()) as OperationalInboxResponse;
        const total = Object.values(data.counts).reduce((sum, count) => sum + count, 0);
        if (!controller.signal.aborted) setState({ key, count: Math.max(0, total - (data.counts.approval ?? 0)) });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [enabled, workspaceId, key]);
  return enabled && state?.key === key ? state.count : 0;
}

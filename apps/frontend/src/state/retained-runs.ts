import { useCallback, useEffect, useRef, useState } from "react";
import { fetchSharedGet, sharedGetGeneration } from "../live-status";
import { readErrorText } from "../polling";
import { DEFAULT_THREAD_ID } from "../thread-links";
import type { RetainedRun } from "../types";
import { runsListUrl } from "../ui-helpers";

export function canInspectThreadRun(run: RetainedRun | undefined): boolean {
  return run !== undefined && !run.fromSharedStore && run.archivedAt === undefined;
}

export function useRetainedRuns(
  refreshToken: number,
  sessionId: string,
  sessionApiAvailable: boolean,
  fullDetail: boolean,
  enabled: boolean,
): {
  runs: RetainedRun[];
  error: string | null;
  detailReady: boolean;
  listSettled: boolean;
  runsSession: string | null;
} {
  const [runs, setRuns] = useState<RetainedRun[]>([]);
  // The session whose answer produced the rows on screen. Rows stay visible
  // while a new scope loads, so anything that builds a URL from a run must read
  // this rather than the newly selected session.
  const [runsSession, setRunsSession] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listSettled, setListSettled] = useState(false);
  // True once a full-payload response has landed while fullDetail was on.
  // Detail surfaces (the diff inspector) gate on it so a summary list can
  // never render as "this run has no diff".
  const [detailReady, setDetailReady] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setRuns([]);
      setError(null);
      setDetailReady(false);
      setRunsSession(null);
      setListSettled(true);
      return;
    }
    let cancelled = false;
    if (!fullDetail) setDetailReady(false);
    let sessionScoped = sessionApiAvailable;
    let url = runsListUrl(sessionId, sessionScoped, fullDetail);
    const load = async () => {
      try {
        let response = await fetchSharedGet(url, undefined, { generation: sharedGetGeneration("refresh", refreshToken) });
        // Backends without session-scoped runs answer 404/405; fall back to the
        // unscoped list rather than leaving the registry empty. A 404 JSON
        // {error:"Session not found."} is different — the session itself is
        // gone, so an unscoped list would show another session's runs.
        if ((response.status === 404 || response.status === 405) && sessionScoped) {
          if (await isSessionNotFoundBody(response)) {
            if (!cancelled) {
              setRuns([]);
              setRunsSession(sessionId);
              setError(null);
              setDetailReady(fullDetail);
              setListSettled(true);
            }
            return;
          }
          // Only the scope still on screen may fall back to an unscoped read;
          // a stale 405 must not pull the default store into a newer selection.
          if (cancelled) return;
          sessionScoped = false;
          url = runsListUrl(sessionId, false, fullDetail);
          response = await fetchSharedGet(url, undefined, { generation: sharedGetGeneration("refresh", refreshToken) });
        }
        if (!response.ok) throw new Error(`Runs request failed: ${response.status}`);
        const body = (await response.json()) as { runs?: RetainedRun[] };
        if (!cancelled) {
          setRuns(Array.isArray(body.runs) ? body.runs : []);
          // An unscoped answer is the default session's own store.
          setRunsSession(sessionScoped ? sessionId : DEFAULT_THREAD_ID);
          setError(null);
          setDetailReady(fullDetail);
          setListSettled(true);
        }
      } catch (fetchError: unknown) {
        if (!cancelled) {
          setError(readErrorText(fetchError, "Runs did not load."));
          setListSettled(true);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshToken, sessionId, sessionApiAvailable, fullDetail, enabled]);

  return {
    runs: enabled ? runs : [],
    error: enabled ? error : null,
    detailReady: enabled && detailReady,
    listSettled,
    runsSession: enabled ? runsSession : null,
  };
}

// A 404 is ambiguous: an older backend answers an unknown route with a bare
// (often non-JSON) 404, while the current Worker answers a real not-found
// with JSON {error:"Session not found."}. Only the JSON signal may be treated
// as a dead session — anything else is a safe "route unsupported" signal.
export async function isSessionNotFoundBody(response: Response): Promise<boolean> {
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { error?: unknown } | null;
  return body?.error === "Session not found.";
}

/** When the run list is read again: `refreshRuns` at once, `invalidateSoon` for a burst of live updates. */
export function useRunsRefresh() {
  const [refreshToken, setRefreshToken] = useState(0);
  const refreshRuns = useCallback(() => setRefreshToken((token) => token + 1), []);
  // DO state broadcasts hint that runs/approvals changed: trailing 150 ms debounce,
  // at most one refetch per second, and a steady burst still fires within ~1 s.
  const invalidateTimer = useRef<number | undefined>(undefined);
  const invalidateSince = useRef<number | undefined>(undefined);
  const lastInvalidateRefresh = useRef(0);
  const invalidateSoon = useCallback(() => {
    const now = Date.now();
    invalidateSince.current ??= now;
    window.clearTimeout(invalidateTimer.current);
    const due = Math.max(
      lastInvalidateRefresh.current + 1000,
      Math.min(now + 150, invalidateSince.current + 1000),
    );
    invalidateTimer.current = window.setTimeout(() => {
      invalidateTimer.current = undefined;
      invalidateSince.current = undefined;
      lastInvalidateRefresh.current = Date.now();
      refreshRuns();
    }, due - now);
  }, [refreshRuns]);
  useEffect(() => () => window.clearTimeout(invalidateTimer.current), []);
  return { refreshToken, refreshRuns, invalidateSoon };
}

import { type Dispatch, type SetStateAction, useCallback, useEffect, useState } from "react";
import type { TaskHistoryItem } from "../components/TaskHistory";
import { fetchSharedGet } from "../live-status";
import { createCompletionDrivenPoll, documentVisibilityPause, readErrorText } from "../polling";
import { reuseSame } from "../same-answer";
import type { MainView } from "../view-url";

/** The task history of the open conversation, with its retry and cancel actions. */
export function useTaskHistory({
  refreshToken,
  selectedSessionId,
  sessionApiAvailable,
  privateDataEnabled,
  mainView,
  threadOpening,
  refreshRuns,
  setNotice,
}: {
  refreshToken: number;
  selectedSessionId: string;
  sessionApiAvailable: boolean;
  privateDataEnabled: boolean;
  mainView: MainView;
  threadOpening: boolean;
  refreshRuns: () => void;
  setNotice: Dispatch<SetStateAction<string | null>>;
}) {
  const [taskHistoryItems, setTaskHistoryItems] = useState<TaskHistoryItem[]>([]);
  const [taskHistoryError, setTaskHistoryError] = useState<string | null>(null);
  const [taskHistoryLoading, setTaskHistoryLoading] = useState(false);
  useEffect(() => {
    if (!privateDataEnabled) {
      setTaskHistoryItems([]);
      setTaskHistoryError(null);
      setTaskHistoryLoading(false);
      return;
    }
    // The history does not show while a thread opens, and the thread that opens has its own.
    if (mainView !== "threads" || threadOpening) return;
    let cancelled = false;
    setTaskHistoryLoading(true);
    const scopeQuery =
      sessionApiAvailable && selectedSessionId !== "default"
        ? `?session=${encodeURIComponent(selectedSessionId)}`
        : "";
    const load = async () => {
      try {
        const refreshQuery = scopeQuery
          ? `${scopeQuery}&refresh=${refreshToken}`
          : `?refresh=${refreshToken}`;
        const response = await fetchSharedGet(`/api/tasks${refreshQuery}`);
        const body = (await response.json().catch(() => ({}))) as {
          tasks?: TaskHistoryItem[];
          error?: string;
        };
        if (!response.ok)
          throw new Error(body.error ?? `Task history request failed: ${response.status}`);
        if (!cancelled) {
          const tasks = Array.isArray(body.tasks) ? body.tasks : [];
          setTaskHistoryItems((current) => reuseSame(current, tasks));
          setTaskHistoryError(null);
        }
      } catch (error: unknown) {
        if (!cancelled)
          setTaskHistoryError(readErrorText(error, "Task history did not load."));
      } finally {
        if (!cancelled) setTaskHistoryLoading(false);
      }
    };
    const poll = createCompletionDrivenPoll({
      intervalMs: 5_000,
      load,
      pause: documentVisibilityPause(),
    });
    return () => {
      cancelled = true;
      poll.stop();
    };
  }, [refreshToken, selectedSessionId, sessionApiAvailable, privateDataEnabled, mainView, threadOpening]);

  const retryTaskHistory = useCallback(
    async (taskId: string) => {
      const query =
        sessionApiAvailable && selectedSessionId !== "default"
          ? `?session=${encodeURIComponent(selectedSessionId)}`
          : "";
      try {
        const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/retry${query}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ commandId: crypto.randomUUID() }),
        });
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) throw new Error(body.error ?? `Retry request failed: ${response.status}`);
        setNotice("Retry queued for approval. Review the new approval card before it runs.");
        refreshRuns();
      } catch (error) {
        setNotice(
          `Task retry could not be queued: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },
    [refreshRuns, selectedSessionId, sessionApiAvailable],
  );

  const cancelTaskHistory = useCallback(
    async (taskId: string, attempt: number) => {
      const query =
        sessionApiAvailable && selectedSessionId !== "default"
          ? `?session=${encodeURIComponent(selectedSessionId)}`
          : "";
      try {
        const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/cancel${query}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ attempt }),
        });
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) throw new Error(body.error ?? `Cancellation failed: ${response.status}`);
        setNotice("Task cancellation recorded.");
        refreshRuns();
      } catch (error) {
        setNotice(
          `Task cancellation could not be completed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },
    [refreshRuns, selectedSessionId, sessionApiAvailable],
  );
  return { taskHistoryItems, taskHistoryError, taskHistoryLoading, retryTaskHistory, cancelTaskHistory };
}

import { useCallback, useEffect, useRef, useState } from "react";
import { forgetAnswers, keepAnswer, recallAnswer } from "../../last-answers";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { WorkspaceIntegrationRequestError } from "../../workspace-integration-error";

export type SettingsReadState<T> =
  | { kind: "loading" }
  | { kind: "error"; message: string; status: number | null; reason: string | null }
  | { kind: "data"; data: T };

export class SettingsReadError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly reason: string | null = null,
  ) {
    super(message);
  }
}

export async function readSettingsJson(path: string, workspaceId: string | undefined, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store", signal, headers: teamWorkspaceHeaders(workspaceId) });
  if (!response.ok) throw new SettingsReadError(`Request failed (${response.status}).`, response.status);
  return response.json();
}

function statusOf(error: unknown): number | null {
  const status = typeof error === "object" && error !== null && "status" in error ? (error as { status: unknown }).status : null;
  return typeof status === "number" ? status : null;
}

/**
 * Runs one authorized read per scope. A scope change drops the previous scope's data before the next response can land.
 * With `memoryKey`, which must name the scope too, a new visit shows the last answer while it reads again.
 */
export function useSettingsRead<T>(load: (signal: AbortSignal) => Promise<T>, scope: string, memoryKey?: string): { state: SettingsReadState<T>; reload: () => void } {
  const opening = (): SettingsReadState<T> => {
    const data = memoryKey === undefined ? undefined : recallAnswer<T>(memoryKey);
    return data === undefined ? { kind: "loading" } : { kind: "data", data };
  };
  const [state, setState] = useState<SettingsReadState<T>>(opening);
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the memory key names the same scope, and `opening` only reads it.
  useEffect(() => {
    const controller = new AbortController();
    setState(attempt === 0 ? opening() : { kind: "loading" });
    loadRef.current(controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        const shown = memoryKey === undefined ? data : keepAnswer(memoryKey, data);
        setState((current) => current.kind === "data" && current.data === shown ? current : { kind: "data", data: shown });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (memoryKey !== undefined) forgetAnswers(memoryKey);
        setState({
          kind: "error",
          status: statusOf(error),
          message: error instanceof Error ? error.message : "The request failed.",
          reason: error instanceof WorkspaceIntegrationRequestError ? error.message : error instanceof SettingsReadError ? error.reason : null,
        });
      },
    );
    return () => controller.abort();
  }, [scope, attempt]);
  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  return { state, reload };
}

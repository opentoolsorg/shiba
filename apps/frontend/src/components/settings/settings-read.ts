import { useCallback, useEffect, useRef, useState } from "react";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { WorkspaceIntegrationRequestError } from "../../workspace-integrations-client";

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

/** Runs one authorized read per scope. A scope change drops the previous scope's data before the next response can land. */
export function useSettingsRead<T>(load: (signal: AbortSignal) => Promise<T>, scope: string): { state: SettingsReadState<T>; reload: () => void } {
  const [state, setState] = useState<SettingsReadState<T>>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: "loading" });
    loadRef.current(controller.signal).then(
      (data) => { if (!controller.signal.aborted) setState({ kind: "data", data }); },
      (error: unknown) => {
        if (controller.signal.aborted) return;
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

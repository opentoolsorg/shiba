import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkspaceAppRequest, WorkspaceAppRequestCreate, WorkspaceAppRequestDecision } from "@shiba/shared";
import {
  createWorkspaceAppRequest,
  decideWorkspaceAppRequest,
  listWorkspaceAppRequests,
  withdrawWorkspaceAppRequest,
  WorkspaceAppRequestError,
} from "../../workspace-app-requests-client";
import { NATIVE_SESSION_REQUIRED } from "../../workspace-integration-error";

/** `off` means there is nothing to show: personal scope, a backend without this feature, or no verified email, which the list of apps explains. */
type RequestsState = { kind: "off" | "loading" | "error" } | { kind: "ready"; canManage: boolean; requests: WorkspaceAppRequest[] };

/** Team app requests for one workspace. The caller remounts this hook when the actor or workspace changes. */
export function useAppRequests({ workspaceId, actorId, revision, onAlreadyConnected }: {
  workspaceId?: string; actorId?: string | null; revision: number; onAlreadyConnected: () => void;
}) {
  const scope = workspaceId && actorId ? workspaceId : null;
  const [state, setState] = useState<RequestsState>({ kind: scope ? "loading" : "off" });
  const [attempt, setAttempt] = useState(0);
  const mounted = useRef(new AbortController());
  /** False from the start of a read until it is on screen. */
  const listed = useRef(false);

  useEffect(() => {
    const abort = new AbortController();
    mounted.current = abort;
    return () => abort.abort();
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: revision and attempt re-read the same workspace.
  useEffect(() => {
    if (!scope) { setState({ kind: "off" }); return; }
    const abort = new AbortController();
    listed.current = false;
    void listWorkspaceAppRequests(scope, abort.signal).then((body) => {
      if (abort.signal.aborted) return;
      listed.current = true;
      setState({ kind: "ready", canManage: body.canManage, requests: body.requests });
    }, (cause: unknown) => {
      if (!abort.signal.aborted) setState({ kind: cause instanceof WorkspaceAppRequestError && (cause.status === 404 || cause.code === NATIVE_SESSION_REQUIRED) ? "off" : "error" });
    });
    return () => abort.abort();
  }, [scope, revision, attempt]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  /** Runs one change. Resolves to null when it worked, or to a sentence for the person. */
  const change = async (run: (workspace: string, signal: AbortSignal) => Promise<WorkspaceAppRequest>): Promise<string | null> => {
    const signal = mounted.current.signal;
    if (!scope) return "Requests are not available here.";
    try {
      const saved = await run(scope, signal);
      if (signal.aborted) return null;
      // A read that is still open may not hold this change, so start it again.
      if (!listed.current) reload();
      setState((current) => current.kind !== "ready" ? current : {
        ...current,
        requests: current.requests.some((entry) => entry.id === saved.id)
          ? current.requests.map((entry) => entry.id === saved.id ? saved : entry)
          : [saved, ...current.requests],
      });
      return null;
    } catch (cause) {
      if (signal.aborted) return null;
      if (cause instanceof WorkspaceAppRequestError) {
        if (cause.status === 409) reload();
        if (cause.code === "workspace_app_already_connected") onAlreadyConnected();
        return cause.message;
      }
      return "We could not save this. Try again.";
    }
  };

  return {
    state,
    reload,
    create: (input: WorkspaceAppRequestCreate) => change((workspace, signal) => createWorkspaceAppRequest(workspace, input, signal)),
    withdraw: (request: WorkspaceAppRequest) => change((workspace, signal) => withdrawWorkspaceAppRequest(workspace, request.id, signal)),
    decide: (request: WorkspaceAppRequest, status: WorkspaceAppRequestDecision["status"], note = "") =>
      change((workspace, signal) => decideWorkspaceAppRequest(workspace, request.id, { expectedVersion: request.version, status, note }, signal)),
  };
}

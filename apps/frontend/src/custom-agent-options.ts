import { useCallback, useEffect, useRef, useState } from "react";
import type { CustomAgentWire } from "./components/CustomAgentsView";
import { fetchEarly } from "./early-reads";
import { isTemporaryFailure, teamWorkspaceHeaders, TeamWorkspaceRequestError } from "./team-workspaces-client";

const REVALIDATE_JOIN_MS = 500;

/** Picker options are isolated by the verified account and selected workspace. */
export function useCustomAgentOptions(enabled = true, workspaceId?: string, actorId?: string, archived = false): {
  agents: CustomAgentWire[];
  loading: boolean;
  /** The last read failed. After a network or server error, `agents` still holds the answer before it. */
  error: string | null;
  refresh: () => void;
  /** Reload for entering a view: joins a load that just started; never use it after a write. */
  revalidate: () => void;
  /** Replace one record with the server's answer, so its version stays current. With `add`, a record that the list does not hold yet joins it. */
  applyAgent: (agent: CustomAgentWire, add?: boolean) => void;
} {
  const scope = enabled ? JSON.stringify([actorId?.trim().toLowerCase() ?? "", workspaceId ?? "", archived]) : "";
  const current = useRef({ scope, generation: 0 });
  const requestSequence = useRef(0);
  const controller = useRef<AbortController | null>(null);
  if (current.current.scope !== scope) {
    current.current = { scope, generation: current.current.generation + 1 };
    requestSequence.current++;
  }
  const generation = current.current.generation;
  const [state, setState] = useState<{
    scope: string; generation: number; agents: CustomAgentWire[]; loading: boolean; error: string | null;
  }>({ scope, generation, agents: [], loading: enabled, error: null });

  const lastStart = useRef(0);
  const refresh = useCallback(() => {
    if (!enabled || current.current.scope !== scope || current.current.generation !== generation) return;
    lastStart.current = Date.now();
    controller.current?.abort();
    const requestController = new AbortController();
    controller.current = requestController;
    const request = ++requestSequence.current;
    const active = () => !requestController.signal.aborted && request === requestSequence.current &&
      current.current.scope === scope && current.current.generation === generation;
    setState((previous) => ({ scope, generation,
      agents: previous.scope === scope && previous.generation === generation ? previous.agents : [],
      loading: true, error: null }));
    void fetchEarly(archived ? "/api/custom-agents?archived=true" : "/api/custom-agents", { headers: teamWorkspaceHeaders(workspaceId), signal: requestController.signal })
      .then(async (response) => {
        if (!response.ok) throw new TeamWorkspaceRequestError(String(response.status), response.status);
        return (await response.json()) as { agents?: CustomAgentWire[] };
      })
      .then((body) => {
        if (active()) setState({ scope, generation, agents: body.agents ?? [], loading: false, error: null });
      })
      .catch((cause: unknown) => {
        if (active()) setState((previous) => ({ scope, generation, agents: isTemporaryFailure(cause) ? previous.agents : [], loading: false, error: "unavailable" }));
      });
  }, [enabled, scope, generation, workspaceId, archived]);

  // A view-entry reload right behind the load that just started would read the
  // same list twice; a scope change starts its own load, so the latest start is always this scope's.
  const revalidate = useCallback(() => {
    if (Date.now() - lastStart.current < REVALIDATE_JOIN_MS) return;
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (enabled) refresh();
    return () => { controller.current?.abort(); requestSequence.current++; };
  }, [refresh, enabled]);

  // A saved record replaces its own row instead of waiting for the next list
  // fetch: a second edit must carry the version the first save returned.
  const applyAgent = useCallback((agent: CustomAgentWire, add = false) => {
    setState((previous) => previous.scope !== scope || previous.generation !== generation
      ? previous
      : add
        // A record that is in the list already can be newer than this one, so it stays.
        ? previous.agents.some((item) => item.id === agent.id) ? previous : { ...previous, agents: [...previous.agents, agent] }
        : { ...previous, agents: previous.agents.map((item) => item.id === agent.id ? agent : item) });
  }, [scope, generation]);

  const visible = enabled && state.scope === scope && state.generation === generation;
  return {
    agents: visible ? state.agents : [], loading: enabled && (!visible || state.loading),
    error: visible ? state.error : null, refresh, revalidate, applyAgent,
  };
}

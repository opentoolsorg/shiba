import { useEffect, useMemo, useRef, useState } from "react";
import { codingModelOptions, readyConnectionOptions, useAgentsDirectory, useModelConfig } from "../live-status";
import type { MainView } from "../view-url";

/** What the model pickers offer. The first page that has a picker starts the reads. */
export function useModelPickers({
  accessVerified,
  privateDataEnabled,
  restrictedTeamMember,
  teamWorkspaceId,
  mainView,
  connectionId,
}: {
  accessVerified: boolean;
  privateDataEnabled: boolean;
  restrictedTeamMember: boolean;
  teamWorkspaceId: string;
  mainView: MainView;
  connectionId: string;
}) {
  const [customEndpointModels, setCustomEndpointModels] = useState<string[]>([]);
  const modelPickersOpened = useRef(false);
  // Model-by-purpose config: connections + the coding-purpose suggestion list.
  // Both feed the model pickers only, in a personal thread and on the Employees pages.
  if (accessVerified && ((mainView === "threads" && !teamWorkspaceId) || mainView === "custom-agents"))
    modelPickersOpened.current = true;
  const modelPickersEnabled = accessVerified && !restrictedTeamMember && modelPickersOpened.current;
  const modelConfig = useModelConfig(modelPickersEnabled);
  const agentsDirectory = useAgentsDirectory(modelPickersEnabled, teamWorkspaceId || undefined);
  const modelConnections = useMemo(
    () =>
      modelConfig.state.kind === "data"
        ? readyConnectionOptions(modelConfig.state.data.connections)
        : [],
    [modelConfig.state],
  );
  // Only offer models the backend would accept: the provider namespace must
  // have a ready connection — and match the selected one when one is picked.
  const codingModelSuggestions = useMemo(() => {
    const models =
      agentsDirectory.state.kind === "data"
        ? agentsDirectory.state.data.agents
            .map((agent) => agent.defaultModel)
            .filter((m) => typeof m === "string" && m.includes("/"))
        : [];
    const base = codingModelOptions(models, modelConnections, connectionId);
    // Custom endpoint models are user-owned connections outside the
    // deployment catalog: offer them when no catalog connection is picked.
    return connectionId === "" ? [...new Set([...base, ...customEndpointModels])] : base;
  }, [agentsDirectory.state, modelConnections, connectionId, customEndpointModels]);

  // Connections/agents can change in Settings — refetch each time the user
  // returns to the composer so the pickers never serve a stale snapshot.
  // Depend on the stable callbacks: the hook results are new objects every render, which looped.
  const revalidateModelConfig = modelConfig.revalidate;
  const revalidateAgentsDirectory = agentsDirectory.revalidate;
  useEffect(() => {
    if (mainView === "threads") revalidateModelConfig();
  }, [mainView, revalidateModelConfig]);
  useEffect(() => {
    if (mainView === "threads") revalidateAgentsDirectory();
  }, [mainView, revalidateAgentsDirectory]);
  // Custom endpoints carry their own default models into the composer
  // suggestions; the list is small and the response never holds keys. Its own
  // effect (not the one above, which also re-runs whenever refreshCustomAgents
  // changes identity) so the load fetches it once, after identity is known.
  useEffect(() => {
    if (mainView !== "threads" || !privateDataEnabled) return;
    let cancelled = false;
    void fetch("/api/custom-endpoints", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json().catch(() => null)) as {
          endpoints?: { id?: unknown; defaultModel?: unknown }[];
        } | null;
        if (cancelled || !body || !Array.isArray(body.endpoints)) return;
        setCustomEndpointModels(
          body.endpoints
            .filter(
              (endpoint) =>
                typeof endpoint.id === "string" &&
                typeof endpoint.defaultModel === "string" &&
                endpoint.defaultModel !== "",
            )
            .map((endpoint) => `custom/${endpoint.id as string}/${endpoint.defaultModel as string}`),
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [mainView, privateDataEnabled]);
  return { agentsDirectory, modelConnections, codingModelSuggestions };
}

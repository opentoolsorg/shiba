import type { AcpProvidersSnapshot } from "@shiba/shared";
import { type RefObject, useCallback, useEffect, useState } from "react";
import { fetchSharedGet, type SetupStatus, sharedGetGeneration } from "../live-status";
import { connectedTaskDefault } from "../supported-task-routes";
import type { useComposerDraft } from "./composer-draft";

/** Whether this account can start work: its providers, its model and the setup check, read again when the person returns. */
export function useProviderReadiness({
  privateDataEnabled,
  taskRouteChosen,
  updateWorkDraft,
}: {
  privateDataEnabled: boolean;
  taskRouteChosen: RefObject<boolean>;
  updateWorkDraft: ReturnType<typeof useComposerDraft>["update"];
}) {
  const [launchBlocked, setLaunchBlocked] = useState(false);
  const [toolSetup, setToolSetup] = useState<SetupStatus["toolSetup"] | null>(null);
  // Deployment-reported provider readiness for the guided journey. These are the
  // same reads the composer gates a launch on; no key or token value lands here.
  const [providerReadiness, setProviderReadiness] = useState<{
    ready: boolean;
    pending: boolean;
    /** The read failed; the guide offers a retry instead of claiming "not connected". */
    error: boolean;
    label: string | null;
    findings: { severity: string; message: string; fix?: string }[];
  }>({ ready: false, pending: true, error: false, label: null, findings: [] });
  // Bumped when something outside this render can change readiness: a provider
  // screen mutation, the guide reopening, or the window regaining focus.
  const [providerReadinessRevision, setProviderReadinessRevision] = useState(0);
  // The server's answer to "does this account have a usable model?"
  // (`modelRoute.ready` on /api/setup/status). Only a definite "no" blocks the
  // chat composers; a failed or missing answer leaves sending to report itself.
  const [modelRouteMissing, setModelRouteMissing] = useState(false);
  const refreshProviderReadiness = useCallback(
    () => setProviderReadinessRevision((value) => value + 1),
    [],
  );
  useEffect(() => {
    if (!privateDataEnabled) {
      setLaunchBlocked(false);
      setModelRouteMissing(false);
      return;
    }
    let cancelled = false;
    const read = (path: string) =>
      fetchSharedGet(path, undefined, { generation: sharedGetGeneration("provider", providerReadinessRevision) }).then((response) => {
        if (!response.ok) throw new Error(`${path} answered ${response.status}`);
        return response.json() as Promise<unknown>;
      });
    void Promise.all([read("/api/setup/status"), read("/api/providers")])
      .then(([setup, providers]) => {
        if (cancelled) return;
        setToolSetup((setup as SetupStatus | null)?.toolSetup ?? null);
        setModelRouteMissing((setup as SetupStatus | null)?.modelRoute?.ready === false);
        const gateway = Boolean(
          setup &&
            typeof setup === "object" &&
            (setup as { gateway?: { token?: boolean } }).gateway?.token,
        );
        const list =
          providers && typeof providers === "object"
            ? (providers as { providers?: { label?: string; connection?: { phase?: string } }[] })
                .providers
            : undefined;
        const connected =
          Array.isArray(list) &&
          list.some((provider) => provider.connection?.phase === "connected");
        setLaunchBlocked(!gateway && !connected);
        const connectedProvider = Array.isArray(list)
          ? list.find((provider) => provider.connection?.phase === "connected")
          : undefined;
        const findings =
          setup && typeof setup === "object"
            ? (
                (
                  setup as {
                    doctor?: { findings?: { severity: string; message: string; fix?: string }[] };
                  }
                ).doctor?.findings ?? []
              ).filter((finding) => finding.severity !== "ok")
            : [];
        setProviderReadiness({
          ready: gateway || Boolean(connectedProvider),
          pending: false,
          error: false,
          label: connectedProvider?.label ?? (gateway ? "this deployment's gateway" : null),
          findings,
        });
        const personalDefault = connectedTaskDefault(providers as AcpProvidersSnapshot | null);
        if (!taskRouteChosen.current) {
          updateWorkDraft({
            harness: personalDefault?.harness ?? "opencode",
            codingModel: personalDefault?.defaultModel ?? "",
          });
        }
      })
      .catch(() => {
        // A failed read says so; it never passes for "no provider configured" and
        // never silently keeps an older answer as if it were current.
        if (!cancelled) {
          setProviderReadiness((previous) => ({ ...previous, pending: false, error: true }));
          setModelRouteMissing(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [privateDataEnabled, providerReadinessRevision, updateWorkDraft]);
  // Readiness can change in another tab or in a provider flow this view does not
  // own, so a returning window re-asks instead of trusting the first answer.
  useEffect(() => {
    if (!privateDataEnabled) return;
    let lastReturn = 0;
    const recheck = () => {
      if (document.visibilityState !== "visible") return;
      // One return sends both events, a moment apart. The first one reads at once.
      const now = Date.now();
      if (now - lastReturn < 1_000) return;
      lastReturn = now;
      refreshProviderReadiness();
    };
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [privateDataEnabled, refreshProviderReadiness]);
  return { launchBlocked, toolSetup, providerReadiness, modelRouteMissing, refreshProviderReadiness };
}

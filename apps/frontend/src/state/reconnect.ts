import type { useAgent } from "agents/react";
import { type Dispatch, type SetStateAction, useEffect, useRef, useState } from "react";

// Waking from background or regaining network: reconnect now instead of
// waiting out the socket's backoff, and refetch runs/approvals/identity.
export function useReconnect({
  agent,
  privateDataEnabled,
  refreshRuns,
  retryIdentity,
  setTabReturns,
}: {
  agent: Pick<ReturnType<typeof useAgent>, "readyState" | "reconnect">;
  privateDataEnabled: boolean;
  refreshRuns: () => void;
  retryIdentity: () => void;
  setTabReturns: Dispatch<SetStateAction<number>>;
}): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const hiddenAt = useRef<number | null>(null);
  useEffect(() => {
    const revive = (force: boolean) => {
      if (privateDataEnabled && (force || agent.readyState !== WebSocket.OPEN)) agent.reconnect();
      retryIdentity();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt.current = Date.now();
        return;
      }
      const hiddenFor = hiddenAt.current === null ? 0 : Date.now() - hiddenAt.current;
      hiddenAt.current = null;
      // iOS freezes background sockets without closing them, so readyState can lie.
      revive(hiddenFor > 15_000);
      setTabReturns((count) => count + 1);
    };
    const onOnline = () => {
      setOnline(true);
      revive(true);
      refreshRuns();
    };
    const onOffline = () => setOnline(false);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [agent, refreshRuns, retryIdentity, privateDataEnabled]);
  return online;
}

import type { PublicStreamEvent } from "@shiba/sdk";
import { useEffect, useRef, useState } from "react";
import { useAppCoreClient } from "./client.js";
import { errorOf } from "./resource.js";

export type UseRunStreamResult = {
  status: "idle" | "connecting" | "open" | "closed" | "error";
  events: PublicStreamEvent[];
  error: Error | null;
  close: () => void;
};

const EVENT_CAP = 500;

/** Headless SSE consumer. It owns no DOM/EventSource and works with any runtime supported by @shiba/sdk. */
export function useRunStream(
  threadId: string | null,
  options: { enabled?: boolean; reconnect?: boolean } = {},
): UseRunStreamResult {
  const client = useAppCoreClient();
  const enabled = options.enabled ?? true;
  const [status, setStatus] = useState<UseRunStreamResult["status"]>("idle");
  const [events, setEvents] = useState<PublicStreamEvent[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!threadId || !enabled) {
      setStatus("idle");
      setEvents([]);
      setError(null);
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus("connecting");
    setEvents([]);
    setError(null);
    void (async () => {
      try {
        for await (const event of client.threads.stream(threadId, {
          signal: controller.signal,
          reconnect: options.reconnect ?? true,
        })) {
          if (controller.signal.aborted) return;
          setStatus("open");
          setEvents((current) => [...current.slice(-EVENT_CAP + 1), event]);
        }
        if (!controller.signal.aborted) setStatus("closed");
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(errorOf(cause));
          setStatus("error");
        }
      }
    })();
    return () => controller.abort();
  }, [client, threadId, enabled, options.reconnect]);

  return {
    status,
    events,
    error,
    close: () => abortRef.current?.abort(),
  };
}

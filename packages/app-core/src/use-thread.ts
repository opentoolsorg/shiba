import type { SendMessageInput, SendMessageResponse, Thread } from "@shiba/sdk";
import { useCallback } from "react";
import { useAppCoreClient } from "./client.js";
import { type AsyncResourceState, useAsyncResource } from "./resource.js";

export type UseThreadResult = {
  state: AsyncResourceState<Thread>;
  refresh: () => void;
  send: (input: SendMessageInput) => Promise<SendMessageResponse>;
  interrupt: () => Promise<{ thread: Thread }>;
};

export function useThread(threadId: string | null): UseThreadResult {
  const client = useAppCoreClient();
  const [state, refresh] = useAsyncResource(threadId, () => client.threads.get(threadId ?? ""));
  const send = useCallback(
    (input: SendMessageInput) => {
      if (!threadId) return Promise.reject(new Error("threadId is required."));
      return client.threads.send(threadId, input);
    },
    [client, threadId],
  );
  const interrupt = useCallback(() => {
    if (!threadId) return Promise.reject(new Error("threadId is required."));
    return client.threads.interrupt(threadId);
  }, [client, threadId]);
  return { state, refresh, send, interrupt };
}

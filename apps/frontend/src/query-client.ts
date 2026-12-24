import { QueryCache, QueryClient, type QueryKey, useMutation } from "@tanstack/react-query";
import { alsoForget } from "./last-answers";
import { isTemporaryFailure } from "./team-workspaces-client";

/**
 * What pages read from the server. Start each key with the workspace, and give this client to
 * `useQuery` as the second argument. Without a provider, the first page does not load the library.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // A self-hosted server can answer while the browser says that it is offline.
      networkMode: "always",
      retry: (failures, error) => failures === 0 && isTemporaryFailure(error),
    },
    // By default, a change waits for the network and goes out later. An approval must not do that.
    mutations: { networkMode: "always" },
  },
  queryCache: new QueryCache({
    // A refusal removes the last answer. After a network or server error, it stays on screen.
    onError: (error, query) => {
      if (!isTemporaryFailure(error)) query.setState({ data: undefined });
    },
  }),
});
// A provider would do this. It reads again when the person returns to the browser tab.
queryClient.mount();
alsoForget(() => queryClient.clear());

/** Sends a change, and then reads again what the page shows under `scope`. It is pending until both are done. */
export function useChange<Answer>(scope: QueryKey) {
  return useMutation({
    mutationFn: async ({ send, done }: { send: () => Promise<Answer>; done?: (answer: Answer) => void }) => {
      const answer = await send();
      done?.(answer);
      await queryClient.invalidateQueries({ queryKey: scope });
    },
  }, queryClient);
}

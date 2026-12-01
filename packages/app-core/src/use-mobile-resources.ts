import type {
  ActiveRunResponse,
  ArtifactBytes,
  ArtifactListResponse,
  ComputerListResponse,
  RunActivityResponse,
  RunFailureResponse,
  RunListResponse,
  RunStateResponse,
  SubagentListResponse,
  SubagentMessagesResponse,
} from "@shiba/sdk";
import { requiredClientGroup, useAppCoreClient } from "./client.js";
import { type AsyncResourceState, useAsyncResource } from "./resource.js";

export type UseResourceResult<T> = { state: AsyncResourceState<T>; refresh: () => void };

export function useDevices(): UseResourceResult<unknown> {
  const client = useAppCoreClient();
  const [state, refresh] = useAsyncResource("devices", () =>
    requiredClientGroup(client.devices, "devices").list(),
  );
  return { state, refresh };
}

export function useNotificationEndpoints(): UseResourceResult<unknown> {
  const client = useAppCoreClient();
  const [state, refresh] = useAsyncResource("notification-endpoints", () =>
    requiredClientGroup(client.notifications, "notifications").endpoints(),
  );
  return { state, refresh };
}

export function useNotificationPreferences(): UseResourceResult<unknown> {
  const client = useAppCoreClient();
  const [state, refresh] = useAsyncResource("notification-preferences", () =>
    requiredClientGroup(client.notifications, "notifications").preferences(),
  );
  return { state, refresh };
}

export function useArtifacts(threadId: string | null): UseResourceResult<ArtifactListResponse> & {
  download: (index: number) => Promise<ArtifactBytes>;
} {
  const client = useAppCoreClient();
  const [state, refresh] = useAsyncResource(threadId ? `artifacts:${threadId}` : null, () =>
    requiredClientGroup(client.artifacts, "artifacts").list(threadId ?? ""),
  );
  return {
    state,
    refresh,
    download: (index) =>
      requiredClientGroup(client.artifacts, "artifacts").content(threadId ?? "", index),
  };
}

export function useComputers(): UseResourceResult<ComputerListResponse> {
  const client = useAppCoreClient();
  const [state, refresh] = useAsyncResource("computers", () =>
    requiredClientGroup(client.computers, "computers").list(),
  );
  return { state, refresh };
}

export function useRuns(threadId: string | null): UseResourceResult<RunListResponse> {
  const client = useAppCoreClient();
  const [state, refresh] = useAsyncResource(threadId ? `runs:${threadId}` : null, () =>
    requiredClientGroup(client.runs, "runs").list(threadId ?? ""),
  );
  return { state, refresh };
}

export function useRunState(threadId: string | null): UseResourceResult<RunStateResponse> {
  const client = useAppCoreClient();
  const [state, refresh] = useAsyncResource(threadId ? `run-state:${threadId}` : null, () =>
    requiredClientGroup(client.runs, "runs").state(threadId ?? ""),
  );
  return { state, refresh };
}

export function useActiveRun(threadId: string | null): UseResourceResult<ActiveRunResponse> {
  const client = useAppCoreClient();
  const [state, refresh] = useAsyncResource(threadId ? `active-run:${threadId}` : null, () =>
    requiredClientGroup(client.runs, "runs").active(threadId ?? ""),
  );
  return { state, refresh };
}

export function useRunFailure(
  threadId: string | null,
  runId: string | null,
): UseResourceResult<RunFailureResponse> {
  const client = useAppCoreClient();
  const key = threadId && runId ? `run-failure:${threadId}:${runId}` : null;
  const [state, refresh] = useAsyncResource(key, () =>
    requiredClientGroup(client.runs, "runs").failure(threadId ?? "", runId ?? ""),
  );
  return { state, refresh };
}

export function useRunActivity(
  threadId: string | null,
  runId: string | null,
): UseResourceResult<RunActivityResponse> {
  const client = useAppCoreClient();
  const key = threadId && runId ? `run-activity:${threadId}:${runId}` : null;
  const [state, refresh] = useAsyncResource(key, () =>
    requiredClientGroup(client.runs, "runs").activity(threadId ?? "", runId ?? ""),
  );
  return { state, refresh };
}

export function useSubagents(threadId: string | null): UseResourceResult<SubagentListResponse> {
  const client = useAppCoreClient();
  const [state, refresh] = useAsyncResource(threadId ? `subagents:${threadId}` : null, () =>
    requiredClientGroup(client.subagents, "subagents").list(threadId ?? ""),
  );
  return { state, refresh };
}

export function useSubagentMessages(
  subagentId: string | null,
): UseResourceResult<SubagentMessagesResponse> {
  const client = useAppCoreClient();
  const [state, refresh] = useAsyncResource(
    subagentId ? `subagent-messages:${subagentId}` : null,
    () => requiredClientGroup(client.subagents, "subagents").messages(subagentId ?? ""),
  );
  return { state, refresh };
}

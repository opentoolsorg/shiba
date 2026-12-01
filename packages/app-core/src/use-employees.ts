import { useAppCoreClient } from "./client.js";
import { type AsyncResourceState, useAsyncResource } from "./resource.js";

export type UseEmployeesResult = {
  state: AsyncResourceState<{ agents?: unknown[] }>;
  refresh: () => void;
};

export function useEmployees(
  options: { workspaceId?: string; enabled?: boolean } = {},
): UseEmployeesResult {
  const client = useAppCoreClient();
  const enabled = options.enabled ?? true;
  const key = enabled ? `employees:${options.workspaceId ?? "default"}` : null;
  const [state, refresh] = useAsyncResource<{ agents?: unknown[] }>(
    key,
    async () => (await client.employees.list(options.workspaceId)) as { agents?: unknown[] },
  );
  return { state, refresh };
}

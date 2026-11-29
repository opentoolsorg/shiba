import type { DelegatedRun } from "../runs.js";
import type { SandboxSelectionContext } from "./selection.js";

export function sandboxSelectionForRun(
  run: Pick<DelegatedRun, "sandboxProvider" | "customAgentId" | "orgId"> &
    Partial<Pick<DelegatedRun, "runId" | "routineRun">>,
  orgId = run.orgId ?? "self-hosted",
): SandboxSelectionContext {
  return {
    orgId,
    ...(run.sandboxProvider ? { taskProviderId: run.sandboxProvider } : {}),
    // A routine test run pins the read-only fence on this run's repository.
    ...(run.routineRun?.dryRun && run.runId
      ? { dryRun: { runId: run.runId, automationId: run.routineRun.automationId, workspaceId: orgId } }
      : {}),
  };
}

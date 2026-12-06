import {
  deliverableByteLimit,
  isSafeDeliverablePath,
  isTextDiffableDeliverablePath,
  type DelegatedRun,
  type EmployeeGoalDeliverableHistory,
  type EmployeeGoalDeliverableVersion,
  type EmployeeGoalDeliverableVersionsResponse,
} from "@shiba/shared";

/** Follow-up depth and run fan-out bounds keep one read to a fixed number of run-store lookups. */
export const GOAL_DELIVERABLE_LINEAGE_DEPTH = 8;
export const GOAL_DELIVERABLE_MAX_RUNS = 32;

export interface GoalLineageRun {
  goalId: string;
  run: DelegatedRun;
}

function downloadPath(runId: string, index: number): string {
  return `/api/runs/${encodeURIComponent(runId)}/deliverables/${index}`;
}

/**
 * Same acceptance rule as the authenticated download route: a version is only
 * listed when that route would serve it, so no listed row is a dead link.
 */
function downloadable(run: DelegatedRun, index: number): boolean {
  const item = run.deliverables?.[index];
  return run.status === "completed" && Boolean(run.sandboxId) && item !== undefined &&
    run.expectedDeliverables?.[index] === item.path && isSafeDeliverablePath(item.path) &&
    Number.isInteger(item.bytes) && item.bytes >= 1 && item.bytes <= deliverableByteLimit(item.path) &&
    /^[a-f0-9]{64}$/.test(item.sha256);
}

/**
 * Derive per-path version lineage from runs linked to an owned goal and its
 * owned follow-up ancestors. Nothing is stored: the goal link ledger and the
 * run store stay the only sources of truth, so artifactId/version and frozen
 * approval hashes are untouched. Versions are numbered by run creation order.
 */
export function deriveGoalDeliverableVersions(
  goalId: string,
  lineageGoalIds: readonly string[],
  requiredPaths: readonly string[],
  runs: readonly GoalLineageRun[],
): EmployeeGoalDeliverableVersionsResponse {
  const lineageOrder = new Map(lineageGoalIds.map((id, position) => [id, position]));
  const ordered = [...runs].sort((left, right) =>
    left.run.createdAt - right.run.createdAt ||
    (lineageOrder.get(left.goalId) ?? 0) - (lineageOrder.get(right.goalId) ?? 0));
  const byPath = new Map<string, EmployeeGoalDeliverableVersion[]>(requiredPaths.map((path) => [path, []]));
  const seenRuns = new Set<string>();
  for (const { goalId: sourceGoalId, run } of ordered) {
    if (seenRuns.has(run.runId)) continue;
    seenRuns.add(run.runId);
    for (const [index, item] of (run.deliverables ?? []).entries()) {
      if (!downloadable(run, index)) continue;
      const versions = byPath.get(item.path) ?? [];
      byPath.set(item.path, versions);
      versions.push({
        version: versions.length + 1,
        goalId: sourceGoalId,
        runId: run.runId,
        index,
        createdAt: run.createdAt,
        bytes: item.bytes,
        sha256: item.sha256,
        mediaType: item.mediaType,
        reviewStatus: item.review?.status ?? "pending_review",
        ...(item.artifactId ? { artifactId: item.artifactId } : {}),
        ...(item.version !== undefined ? { artifactVersion: item.version } : {}),
        downloadPath: downloadPath(run.runId, index),
      });
    }
  }
  const required = new Set(requiredPaths);
  const extra = [...byPath.keys()].filter((path) => !required.has(path)).sort();
  const deliverables: EmployeeGoalDeliverableHistory[] = [...requiredPaths, ...extra].map((path) => ({
    path,
    textDiffable: isTextDiffableDeliverablePath(path),
    versions: byPath.get(path) ?? [],
  }));
  return { goalId, lineageGoalIds: [...lineageGoalIds], deliverables };
}

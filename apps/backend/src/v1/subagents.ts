import { isSubagentRun, type DelegatedRun } from "@shiba/shared";
import type { V1Context } from "./context.js";
import { pageAfter, pageLimit } from "./paging.js";
import { readAllRuns, readRun, runStatus } from "./runs.js";

/** Resolve only through the caller-visible registry, never an unverified parent id. */
export function rootRun(run: DelegatedRun, runs: DelegatedRun[]): DelegatedRun | null {
  const byId = new Map(runs.map((item) => [item.runId, item]));
  const visited = new Set([run.runId]);
  let current = run;
  while (current.parentRunId !== undefined) {
    if (visited.has(current.parentRunId)) return null;
    const parent = byId.get(current.parentRunId);
    if (!parent) return null;
    visited.add(parent.runId);
    current = parent;
  }
  return current;
}

export function subagentView(run: DelegatedRun, threadId: string) {
  return {
    id: run.runId,
    threadId,
    parentId: run.parentRunId!,
    subagentPath: run.subagentPath!,
    taskPath: run.subagentPath!,
    projectId: run.repoUrl,
    title: run.task.split("\n")[0]?.trim().slice(0, 80) || "Untitled subagent",
    status: runStatus(run),
    archived: run.archivedAt !== undefined,
    // Preserve reported units (tokens and USD); unavailable usage is not free usage.
    usage: run.usage ?? null,
    role: run.role ?? null,
    sandboxMode: run.subagentSandbox ?? null,
    createdAt: new Date(run.createdAt).toISOString(),
    updatedAt: new Date(run.updatedAt).toISOString(),
    lastActivityAt: new Date(run.updatedAt).toISOString(),
  };
}

type Loaded = { run: DelegatedRun; runs: DelegatedRun[] } | { response: Response };

/** The run first, then the whole visible registry, so a store failure always wins over validation. */
export async function loadLineage(ctx: Pick<V1Context, "forward">, id: string, requireSubagent: false): Promise<Loaded>;
export async function loadLineage(ctx: Pick<V1Context, "forward">, id: string, requireSubagent: true): Promise<Loaded | "not-found">;
export async function loadLineage(ctx: Pick<V1Context, "forward">, id: string, requireSubagent: boolean): Promise<Loaded | "not-found"> {
  const run = await readRun(ctx, id);
  if (run instanceof Response) return { response: run };
  if (requireSubagent && !isSubagentRun(run)) return "not-found";
  const runs = await readAllRuns(ctx);
  if (runs instanceof Response) return { response: runs };
  return { run, runs };
}

/** Every subagent below `threadId`, oldest first. */
function descendants(runs: DelegatedRun[], threadId: string): DelegatedRun[] {
  // Walk real lineage, including terminal intermediates; dotted path prefixes
  // alone are not identity and can repeat in independent thread trees.
  const found = new Set([threadId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of runs) {
      if (!isSubagentRun(item) || found.has(item.runId) || !found.has(item.parentRunId!)) continue;
      found.add(item.runId);
      changed = true;
    }
  }
  return runs.filter((item) => item.runId !== threadId && found.has(item.runId))
    .sort((a, b) => a.createdAt - b.createdAt || a.runId.localeCompare(b.runId));
}

export function subagentPage(runs: DelegatedRun[], threadId: string, query: URLSearchParams) {
  const limit = pageLimit(query.get("limit") ?? "50");
  if (limit === null) return "invalid_limit";
  const paged = pageAfter(descendants(runs, threadId), query.get("cursor"), limit, (item) => item.runId);
  if (!paged) return "invalid_cursor";
  return { items: paged.page.map((item) => subagentView(item, threadId)), cursor: paged.nextCursor };
}

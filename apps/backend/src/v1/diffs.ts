import type { DelegatedRun } from "@shiba/shared";
import { pageAfter, pageLimit } from "./paging.js";

type FileState = "added" | "modified" | "deleted" | "renamed" | "copied";

export function parseUnifiedDiff(diff: string) {
  return diff.split(/^(?=diff --git )/m).filter((chunk) => chunk.startsWith("diff --git ")).map((chunk) => {
    const header = chunk.match(/^diff --git a\/(.+?) b\/(.+)$/m);
    const renameFrom = chunk.match(/^(?:rename|copy) from (.+)$/m)?.[1];
    const state: FileState = /^new file mode/m.test(chunk) ? "added" : /^deleted file mode/m.test(chunk) ? "deleted"
      : /^rename from/m.test(chunk) ? "renamed" : /^copy from/m.test(chunk) ? "copied" : "modified";
    const path = (state === "deleted" ? chunk.match(/^--- a\/(.+)$/m)?.[1] : chunk.match(/^\+\+\+ b\/(.+)$/m)?.[1])
      ?? chunk.match(/^(?:rename|copy) to (.+)$/m)?.[1] ?? header?.[2] ?? "";
    let additions = 0;
    let deletions = 0;
    const hunks = chunk.indexOf("\n@@");
    for (const line of hunks === -1 ? [] : chunk.slice(hunks + 1).split("\n")) {
      if (line.startsWith("+")) additions++;
      else if (line.startsWith("-")) deletions++;
    }
    const binary = /^Binary files .* differ$/m.test(chunk);
    return { path, ...(renameFrom ? { previousPath: renameFrom } : {}), state, additions, deletions, patch: chunk,
      ...(binary ? { truncated: true as const, truncatedReason: "binary" as const } : {}) };
  });
}

// Checkpoint refs are only durable as `checkpoint.captured` signals; the id is the ref's seq tail.
export function runCheckpoints(run: DelegatedRun) {
  return (run.signals ?? []).filter((signal) => signal.kind === "checkpoint.captured" && typeof signal.detail === "string")
    .map((signal, index) => ({ id: signal.detail!.split("/").at(-1)!, ref: signal.detail!, threadId: run.runId, runId: run.runId,
      label: index === 0 ? "baseline" as const : "settle" as const, gitCommitSha: null, createdAt: new Date(signal.at).toISOString() }));
}

type DiffMode = "uncommitted" | "base" | "pr";
export const isDiffMode = (mode: string): mode is DiffMode => mode === "uncommitted" || mode === "base" || mode === "pr";

/** The only persisted diff is baseline -> settle, i.e. against the clone base. */
export function threadDiff(threadId: string, run: DelegatedRun, mode: DiffMode) {
  const files = parseUnifiedDiff(run.diff ?? "");
  const exported = run.signals?.some((signal) => signal.kind === "diff.exported") ?? false;
  return { threadId, mode, files,
    stats: { files: files.length, additions: files.reduce((n, f) => n + f.additions, 0), deletions: files.reduce((n, f) => n + f.deletions, 0) },
    source: exported ? "run_inline_tail" as const : "run_inline" as const, effectiveMode: "base" as const, isFallback: mode !== "base",
    ...(run.diff ? {} : { unavailableReason: "no_diff_recorded" as const }) };
}

export const checkpointLimit = (query: URLSearchParams) => pageLimit(query.get("limit") ?? "100");

/** Null when the cursor names no checkpoint of this run. */
export function checkpointPage(run: DelegatedRun, cursor: string | null, limit: number) {
  const paged = pageAfter(runCheckpoints(run).map(({ ref: _ref, ...checkpoint }) => checkpoint), cursor, limit, (checkpoint) => checkpoint.id);
  return paged && { nextCursor: paged.nextCursor, checkpoints: paged.page };
}

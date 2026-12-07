import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import type { DelegatedRun } from "@shiba/shared";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { V1Forward } from "./services.js";
import { failure, isResponse, jsonResponse, readJsonObject, readRun, relay, requestUrl } from "./vcs-http.js";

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

// T44 checkpoint refs are only durable as `checkpoint.captured` signals; the id is the ref's seq tail.
function runCheckpoints(run: DelegatedRun) {
  return (run.signals ?? []).filter((signal) => signal.kind === "checkpoint.captured" && typeof signal.detail === "string")
    .map((signal, index) => ({ id: signal.detail!.split("/").at(-1)!, ref: signal.detail!, threadId: run.runId, runId: run.runId,
      label: index === 0 ? "baseline" as const : "settle" as const, gitCommitSha: null, createdAt: new Date(signal.at).toISOString() }));
}

const isMode = (mode: string): mode is "uncommitted" | "base" | "pr" => mode === "uncommitted" || mode === "base" || mode === "pr";

export const DiffsGroupLive = HttpApiBuilder.group(ShibaApiV1, "diffs", (handlers) =>
  Effect.succeed(handlers
    .handleRaw("getThreadDiff", ({ params, request }) => Effect.gen(function* () {
      const mode = requestUrl(request).searchParams.get("mode") ?? "uncommitted";
      if (!isMode(mode)) return failure(400, "invalid_request");
      const run = yield* readRun(params.threadId);
      if (isResponse(run)) return run;
      const files = parseUnifiedDiff(run.diff ?? "");
      // The only persisted diff is baseline -> settle (T44), i.e. against the clone base.
      const exported = run.signals?.some((signal) => signal.kind === "diff.exported") ?? false;
      return { ok: true as const, diff: { threadId: params.threadId, mode, files,
        stats: { files: files.length, additions: files.reduce((n, f) => n + f.additions, 0), deletions: files.reduce((n, f) => n + f.deletions, 0) },
        source: exported ? "run_inline_tail" as const : "run_inline" as const, effectiveMode: "base" as const, isFallback: mode !== "base",
        ...(run.diff ? {} : { unavailableReason: "no_diff_recorded" as const }) } };
    }))
    .handleRaw("listCheckpoints", ({ params, request }) => Effect.gen(function* () {
      const search = requestUrl(request).searchParams;
      const limitRaw = search.get("limit") ?? "100";
      if (!/^\d+$/.test(limitRaw) || Number(limitRaw) < 1 || Number(limitRaw) > 100) return failure(400, "invalid_limit");
      const run = yield* readRun(params.threadId);
      if (isResponse(run)) return run;
      const all = runCheckpoints(run).map(({ ref: _ref, ...checkpoint }) => checkpoint);
      const cursor = search.get("cursor");
      const offset = cursor === null ? 0 : all.findIndex((checkpoint) => checkpoint.id === cursor) + 1;
      if (cursor !== null && offset === 0) return failure(400, "invalid_cursor");
      const page = all.slice(offset, offset + Number(limitRaw));
      return { ok: true as const, nextCursor: offset + page.length < all.length ? page.at(-1)!.id : null, checkpoints: page };
    }))
    .handleRaw("restoreCheckpoint", ({ params, request }) => Effect.gen(function* () {
      const body = yield* readJsonObject(request);
      if (isResponse(body)) return body;
      const key = request.headers["idempotency-key"] ?? body.clientOperationId;
      if (key !== undefined && (typeof key !== "string" || !key.trim() || key.length > 128)) return failure(400, "invalid_idempotency_key");
      const run = yield* readRun(params.threadId);
      if (isResponse(run)) return run;
      const checkpoint = runCheckpoints(run).find((candidate) => candidate.id === params.checkpointId);
      if (!checkpoint) return failure(404, "checkpoint_not_found");
      const forward = yield* V1Forward;
      // In-place restore is refused by every harness (no conversation rollback); fork mints an approval-gated run from the ref.
      const response = yield* Effect.promise(() => forward("POST", `/api/runs/${encodeURIComponent(params.threadId)}/fork`, {
        checkpoint: checkpoint.ref, ...(key ? { commandId: `v1:restore:${params.threadId}:${checkpoint.id}:${key}` } : {}),
      }));
      if (!response.ok) return relay(response);
      const queued = yield* Effect.promise(() => response.json() as Promise<{ approvalId?: string }>);
      return jsonResponse({ ok: true, result: { threadId: params.threadId, checkpointId: checkpoint.id, status: "waiting",
        approvalId: queued.approvalId } }, 202);
    }))));

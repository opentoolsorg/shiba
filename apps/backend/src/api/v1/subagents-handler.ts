import { Effect } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { isSubagentRun, type DelegatedRun } from "@shiba/shared";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { readAllRuns, readRun, runMessages, runStatus } from "../../v1/runs.js";
import { V1Forward } from "./services.js";

const notFound = (subagentId: string) => ({ _tag: "shiba/SubagentNotFound" as const, subagentId });
const badRequest = (error: "invalid_limit" | "invalid_cursor") => ({ ok: false as const, error });

/** Resolve only through the caller-visible registry, never an unverified parent id. */
function rootRun(run: DelegatedRun, runs: DelegatedRun[]): DelegatedRun | null {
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

function subagent(run: DelegatedRun, threadId: string) {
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
async function load(forward: V1Forward["Service"], id: string, requireSubagent: false): Promise<Loaded>;
async function load(forward: V1Forward["Service"], id: string, requireSubagent: true): Promise<Loaded | "not-found">;
async function load(forward: V1Forward["Service"], id: string, requireSubagent: boolean): Promise<Loaded | "not-found"> {
  const ctx = { forward };
  const run = await readRun(ctx, id);
  if (run instanceof Response) return { response: run };
  if (requireSubagent && !isSubagentRun(run)) return "not-found";
  const runs = await readAllRuns(ctx);
  if (runs instanceof Response) return { response: runs };
  return { run, runs };
}

export const SubagentsGroupLive = HttpApiBuilder.group(ShibaApiV1, "subagents", (handlers) =>
  Effect.succeed(handlers
    .handle("listThreadSubagents", ({ params }) => Effect.gen(function* () {
      const forward = yield* V1Forward;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const searchParams = new URL(request.url, "http://internal").searchParams;
      const id = params.threadId;
      const loaded = yield* Effect.promise(() => load(forward, id, false));
      if ("response" in loaded) return HttpServerResponse.fromWeb(loaded.response);
      const { runs } = loaded;
      const limitRaw = searchParams.get("limit") ?? "50";
      if (!/^\d+$/.test(limitRaw) || Number(limitRaw) < 1 || Number(limitRaw) > 100) return yield* Effect.fail(badRequest("invalid_limit"));
      // Walk real lineage, including terminal intermediates; dotted path prefixes
      // alone are not identity and can repeat in independent thread trees.
      const descendants = new Set([id]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const item of runs) {
          if (!isSubagentRun(item) || descendants.has(item.runId) || !descendants.has(item.parentRunId!)) continue;
          descendants.add(item.runId);
          changed = true;
        }
      }
      const children = runs.filter((item) => item.runId !== id && descendants.has(item.runId))
        .sort((a, b) => a.createdAt - b.createdAt || a.runId.localeCompare(b.runId));
      const cursor = searchParams.get("cursor");
      const offset = cursor === null ? 0 : children.findIndex((item) => item.runId === cursor) + 1;
      if (cursor !== null && offset === 0) return yield* Effect.fail(badRequest("invalid_cursor"));
      const page = children.slice(offset, offset + Number(limitRaw));
      return { items: page.map((item) => subagent(item, id)),
        cursor: offset + page.length < children.length ? page.at(-1)!.runId : null };
    }))
    .handle("getSubagent", ({ params }) => Effect.gen(function* () {
      const forward = yield* V1Forward;
      const loaded = yield* Effect.promise(() => load(forward, params.subagentId, true));
      if (loaded === "not-found") return yield* Effect.fail(notFound(params.subagentId));
      if ("response" in loaded) return HttpServerResponse.fromWeb(loaded.response);
      const root = rootRun(loaded.run, loaded.runs);
      if (!root) return yield* Effect.fail(notFound(params.subagentId));
      return subagent(loaded.run, root.runId);
    }))
    .handle("listSubagentMessages", ({ params }) => Effect.gen(function* () {
      const forward = yield* V1Forward;
      const loaded = yield* Effect.promise(() => load(forward, params.subagentId, true));
      if (loaded === "not-found") return yield* Effect.fail(notFound(params.subagentId));
      if ("response" in loaded) return HttpServerResponse.fromWeb(loaded.response);
      if (!rootRun(loaded.run, loaded.runs)) return yield* Effect.fail(notFound(params.subagentId));
      // The registry stores the approved task and final summary, not a harness transcript.
      return { items: runMessages(loaded.run), cursor: null };
    }))));

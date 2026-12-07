import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import type { DelegatedRun } from "@shiba/shared";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { runActivity, runMessages, runStatus } from "../../v1/runs.js";
import { V1Forward } from "./services.js";

type Body = Record<string, unknown>;
type JsonBody = Parameters<typeof HttpServerResponse.jsonUnsafe>[0];

const json = (body: JsonBody, status = 200, headers?: Record<string, string>) =>
  HttpServerResponse.jsonUnsafe(body, { status, ...(headers ? { headers } : {}) });
const error = (code: string, status: number) => json({ ok: false, error: code }, status);
const notImplemented = (detail: string) => json({ ok: false, error: "not_implemented", detail }, 501);
const threadTitle = (run: DelegatedRun) => run.task.split("\n")[0]?.trim().slice(0, 80) || "Untitled thread";

/** Reads the stored run through the orchestrator; a refusal is passed through untouched. */
const withRun = (id: string, next: (run: DelegatedRun) => Effect.Effect<HttpServerResponse.HttpServerResponse, never, V1Forward>) =>
  Effect.gen(function* () {
    const forward = yield* V1Forward;
    const response = yield* Effect.promise(() => forward("GET", `/api/runs/${encodeURIComponent(id)}`));
    if (response.status === 404) return error("thread_not_found", 404);
    if (!response.ok) return HttpServerResponse.fromWeb(response);
    const { run } = yield* Effect.promise(() => response.json() as Promise<{ run: DelegatedRun }>);
    return yield* next(run);
  });

const readObject = (request: { readonly json: Effect.Effect<unknown, unknown> }) =>
  request.json.pipe(
    Effect.map((parsed) => parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Body : null),
    Effect.orElseSucceed(() => null),
  );

const encodeCursor = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const VERSION_KEYS = ["expectedArchiveVersion", "expectedTitleVersion", "expectedVersion"];
const ALLOWED_PATCH_KEYS = new Set(["archived", "status", "title", "spendLimitMicros", ...VERSION_KEYS, "clientOperationId"]);

function invalidPatch(body: Body): boolean {
  return Object.keys(body).some((key) => !ALLOWED_PATCH_KEYS.has(key)) ||
    (body.archived !== undefined && typeof body.archived !== "boolean") ||
    (body.status !== undefined && body.status !== "archived" && body.status !== "ready") ||
    (body.title !== undefined && body.title !== null && typeof body.title !== "string") ||
    (body.spendLimitMicros !== undefined && body.spendLimitMicros !== null && (!Number.isSafeInteger(body.spendLimitMicros) || Number(body.spendLimitMicros) <= 0)) ||
    VERSION_KEYS.some((key) => body[key] !== undefined && (!Number.isSafeInteger(body[key]) || Number(body[key]) < 0)) ||
    (body.clientOperationId !== undefined && (typeof body.clientOperationId !== "string" || !body.clientOperationId.length || body.clientOperationId.length > 64)) ||
    (body.archived !== undefined && body.status !== undefined && body.archived !== (body.status === "archived"));
}

export const ThreadsGroupLive = HttpApiBuilder.group(ShibaApiV1, "threads", (handlers) =>
  Effect.succeed(handlers
    .handleRaw("messages", ({ params, request }) => withRun(params.threadId, (run) => Effect.sync(() => {
      // This projection contains the stored task and final summary, not an unavailable harness transcript.
      const messages = runMessages(run);
      const query = new URL(request.url, "http://localhost").searchParams;
      const limitRaw = query.get("limit") ?? "500";
      const activityLimit = query.get("activityLimit") ?? "5000";
      if (!/^\d+$/.test(limitRaw) || Number(limitRaw) < 1 || !Number.isSafeInteger(Number(limitRaw)) ||
          !/^\d+$/.test(activityLimit) || !Number.isSafeInteger(Number(activityLimit))) {
        return error("invalid_request", 400);
      }
      let end = messages.length;
      const cursor = query.get("cursor");
      if (cursor !== null) {
        try {
          const parsed = JSON.parse(atob(cursor.replace(/-/g, "+").replace(/_/g, "/"))) as { id?: unknown; createdAt?: unknown };
          end = messages.findIndex((message) => message.id === parsed.id && message.createdAt === parsed.createdAt);
          if (end < 0) throw new Error();
        } catch { return error("invalid_cursor", 400); }
      }
      const page = messages.slice(Math.max(0, end - Math.min(Number(limitRaw), 500)), end);
      const hasMore = page.length < end;
      const first = page[0];
      return json({ ok: true, messages: page, hasMore, activityHasMore: false,
        nextCursor: hasMore && first ? encodeCursor({ id: first.id, createdAt: first.createdAt }) : null });
    })))
    .handleRaw("export", ({ params, request }) => withRun(params.threadId, (run) => Effect.sync(() => {
      const messages = runMessages(run);
      const query = new URL(request.url, "http://localhost").searchParams;
      const level = query.get("level") ?? "messages";
      const format = query.get("format") ?? "markdown";
      const subagents = query.get("subagents") ?? "true";
      if (!["messages", "activity", "full"].includes(level) || !["markdown", "json"].includes(format) || !["true", "false"].includes(subagents)) {
        return error("invalid_export_options", 400);
      }
      if (level === "full") return notImplemented("Full harness transcripts are not persisted.");
      const entries: object[] = messages.map((message) => ({ type: "message", id: message.id, role: message.role,
        author: message.role, content: message.content, createdAt: message.createdAt }));
      if (level === "activity") entries.push(...runActivity(run).map((item) => ({ type: "tool_call", id: item.id,
        createdAt: item.createdAt, toolName: item.toolName, label: item.description, status: item.status })));
      const headers = { "Cache-Control": "no-store", "Content-Disposition": `attachment; filename="transcript.${format === "json" ? "json" : "md"}"` };
      const createdAt = new Date(run.createdAt).toISOString();
      if (format === "json") return json({ schemaVersion: 1, exportedAt: new Date().toISOString(), level,
        includeSubagents: subagents === "true", thread: { id: params.threadId, title: threadTitle(run), createdAt },
        runs: [{ id: params.threadId, status: runStatus(run), createdAt, entries }] }, 200, headers);
      const lines = [`# ${threadTitle(run)}`, "", ...messages.flatMap((message) => [`## ${message.role}`, "", message.content, ""])];
      if (level === "activity") lines.push("## Activity", "", ...runActivity(run).map((item) => `- ${item.createdAt} ${item.description}`));
      return HttpServerResponse.text(lines.join("\n"), { headers, contentType: "text/markdown; charset=utf-8" });
    })))
    // Approval decisions are not arbitrary assistant questions; never bypass their dedicated authorization gate.
    .handleRaw("questions", ({ params }) => withRun(params.threadId, () => Effect.succeed(json({ ok: true, questions: [] }))))
    .handleRaw("answerQuestion", ({ params, request }) => withRun(params.threadId, () => Effect.gen(function* () {
      if (!(yield* readObject(request))) return error("invalid_request", 400);
      return error("question_not_found", 404);
    })))
    .handleRaw("compact", ({ params, request }) => withRun(params.threadId, () => Effect.gen(function* () {
      if (!(yield* readObject(request))) return error("invalid_request", 400);
      return notImplemented("The run registry does not support conversation compaction.");
    })))
    .handleRaw("update", ({ params, request }) => withRun(params.threadId, (run) => Effect.gen(function* () {
      const forward = yield* V1Forward;
      const body = yield* readObject(request);
      if (!body || invalidPatch(body)) return error("invalid_request", 400);
      const archive = body.archived ?? (body.status === undefined ? undefined : body.status === "archived");
      if (body.title !== undefined || body.spendLimitMicros !== undefined || archive === false || VERSION_KEYS.some((key) => body[key] !== undefined)) {
        return notImplemented("Thread metadata, unarchive, and optimistic versions require a thread registry.");
      }
      let updated: DelegatedRun = run;
      if (archive === true) {
        const response = yield* Effect.promise(() => forward("POST", `/api/runs/${encodeURIComponent(params.threadId)}/archive`));
        if (!response.ok) return HttpServerResponse.fromWeb(response);
        updated = (yield* Effect.promise(() => response.json() as Promise<{ run: DelegatedRun }>)).run;
      }
      return json({ ok: true, thread: { id: params.threadId, projectId: updated.repoUrl, title: threadTitle(updated),
        status: updated.archivedAt !== undefined ? "archived" : updated.status === "completed" ? "ready" : updated.status === "pending" ? "queued" : updated.status === "running" ? "running" : "failed",
        archivedAt: updated.archivedAt === undefined ? null : new Date(updated.archivedAt).toISOString(),
        createdAt: new Date(updated.createdAt).toISOString(), updatedAt: new Date(updated.updatedAt).toISOString() } });
    })))));

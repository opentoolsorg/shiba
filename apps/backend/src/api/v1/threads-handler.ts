import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import type { DelegatedRun } from "@shiba/shared";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { exportOptions, jsonTranscript, markdownTranscript, messagePage, threadPatch, threadView } from "../../v1/threads.js";
import { V1Forward } from "./services.js";
import { failure, isResponse, jsonResponse, relay, requestUrl } from "./vcs-http.js";

const notImplemented = (detail: string) => failure(501, "not_implemented", { detail });

/** The stored run of a thread; a refusal of the orchestrator is passed through untouched. */
const readThread = Effect.fn("Threads.read")(function* (id: string) {
  const forward = yield* V1Forward;
  const response = yield* Effect.promise(() => forward("GET", `/api/runs/${encodeURIComponent(id)}`));
  if (response.status === 404) return failure(404, "thread_not_found");
  if (!response.ok) return relay(response);
  return (yield* Effect.promise(() => response.json() as Promise<{ run: DelegatedRun }>)).run;
});

/** The body as an object, or null. Unlike the pull request group, an empty body is not `{}` here. */
const readObject = (request: { readonly json: Effect.Effect<unknown, unknown> }) =>
  request.json.pipe(
    Effect.map((parsed) => parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null),
    Effect.orElseSucceed(() => null),
  );

export const ThreadsGroupLive = HttpApiBuilder.group(ShibaApiV1, "threads", (handlers) =>
  Effect.succeed(handlers
    .handleRaw("messages", Effect.fn("Threads.messages")(function* ({ params, request }) {
      const run = yield* readThread(params.threadId);
      if (isResponse(run)) return run;
      const page = messagePage(run, requestUrl(request).searchParams);
      return typeof page === "string" ? failure(400, page) : jsonResponse({ ok: true, ...page });
    }))
    .handleRaw("export", Effect.fn("Threads.export")(function* ({ params, request }) {
      const run = yield* readThread(params.threadId);
      if (isResponse(run)) return run;
      const options = exportOptions(requestUrl(request).searchParams);
      if (!options) return failure(400, "invalid_export_options");
      if (options.level === "full") return notImplemented("Full harness transcripts are not persisted.");
      const headers = { "Cache-Control": "no-store", "Content-Disposition": `attachment; filename="transcript.${options.format === "json" ? "json" : "md"}"` };
      return options.format === "json"
        ? HttpServerResponse.jsonUnsafe(jsonTranscript(params.threadId, run, options), { headers })
        : HttpServerResponse.text(markdownTranscript(run, options), { headers, contentType: "text/markdown; charset=utf-8" });
    }))
    // Approval decisions are not arbitrary assistant questions; never bypass their dedicated authorization gate.
    .handleRaw("questions", Effect.fn("Threads.questions")(function* ({ params }) {
      const run = yield* readThread(params.threadId);
      return isResponse(run) ? run : jsonResponse({ ok: true, questions: [] });
    }))
    .handleRaw("answerQuestion", Effect.fn("Threads.answerQuestion")(function* ({ params, request }) {
      const run = yield* readThread(params.threadId);
      if (isResponse(run)) return run;
      return (yield* readObject(request)) ? failure(404, "question_not_found") : failure(400, "invalid_request");
    }))
    .handleRaw("compact", Effect.fn("Threads.compact")(function* ({ params, request }) {
      const run = yield* readThread(params.threadId);
      if (isResponse(run)) return run;
      return (yield* readObject(request)) ? notImplemented("The run registry does not support conversation compaction.") : failure(400, "invalid_request");
    }))
    .handleRaw("update", Effect.fn("Threads.update")(function* ({ params, request }) {
      const run = yield* readThread(params.threadId);
      if (isResponse(run)) return run;
      const patch = threadPatch(yield* readObject(request));
      if (patch === null) return failure(400, "invalid_request");
      if (patch === "unsupported") return notImplemented("Thread metadata, unarchive, and optimistic versions require a thread registry.");
      if (patch === "nothing") return jsonResponse({ ok: true, thread: threadView(params.threadId, run) });
      const forward = yield* V1Forward;
      const response = yield* Effect.promise(() => forward("POST", `/api/runs/${encodeURIComponent(params.threadId)}/archive`));
      if (!response.ok) return relay(response);
      const archived = yield* Effect.promise(() => response.json() as Promise<{ run: DelegatedRun }>);
      return jsonResponse({ ok: true, thread: threadView(params.threadId, archived.run) });
    }))));

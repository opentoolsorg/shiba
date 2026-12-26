import { Effect } from "effect";
import { HttpServerRequest } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { runMessages } from "../../v1/runs.js";
import { loadLineage, rootRun, subagentPage, subagentView } from "../../v1/subagents.js";
import { V1Forward } from "./services.js";
import { isResponse, relay, requestUrl } from "./vcs-http.js";

const bad = (error: "invalid_limit" | "invalid_cursor") => Effect.fail({ ok: false as const, error });

/** A subagent and the thread it belongs to. */
const readSubagent = Effect.fn("Subagents.read")(function* (subagentId: string) {
  const forward = yield* V1Forward;
  const notFound = Effect.fail({ _tag: "shiba/SubagentNotFound" as const, subagentId });
  const loaded = yield* Effect.promise(() => loadLineage({ forward }, subagentId, true));
  if (loaded === "not-found") return yield* notFound;
  if ("response" in loaded) return relay(loaded.response);
  const root = rootRun(loaded.run, loaded.runs);
  return root ? { run: loaded.run, root } : yield* notFound;
});

export const SubagentsGroupLive = HttpApiBuilder.group(ShibaApiV1, "subagents", (handlers) =>
  Effect.succeed(handlers
    .handle("listThreadSubagents", Effect.fn("Subagents.list")(function* ({ params }) {
      const forward = yield* V1Forward;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const loaded = yield* Effect.promise(() => loadLineage({ forward }, params.threadId, false));
      if ("response" in loaded) return relay(loaded.response);
      const page = subagentPage(loaded.runs, params.threadId, requestUrl(request).searchParams);
      return typeof page === "string" ? yield* bad(page) : page;
    }))
    .handle("getSubagent", Effect.fn("Subagents.get")(function* ({ params }) {
      const found = yield* readSubagent(params.subagentId);
      return isResponse(found) ? found : subagentView(found.run, found.root.runId);
    }))
    .handle("listSubagentMessages", Effect.fn("Subagents.messages")(function* ({ params }) {
      const found = yield* readSubagent(params.subagentId);
      // The registry stores the approved task and final summary, not a harness transcript.
      return isResponse(found) ? found : { items: runMessages(found.run), cursor: null };
    }))));

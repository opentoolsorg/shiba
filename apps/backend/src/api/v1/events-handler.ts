import { Effect } from "effect";
import { HttpServerRequest } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { eventFilters, eventPage, eventPaging, readEvents, readSpine } from "../../v1/events.js";
import { V1Forward } from "./services.js";
import { relay, requestUrl } from "./vcs-http.js";

export const EventsGroupLive = HttpApiBuilder.group(ShibaApiV1, "events", (handlers) =>
  Effect.succeed(handlers
    .handle("getEventHead", Effect.fn("Events.head")(function* () {
      const forward = yield* V1Forward;
      const spine = yield* Effect.promise(() => readSpine({ forward }, Number.MAX_SAFE_INTEGER));
      return spine instanceof Response ? relay(spine) : { ok: true as const, cursor: String(spine.latestSeq) };
    }))
    .handle("listEvents", Effect.fn("Events.list")(function* () {
      const forward = yield* V1Forward;
      const query = requestUrl(yield* HttpServerRequest.HttpServerRequest).searchParams;
      const paging = eventPaging(query, null);
      if (typeof paging === "string") return yield* Effect.fail({ ok: false as const, error: paging });
      const loaded = yield* Effect.promise(() => readEvents({ forward }, paging.start, eventFilters(query)));
      if (loaded === "expired") return yield* Effect.fail({ ok: false as const, error: "cursor_expired" as const });
      return loaded instanceof Response ? relay(loaded) : { ok: true as const, ...eventPage(loaded, paging.start, paging.limit) };
    }))));

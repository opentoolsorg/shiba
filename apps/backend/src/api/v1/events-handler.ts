import { Effect } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { eventFilters, eventPaging, expired, project, readSpine, type PublicEvent, type Spine } from "../../v1/events.js";
import { V1Forward } from "./services.js";

export const EventsGroupLive = HttpApiBuilder.group(ShibaApiV1, "events", (handlers) =>
  Effect.succeed(handlers
    .handle("getEventHead", () => Effect.gen(function* () {
      const forward = yield* V1Forward;
      return yield* Effect.promise(async () => {
        const spine = await readSpine({ forward }, Number.MAX_SAFE_INTEGER);
        if (spine instanceof Response) return HttpServerResponse.fromWeb(spine);
        return { ok: true as const, cursor: String(spine.latestSeq) };
      });
    }))
    .handle("listEvents", () => Effect.gen(function* () {
      const forward = yield* V1Forward;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const params = new URL(request.url, "http://internal").searchParams;
      const filters = eventFilters(params);
      const paging = eventPaging(params, null);
      if (typeof paging === "string") return yield* Effect.fail({ ok: false as const, error: paging });
      const { limit, start } = paging;
      const loaded = yield* Effect.promise(async (): Promise<"expired" | { response: Response } | { spine: Spine; events: PublicEvent[] }> => {
        const ctx = { forward };
        const spine = await readSpine(ctx, start);
        if (spine instanceof Response) return { response: spine };
        if (expired(spine, start)) return "expired" as const;
        const events = await project(ctx, spine, new Map<string, string>(), filters);
        if (events instanceof Response) return { response: events };
        return { spine, events };
      });
      if (loaded === "expired") return yield* Effect.fail({ ok: false as const, error: "cursor_expired" as const });
      if ("response" in loaded) return HttpServerResponse.fromWeb(loaded.response);
      const page = loaded.events.slice(0, limit);
      const hasMore = loaded.events.length > limit;
      // Nothing past the snapshot head matched, so a caller resumes from there rather than rescanning.
      return { ok: true as const, events: page, hasMore,
        nextCursor: hasMore ? page.at(-1)!.cursor : String(Math.max(start ?? 0, loaded.spine.latestSeq)) };
    }))));

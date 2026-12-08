import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api";
import { OptionalQueryText } from "../schemas/misc-query.js";
import { EventHead, EventsBadRequest, EventsCursorExpired, EventsPage } from "../schemas/events.js";

const listQuery = {
  cursor: OptionalQueryText,
  limit: OptionalQueryText,
  types: OptionalQueryText,
  projectId: OptionalQueryText,
  threadId: OptionalQueryText,
  runId: OptionalQueryText,
};

/** `/events/stream` (SSE) stays on the legacy path: HttpApi has no streaming success that keeps its frames and heartbeats. */
export class EventsGroup extends HttpApiGroup.make("events")
  .add(
    HttpApiEndpoint.get("listEvents", "/events", { query: listQuery, success: EventsPage, error: [EventsBadRequest, EventsCursorExpired] })
      .annotate(OpenApi.Identifier, "listEvents"),
    HttpApiEndpoint.get("getEventHead", "/events/head", { success: EventHead })
      .annotate(OpenApi.Identifier, "getEventHead"),
  ) {}

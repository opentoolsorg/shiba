import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { DiffsGroupLive } from "./diffs-handler.js";
import { PreviewsGroupLive } from "./previews-handler.js";
import { PullsGroupLive } from "./pulls-handler.js";
import { RepositoriesGroupLive } from "./repositories-handler.js";
import { RunsGroupLive } from "./runs-handler.js";
import { SystemGroupLive } from "./system-handler.js";
import { BillingGroupLive } from "./billing-handler.js";
import { SubagentsGroupLive } from "./subagents-handler.js";
import { EventsGroupLive } from "./events-handler.js";
import { ThreadsGroupLive } from "./threads-handler.js";

/** The merged spec is served by the existing /api/v1/openapi.json route, so no `openapiPath` here. */
export const apiV1Layer = HttpApiBuilder.layer(ShibaApiV1).pipe(
  Layer.provide(SystemGroupLive),
  Layer.provide(BillingGroupLive),
  Layer.provide(SubagentsGroupLive),
  Layer.provide(EventsGroupLive),
  Layer.provide(DiffsGroupLive),
  Layer.provide(PullsGroupLive),
  Layer.provide(PreviewsGroupLive),
  Layer.provide(RepositoriesGroupLive),
  Layer.provide(ThreadsGroupLive),
  Layer.provide(RunsGroupLive),
  Layer.provide(HttpServer.layerServices),
);

/** Keep the legacy path semantics: long receipt ids and a leading `;` must reach the handler. */
const routerConfig = { maxParamLength: 4096, useSemicolonDelimiter: false } as const;

export const buildApiV1 = HttpRouter.toHttpEffect(apiV1Layer).pipe(
  Effect.provideService(HttpRouter.RouterConfig, routerConfig),
);

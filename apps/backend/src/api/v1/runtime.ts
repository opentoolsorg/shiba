import { Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { RunsGroupLive } from "./runs-handler.js";
import { SystemGroupLive } from "./system-handler.js";

/** The merged spec is served by the existing /api/v1/openapi.json route, so no `openapiPath` here. */
export const apiV1Layer = HttpApiBuilder.layer(ShibaApiV1).pipe(
  Layer.provide(SystemGroupLive),
  Layer.provide(RunsGroupLive),
  Layer.provide(HttpServer.layerServices),
);

export const buildApiV1 = HttpRouter.toHttpEffect(apiV1Layer);

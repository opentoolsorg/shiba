import { OpenApi } from "effect/http-api";
import { ShibaApiV1 } from "@shiba/shared/api/v1";

/** Spec fragment for the paths Effect owns; merged into openapi.json by scripts/generate-v1-openapi.mjs. */
export const v1EffectOpenApi = OpenApi.fromApi(ShibaApiV1);

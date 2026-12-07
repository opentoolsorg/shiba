import { Effect } from "effect";
import { HttpServerResponse, type HttpServerRequest } from "effect/http";
import type { DelegatedRun } from "@shiba/shared";
import { V1Forward } from "./services.js";

type JsonObject = Record<string, unknown>;

export const jsonResponse = (body: unknown, status = 200) => HttpServerResponse.jsonUnsafe(body, { status });

/** The `{ ok: false, error }` body every legacy /api/v1 group answers with. */
export const failure = (status: number, error: string, extra: JsonObject = {}) => jsonResponse({ ok: false, error, ...extra }, status);

export const relay = (response: Response) => HttpServerResponse.fromWeb(response);

export const isResponse = HttpServerResponse.isHttpServerResponse;

export const requestUrl = (request: HttpServerRequest.HttpServerRequest) => new URL(request.url, "http://localhost");

/** An empty body reads as `{}`; anything but a JSON object is `invalid_request`, as the legacy groups answered. */
export const readJsonObject = (request: HttpServerRequest.HttpServerRequest) =>
  request.text.pipe(
    Effect.orDie,
    Effect.map((text): JsonObject | HttpServerResponse.HttpServerResponse => {
      try {
        const parsed: unknown = text ? JSON.parse(text) : {};
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
        return parsed as JsonObject;
      } catch { return failure(400, "invalid_request"); }
    }),
  );

export const forwardRun = (method: string, path: string, input?: JsonObject) =>
  Effect.gen(function* () {
    const forward = yield* V1Forward;
    return relay(yield* Effect.promise(() => forward(method, path, input)));
  });

/** The thread's run, or the orchestrator's own error response relayed unchanged. */
export const readRun = (threadId: string) =>
  Effect.gen(function* () {
    const forward = yield* V1Forward;
    const response = yield* Effect.promise(() => forward("GET", `/api/runs/${encodeURIComponent(threadId)}`));
    if (!response.ok) return relay(response);
    return (yield* Effect.promise(() => response.json() as Promise<{ run: DelegatedRun }>)).run;
  });

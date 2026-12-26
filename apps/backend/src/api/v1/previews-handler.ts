import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { failure, isResponse, jsonResponse, readRun, requestUrl } from "./vcs-http.js";

const UNSUPPORTED = "Run sandboxes are destroyed when a run settles; live previews need a persistent sandbox.";

/** Port and frame-origin checks run before the run lookup, as the legacy group did. */
const previewRequest = Effect.fn("Previews.check")(function* (threadId: string, url: URL, access: boolean) {
  const port = url.searchParams.get("port");
  if (port !== null && (!/^\d+$/.test(port) || Number(port) < 3000 || Number(port) > 9999)) return failure(400, "invalid_request");
  if (access) {
    try { new URL(url.searchParams.get("frameOrigin") ?? ""); }
    catch { return failure(400, "invalid_request"); }
  }
  const run = yield* readRun(threadId);
  return isResponse(run) ? run : { port };
});

export const PreviewsGroupLive = HttpApiBuilder.group(ShibaApiV1, "previews", (handlers) =>
  Effect.succeed(handlers
    .handleRaw("getPreview", Effect.fn("Previews.get")(function* ({ params, request }) {
      const url = requestUrl(request);
      const checked = yield* previewRequest(params.threadId, url, false);
      if (isResponse(checked)) return checked;
      return { ok: true as const, preview: { name: url.searchParams.get("name") || "default", status: "unsupported" as const, reason: UNSUPPORTED,
        ...(checked.port !== null ? { port: Number(checked.port) } : {}) } };
    }))
    .handleRaw("startPreview", Effect.fn("Previews.start")(function* ({ params, request }) {
      const checked = yield* previewRequest(params.threadId, requestUrl(request), false);
      if (isResponse(checked)) return checked;
      return jsonResponse({ ok: false, error: "not_implemented", code: "not_implemented", detail: UNSUPPORTED }, 501);
    }))
    .handleRaw("getPreviewAccess", Effect.fn("Previews.access")(function* ({ params, request }) {
      const url = requestUrl(request);
      const checked = yield* previewRequest(params.threadId, url, true);
      if (isResponse(checked)) return checked;
      return { ok: true as const, preview: { name: url.searchParams.get("name") || "default", status: "unsupported" as const, reason: UNSUPPORTED,
        ...(checked.port !== null ? { port: Number(checked.port) } : {}), gateway: null } };
    }))));

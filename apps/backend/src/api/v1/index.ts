import { buildApiV1 } from "./runtime.js";
import { invalidEncodingError, ownedV1Path } from "./owned-paths.js";
import { requestContext, type V1RequestServices } from "./services.js";
import { makeEffectHandler } from "./worker.js";

/** The legacy pull-request matcher also accepted `/retry` after these actions and treated it as the action itself. */
const RETRY_ALIAS = /^(\/api\/v1\/threads\/[^/]+\/pr\/(?:ready|status|comments|merge|review-loop))\/retry$/;

function withoutRetrySuffix(request: Request): Request {
  const url = new URL(request.url);
  if (!RETRY_ALIAS.test(url.pathname)) return request;
  url.pathname = url.pathname.replace(RETRY_ALIAS, "$1");
  return new Request(url, request);
}

const handle = makeEffectHandler<V1RequestServices>(
  { build: buildApiV1 as never },
  requestContext,
  (services) => services.execution,
);

/**
 * Serves the /api/v1 paths the Effect contract declares. Call after
 * `handleV1` has authenticated, scope-checked and rate-limited the request.
 * Returns null when the path is not Effect's.
 */
export async function handleApiV1(original: Request, services: V1RequestServices): Promise<Response | null> {
  const request = withoutRetrySuffix(original);
  const owned = ownedV1Path(new URL(request.url).pathname);
  if (!owned) return null;
  if (!owned.methods.has(request.method)) {
    if (owned.legacyMethods.has(request.method)) return null;
    return Response.json({ ok: false, error: "method_not_allowed" }, {
      status: 405,
      headers: { Allow: owned.allow },
    });
  }
  // The router rejects malformed percent-encoding itself; keep each group's documented 400 body.
  const pathname = new URL(request.url).pathname;
  try { decodeURIComponent(pathname); }
  catch { return Response.json({ ok: false, error: invalidEncodingError(pathname) }, { status: 400 }); }
  return handle(request, services);
}

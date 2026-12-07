import { invalidPathError } from "./invalid-path.js";
import { buildApiV1 } from "./runtime.js";
import { ownedV1Path } from "./owned-paths.js";
import { requestContext, type V1RequestServices } from "./services.js";
import { makeEffectHandler } from "./worker.js";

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
export async function handleApiV1(request: Request, services: V1RequestServices): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  const owned = ownedV1Path(pathname);
  if (!owned) return null;
  if (!owned.methods.has(request.method)) return Response.json({ ok: false, error: "method_not_allowed" }, { status: 405 });
  // The router rejects malformed percent-encoding itself; keep each route's documented 400 body.
  try { decodeURIComponent(pathname); }
  catch { return Response.json({ ok: false, error: invalidPathError(pathname) }, { status: 400 }); }
  return handle(request, services);
}

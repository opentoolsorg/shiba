import type { Env } from "../../env.js";
import type { V1Principal } from "../../v1-auth.js";
import { buildApiV1 } from "./runtime.js";
import { ownedV1Path } from "./owned-paths.js";
import { requestContext, type V1RequestServices } from "./services.js";
import { makeEffectHandler } from "./worker.js";

const handle = makeEffectHandler<V1RequestServices>(
  { build: buildApiV1 as never },
  requestContext,
  (services) => services.execution,
);

const THREAD_RUN_PATH = /^\/api\/v1\/threads\/[^/]+\/(?:runs|run-state|active-run|stop|retry)(?:\/|$)/;
const malformedPathError = (pathname: string) => THREAD_RUN_PATH.test(pathname) ? "invalid_thread" : "invalid_operation";

/**
 * Serves the /api/v1 paths the Effect contract declares. Call after
 * `handleV1` has authenticated, scope-checked and rate-limited the request.
 * Returns null when the path is not Effect's.
 */
export async function handleApiV1(
  request: Request,
  env: Env,
  principal: V1Principal,
  execution: ExecutionContext | undefined,
  forward: V1RequestServices["forward"],
): Promise<Response | null> {
  const owned = ownedV1Path(new URL(request.url).pathname);
  if (!owned) return null;
  if (!owned.methods.has(request.method)) return owned.legacyMethods.has(request.method) ? null : Response.json({ ok: false, error: "method_not_allowed" }, { status: 405 });
  // The router rejects malformed percent-encoding itself; keep the documented 400 body.
  try { decodeURIComponent(new URL(request.url).pathname); }
  catch { return Response.json({ ok: false, error: malformedPathError(new URL(request.url).pathname) }, { status: 400 }); }
  return handle(request, { env, principal, forward, ...(execution ? { execution } : {}) });
}

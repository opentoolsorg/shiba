import { Context } from "effect";
import type { Env } from "../../env.js";
import type { V1Principal } from "../../v1-auth.js";

/** Worker bindings, provided per request (never read from `cloudflare:workers`). */
export class WorkerEnv extends Context.Service<WorkerEnv, Env>()("shiba/api/v1/WorkerEnv") {}

export class ExecutionCtx extends Context.Service<ExecutionCtx, ExecutionContext | undefined>()("shiba/api/v1/ExecutionCtx") {}

/** The principal `handleV1` already authenticated, scope-checked and rate-limited. */
export class CurrentPrincipal extends Context.Service<CurrentPrincipal, V1Principal>()("shiba/api/v1/CurrentPrincipal") {}

/** Signed internal call into the WorkOrchestrator DO, built by `handleV1` for the request. */
export class V1Forward extends Context.Service<V1Forward, (method: string, path: string, input?: Record<string, unknown>) => Promise<Response>>()("shiba/api/v1/V1Forward") {}

export interface V1RequestServices {
  env: Env;
  execution?: ExecutionContext | undefined;
  principal: V1Principal;
  forward: (method: string, path: string, input?: Record<string, unknown>) => Promise<Response>;
}

export function requestContext(services: V1RequestServices): Context.Context<WorkerEnv | ExecutionCtx | CurrentPrincipal | V1Forward> {
  return Context.empty().pipe(
    Context.add(WorkerEnv, services.env),
    Context.add(ExecutionCtx, services.execution),
    Context.add(CurrentPrincipal, services.principal),
    Context.add(V1Forward, services.forward),
  );
}

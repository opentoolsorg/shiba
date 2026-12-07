import { Context, Effect, Exit, Layer, Scheduler, Scope } from "effect";
import { HttpEffect, type HttpServerResponse } from "effect/http";

type AppEffect = Effect.Effect<HttpServerResponse.HttpServerResponse, unknown, any>;
type Handler = (request: Request, context: Context.Context<never>) => Promise<Response>;

export interface EffectHandlerInit {
  /** Builds the request handler once; it may require the per-request services. */
  readonly build: Effect.Effect<AppEffect, unknown, Scope.Scope>;
}

const syncScheduler = new Scheduler.MixedScheduler("sync");
const SyncScheduler = Layer.succeed(Scheduler.Scheduler)(syncScheduler);

/**
 * Builds the Effect app once per isolate and serves every request from it.
 * A failed build is not cached: the next request builds again. `waitUntil`
 * keeps the first build alive past the request that triggered it.
 */
export function makeEffectHandler<Services>(
  init: EffectHandlerInit,
  toContext: (services: Services) => Context.Context<never>,
  executionOf?: (services: Services) => ExecutionContext | undefined,
): (request: Request, services: Services) => Promise<Response> {
  let built: Promise<Handler> | undefined;
  const build = (): Promise<Handler> => {
    const scope = Scope.makeUnsafe();
    const promise = Effect.runPromise(
      init.build.pipe(
        Effect.provideService(Scope.Scope, scope),
        Effect.provide(SyncScheduler),
        Effect.map((app) => HttpEffect.toWebHandlerWith(Context.empty())(app as never) as unknown as Handler),
      ),
    );
    promise.catch(() => {
      if (built === promise) built = undefined;
      void Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => undefined);
    });
    return promise;
  };
  return async (request, services) => {
    const first = built === undefined;
    built ??= build();
    if (first) executionOf?.(services)?.waitUntil(built.then(() => undefined, () => undefined));
    const handler = await built;
    return handler(request, toContext(services).pipe(Context.add(Scheduler.Scheduler, syncScheduler)) as never);
  };
}

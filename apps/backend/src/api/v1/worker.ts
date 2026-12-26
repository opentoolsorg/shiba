import { Cause, Context, Effect, Exit, Layer, Option, Result, Scheduler, Scope } from "effect";
import { HttpEffect, HttpServerResponse } from "effect/http";
import { log } from "../../obs/log.js";

type AppEffect = Effect.Effect<HttpServerResponse.HttpServerResponse, unknown, any>;
type Handler = (request: Request, context: Context.Context<never>) => Promise<Response>;

export interface EffectHandlerInit {
  /** Builds the request handler once; it may require the per-request services. */
  readonly build: Effect.Effect<AppEffect, unknown, Scope.Scope>;
}

const syncScheduler = new Scheduler.MixedScheduler("sync");
const SyncScheduler = Layer.succeed(Scheduler.Scheduler)(syncScheduler);

interface CaughtDefect { readonly defect: unknown; readonly operation: string | undefined }

/** Where a request's defect waits until the handler returns. */
class DefectSlot extends Context.Service<DefectSlot, { caught?: CaughtDefect }>()("shiba/api/v1/DefectSlot") {}

/**
 * Effect answers a defect with an empty 500 of its own. Hand the defect back
 * instead, so the Worker reports it and answers as it does for any other route.
 */
const surfaceDefects = (app: AppEffect): AppEffect =>
  Effect.catchCause(app, Effect.fnUntraced(function* (cause) {
    const defect = Cause.findDefect(cause);
    if (Result.isFailure(defect)) return yield* Effect.failCause(cause);
    (yield* DefectSlot).caught = { defect: defect.success, operation: failedOperation(cause) };
    return HttpServerResponse.empty({ status: 500 });
  }));

/** The `Effect.fn` names around a failure, outermost first: `Runs.list > Runs.read`. */
function failedOperation(cause: Cause.Cause<unknown>): string | undefined {
  const names: string[] = [];
  let frame = Option.getOrUndefined(Context.getOption(Cause.annotations(cause), Cause.StackTrace));
  for (; frame; frame = frame.parent) {
    if (/^[A-Z]\w*\.\w+$/.test(frame.name)) names.unshift(frame.name);
  }
  return names.join(" > ") || undefined;
}

/**
 * Builds the Effect app once per isolate and serves every request from it.
 * A failed build is not cached: the next request builds again. `waitUntil`
 * keeps the first build alive past the request that triggered it. A defect
 * while serving a request rejects with the original error.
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
        Effect.map((app) => HttpEffect.toWebHandlerWith(Context.empty())(surfaceDefects(app) as never) as unknown as Handler),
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
    const slot: { caught?: CaughtDefect } = {};
    const context = toContext(services).pipe(Context.add(Scheduler.Scheduler, syncScheduler), Context.add(DefectSlot, slot));
    const response = await handler(request, context as never);
    if (slot.caught) {
      log.error("api_v1.unexpected_failure", { operation: slot.caught.operation });
      throw slot.caught.defect;
    }
    return response;
  };
}

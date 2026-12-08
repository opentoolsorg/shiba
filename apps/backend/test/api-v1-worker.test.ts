import { Deferred, Effect, Layer } from "effect";
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/http";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { CurrentPrincipal, requestContext, WorkerEnv, type V1RequestServices } from "../src/api/v1/services.js";
import { makeEffectHandler } from "../src/api/v1/worker.js";
import type { V1Principal } from "../src/v1-auth.js";

const services = (id: string): V1RequestServices => ({
  env: { CODING_MODEL: id } as unknown as Env,
  principal: { principal: id, orgId: `org-${id}`, scopes: ["api:read"] } as V1Principal,
  forward: async () => new Response(null),
});

function harness(options: { failBuilds?: number; gate?: Deferred.Deferred<void> } = {}) {
  let builds = 0;
  let failures = options.failBuilds ?? 0;
  const routes = HttpRouter.add("GET", "/who", Effect.gen(function* () {
    const principal = yield* CurrentPrincipal;
    const env = yield* WorkerEnv;
    if (options.gate) yield* Deferred.await(options.gate);
    return HttpServerResponse.jsonUnsafe({ principal: principal.principal, model: env.CODING_MODEL });
  }));
  const layer = routes.pipe(
    Layer.provide(Layer.effectDiscard(Effect.suspend(() => {
      builds += 1;
      if (failures > 0) { failures -= 1; return Effect.die("build failed"); }
      return Effect.void;
    }))),
    Layer.provide(HttpServer.layerServices),
  );
  const handler = makeEffectHandler<V1RequestServices>({ build: HttpRouter.toHttpEffect(layer) as never }, requestContext);
  return { handler, builds: () => builds };
}
const get = () => new Request("https://worker.test/who");

describe("makeEffectHandler", () => {
  it("builds once across requests", async () => {
    const h = harness();
    for (const id of ["a", "b", "c"]) expect(await (await h.handler(get(), services(id))).json()).toEqual({ principal: id, model: id });
    expect(h.builds()).toBe(1);
  });

  it("retries a failed build on the next request", async () => {
    const h = harness({ failBuilds: 1 });
    await expect(h.handler(get(), services("a"))).rejects.toBeDefined();
    expect(await (await h.handler(get(), services("a"))).json()).toEqual({ principal: "a", model: "a" });
    expect(h.builds()).toBe(2);
  });

  it("keeps overlapping requests on their own principal and env", async () => {
    const gate = Effect.runSync(Deferred.make<void>());
    const h = harness({ gate });
    const first = h.handler(get(), services("first"));
    const second = h.handler(get(), services("second"));
    await Effect.runPromise(Deferred.succeed(gate, undefined));
    expect(await (await first).json()).toEqual({ principal: "first", model: "first" });
    expect(await (await second).json()).toEqual({ principal: "second", model: "second" });
    expect(h.builds()).toBe(1);
  });
});

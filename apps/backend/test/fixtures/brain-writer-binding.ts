import { BrainWriter } from "../../src/brain/brain-writer.js";
import type { Env } from "../../src/env.js";

/**
 * A `BRAIN_WRITER` namespace that routes each workspace's requests into one `BrainWriter`
 * object, the way Cloudflare does: one object per name, kept between requests.
 */
export function brainWriterBinding(
  env: Env,
  make: (ctx: never, env: Env) => BrainWriter = (ctx, objectEnv) => new BrainWriter(ctx, objectEnv),
) {
  const objects = new Map<string, BrainWriter>();
  /** The workspace of each request, in the order the requests reached their object. */
  const calls: string[] = [];
  const binding = {
    idFromName: (name: string) => name,
    get: (id: string) => ({
      fetch: (input: string, init?: RequestInit) => {
        calls.push(id);
        const writer = objects.get(id) ?? make({ id: { name: id } } as never, env);
        objects.set(id, writer);
        return writer.fetch(new Request(input, init));
      },
    }),
  };
  (env as { BRAIN_WRITER?: unknown }).BRAIN_WRITER = binding;
  return { objects, calls };
}

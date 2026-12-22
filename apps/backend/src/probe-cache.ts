import type { Env } from "./env.js";

const PROBE_TTL_MS = 60_000;

/**
 * Runs a provider probe at most once a minute while it succeeds, so opening
 * the dashboard does not wait for the same network check again. A failure is
 * never kept: the next read must show a repaired connection. The Env object
 * is the key, and a changed secret starts the Worker with a new one.
 */
export function cacheHealthyProbe<T>(probe: (env: Env) => Promise<T>, isHealthy: (result: T) => boolean): (env: Env) => Promise<T> {
  const healthy = new WeakMap<Env, { result: T; until: number }>();
  return async (env) => {
    const cached = healthy.get(env);
    if (cached && cached.until > Date.now()) return cached.result;
    const result = await probe(env);
    if (isHealthy(result)) healthy.set(env, { result, until: Date.now() + PROBE_TTL_MS });
    else healthy.delete(env);
    return result;
  };
}

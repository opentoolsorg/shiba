type WhoamiBootstrap = { createdAt?: unknown; promise?: unknown };
const holder = globalThis as { __shibaWhoamiBootstrap?: WhoamiBootstrap };

/** The session check that browser/session-bootstrap.ts started before this code loaded. */
export function peekWhoamiBootstrap(): Promise<Response> | null {
  const bootstrap = holder.__shibaWhoamiBootstrap;
  if (
    !bootstrap ||
    typeof bootstrap.createdAt !== "number" ||
    Date.now() - bootstrap.createdAt > 30_000 ||
    !(bootstrap.promise instanceof Promise)
  )
    return null;
  return bootstrap.promise as Promise<Response>;
}

/** The same check, for one use: a later session check must ask the server again. */
export function takeWhoamiBootstrap(): Promise<Response> | null {
  const promise = peekWhoamiBootstrap();
  delete holder.__shibaWhoamiBootstrap;
  return promise;
}

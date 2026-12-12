(() => {
  const promise = fetch('/api/whoami', {
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'manual',
    signal: AbortSignal.timeout(12_000),
  });
  promise.catch(() => {});
  (globalThis as { __shibaWhoamiBootstrap?: unknown }).__shibaWhoamiBootstrap = {
    createdAt: Date.now(),
    promise,
  };
})();

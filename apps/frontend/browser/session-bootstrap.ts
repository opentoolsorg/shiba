(() => {
  const createdAt = Date.now();
  const read = (path: string, headers?: Record<string, string>) => {
    const promise = fetch(path, {
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'manual',
      signal: AbortSignal.timeout(12_000),
      ...(headers ? { headers } : {}),
    });
    promise.catch(() => {});
    return promise;
  };
  const page = globalThis as { __shibaWhoamiBootstrap?: unknown; __shibaEarlyReads?: unknown };
  page.__shibaWhoamiBootstrap = { createdAt, promise: read('/api/whoami') };

  // The reads that the dashboard needs next, for the account that this browser used last.
  // src/early-reads.ts uses an answer only after the check above names the same account.
  // Without that account, as after a sign-out, nothing more is sent.
  try {
    const account = localStorage.getItem('shiba:signed-in-account');
    // A fragment is an invitation or a connect link. The other pages are not the dashboard.
    if (!account || location.hash || /^\/(?:auth|quick-panel|slack-canvas)(?:\/|$)/.test(location.pathname)) return;
    const reads: Record<string, Promise<Response>> = { '/api/workspaces': read('/api/workspaces') };
    page.__shibaEarlyReads = { createdAt, account, reads };
    // A link can name another workspace than the last one.
    if (/[?&](?:workspace|room|project|employee)=/.test(location.search)) return;
    const team = localStorage.getItem(`shiba:team-workspace:${encodeURIComponent(account)}`);
    if (team && /^ws_[a-f0-9]{24}$/.test(team)) {
      for (const path of ['/api/custom-agents', `/api/workspaces/${team}/work`])
        reads[`${path}@${team}`] = read(path, { 'X-Shiba-Workspace': team });
    } else if (localStorage.getItem(`shiba:personal-workspace:${encodeURIComponent(account)}`) === '1') {
      const paths = ['/api/custom-agents', '/api/sessions'];
      // The runs decide whether the setup guide opens, so a thread needs them before its other reads.
      if (/^\/(?:app|threads)?\/?$/.test(location.pathname) && !/[?&](?:tab|view)=/.test(location.search)) paths.push('/api/runs?view=summary');
      for (const path of paths) reads[path] = read(path);
    }
  } catch {
    /* Storage is optional. The dashboard then sends these reads itself. */
  }
})();

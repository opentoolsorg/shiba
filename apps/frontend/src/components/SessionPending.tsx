import { useEffect, useState, type JSX } from "react";

/** Shared first paint for the router and identity gate; no private data or fake progress. */
export function SessionPending({ onRetry, message = "Checking your session…", slowMessage = "Your session check is taking longer than usual…" }: { onRetry?: () => void; message?: string; slowMessage?: string } = {}): JSX.Element {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 1000);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="shiba-app-shell flex h-dvh overflow-hidden bg-(--bg) font-sans text-(--fg)" role="region" aria-busy="true" aria-label="Loading workspace">
      <aside aria-hidden="true" className="shiba-app-rail hidden w-12 shrink-0 flex-col items-center gap-3 px-1 py-3 lg:flex">
        {[0, 1, 2, 3, 4].map((item) => <div key={item} className="size-8 rounded-md bg-(--secondary)" />)}
      </aside>
      <aside aria-hidden="true" className="shiba-destination-panel hidden shrink-0 flex-col gap-3 p-3 lg:flex">
        <div className="h-6 w-40 rounded-md bg-(--secondary)" />
        {[0, 1, 2, 3].map((item) => <div key={item} className="h-8 w-full rounded-md bg-(--secondary)" />)}
      </aside>
      <main data-frame="panel" className="shiba-shell-main flex min-w-0 flex-1 flex-col bg-(--card)">
        <div aria-hidden="true" className="flex min-h-12 shrink-0 items-center border-b border-(--border-1) px-4">
          <div className="h-5 w-48 max-w-full rounded-md bg-(--secondary)" />
        </div>
        <div className="flex min-h-0 flex-1 flex-col p-5 sm:p-8">
          <p role="status" className="text-sm text-(--muted-foreground-2)">{slow ? slowMessage : message}</p>
          {slow && onRetry ? <button type="button" onClick={onRetry} className="mt-3 min-h-11 w-fit rounded border border-(--border-1) px-4 text-sm focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)">Retry session check</button> : null}
          <div aria-hidden="true" className="mt-8 flex min-h-0 flex-1 flex-col gap-3">
            {[0, 1, 2, 3].map((item) => <div key={item} className="h-12 w-full max-w-3xl rounded-lg bg-(--secondary)" />)}
          </div>
        </div>
      </main>
    </div>
  );
}

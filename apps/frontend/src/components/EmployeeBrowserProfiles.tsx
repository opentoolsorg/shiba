import { useEffect, useState, type JSX } from "react";

const FIELD = "min-h-11 w-full border border-[var(--border-1)] bg-[var(--panel)] px-3 text-sm text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]";
const BUTTON = "inline-flex min-h-11 items-center justify-center gap-2 border border-[var(--border-1)] bg-[var(--card)] px-3 text-xs font-medium text-[var(--fg)] disabled:opacity-50";

type Profile = { origin: string; revision: number; updatedAt: number };

async function read(response: Response) {
  const body = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(body.error ?? "Browser profile request failed.");
  return body;
}

export function EmployeeBrowserProfiles({ employeeId }: { employeeId: string }): JSX.Element {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [origin, setOrigin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async (signal?: AbortSignal) => {
    if (!employeeId) return;
    const body = await read(await fetch(`/api/custom-agents/${encodeURIComponent(employeeId)}/browser-profiles`, { credentials: "same-origin", cache: "no-store", signal })) as { profiles?: Profile[] };
    setProfiles(Array.isArray(body.profiles) ? body.profiles : []);
  };

  useEffect(() => {
    const controller = new AbortController();
    setError(null); setNotice(null);
    void load(controller.signal).catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => controller.abort();
  }, [employeeId]);

  const mutate = async (method: "POST" | "DELETE", targetOrigin?: string) => {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const path = `/api/custom-agents/${encodeURIComponent(employeeId)}/browser-profiles${targetOrigin && method === "DELETE" ? `?origin=${encodeURIComponent(targetOrigin)}` : ""}`;
      await read(await fetch(path, {
        method, credentials: "same-origin", cache: "no-store",
        ...(method === "POST" ? { headers: { "content-type": "application/json" }, body: JSON.stringify({ origin: targetOrigin }) } : {}),
      }));
      if (method === "POST") setOrigin("");
      setNotice(method === "POST" ? "Exact-origin employee browser profile bootstrapped." : targetOrigin ? "Browser profile origin revoked." : "All employee browser profiles revoked.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setBusy(false); }
  };

  return <section aria-label="Employee browser profiles" className="border border-[var(--border-1)] bg-[var(--panel)] p-3 space-y-3">
    <div>
      <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--fg)]">Browser profiles</h4>
      <p className="mt-1 text-xs text-[var(--muted-foreground-2)]">Encrypted exact-origin cookie state for this employee. Bootstrapping creates the bound profile; cookies are captured only after browser actions and never appear here.</p>
    </div>
    {error ? <p role="alert" className="text-xs text-[var(--destructive-fg)]">{error}</p> : null}
    {notice ? <p role="status" className="text-xs text-[var(--success)]">{notice}</p> : null}
    <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); void mutate("POST", origin.trim()); }}>
      <label className="min-w-0 flex-1 text-xs text-[var(--muted-foreground-2)]">Exact HTTPS origin
        <input className={FIELD} type="url" value={origin} onChange={(event) => setOrigin(event.target.value)} placeholder="https://portal.example.com" required />
      </label>
      <button type="submit" className={`${BUTTON} self-end`} disabled={busy || !origin.trim()}>Bootstrap profile</button>
    </form>
    {profiles.length ? <ul className="divide-y divide-[var(--border-1)] border border-[var(--border-1)] bg-[var(--card)]">
      {profiles.map((profile) => <li key={profile.origin} className="flex flex-wrap items-center justify-between gap-2 p-2 text-xs">
        <span className="min-w-0 break-all text-[var(--fg)]"><code>{profile.origin}</code><span className="ml-2 text-[var(--muted-foreground-2)]">revision {profile.revision}</span></span>
        <button type="button" className={BUTTON} disabled={busy} onClick={() => void mutate("DELETE", profile.origin)}>Revoke</button>
      </li>)}
    </ul> : <p className="text-xs text-[var(--muted-foreground-2)]">No employee browser profile state is stored.</p>}
    {profiles.length ? <button type="button" className={`${BUTTON} text-[var(--destructive-fg)]`} disabled={busy} onClick={() => void mutate("DELETE")}>Revoke all origins</button> : null}
  </section>;
}

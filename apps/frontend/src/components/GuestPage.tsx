import type { GuestLinkContent } from "@shiba/shared";
import { type JSX, lazy, Suspense, useEffect, useState } from "react";
import { formatBytes, saveBlob } from "../ui-helpers";
import { primaryButtonClass } from "./ui/button-classes";

const NoteReader = lazy(() => import("./knowledge/NoteReader").then((module) => ({ default: module.NoteReader })));

const time = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

/** An error with a text for the guest. */
class GuestLinkError extends Error {}

/** The route needs only the token. The cookies are for Cloudflare Access, which can protect the whole site. */
async function guestRequest(action: "open" | "file", token: string): Promise<Response> {
  const response = await fetch(`/api/guest/${action}`, {
    method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (response.ok) return response;
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  throw new GuestLinkError(typeof body?.error === "string" ? body.error : `The link could not be opened (${response.status}). Try again.`);
}

const messageOf = (caught: unknown) => (caught instanceof GuestLinkError ? caught.message : "The link could not be opened. Check your connection and try again.");

const tokenInAddress = () => (typeof window === "undefined" ? "" : window.location.hash.slice(1));

/** One file or note, for a person without an account. The token stays in the fragment, so a reload works and no server log has it. */
export function GuestPage(): JSX.Element {
  const [token, setToken] = useState(tokenInAddress);
  useEffect(() => {
    // A new link in the same tab changes only the fragment, so the browser does not load the page again.
    const changed = () => setToken(tokenInAddress());
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  return <GuestLink key={token} token={token} />;
}

function GuestLink({ token }: { token: string }): JSX.Element {
  const [page, setPage] = useState<GuestLinkContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let alive = true;
    void guestRequest("open", token)
      .then((response) => response.json() as Promise<GuestLinkContent>)
      .then((opened) => { if (alive) setPage(opened); })
      .catch((caught: unknown) => { if (alive) setError(messageOf(caught)); });
    return () => { alive = false; };
  }, [token]);

  const download = async (name: string) => {
    setDownloading(true);
    setError(null);
    try {
      saveBlob(await (await guestRequest("file", token)).blob(), name);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <main className="min-h-dvh bg-(--bg) px-4 py-10 text-(--fg)">
      <article className="mx-auto w-full max-w-2xl rounded-(--radius-card) border border-(--border-1) bg-(--card) p-5 sm:p-8">
        {!page && !error ? <p role="status" className="text-sm">Opening the link…</p> : null}
        {page ? (
          <>
            <h1 className="text-xl font-semibold text-balance wrap-anywhere">{page.name}</h1>
            <p className="mt-1 text-[13px] text-(--muted-foreground-1) wrap-anywhere">
              {page.invitedBy} from {page.workspaceName} shared this with you. The link works until {time.format(page.expiresAt)}.
            </p>
            {page.kind === "note" ? (
              <div className="mt-6 wrap-anywhere">
                {page.markdown.trim() ? (
                  <Suspense fallback={<p role="status" className="text-sm">Opening the note…</p>}><NoteReader markdown={page.markdown} /></Suspense>
                ) : <p className="text-sm">This note is empty.</p>}
              </div>
            ) : (
              <button type="button" className={`${primaryButtonClass} mt-6`} disabled={downloading} onClick={() => void download(page.name)}>
                {downloading ? "Downloading…" : `Download (${formatBytes(page.size)})`}
              </button>
            )}
          </>
        ) : null}
        {error ? <p role="alert" className="mt-3 text-sm text-(--destructive)">{error}</p> : null}
      </article>
    </main>
  );
}

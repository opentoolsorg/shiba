import {
  HOSTED_PAGE_ENTRY,
  HOSTED_PAGE_LIMITS,
  type HostedPageDetail,
  type HostedPageSummary,
  type HostedPageVersion,
} from "@shiba/shared";
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { LoadErrorState } from "../LoadErrorState";
import { confirmAction } from "../ui/ConfirmDialog";
import { takeLibraryTarget } from "./library-open-intent";

const inputClass =
  "h-9 min-h-9 min-w-0 flex-1 rounded-md border border-(--border-1) bg-(--card) px-3 text-sm text-(--fg) outline-hidden transition-shadow focus-visible:border-(--border-3) focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_oklch,var(--ring)_20%,transparent)]";
const buttonClass =
  "h-9 min-h-9 shrink-0 rounded-full border border-(--border-1) bg-(--panel) px-3 text-sm text-(--fg) transition-colors hover:bg-(--card-hover) disabled:opacity-50";

/** Extensions whose bytes travel as text; everything else is sent as base64. */
const TEXT_EXTENSIONS = new Set(["html", "htm", "css", "js", "mjs", "json", "txt", "csv", "md", "svg"]);

export interface PageUploadFile {
  path: string;
  content: string;
  encoding: "utf8" | "base64";
}

/** Path of a picked file inside the page: a folder pick drops its top folder name. */
export function pageUploadPath(file: Pick<File, "name" | "webkitRelativePath">): string {
  const relative = file.webkitRelativePath?.trim();
  if (!relative) return file.name;
  const parts = relative.split("/");
  return parts.length > 1 ? parts.slice(1).join("/") : relative;
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

/** Reads picked files into the upload shape the Pages API takes. */
export async function readPageUpload(files: readonly File[]): Promise<PageUploadFile[]> {
  return Promise.all(
    files.map(async (file) => {
      const path = pageUploadPath(file);
      const extension = path.split(".").pop()?.toLowerCase() ?? "";
      if (TEXT_EXTENSIONS.has(extension)) return { path, content: await file.text(), encoding: "utf8" as const };
      return { path, content: base64(new Uint8Array(await file.arrayBuffer())), encoding: "base64" as const };
    }),
  );
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(at: number): string {
  return new Date(at).toLocaleString();
}

async function readJson<T>(response: Response, fallback: string): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? fallback);
  return body;
}

type ListState =
  | { kind: "loading" }
  | { kind: "disabled" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; pages: HostedPageSummary[]; canApprove: boolean; publicLinksAllowed: boolean };

/**
 * Pages: small static sites employees or members save into the workspace.
 * Every page starts private to workspace members. A public link needs a
 * request and an owner or admin who approves the exact list of files below.
 */
export function PagesView({ workspaceId }: { workspaceId?: string | null } = {}): JSX.Element {
  const headers = useMemo(() => teamWorkspaceHeaders(workspaceId ?? undefined), [workspaceId]);
  const jsonHeaders = useMemo(() => ({ ...headers, "Content-Type": "application/json" }), [headers]);
  const [list, setList] = useState<ListState>({ kind: "loading" });
  const [selectedId, setSelectedId] = useState<string | null>(() => takeLibraryTarget("pages")?.id ?? null);
  const [loadedDetail, setDetail] = useState<HostedPageDetail | null>(null);
  // Approve and Delete act on what is on screen, so only the selected page may show.
  const detail = loadedDetail?.pageId === selectedId ? loadedDetail : null;
  /** The selected page, for an answer that comes after the person chose another one. */
  const openId = useRef(selectedId);
  const [title, setTitle] = useState("");
  const [picked, setPicked] = useState<File[]>([]);
  const [versionFiles, setVersionFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/pages", { credentials: "same-origin", cache: "no-store", headers });
      if (response.status === 404) {
        setList({ kind: "disabled" });
        return;
      }
      const body = await readJson<{ pages: HostedPageSummary[]; canApprove: boolean; publicLinksAllowed: boolean }>(
        response,
        "Pages are unavailable.",
      );
      setList({ kind: "ready", pages: body.pages, canApprove: body.canApprove, publicLinksAllowed: body.publicLinksAllowed });
      setSelectedId((current) => (current && body.pages.some((page) => page.pageId === current) ? current : body.pages[0]?.pageId ?? null));
    } catch (failure) {
      setList({ kind: "failed", message: failure instanceof Error ? failure.message : "Pages are unavailable." });
    }
  }, [headers]);

  const loadDetail = useCallback(
    async (pageId: string) => {
      const response = await fetch(`/api/pages/${encodeURIComponent(pageId)}`, { credentials: "same-origin", cache: "no-store", headers });
      const body = await readJson<{ page: HostedPageDetail }>(response, "Page unavailable.");
      if (openId.current !== pageId) return;
      setDetail(body.page);
      setReviewed(false);
    },
    [headers],
  );

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    openId.current = selectedId;
    setVersionFiles([]);
    setError(null);
    if (!selectedId) return;
    loadDetail(selectedId).catch((failure: unknown) => {
      if (openId.current === selectedId) setError(failure instanceof Error ? failure.message : "Page unavailable.");
    });
  }, [selectedId, loadDetail]);

  /** Runs one change, then reloads the list and the open page so both show the server's state. */
  const act = useCallback(
    async (run: () => Promise<Response>, fallback: string): Promise<{ page?: HostedPageDetail } | null> => {
      setBusy(true);
      setError(null);
      try {
        const body = await readJson<{ page?: HostedPageDetail }>(await run(), fallback);
        await load();
        if (body.page && body.page.pageId === openId.current) {
          setDetail(body.page);
          setReviewed(false);
        }
        return body;
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : fallback);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [load],
  );

  const upload = async (pageId: string | null) => {
    const chosen = pageId ? versionFiles : picked;
    if (chosen.length === 0) return;
    const files = await readPageUpload(chosen);
    const body = pageId
      ? await act(() => fetch(`/api/pages/${encodeURIComponent(pageId)}/versions`, {
          method: "POST", credentials: "same-origin", headers: jsonHeaders, body: JSON.stringify({ files }),
        }), "Couldn’t save the new version.")
      : await act(() => fetch("/api/pages", {
          method: "POST", credentials: "same-origin", headers: jsonHeaders, body: JSON.stringify({ title: title.trim() || "Untitled page", files }),
        }), "Couldn’t create the page.");
    if (body?.page && pageId) {
      if (openId.current === pageId) setVersionFiles([]);
    } else if (body?.page) {
      setPicked([]);
      setTitle("");
      setSelectedId(body.page.pageId);
    }
  };

  const pageTitle = <h1 className="sr-only">Pages</h1>;
  if (list.kind === "loading") return <>{pageTitle}<p className="p-6 text-sm text-(--muted-foreground)">Loading pages…</p></>;
  if (list.kind === "disabled") {
    return (
      <section className="p-6 text-sm text-(--muted-foreground)">
        <h1 className="text-base font-medium text-(--fg)">Pages</h1>
        <p className="mt-2">Hosted pages are not turned on for this deployment.</p>
      </section>
    );
  }
  if (list.kind === "failed") return <>{pageTitle}<LoadErrorState message={list.message} onRetry={() => void load()} /></>;

  const pending = detail?.pendingRequest ?? null;
  const pendingVersion: HostedPageVersion | undefined = pending ? detail?.versions.find((item) => item.version === pending.version) : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 p-4 lg:flex-row">
      {pageTitle}
      <aside className="flex w-full flex-col gap-3 lg:w-72">
        <form
          className="flex flex-col gap-2 rounded-md border border-(--border-1) p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void upload(null);
          }}
        >
          <label className="text-xs font-medium text-(--muted-foreground)" htmlFor="new-page-title">New page</label>
          <input id="new-page-title" className={inputClass} value={title} maxLength={HOSTED_PAGE_LIMITS.maxTitleLength}
            placeholder="Title" onChange={(event) => setTitle(event.target.value)} />
          <input aria-label="Page files" type="file" multiple className="text-xs"
            onChange={(event) => setPicked(Array.from(event.target.files ?? []))} />
          <p className="text-xs text-(--muted-foreground)">
            Include an {HOSTED_PAGE_ENTRY}. Up to {HOSTED_PAGE_LIMITS.maxFiles} files and {formatBytes(HOSTED_PAGE_LIMITS.maxTotalBytes)}.
          </p>
          <button type="submit" className={buttonClass} disabled={busy || picked.length === 0}>Create page</button>
        </form>
        <nav aria-label="Pages" className="flex flex-col gap-1">
          {list.pages.length === 0 ? <p className="text-sm text-(--muted-foreground)">No pages yet. Employees with the publish_page tool can save one here too.</p> : null}
          {list.pages.map((page) => (
            <button key={page.pageId} type="button" aria-current={page.pageId === selectedId ? "page" : undefined}
              className={`rounded-md px-3 py-2 text-left text-sm hover:bg-(--card-hover) ${page.pageId === selectedId ? "bg-(--panel-2)" : ""}`}
              onClick={() => setSelectedId(page.pageId)}>
              <span className="block truncate text-(--fg)">{page.title}</span>
              <span className="block text-xs text-(--muted-foreground)">
                {page.publishedVersion !== null ? `Public link · v${page.publishedVersion}` : "Private"}
                {page.pendingRequest ? " · awaiting approval" : ""}
              </span>
            </button>
          ))}
        </nav>
      </aside>

      {detail ? (
        <section className="flex min-w-0 flex-1 flex-col gap-4" aria-label={detail.title}>
          <header className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-base font-medium text-(--fg)">{detail.title}</h2>
            {detail.publicUrl ? (
              <>
                <button type="button" className={buttonClass} onClick={() => void navigator.clipboard?.writeText(detail.publicUrl ?? "")}>Copy public link</button>
                {detail.canManage ? (
                  <button type="button" className={buttonClass} disabled={busy}
                    onClick={() => void act(() => fetch(`/api/pages/${encodeURIComponent(detail.pageId)}/unpublish`, {
                      method: "POST", credentials: "same-origin", headers: jsonHeaders, body: "{}",
                    }), "Couldn’t unpublish the page.")}>Unpublish</button>
                ) : null}
              </>
            ) : null}
            {detail.canManage ? (
              <button type="button" className={buttonClass} disabled={busy}
                onClick={async () => {
                  if (!(await confirmAction({ title: `Delete ${detail.title}?`, description: "Every version and any public link are removed.", confirmLabel: "Delete page" }))) return;
                  await act(() => fetch(`/api/pages/${encodeURIComponent(detail.pageId)}`, {
                    method: "DELETE", credentials: "same-origin", headers,
                  }), "Couldn’t delete the page.");
                }}>Delete</button>
            ) : null}
          </header>
          {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
          <p className="text-xs text-(--muted-foreground)">
            {detail.publishedVersion !== null
              ? `Anyone with the link sees version ${detail.publishedVersion}. Members see the preview below.`
              : "Private: only signed-in workspace members can open this page."}
          </p>

          {detail.previewVersion !== null ? (
            <iframe
              title={`Preview of ${detail.title}`}
              // Same restriction the server sends: scripts run, but in an opaque origin.
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              className="h-[28rem] w-full rounded-md border border-(--border-1) bg-white"
              src={`/p/${detail.pageId}/?version=${detail.previewVersion}`}
            />
          ) : null}

          {pending && pendingVersion ? (
            <section aria-label="Publish request" className="rounded-md border border-(--border-1) p-3 text-sm">
              <h3 className="font-medium text-(--fg)">Public link requested for version {pending.version}</h3>
              <p className="text-xs text-(--muted-foreground)">
                Requested by {pending.requestedBy} · expires {formatTime(pending.expiresAt)}. Approving publishes exactly these files.
              </p>
              <table className="mt-2 w-full text-xs">
                <thead><tr className="text-left text-(--muted-foreground)"><th>File</th><th>Size</th><th>SHA-256</th></tr></thead>
                <tbody>
                  {pendingVersion.files.map((file) => (
                    <tr key={file.path}><td className="font-mono">{file.path}</td><td>{formatBytes(file.size)}</td><td className="font-mono">{file.sha256.slice(0, 12)}…</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 font-mono text-xs text-(--muted-foreground)">Manifest {pending.manifestSha256}</p>
              {detail.canApprove ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <label className="mr-auto flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />
                    I reviewed the preview and these files
                  </label>
                  {[true, false].map((approved) => (
                    <button key={String(approved)} type="button" className={buttonClass} disabled={busy || (approved && !reviewed)}
                      onClick={() => void act(() => fetch(`/api/pages/${encodeURIComponent(detail.pageId)}/publish-requests/${pending.requestId}`, {
                        method: "POST", credentials: "same-origin", headers: jsonHeaders,
                        body: JSON.stringify({ approved, reviewed: true, expectedManifestSha256: pending.manifestSha256 }),
                      }), approved ? "Couldn’t approve the request." : "Couldn’t reject the request.")}>
                      {approved ? "Approve public link" : "Reject"}
                    </button>
                  ))}
                </div>
              ) : <p className="mt-2 text-xs text-(--muted-foreground)">A workspace owner or admin decides this request.</p>}
            </section>
          ) : null}

          <section aria-label="Versions" className="flex flex-col gap-2">
            <h3 className="text-sm font-medium text-(--fg)">Versions</h3>
            {detail.canManage ? (
              <div className="flex flex-wrap items-center gap-2">
                <input aria-label="New version files" type="file" multiple className="text-xs"
                  onChange={(event) => setVersionFiles(Array.from(event.target.files ?? []))} />
                <button type="button" className={buttonClass} disabled={busy || versionFiles.length === 0} onClick={() => void upload(detail.pageId)}>Upload new version</button>
              </div>
            ) : null}
            <ul className="flex flex-col divide-y divide-(--border-1) rounded-md border border-(--border-1)">
              {detail.versions.map((version) => (
                <li key={version.version} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <span className="font-medium">v{version.version}</span>
                  <span className="text-xs text-(--muted-foreground)">
                    {version.fileCount} files · {formatBytes(version.totalBytes)} · {version.source === "employee" ? "saved by an employee" : `uploaded by ${version.createdBy}`} · {formatTime(version.createdAt)}
                  </span>
                  {version.version === detail.previewVersion ? <span className="rounded-sm bg-(--panel-2) px-1.5 text-xs">Preview</span> : null}
                  {version.version === detail.publishedVersion ? <span className="rounded-sm bg-(--panel-2) px-1.5 text-xs">Public</span> : null}
                  <span className="ml-auto flex gap-2">
                    {detail.canManage && version.version !== detail.previewVersion ? (
                      <button type="button" className={buttonClass} disabled={busy}
                        onClick={() => void act(() => fetch(`/api/pages/${encodeURIComponent(detail.pageId)}/preview`, {
                          method: "POST", credentials: "same-origin", headers: jsonHeaders, body: JSON.stringify({ version: version.version }),
                        }), "Couldn’t change the preview.")}>Use as preview</button>
                    ) : null}
                    {list.publicLinksAllowed && !pending && version.version !== detail.publishedVersion ? (
                      <button type="button" className={buttonClass} disabled={busy}
                        onClick={() => void act(() => fetch(`/api/pages/${encodeURIComponent(detail.pageId)}/publish-requests`, {
                          method: "POST", credentials: "same-origin", headers: jsonHeaders, body: JSON.stringify({ version: version.version }),
                        }), "Couldn’t request a public link.")}>Request public link</button>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
            {!list.publicLinksAllowed ? <p className="text-xs text-(--muted-foreground)">Public links are turned off for this workspace.</p> : null}
          </section>
        </section>
      ) : (
        <p className="flex-1 p-6 text-sm text-(--muted-foreground)">{error ?? (selectedId ? "Loading page…" : "Choose a page, or create one from files.")}</p>
      )}
    </div>
  );
}

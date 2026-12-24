import {
  HOSTED_PAGE_ENTRY,
  HOSTED_PAGE_LIMITS,
  type HostedPageDetail,
  type HostedPageSummary,
  type HostedPageVersion,
} from "@shiba/shared";
import { skipToken, useQuery } from "@tanstack/react-query";
import { type JSX, useEffect, useState } from "react";
import { queryClient, useChange } from "../../query-client";
import { TeamWorkspaceRequestError, teamWorkspaceHeaders, teamWorkspaceRequest } from "../../team-workspaces-client";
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

/** The files belong to one page, so the parent gives this a `key` with the page. */
function NewVersionFiles({ busy, onUpload }: { busy: boolean; onUpload: (files: File[], done: () => void) => void }): JSX.Element {
  const [files, setFiles] = useState<File[]>([]);
  /** The key of the file field. A new one empties it, so the person can choose the same files again. */
  const [uploads, setUploads] = useState(0);
  const done = () => {
    setFiles([]);
    setUploads((count) => count + 1);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input key={uploads} aria-label="New version files" type="file" multiple className="text-xs"
        onChange={(event) => setFiles(Array.from(event.target.files ?? []))} />
      <button type="button" className={buttonClass} disabled={busy || files.length === 0} onClick={() => onUpload(files, done)}>Upload new version</button>
    </div>
  );
}

/**
 * Pages: small static sites employees or members save into the workspace.
 * Every page starts private to workspace members. A public link needs a
 * request and an owner or admin who approves the exact list of files below.
 */
export function PagesView({ workspaceId }: { workspaceId?: string | null } = {}): JSX.Element {
  const [selectedId, setSelectedId] = useState<string | null>(() => takeLibraryTarget("pages")?.id ?? null);
  const [title, setTitle] = useState("");
  const [picked, setPicked] = useState<File[]>([]);
  /** The key of the file field for a new page, as in `NewVersionFiles`. */
  const [created, setCreated] = useState(0);
  /** The request that the person reviewed. A newer request needs a new review. */
  const [reviewedId, setReviewedId] = useState<string | null>(null);

  const scope = [workspaceId ?? "personal", "pages"];
  const detailKey = (pageId: string | null) => [...scope, "detail", pageId];
  const headers = teamWorkspaceHeaders(workspaceId ?? undefined);
  const pagePath = (pageId: string) => `/api/pages/${encodeURIComponent(pageId)}`;
  const post = (path: string, body: unknown) => teamWorkspaceRequest<{ page?: HostedPageDetail }>(path, { method: "POST", headers, body: JSON.stringify(body) });

  const list = useQuery({
    queryKey: [...scope, "list"],
    queryFn: ({ signal }) => teamWorkspaceRequest<{ pages: HostedPageSummary[]; canApprove: boolean; publicLinksAllowed: boolean }>("/api/pages", { headers, signal }),
  }, queryClient);
  const open = useQuery({
    queryKey: detailKey(selectedId),
    queryFn: selectedId
      ? async ({ signal }) => (await teamWorkspaceRequest<{ page: HostedPageDetail }>(pagePath(selectedId), { headers, signal })).page
      : skipToken,
  }, queryClient);
  const change = useChange<{ page?: HostedPageDetail }>(scope);
  const busy = change.isPending;
  const detail = open.data;
  const error = (change.error ?? list.error ?? open.error)?.message;

  useEffect(() => {
    if (!list.data) return;
    const { pages } = list.data;
    setSelectedId((current) => {
      // The last list can miss a page that the Library opens. Only a new list can say that it is gone.
      if (current && (list.isFetching || list.isError || pages.some((page) => page.pageId === current))) return current;
      return pages[0]?.pageId ?? null;
    });
  }, [list.data, list.isFetching, list.isError]);

  const selectPage = (pageId: string) => {
    setSelectedId(pageId);
    setReviewedId(null);
    if (change.isError) change.reset();
  };
  /** Shows the page from the answer at once, because the read after it can fail. */
  const act = (send: () => Promise<{ page?: HostedPageDetail }>, done?: (page?: HostedPageDetail) => void) => change.mutate({
    send,
    done: ({ page }) => {
      if (page) queryClient.setQueryData(detailKey(page.pageId), page);
      done?.(page);
    },
  });
  const createPage = () => act(
    async () => post("/api/pages", { title: title.trim() || "Untitled page", files: await readPageUpload(picked) }),
    (page) => {
      setPicked([]);
      setCreated((count) => count + 1);
      setTitle("");
      if (page) selectPage(page.pageId);
    },
  );
  const deletePage = async (page: HostedPageDetail) => {
    if (!(await confirmAction({ title: `Delete ${page.title}?`, description: "Every version and any public link are removed.", confirmLabel: "Delete page" }))) return;
    change.mutate({
      send: () => teamWorkspaceRequest(pagePath(page.pageId), { method: "DELETE", headers }),
      done: () => {
        queryClient.removeQueries({ queryKey: detailKey(page.pageId) });
        queryClient.setQueryData<typeof list.data>([...scope, "list"], (last) => last && { ...last, pages: last.pages.filter((item) => item.pageId !== page.pageId) });
        // The person may have opened another page before this answer.
        setSelectedId((current) => (current === page.pageId ? null : current));
      },
    });
  };

  const pageTitle = <h1 className="sr-only">Pages</h1>;
  if (list.isPending) return <>{pageTitle}<p className="p-6 text-sm text-(--muted-foreground)">Loading pages…</p></>;
  if (!list.data && list.error instanceof TeamWorkspaceRequestError && list.error.status === 404) {
    return (
      <section className="p-6 text-sm text-(--muted-foreground)">
        <h1 className="text-base font-medium text-(--fg)">Pages</h1>
        <p className="mt-2">Hosted pages are not turned on for this deployment.</p>
      </section>
    );
  }
  if (!list.data) return <>{pageTitle}<LoadErrorState message={list.error?.message ?? "Pages are unavailable."} onRetry={() => void list.refetch()} /></>;
  const { pages, publicLinksAllowed } = list.data;

  const pending = detail?.pendingRequest ?? null;
  const reviewed = pending !== null && reviewedId === pending.requestId;
  const pendingVersion: HostedPageVersion | undefined = pending ? detail?.versions.find((item) => item.version === pending.version) : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 p-4 lg:flex-row">
      {pageTitle}
      <aside className="flex w-full flex-col gap-3 lg:w-72">
        <form
          className="flex flex-col gap-2 rounded-md border border-(--border-1) p-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (picked.length > 0) createPage();
          }}
        >
          <label className="text-xs font-medium text-(--muted-foreground)" htmlFor="new-page-title">New page</label>
          <input id="new-page-title" className={inputClass} value={title} maxLength={HOSTED_PAGE_LIMITS.maxTitleLength}
            placeholder="Title" onChange={(event) => setTitle(event.target.value)} />
          <input key={created} aria-label="Page files" type="file" multiple className="text-xs"
            onChange={(event) => setPicked(Array.from(event.target.files ?? []))} />
          <p className="text-xs text-(--muted-foreground)">
            Include an {HOSTED_PAGE_ENTRY}. Up to {HOSTED_PAGE_LIMITS.maxFiles} files and {formatBytes(HOSTED_PAGE_LIMITS.maxTotalBytes)}.
          </p>
          <button type="submit" className={buttonClass} disabled={busy || picked.length === 0}>Create page</button>
        </form>
        <nav aria-label="Pages" className="flex flex-col gap-1">
          {pages.length === 0 ? <p className="text-sm text-(--muted-foreground)">No pages yet. Employees with the publish_page tool can save one here too.</p> : null}
          {pages.map((page) => (
            <button key={page.pageId} type="button" aria-current={page.pageId === selectedId ? "page" : undefined}
              className={`rounded-md px-3 py-2 text-left text-sm hover:bg-(--card-hover) ${page.pageId === selectedId ? "bg-(--panel-2)" : ""}`}
              onClick={() => selectPage(page.pageId)}>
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
                    onClick={() => act(() => post(`${pagePath(detail.pageId)}/unpublish`, {}))}>Unpublish</button>
                ) : null}
              </>
            ) : null}
            {detail.canManage ? (
              <button type="button" className={buttonClass} disabled={busy}
                onClick={() => void deletePage(detail)}>Delete</button>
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
                    <input type="checkbox" checked={reviewed} onChange={(event) => setReviewedId(event.target.checked ? pending.requestId : null)} />
                    I reviewed the preview and these files
                  </label>
                  {[true, false].map((approved) => (
                    <button key={String(approved)} type="button" className={buttonClass} disabled={busy || (approved && !reviewed)}
                      onClick={() => act(() => post(`${pagePath(detail.pageId)}/publish-requests/${pending.requestId}`, { approved, reviewed: true, expectedManifestSha256: pending.manifestSha256 }))}>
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
              <NewVersionFiles key={detail.pageId} busy={busy} onUpload={(files, done) => act(
                async () => post(`${pagePath(detail.pageId)}/versions`, { files: await readPageUpload(files) }), done,
              )} />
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
                        onClick={() => act(() => post(`${pagePath(detail.pageId)}/preview`, { version: version.version }))}>Use as preview</button>
                    ) : null}
                    {publicLinksAllowed && !pending && version.version !== detail.publishedVersion ? (
                      <button type="button" className={buttonClass} disabled={busy}
                        onClick={() => act(() => post(`${pagePath(detail.pageId)}/publish-requests`, { version: version.version }))}>Request public link</button>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
            {!publicLinksAllowed ? <p className="text-xs text-(--muted-foreground)">Public links are turned off for this workspace.</p> : null}
          </section>
        </section>
      ) : (
        <p className="flex-1 p-6 text-sm text-(--muted-foreground)">{error ?? (selectedId ? "Loading page…" : "Choose a page, or create one from files.")}</p>
      )}
    </div>
  );
}

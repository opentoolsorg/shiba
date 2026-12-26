import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from "react";
import { ArrowLeft, BookOpen, Check, Code, Download, Eye, FileArchive, FileSpreadsheet, FileText, Folder, FolderInput, FolderPlus, LayoutGrid, List, MoreHorizontal, RotateCcw, SquareMousePointer, Pencil, Plus, Search, Trash2, Upload, X } from "lucide-react";
import { isEditableKnowledgeTextFile, isUtf8TextBytes, type KnowledgeFile, type KnowledgeFilePage, type KnowledgeScope, type KnowledgeSearchHit } from "@shiba/shared";
import { MarkedSnippet } from "../palette/ResultRow";
import { uploadFile } from "../../files-upload-client";
import { forgetAnswers, keepAnswer, readAhead, recallAnswer } from "../../last-answers";
import { useRowLimit } from "../../row-limit";
import { reuseSame } from "../../same-answer";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { createCompletionDrivenPoll, documentVisibilityPause, POLL_REQUEST_TIMEOUT_MS } from "../../polling";
import type { AppNavView } from "../AppNavRail";
import { LoadErrorState } from "../LoadErrorState";
import { FileAppPreview } from "./FileAppPreview";
import { MarkdownPreview } from "../TaskDetailSections";
import { queueNewNoteIntent } from "./new-note-intent";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTitle } from "@ui-sdk/react/popover";
import { confirmAction } from "../ui/ConfirmDialog";
import { Menu, MenuContent, MenuItem, MenuTrigger, RowMenu } from "../ui/Menu";
import { viewButtonClass } from "../ui/button-classes";

type FolderRow = { id: string; name: string; parent_id?: string | null };
type FilePage = { hasMore: boolean; nextCursor: string | null };
type KeptFiles = { files: KnowledgeFile[]; filePage: FilePage; folders: FolderRow[] };
/** The list that every visit opens on: personal scope, no folder, not archived. */
const OPENING_LIST = "personal||live";
const memoryKeyOf = (workspaceId: string | null | undefined) => `files:${workspaceId ?? "personal"}`;

/** Reads that list before the person opens Files. */
export function readFilesAhead(workspaceId: string | undefined, signal: AbortSignal): Promise<void> {
  return readAhead(memoryKeyOf(workspaceId), signal, async (): Promise<KeptFiles> => {
    const [page, tree] = await Promise.all(["/api/files?scope=personal", "/api/files/folders?scope=personal"].map(async (path) => {
      const response = await fetch(path, { credentials: "same-origin", cache: "no-store", headers: teamWorkspaceHeaders(workspaceId), signal });
      if (!response.ok) throw new Error(`Files unavailable (${response.status}).`);
      return await response.json() as Partial<KnowledgeFilePage> & { folders?: FolderRow[] };
    }));
    if (!Array.isArray(page?.files) || !Array.isArray(tree?.folders)) throw new Error("Files unavailable.");
    return { files: page.files, filePage: { hasMore: page.hasMore === true, nextCursor: page.nextCursor ?? null }, folders: tree.folders };
  });
}

function folderPathLabel(folder: FolderRow, folders: FolderRow[], depth = 0): string {
  if (!folder.parent_id || depth > 12) return folder.name;
  const parent = folders.find((item) => item.id === folder.parent_id);
  return parent ? `${folderPathLabel(parent, folders, depth + 1)}/${folder.name}` : folder.name;
}

const REVEAL_ON_HOVER = "transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100";
/**
 * On pointer devices a list row's hover-only details float over the row's right edge
 * instead of reserving width, so file names use the whole row until the row is hovered
 * or focused. Touch devices keep the details in the flow, always visible.
 */
const ROW_DETAILS_OVERLAY = "[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:group-hover:pointer-events-auto [@media(hover:hover)]:group-focus-within:pointer-events-auto [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:absolute [@media(hover:hover)]:inset-y-0 [@media(hover:hover)]:right-0 [@media(hover:hover)]:rounded-r-md [@media(hover:hover)]:bg-(--panel) [@media(hover:hover)]:px-3";

type FileViewerKind =
  | "markdown"
  | "text"
  | "csv"
  | "html"
  | "pdf"
  | "image"
  | "audio"
  | "video"
  | "other";
type FileViewerState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; text: string; url: string; version: number; textSafe: boolean }
  | { status: "error"; error: string };

function knowledgeFileExtension(name: string): string {
  const lower = name.toLowerCase();
  // A single leading dot marks a hidden file, not an extension: .gitignore,
  // .env, and even .pdf are extensionless text names in the creation contract.
  if (!lower.includes(".") || (lower.startsWith(".") && lower.indexOf(".") === lower.lastIndexOf("."))) return "";
  return lower.split(".").pop() ?? "";
}

function viewerKind(file: KnowledgeFile): FileViewerKind {
  const mime = (file.mime ?? "").toLowerCase();
  const extension = knowledgeFileExtension(file.name);
  if (mime.includes("markdown") || ["md", "markdown"].includes(extension)) return "markdown";
  if (mime === "text/csv" || extension === "csv") return "csv";
  if (mime.includes("html") || ["htm", "html"].includes(extension)) return "html";
  if (mime === "application/pdf" || extension === "pdf") return "pdf";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  if (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    [
      "txt",
      "log",
      "json",
      "js",
      "jsx",
      "ts",
      "tsx",
      "css",
      "xml",
      "yaml",
      "yml",
      "toml",
      "py",
      "sh",
    ].includes(extension)
  )
    return "text";
  return "other";
}

function retrievalLabel(hit: KnowledgeSearchHit): string | null {
  const vector = hit.matchedBy?.includes("vector") ?? false;
  const keyword = hit.matchedBy?.includes("keyword") ?? false;
  if (vector && keyword) return "Semantic + keyword";
  if (vector) return "Semantic";
  if (keyword) return "Keyword";
  return null;
}

function parseCsvPreview(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        cell += '"';
        index++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index++;
      row.push(cell);
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  row.push(cell);
  if (row.some((value) => value !== "")) rows.push(row);
  return rows.slice(0, 80);
}

function CsvPreview({ source }: { source: string }) {
  const rows = parseCsvPreview(source);
  const width = Math.max(1, ...rows.map((row) => row.length));
  return (
    <div className="overflow-auto rounded-lg border border-(--border-1) bg-(--card)">
      <table className="w-full border-collapse text-left text-xs">
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr
              key={rowIndex}
              className={
                rowIndex === 0
                  ? "bg-(--panel) font-medium"
                  : "border-t border-(--border-1)"
              }
            >
              {Array.from({ length: width }, (_, cellIndex) => (
                <td
                  key={cellIndex}
                  className="max-w-72 truncate border-r border-(--border-1) px-3 py-2 last:border-r-0"
                >
                  {row[cellIndex] ?? ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** How the dashboard proves identity, as reported by `/api/me`. */
type FilesAuthMode = "better-auth" | "access" | "none";

/** A failed file or folder list request, keeping the HTTP status so the view can say what to do. */
class FilesLoadError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

type ListLoadError = { status: number; message: string };

function toListLoadError(error: unknown, fallback: string): ListLoadError {
  if (error instanceof FilesLoadError) return { status: error.status, message: error.message };
  return { status: 0, message: error instanceof Error && error.message ? error.message : fallback };
}

/**
 * Turns a list failure into what the person should know and do. A 401 on a
 * server without sign-in is a setup problem, not an expired session: the Files
 * routes need a real user identity that loopback development never supplies.
 */
function describeListLoadError(error: ListLoadError, authMode: FilesAuthMode | null | undefined): { message: string; signIn: boolean } {
  if (error.status === 401) {
    if (authMode === "none") {
      return { message: "Files need a signed-in user, and this server has no sign-in set up. Configure Better Auth or Cloudflare Access to use Files.", signIn: false };
    }
    return { message: "Your session has expired. Sign in again to see your files.", signIn: true };
  }
  if (error.status === 503) return { message: "File storage isn't set up on this server.", signIn: false };
  return { message: error.message, signIn: false };
}

export function FilesView({ onNavigate, memoryAvailable = true, appPreviewOwner, workspaceId, authMode, onSignIn }: {
  onNavigate?: (view: AppNavView) => void;
  /** False where the memory page does not open: a team whose deployment has the Company brain off. */
  memoryAvailable?: boolean;
  appPreviewOwner?: string;
  workspaceId?: string | null;
  authMode?: FilesAuthMode | null;
  onSignIn?: () => void;
} = {}): JSX.Element {
  const [scope, setScope] = useState<KnowledgeScope>(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("scope") === "workspace" ? "workspace" : "personal",
  );
  const memoryKey = memoryKeyOf(workspaceId);
  const [kept] = useState(() => (scope === "personal" ? recallAnswer<KeptFiles>(memoryKey) : undefined));
  const [files, setFiles] = useState<KnowledgeFile[]>(kept?.files ?? []);
  const filesRef = useRef<KnowledgeFile[]>([]);
  const [filePage, setFilePage] = useState<FilePage>(kept?.filePage ?? { hasMore: false, nextCursor: null });
  const [loadingMoreFiles, setLoadingMoreFiles] = useState(false);
  const [query, setQuery] = useState("");
  const [searchHits, setSearchHits] = useState<KnowledgeSearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [fileName, setFileName] = useState("");
  const [folders, setFolders] = useState<FolderRow[]>(kept?.folders ?? []);
  const [foldersRead, setFoldersRead] = useState(kept !== undefined);
  const [folderId, setFolderId] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const folderUploadRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const uploadingRef = useRef(false);
  const fileRequest = useRef(0);
  const folderRequest = useRef(0);
  const [uploads, setUploads] = useState<Array<{ id: number; name: string; done: number; total: number; state: string; error?: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [layout, setLayout] = useState<"list" | "cards">("list");
  const [searchOpen, setSearchOpen] = useState(false);
  const [createAnchor, setCreateAnchor] = useState<HTMLElement | null>(null);
  const [folderFormOpen, setFolderFormOpen] = useState(false);
  const [fileFormOpen, setFileFormOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // List failures are kept apart from action errors: a failed list hides the
  // list and its empty state, while a failed delete or move leaves the list up.
  const [filesLoadError, setFilesLoadError] = useState<ListLoadError | null>(null);
  const [foldersLoadError, setFoldersLoadError] = useState<ListLoadError | null>(null);
  const [loadedListKey, setLoadedListKey] = useState<string | null>(kept ? OPENING_LIST : null);
  const [showArchived, setShowArchived] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [selectedFileId, setSelectedFileId] = useState<string | null>(() =>
    typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("file"),
  );
  const selectedFileIdRef = useRef(selectedFileId);
  selectedFileIdRef.current = selectedFileId;
  // The address can refer to a file beyond the newest list page. Keep its
  // independently authorized metadata out of the paginated list.
  const [linkedFile, setLinkedFile] = useState<KnowledgeFile | null>(null);
  const [viewer, setViewer] = useState<FileViewerState>({ status: "idle" });
  const [sourceOpenFor, setSourceOpenFor] = useState<string | null>(null);
  // Drafts carry the file version they were authored against. Saving always
  // sends that base version, never the live list version, so a draft written
  // before a concurrent edit can never silently overwrite the newer content.
  // A search result opens Files again, so text that is not saved yet must outlive this view.
  const draftsKey = `${memoryKey}:drafts`;
  const [contentDrafts, setContentDrafts] = useState(() => recallAnswer<Record<string, { text: string; baseVersion: number }>>(draftsKey) ?? {});
  useEffect(() => { keepAnswer(draftsKey, contentDrafts); }, [draftsKey, contentDrafts]);
  const [contentSaving, setContentSaving] = useState(false);
  const [contentError, setContentError] = useState<string | null>(null);
  const workspaceHeaders = useMemo(() => teamWorkspaceHeaders(workspaceId ?? undefined), [workspaceId]);
  const selectedFile = files.find((file) => file.id === selectedFileId) ?? (linkedFile?.id === selectedFileId && linkedFile.scope === scope ? linkedFile : null);
  const currentFolder = folderId ? folders.find((folder) => folder.id === folderId) ?? null : null;
  const folderTrail = useMemo(() => {
    const trail: FolderRow[] = [];
    const seen = new Set<string>();
    let current = currentFolder;
    while (current && !seen.has(current.id) && trail.length < 20) {
      seen.add(current.id);
      trail.unshift(current);
      const parentId = current.parent_id;
      current = parentId ? folders.find((folder) => folder.id === parentId) ?? null : null;
    }
    return trail;
  }, [currentFolder, folders]);
  // The Archived view lists archived files only; folders are never archived, so none show there.
  const childFolders = useMemo(() => showArchived ? [] : folders
    .filter((folder) => (folder.parent_id ?? null) === (folderId || null))
    .sort((left, right) => left.name.localeCompare(right.name)), [folders, folderId, showArchived]);

  const nameNeedle = searchOpen ? query.trim().toLowerCase() : "";
  const shownFolders = nameNeedle ? childFolders.filter((folder) => folder.name.toLowerCase().includes(nameNeedle)) : childFolders;
  const shownFiles = nameNeedle ? files.filter((file) => file.name.toLowerCase().includes(nameNeedle)) : files;
  const rowLimit = useRowLimit(shownFiles.length);

  function updateFileQuery(fileId: string | null) {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (fileId) url.searchParams.set("file", fileId);
    else url.searchParams.delete("file");
    if (fileId && scope === "workspace") url.searchParams.set("scope", scope);
    else url.searchParams.delete("scope");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  function openFile(file: KnowledgeFile) {
    if (showArchived) return;
    if (selectMode) {
      toggleFileSelected(file.id);
      return;
    }
    setSelectedFileId(file.id);
    updateFileQuery(file.id);
  }

  function closeFile() {
    setSelectedFileId(null);
    viewerLoadedRef.current = null;
    setViewer({ status: "idle" });
    setSourceOpenFor(null);
    setContentError(null);
    updateFileQuery(null);
  }

  function openFolder(id: string) {
    setFolderId(id);
    setFolderFormOpen(false);
    setFileFormOpen(false);
    exitSelectMode();
    closeFile();
  }

  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  const listKey = `${scope}|${folderId}|${showArchived ? "archived" : "live"}`;
  const listError = filesLoadError ?? foldersLoadError;
  const listLoading = !listError && loadedListKey !== listKey;
  const reportFilesLoadError = useCallback((err: unknown) => setFilesLoadError(toListLoadError(err, "Files failed to load.")), []);
  const reportFoldersLoadError = useCallback((err: unknown) => setFoldersLoadError(toListLoadError(err, "Folders failed to load.")), []);

  function retryListLoad() {
    // The refused rows are not an answer to keep, so the list starts empty.
    setLoadedListKey(null);
    setFolders([]);
    setFoldersRead(false);
    setFilesLoadError(null);
    setFoldersLoadError(null);
    void load().catch(reportFilesLoadError);
    void loadFolders().catch(reportFoldersLoadError);
  }

  const load = useCallback(async (signal?: AbortSignal) => {
    const request = ++fileRequest.current;
    const previousCount = filesRef.current.length;
    setError(null);
    const fetchPage = async (cursor: string | null) => {
      const response = await fetch(`/api/files?scope=${scope}${folderId ? `&folderId=${encodeURIComponent(folderId)}` : ""}${showArchived ? "&archived=1" : ""}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { credentials: "same-origin", cache: "no-store", headers: workspaceHeaders, signal });
      const body = await response.json().catch(() => ({})) as Partial<KnowledgeFilePage> & { error?: string };
      if (!response.ok || !Array.isArray(body.files)) throw new FilesLoadError(body.error ?? `Files unavailable (${response.status}).`, response.status);
      return body;
    };
    let first: Partial<KnowledgeFilePage> & { error?: string };
    try {
      first = await fetchPage(null);
    } catch (err) {
      // A newer request (scope, folder or archive switch) owns the view now.
      if (request !== fileRequest.current) return;
      throw err;
    }
    const filesAcrossLoadedPages = [...first.files!];
    let hasMore = first.hasMore === true;
    let nextCursor = first.nextCursor ?? null;
    const seen = new Set(filesAcrossLoadedPages.map((file) => file.id));
    // A person can load one more page during this read, so the count is read each time.
    while (hasMore && nextCursor && filesAcrossLoadedPages.length < Math.max(previousCount, filesRef.current.length)) {
      const page = await fetchPage(nextCursor);
      for (const file of page.files!) {
        if (!seen.has(file.id)) {
          seen.add(file.id);
          filesAcrossLoadedPages.push(file);
        }
      }
      hasMore = page.hasMore === true;
      nextCursor = page.nextCursor ?? null;
    }
    if (request !== fileRequest.current) return;
    const linkedId = selectedFileIdRef.current;
    let linked: KnowledgeFile | null = null;
    let linkedError: string | null = null;
    if (linkedId && !seen.has(linkedId) && !showArchived) {
      try {
        const response = await fetch(`/api/files/${encodeURIComponent(linkedId)}`, { credentials: "same-origin", cache: "no-store", headers: workspaceHeaders, signal });
        const body = await response.json().catch(() => ({})) as { file?: KnowledgeFile; error?: string };
        if (!response.ok || body.file?.id !== linkedId || body.file.scope !== scope) throw new Error(body.error ?? "File unavailable.");
        linked = body.file;
      } catch (err: unknown) {
        if (signal?.aborted) return;
        linkedError = err instanceof Error ? err.message : "File unavailable.";
      }
    }
    if (request === fileRequest.current) {
      if (selectedFileIdRef.current === linkedId) {
        setLinkedFile(linked);
        if (linkedError) setError(linkedError);
      }
      setFiles((current) => reuseSame(current, filesAcrossLoadedPages));
      setFilePage((current) => reuseSame(current, { hasMore, nextCursor }));
      setFilesLoadError(null);
      setLoadedListKey(listKey);
    }
  }, [scope, folderId, showArchived, workspaceHeaders, listKey]);

  const loadMoreFiles = useCallback(async () => {
    if (!filePage.hasMore || !filePage.nextCursor || loadingMoreFiles) return;
    const request = fileRequest.current;
    setLoadingMoreFiles(true);
    setError(null);
    try {
      const response = await fetch(`/api/files?scope=${scope}${folderId ? `&folderId=${encodeURIComponent(folderId)}` : ""}${showArchived ? "&archived=1" : ""}&cursor=${encodeURIComponent(filePage.nextCursor)}`, { credentials: "same-origin", cache: "no-store", headers: workspaceHeaders });
      const body = await response.json() as Partial<KnowledgeFilePage> & { error?: string };
      if (!response.ok || !Array.isArray(body.files)) throw new Error(body.error ?? `Files unavailable (${response.status}).`);
      if (request !== fileRequest.current) return;
      const seen = new Set(filesRef.current.map((file) => file.id));
      // A running list read counts these rows at once, before the page draws them.
      filesRef.current = [...filesRef.current, ...body.files.filter((file) => !seen.has(file.id))];
      setFiles(filesRef.current);
      setFilePage({ hasMore: body.hasMore === true, nextCursor: body.nextCursor ?? null });
    } catch (error) {
      setError(error instanceof Error ? error.message : "Files failed to load.");
    } finally {
      setLoadingMoreFiles(false);
    }
  }, [filePage, folderId, loadingMoreFiles, scope, showArchived, workspaceHeaders]);

  useEffect(() => {
    void load().catch(reportFilesLoadError);
    return () => { fileRequest.current++; };
  }, [load, reportFilesLoadError]);


  const loadFolders = useCallback(async () => {
    const request = ++folderRequest.current;
    const response = await fetch(`/api/files/folders?scope=${scope}`, { credentials: "same-origin", cache: "no-store", headers: workspaceHeaders });
    const body = await response.json().catch(() => ({})) as { folders?: FolderRow[]; error?: string };
    if (request !== folderRequest.current) return;
    if (!response.ok || !Array.isArray(body.folders)) throw new FilesLoadError(body.error ?? "Folders unavailable.", response.status);
    const loaded = body.folders;
    setFolders((current) => reuseSame(current, loaded));
    setFoldersRead(true);
    setFoldersLoadError(null);
  }, [scope, workspaceHeaders]);

  useEffect(() => {
    void loadFolders().catch(reportFoldersLoadError);
    return () => { folderRequest.current++; };
  }, [loadFolders, reportFoldersLoadError]);

  // Every visit opens on the same list, so only that one is kept, once its files and folders are both read.
  useEffect(() => {
    if (listError) forgetAnswers(memoryKey);
    else if (foldersRead && listKey === OPENING_LIST && loadedListKey === listKey) keepAnswer(memoryKey, { files, filePage, folders } satisfies KeptFiles);
  }, [memoryKey, listError, foldersRead, listKey, loadedListKey, files, filePage, folders]);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  const ingesting = files.some((file) => file.ingestion.state === "pending" || file.ingestion.state === "processing");
  useEffect(() => {
    if (!ingesting) return;
    const poll = createCompletionDrivenPoll({
      intervalMs: 3000,
      waitFirst: true,
      pause: documentVisibilityPause(),
      load: () => {
        const timeout = AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS);
        // No answer is not a failure to show: the error would replace the list and an open file.
        return load(timeout).catch((err) => { if (!timeout.aborted) reportFilesLoadError(err); });
      },
    });
    return () => poll.stop();
  }, [ingesting, load, reportFilesLoadError]);


  const viewerLoadedRef = useRef<{ id: string; version: number } | null>(null);

  useEffect(() => {
    if (!selectedFile) {
      setViewer({ status: "idle" });
      return;
    }
    const kind = viewerKind(selectedFile);
    const downloadUrl = `/api/files/${encodeURIComponent(selectedFile.id)}/download`;
    const versionAtLoad = selectedFile.version;
    // Skip the refetch when the viewer already shows exactly this version,
    // e.g. right after our own save bumped it, so the editor does not flicker.
    const loaded = viewerLoadedRef.current;
    if (loaded && loaded.id === selectedFile.id && loaded.version === versionAtLoad) return;
    if (!["markdown", "text", "csv", "html"].includes(kind)) {
      setViewer({ status: "ready", text: "", url: downloadUrl, version: versionAtLoad, textSafe: false });
      return;
    }
    let cancelled = false;
    setViewer({ status: "loading" });
    void fetch(downloadUrl, {
      credentials: "same-origin",
      cache: "no-store",
      headers: workspaceHeaders,
    })
      .then(async (response) => {
        if (!response.ok) {
          const body = await response.text();
          throw new Error(
            (JSON.parse(body || "{}") as { error?: string }).error ??
              `File preview unavailable (${response.status}).`,
          );
        }
        // Decode bytes explicitly: response.text() lossy-replaces non-UTF-8
        // input (Latin-1, UTF-16, renamed binaries), and saving such a decode
        // corrupts the file. Mark the bytes so editing is gated on real UTF-8.
        const bytes = new Uint8Array(await response.arrayBuffer());
        const textSafe = isUtf8TextBytes(bytes);
        const body = new TextDecoder("utf-8").decode(bytes);
        let url = downloadUrl;
        if (kind === "html") {
          const previewUrl = `/api/files/${encodeURIComponent(selectedFile.id)}/preview`;
          const previewResponse = await fetch(previewUrl, {
            credentials: "same-origin",
            cache: "no-store",
            headers: workspaceHeaders,
          });
          if (previewResponse.ok) url = previewUrl;
        }
        if (!cancelled) {
          viewerLoadedRef.current = { id: selectedFile.id, version: versionAtLoad };
          setViewer({ status: "ready", text: body, url, version: versionAtLoad, textSafe });
        }
      })
      .catch((err: unknown) => {
        if (!cancelled)
          setViewer({
            status: "error",
            error: err instanceof Error ? err.message : "File preview unavailable.",
          });
      });
    return () => {
      cancelled = true;
    };
  }, [selectedFile?.id, selectedFile?.mime, selectedFile?.name, selectedFile?.version, workspaceHeaders]);
  async function createFolder() {
    if (!folderName.trim()) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/files/folders?scope=${scope}`, {
        method: "POST", credentials: "same-origin",
        headers: { ...workspaceHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ name: folderName, scope, parentId: folderId || null }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Folder create failed.");
      setFolderName("");
      setFolderFormOpen(false);
      await loadFolders();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Folder create failed.");
    } finally {
      setBusy(false);
    }
  }

  async function createTextFile() {
    const name = fileName.trim();
    if (!name || busy) return;
    if (/[\\/]/.test(name) || name.length > 200) {
      setError("File name must be 1–200 characters without slashes.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/files?scope=${scope}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { ...workspaceHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ name, folderId: folderId || null }),
      });
      const body = await response.json().catch(() => ({})) as { file?: KnowledgeFile; error?: string };
      if (!response.ok || !body.file) throw new Error(body.error ?? "File create failed.");
      setFileName("");
      setFileFormOpen(false);
      await load();
      openFile(body.file);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "File create failed.");
    } finally {
      setBusy(false);
    }
  }

  async function runSearch() {
    if (!query.trim()) return;
    setSearching(true);
    try {
      const response = await fetch(`/api/knowledge/search?q=${encodeURIComponent(query.trim())}`, { credentials: "same-origin", cache: "no-store", headers: workspaceHeaders });
      const body = await response.json() as { hits?: KnowledgeSearchHit[]; error?: string };
      if (!response.ok) throw new Error(body.error ?? "Search failed.");
      setSearchHits(body.hits ?? []);
    } finally {
      setSearching(false);
    }
  }

  function closeSearch() {
    setSearchHits(null);
    setQuery("");
    setSearchOpen(false);
  }

  async function uploadFiles(selected: FileList | File[]) {
    if (uploadingRef.current || busy || !selected.length) return;
    const batch = Array.from(selected);
    uploadingRef.current = true;
    setBusy(true);
    setUploads(batch.map((file, id) => ({ id, name: file.name, done: 0, total: 0, state: "Waiting" })));
    const update = (index: number, patch: Partial<(typeof uploads)[number]>) => {
      setUploads((current) => current.map((item, i) => i === index ? { ...item, ...patch } : item));
    };
    const createdFolders = new Map<string, string>();
    const uploadFolderFor = async (file: File) => {
      const parts = ((file as File & { webkitRelativePath?: string }).webkitRelativePath ?? "").split("/").filter(Boolean);
      if (parts.length < 2) return folderId || null;
      let parentId = folderId || null;
      for (let index = 0; index < parts.length - 1; index++) {
        const path = parts.slice(0, index + 1).join("/");
        const cached = createdFolders.get(path);
        if (cached) { parentId = cached; continue; }
        const response = await fetch(`/api/files/folders?scope=${scope}`, {
          method: "POST", credentials: "same-origin",
          headers: { ...workspaceHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ name: parts[index], scope, parentId }),
        });
        const body = await response.json() as { folder?: { id?: string }; error?: string };
        if (!response.ok || typeof body.folder?.id !== "string") throw new Error(body.error ?? "Folder create failed.");
        parentId = body.folder.id;
        createdFolders.set(path, parentId);
      }
      return parentId;
    };
    try {
      for (const [index, file] of batch.entries()) {
        update(index, { state: "Uploading" });
        try {
          await uploadFile(file, {
            scope, folderId: await uploadFolderFor(file), headers: workspaceHeaders,
            onProgress: (done, total) => update(index, { done, total }),
          });
          update(index, { state: "Uploaded" });
        } catch (err: unknown) {
          update(index, { state: "Failed", error: err instanceof Error ? err.message : "Upload failed." });
          continue;
        }
        await load().catch(reportFilesLoadError);
      }
      if (createdFolders.size) await loadFolders().catch(() => undefined);
    } finally {
      uploadingRef.current = false;
      setBusy(false);
    }
  }


  async function mutateFile(file: KnowledgeFile, method: "PATCH" | "DELETE", body?: unknown): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/files/${encodeURIComponent(file.id)}`, {
        method,
        credentials: "same-origin",
        headers: body === undefined ? workspaceHeaders : { ...workspaceHeaders, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? (method === "DELETE" ? "File could not be deleted." : "File could not be moved."));
      if (method === "DELETE" && selectedFileId === file.id) closeFile();
      await load();
      return true;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : method === "DELETE" ? "File could not be deleted." : "File could not be moved.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function copyFileToWorkspace(file: KnowledgeFile): Promise<void> {
    const confirmed = await confirmAction({
      title: `Copy ${file.name} to the workspace?`,
      description: "Workspace members will see the copy. The original stays personal, and changes to either one never reach the other.",
      confirmLabel: "Copy to workspace",
    });
    if (!confirmed) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/files/${encodeURIComponent(file.id)}/copy-to-workspace`, {
        method: "POST", credentials: "same-origin", headers: workspaceHeaders,
      });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "File could not be copied to the workspace.");
      toast.success(response.status === 200 ? `${file.name} is already in the workspace.` : `Copied ${file.name} to the workspace.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "File could not be copied to the workspace.");
    } finally {
      setBusy(false);
    }
  }

  async function saveFileContent(file: KnowledgeFile) {
    if (viewer.status !== "ready" || contentSaving) return;
    const draft = contentDrafts[file.id];
    const content = draft?.text ?? viewer.text;
    if (content === viewer.text) return;
    // Optimistic concurrency: the base version is the one this content was
    // authored against, even if the file list has since refreshed to a newer
    // version. A concurrent edit therefore conflicts (409) instead of being
    // silently overwritten.
    const baseVersion = draft?.baseVersion ?? viewer.version;
    setContentSaving(true);
    setContentError(null);
    try {
      const response = await fetch(`/api/files/${encodeURIComponent(file.id)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { ...workspaceHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ content, expectedVersion: baseVersion }),
      });
      const result = await response.json().catch(() => ({})) as { file?: KnowledgeFile; error?: string };
      if (!response.ok || !result.file) throw new Error(result.error ?? "File content could not be saved.");
      setFiles((current) => current.map((item) => item.id === file.id ? result.file! : item));
      setLinkedFile((current) => current?.id === file.id ? result.file! : current);
      viewerLoadedRef.current = { id: file.id, version: result.file!.version };
      setViewer((current) => current.status === "ready" ? { ...current, text: content, version: result.file!.version } : current);
      setContentDrafts((current) => {
        const next = { ...current };
        delete next[file.id];
        return next;
      });
      setSourceOpenFor(null);
      void load().catch(reportFilesLoadError);
    } catch (err: unknown) {
      setContentError(err instanceof Error ? err.message : "File content could not be saved.");
    } finally {
      setContentSaving(false);
    }
  }

  function discardFileContentDraft(file: KnowledgeFile) {
    if (viewer.status !== "ready") return;
    setContentDrafts((current) => {
      const next = { ...current };
      delete next[file.id];
      return next;
    });
    setContentError(null);
    setSourceOpenFor(null);
  }

  async function restoreFileEntry(file: Pick<KnowledgeFile, "id">): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/files/${encodeURIComponent(file.id)}/restore`, {
        method: "POST",
        credentials: "same-origin",
        headers: workspaceHeaders,
      });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "File could not be restored.");
      await load();
      return true;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "File could not be restored.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function fileActions(file: KnowledgeFile) {
    if (showArchived) {
      return <button type="button" aria-label={`Restore ${file.name}`} title="Restore file" disabled={busy} onClick={(event) => {
        event.stopPropagation();
        void restoreFileEntry(file);
      }} className="inline-flex h-7 shrink-0 items-center justify-center rounded-full border border-(--border-1) px-2 text-[12px] text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) disabled:opacity-50 touch:min-h-11">
        Restore
      </button>;
    }
    return <>{moveControls(file)}{file.scope === "personal" ? moreControls(file) : null}{deleteControl(file)}</>;
  }

  function toggleFileSelected(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedIds(new Set());
  }

  async function deleteSelectedFiles() {
    const ids = [...selectedIds];
    if (!ids.length) return;
    const selectedFiles = files.filter((file) => selectedIds.has(file.id));
    const failed = new Set<string>();
    const deleted = new Set<string>();
    for (const file of selectedFiles) {
      if (await mutateFile(file, "DELETE")) deleted.add(file.id);
      else failed.add(file.id);
    }
    if (!failed.size) {
      exitSelectMode();
      return;
    }
    setSelectedIds((current) => new Set([...current].filter((id) => !deleted.has(id))));
    setError(`${failed.size} selected ${failed.size === 1 ? "file" : "files"} could not be deleted.`);
  }

  async function restoreSelectedFiles() {
    const ids = [...selectedIds];
    if (!ids.length) return;
    const failed = new Set<string>();
    const restored = new Set<string>();
    for (const id of ids) {
      if (await restoreFileEntry({ id })) restored.add(id);
      else failed.add(id);
    }
    if (!failed.size) {
      exitSelectMode();
      return;
    }
    setSelectedIds((current) => new Set([...current].filter((id) => !restored.has(id))));
    setError(`${failed.size} selected ${failed.size === 1 ? "file" : "files"} could not be restored.`);
  }

  function moveControls(file: KnowledgeFile) {
    return <RowMenu trigger={{
      "aria-label": `Move ${file.name}`, title: "Move file", disabled: busy, onClick: (event) => event.stopPropagation(),
      className: "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) disabled:opacity-50 touch:size-11",
      children: <FolderInput size={13} />,
    }}>
      {() => (
        <MenuContent align="end" onClick={(event) => event.stopPropagation()} aria-label={`Move ${file.name} to folder`} className="w-44 text-xs">
          <MenuItem value="all-files" onSelect={() => void mutateFile(file, "PATCH", { folderId: null })}>All files</MenuItem>
          {folders.map((folder) => <MenuItem key={folder.id} value={folder.id} onSelect={() => void mutateFile(file, "PATCH", { folderId: folder.id })}><span className="truncate">{folderPathLabel(folder, folders)}</span></MenuItem>)}
        </MenuContent>
      )}
    </RowMenu>;
  }

  function moreControls(file: KnowledgeFile) {
    return <RowMenu trigger={{
      "aria-label": `More actions for ${file.name}`, title: "More actions", disabled: busy, onClick: (event) => event.stopPropagation(),
      className: "inline-flex size-11 shrink-0 items-center justify-center rounded-button text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) disabled:opacity-50",
      children: <MoreHorizontal size={13} />,
    }}>
      {() => (
        <MenuContent align="end" aria-label={`Actions for ${file.name}`} className="w-52 text-xs">
          <MenuItem value="copy-to-workspace" onSelect={() => void copyFileToWorkspace(file)}>Copy to workspace</MenuItem>
        </MenuContent>
      )}
    </RowMenu>;
  }

  function deleteControl(file: KnowledgeFile) {
    return <button type="button" aria-label={`Delete ${file.name}`} title="Delete file" disabled={busy} onClick={async (event) => {
      event.stopPropagation();
      if (await confirmAction({
        title: `Delete ${file.name}?`,
        description: "This moves the file to Archived, where you can restore it.",
        confirmLabel: "Delete",
      })) await mutateFile(file, "DELETE");
    }} className="inline-flex size-11 shrink-0 items-center justify-center rounded-button text-(--muted-foreground-2) transition-colors hover:bg-[color-mix(in_oklch,var(--danger)_10%,transparent)] hover:text-(--danger-fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) disabled:opacity-50 sm:size-7 touch:size-11">
      <Trash2 size={13} />
    </button>;
  }

  const iconFor = (file: KnowledgeFile, size = 15) => {
    const mime = (file.mime ?? "").toLowerCase();
    const extension = knowledgeFileExtension(file.name);
    if (mime === "application/pdf" || extension === "pdf") return <img src="/assets/file-icons/pdf.svg" alt="" width={size} height={size} className="shrink-0 object-contain" aria-hidden="true" />;
    if (mime === "application/json" || extension === "json") return <Code size={size} className="shrink-0 text-amber-700 dark:text-amber-300" />;
    if (["htm", "html", "js", "jsx", "ts", "tsx", "css", "xml", "yaml", "yml", "toml", "py", "sh"].includes(extension) || mime.includes("html")) return <Code size={size} className="shrink-0 text-cyan-700 dark:text-cyan-300" />;
    if (mime === "text/csv" || extension === "csv" || mime.includes("spreadsheet")) return <FileSpreadsheet size={size} className="shrink-0 text-emerald-700 dark:text-emerald-300" />;
    if (mime.includes("markdown") || ["md", "markdown"].includes(extension)) return <FileText size={size} className="shrink-0 text-(--text-link)" />;
    if (mime.startsWith("text/") || ["txt", "log"].includes(extension)) return <FileText size={size} className="shrink-0 text-(--muted-foreground-1)" />;
    return <FileArchive size={size} className="shrink-0 text-neutral-500 dark:text-neutral-300" />;
  };

  const iconFrameFor = (file: KnowledgeFile) => {
    const mime = (file.mime ?? "").toLowerCase();
    const extension = knowledgeFileExtension(file.name);
    if (mime === "application/pdf" || extension === "pdf") return "bg-white ring-1 ring-black/5";
    if (mime === "application/json" || extension === "json") return "bg-amber-100 dark:bg-amber-950/45";
    if (["htm", "html", "js", "jsx", "ts", "tsx", "css", "xml", "yaml", "yml", "toml", "py", "sh"].includes(extension) || mime.includes("html")) return "bg-cyan-100 dark:bg-cyan-950/45";
    if (mime === "text/csv" || extension === "csv" || mime.includes("spreadsheet")) return "bg-emerald-100 dark:bg-emerald-950/45";
    if (mime.includes("markdown") || ["md", "markdown"].includes(extension)) return "bg-(--primary-soft)";
    if (mime.startsWith("text/") || ["txt", "log"].includes(extension)) return "bg-(--panel)";
    return "bg-neutral-100 dark:bg-neutral-900/60";
  };


  function renderFileDetail(file: KnowledgeFile) {
    const kind = viewerKind(file);
    const downloadUrl = `/api/files/${encodeURIComponent(file.id)}/download`;
    const previewUrl = `/api/files/${encodeURIComponent(file.id)}/preview`;
    const ready = viewer.status === "ready" ? viewer : null;
    const renderedHtml = kind === "html" && ready?.url === previewUrl;
    const editable = isEditableKnowledgeTextFile(file) && ["markdown", "text", "html"].includes(kind) && (ready ? ready.textSafe : true);
    const rendersFirst = kind === "markdown" || kind === "html";
    const editing = Boolean(editable && ready && (!rendersFirst || sourceOpenFor === file.id));
    const draft = contentDrafts[file.id];
    const content = draft?.text ?? ready?.text ?? "";
    const dirty = draft !== undefined && draft.text !== ready?.text;
    return (
      <section
        aria-label={`${file.name} viewer`}
        className="mx-auto flex min-h-full w-full max-w-5xl flex-col"
      >
        <div className="mb-3 flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={closeFile}
            className="inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-xs text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) touch:min-h-11"
          >
            <ArrowLeft size={14} /> All files
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-2 max-sm:basis-full">
            {iconFor(file)}
            <input
              key={file.id}
              aria-label="File name"
              defaultValue={file.name}
              disabled={busy}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
                if (event.key === "Escape") {
                  event.currentTarget.value = file.name;
                  event.currentTarget.blur();
                }
              }}
              onBlur={(event) => {
                const name = event.currentTarget.value.trim();
                if (name && name !== file.name) void mutateFile(file, "PATCH", { name });
                else event.currentTarget.value = file.name;
              }}
              className="h-8 min-w-0 flex-1 truncate rounded-md border border-transparent bg-transparent px-1 text-base font-medium outline-hidden transition-colors hover:border-(--border-1) focus:border-(--border-3) focus:bg-(--card) sm:text-sm touch:h-11"
            />
          </div>
          {editable && rendersFirst ? (
            <button
              type="button"
              disabled={!ready || contentSaving}
              onClick={() => setSourceOpenFor(editing ? null : file.id)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-(--border-1) bg-(--card) px-2.5 text-xs text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) disabled:opacity-50 touch:min-h-11"
            >
              {editing ? <Eye size={13} /> : <Pencil size={13} />}
              {editing ? "Preview" : "Edit"}
            </button>
          ) : null}
          {dirty ? (
            <>
              <button
                type="button"
                disabled={contentSaving}
                onClick={() => void saveFileContent(file)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-(--border-1) bg-(--card) px-2.5 text-xs text-(--fg) transition-colors hover:bg-(--card-hover) disabled:opacity-50 touch:min-h-11"
              >
                <Check size={13} /> {contentSaving ? "Saving…" : "Save"}
              </button>
              <button
                type="button"
                disabled={contentSaving}
                onClick={() => discardFileContentDraft(file)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-(--border-1) bg-(--card) px-2.5 text-xs text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) disabled:opacity-50 touch:min-h-11"
              >
                <X size={13} /> Discard
              </button>
            </>
          ) : null}
          <a
            href={downloadUrl}
            download={file.name}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-(--border-1) bg-(--card) px-2.5 text-xs text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) touch:min-h-11"
          >
            <Download size={13} /> Download
          </a>
          {deleteControl(file)}
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-(--muted-light)">
          <span>{file.mime ?? "file"}</span>
          <span>{file.size.toLocaleString()} bytes</span>
          <span>Updated {new Date(file.updatedAt).toLocaleString()}</span>
          <span className="rounded-full bg-(--surface-subtle) px-2 py-0.5">
            {file.ingestion.state}
          </span>
          {ready && !ready.textSafe && isEditableKnowledgeTextFile(file) ? (
            <span className="text-amber-700 dark:text-amber-300">Not UTF-8 text — editing disabled to protect the file.</span>
          ) : null}
          {contentError && !editing ? <span role="alert" className="text-red-600">{contentError}</span> : null}
        </div>
        {viewer.status === "loading" ? (
          <div className="flex min-h-64 items-center justify-center text-xs text-(--muted-light)">
            Loading preview…
          </div>
        ) : null}
        {viewer.status === "error" ? (
          <div className="rounded-lg border border-(--border-1) bg-(--card) p-6 text-center">
            <p className="text-sm font-medium">Preview unavailable</p>
            <p className="mt-2 text-xs text-(--muted-foreground-2)">{viewer.error}</p>
            <a
              href={downloadUrl}
              download={file.name}
              className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-full border border-(--border-1) px-3 text-xs touch:min-h-11"
            >
              Download file
            </a>
          </div>
        ) : null}
        {ready ? (
          <div className="min-h-0 flex-1">
            {editing ? (
              <div className="flex min-h-[calc(100dvh-15rem)] flex-col rounded-lg border border-(--border-1) bg-(--card)">
                <textarea
                  aria-label="File contents"
                  value={content}
                  disabled={contentSaving}
                  onChange={(event) => {
                    const text = event.target.value;
                    setContentDrafts((current) => {
                      if (text === ready?.text) {
                        const next = { ...current };
                        delete next[file.id];
                        return next;
                      }
                      return {
                        ...current,
                        [file.id]: {
                          text,
                          baseVersion: current[file.id]?.baseVersion ?? ready?.version ?? file.version,
                        },
                      };
                    });
                    setContentError(null);
                  }}
                  placeholder="Start typing…"
                  className="min-h-[calc(100dvh-17rem)] w-full flex-1 resize-none rounded-t-lg bg-transparent px-4 py-4 font-mono text-base leading-6 text-(--fg) outline-hidden placeholder:text-(--muted-light) disabled:opacity-70 sm:text-sm"
                />
                <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 border-t border-(--border-1) px-3 py-2 text-[12px] text-(--muted-light)">
                  <span>{dirty ? "Unsaved changes" : "Text editing"}</span>
                  {contentError ? <span role="alert" className="text-red-600">{contentError}</span> : null}
                </div>
              </div>
            ) : null}
            {!editing && kind === "markdown" ? (
              <article className="rounded-lg border border-(--border-1) bg-(--card) px-6 py-5 text-sm leading-6">
                <MarkdownPreview source={ready.text} allowMailto={false} />
              </article>
            ) : null}
            {kind === "csv" ? <CsvPreview source={ready.text} /> : null}
            {!editing && kind === "text" ? (
              <pre className="max-h-[calc(100dvh-15rem)] overflow-auto whitespace-pre-wrap wrap-break-word rounded-lg border border-(--border-1) bg-(--card) p-4 font-mono text-xs leading-5">
                {ready.text}
              </pre>
            ) : null}
            {!editing && kind === "html" ? (
              renderedHtml ? (
                <iframe
                  title={`${file.name} preview`}
                  src={previewUrl}
                  sandbox=""
                  className="h-[calc(100dvh-15rem)] min-h-96 w-full rounded-lg border border-(--border-1) bg-white"
                />
              ) : (
                <pre className="max-h-[calc(100dvh-15rem)] overflow-auto whitespace-pre-wrap wrap-break-word rounded-lg border border-(--border-1) bg-(--card) p-4 font-mono text-xs leading-5">
                  {ready.text}
                </pre>
              )
            ) : null}
            {kind === "pdf" ? (
              <iframe
                title={`${file.name} preview`}
                src={ready.url}
                className="h-[calc(100dvh-15rem)] min-h-96 w-full rounded-lg border border-(--border-1) bg-white"
              />
            ) : null}
            {kind === "image" ? (
              <div className="flex min-h-96 items-center justify-center rounded-lg border border-(--border-1) bg-(--panel) p-4">
                <img
                  src={ready.url}
                  alt={file.name}
                  className="max-h-[calc(100dvh-17rem)] max-w-full object-contain"
                />
              </div>
            ) : null}
            {kind === "audio" ? (
              <div className="rounded-lg border border-(--border-1) bg-(--card) p-6">
                <audio controls src={ready.url} className="w-full">
                  <track kind="captions" />
                  Audio preview unavailable.
                </audio>
              </div>
            ) : null}
            {kind === "video" ? (
              <div className="rounded-lg border border-(--border-1) bg-black p-2">
                <video controls src={ready.url} className="max-h-[calc(100dvh-17rem)] w-full">
                  <track kind="captions" />
                  Video preview unavailable.
                </video>
              </div>
            ) : null}
            {kind === "other" ? (
              <div className="flex min-h-64 flex-col items-center justify-center rounded-lg border border-(--border-1) bg-(--card) p-6 text-center">
                {iconFor(file, 36)}
                <p className="mt-3 text-sm font-medium">No inline preview for this file type</p>
                <p className="mt-1 text-xs text-(--muted-foreground-2)">
                  Download it to open it with an application.
                </p>
                <a
                  href={downloadUrl}
                  download={file.name}
                  className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-full border border-(--border-1) px-3 text-xs touch:min-h-11"
                >
                  <Download size={13} /> Download
                </a>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-(--bg) text-(--fg)">
      <header className="flex min-h-16 flex-wrap items-center justify-between gap-3 px-6 py-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="shrink-0 text-sm font-normal">All</h1>
          {listError || listLoading ? null : <span className="whitespace-nowrap text-xs leading-5 text-(--muted-light)">{files.length + childFolders.length} {files.length + childFolders.length === 1 ? "item" : "items"}</span>}
          <span className="text-xs leading-5 text-(--muted-light)">/</span>
          <label className="flex items-center text-xs leading-5 text-(--muted-light)">
            <span className="sr-only">Scope</span>
            <select aria-label="Scope" className="max-w-24 bg-transparent text-xs text-(--muted-foreground-2) outline-hidden transition-colors hover:text-(--fg) touch:min-h-11" value={scope} disabled={busy} onChange={(e) => { setScope(e.target.value as KnowledgeScope); setFolderId(""); setFolders([]); setFoldersRead(false); exitSelectMode(); closeFile(); }}>
              <option value="personal">Personal</option>
              <option value="workspace">Workspace</option>
            </select>
          </label>
          <span className="text-xs leading-5 text-(--muted-light)">/</span>
          <label className="flex items-center text-xs leading-5 text-(--muted-light)">
            <span className="sr-only">Folder</span>
            <select aria-label="Folder" className="max-w-24 bg-transparent text-xs text-(--muted-foreground-2) outline-hidden transition-colors hover:text-(--fg) touch:min-h-11" value={folderId} disabled={busy} onChange={(e) => { setFolderId(e.target.value); exitSelectMode(); closeFile(); }}>
              <option value="">All files</option>
              {folders.map((folder) => <option key={folder.id} value={folder.id}>{folderPathLabel(folder, folders)}</option>)}
            </select>
          </label>
          {onNavigate && memoryAvailable ? (
            <button type="button" className="whitespace-nowrap text-xs leading-5 text-(--muted-foreground-2) underline-offset-2 transition-colors hover:text-(--fg) hover:underline touch:min-h-11" onClick={() => onNavigate("memory")}>Review memory sources</button>
          ) : null}
        </div>

        <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2 overflow-x-auto scrollbar-none max-sm:order-2 max-sm:w-full max-sm:overflow-visible sm:ml-auto sm:w-auto sm:overflow-visible [&::-webkit-scrollbar]:hidden">
          {searchOpen ? <form role="search" aria-label="Search knowledge" aria-busy={searching} className="relative block w-52 max-sm:grow" onSubmit={(e) => {
            e.preventDefault();
            void runSearch().catch((err: unknown) => setError(err instanceof Error ? err.message : "Search failed."));
          }}>
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-(--muted-foreground-2)" />
            <input ref={searchInputRef} type="search" aria-label="Search files and notes" className="h-8 w-full rounded-md border border-(--border-1) bg-(--card) pl-8 pr-3 text-base outline-hidden placeholder:text-(--muted-light) focus:border-(--border-3) sm:text-xs touch:h-11" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") closeSearch(); }} placeholder="Search files…" />
          </form> : null}
          <button type="button" aria-pressed={showArchived} onClick={() => {
            setShowArchived((current) => !current);
            exitSelectMode();
            closeFile();
          }} className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors touch:min-h-11 ${showArchived ? "border-(--border-3) bg-(--panel-2) text-(--fg)" : "border-(--border-1) bg-(--card) text-(--muted-foreground-2) hover:bg-(--card-hover) hover:text-(--fg)"}`}>
            <FileArchive size={13} />Archived
          </button>
          <button type="button" title={searchOpen ? "Close search files" : "Search files"} aria-label={searchOpen ? "Close search files" : "Search files"} aria-pressed={searchOpen} onClick={() => { searchOpen ? closeSearch() : setSearchOpen(true); }} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-(--border-1) bg-(--card) text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) touch:size-11">
            <Search size={15} />
          </button>
          {!selectMode ? <button type="button" title="Select items" aria-label="Select items" onClick={() => setSelectMode(true)} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-(--border-1) bg-(--card) text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) disabled:opacity-50 touch:size-11">
            <SquareMousePointer size={15} />
          </button> : <>
            <button type="button" onClick={exitSelectMode} className="inline-flex h-8 items-center gap-1 rounded-full border border-(--border-1) bg-(--card) px-2.5 text-xs text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) touch:min-h-11"><X size={13} />Cancel</button>
            {showArchived ? <button type="button" disabled={busy || selectedIds.size === 0} onClick={() => void restoreSelectedFiles()} className="inline-flex h-8 items-center gap-1.5 rounded-full border border-(--border-1) bg-(--card) px-2.5 text-xs leading-none text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) disabled:cursor-not-allowed disabled:opacity-40 touch:min-h-11"><RotateCcw size={13} />Restore ({selectedIds.size})</button> : <button type="button" disabled={busy || selectedIds.size === 0} onClick={() => void deleteSelectedFiles()} className="inline-flex h-8 items-center gap-1.5 rounded-full border border-red-500/25 bg-red-500/10 px-2.5 text-xs leading-none text-red-600 transition-colors hover:bg-red-500/15 disabled:cursor-not-allowed disabled:opacity-40 touch:min-h-11"><Trash2 size={13} />Delete ({selectedIds.size})</button>}
          </>}
          <div className="flex items-center gap-2">
            <div className="flex h-8 items-center rounded-md border border-(--border-1) bg-(--panel) p-0.5 touch:h-auto touch:p-0">
              <button type="button" title="List" aria-label="List layout" aria-pressed={layout === "list"} onClick={() => setLayout("list")} className={`inline-flex h-7 items-center justify-center rounded px-2 transition-colors touch:size-11 ${layout === "list" ? "bg-(--card) text-(--fg) shadow-card" : "text-(--muted-light) hover:text-(--fg)"}`}><List size={14} /></button>
              <button type="button" title="Cards" aria-label="Cards layout" aria-pressed={layout === "cards"} onClick={() => setLayout("cards")} className={`inline-flex h-7 items-center justify-center rounded px-2 transition-colors touch:size-11 ${layout === "cards" ? "bg-(--card) text-(--fg) shadow-card" : "text-(--muted-light) hover:text-(--fg)"}`}><LayoutGrid size={14} /></button>
            </div>
            <Menu>
              <MenuTrigger ref={setCreateAnchor} title="Create" aria-label="Create folder" disabled={showArchived} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-(--border-1) bg-(--card) text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) disabled:opacity-50 touch:size-11">
                <Plus size={15} />
              </MenuTrigger>
              <MenuContent align="end" finalFocus={() => fileFormOpen || folderFormOpen ? null : createAnchor} className="w-40 text-xs">
                <MenuItem value="note" className="gap-2" onSelect={() => {
                  if (onNavigate) queueNewNoteIntent(scope);
                  onNavigate?.("notes");
                }}>
                  <BookOpen size={13} /> New Note
                </MenuItem>
                <MenuItem value="file" className="gap-2" onSelect={() => setFileFormOpen(true)}>
                  <FileText size={13} /> New File
                </MenuItem>
                <MenuItem value="folder" className="gap-2" onSelect={() => setFolderFormOpen(true)}>
                  <FolderPlus size={13} /> New Folder
                </MenuItem>
              </MenuContent>
            </Menu>
            <Popover open={fileFormOpen || folderFormOpen} onOpenChange={(open) => { if (!open) { setFileFormOpen(false); setFolderFormOpen(false); } }}>
              <PopoverContent anchor={createAnchor} align="end" sideOffset={8} initialFocus="[data-autofocus]" className="z-50 w-52 rounded-xl border border-(--border-1) bg-(--popover) p-2 text-xs text-(--fg) shadow-overlay">
                <PopoverTitle className="sr-only">{fileFormOpen ? "New file" : "New folder"}</PopoverTitle>
                {fileFormOpen ? <form className="flex items-center gap-1" onSubmit={(e) => {
                  e.preventDefault();
                  void createTextFile();
                }}>
                  <input data-autofocus aria-label="New file name" className="h-7 min-w-0 flex-1 rounded-md border border-(--border-1) bg-(--panel) px-2 text-base outline-hidden placeholder:text-(--muted-light) focus:border-(--border-3) sm:text-xs touch:h-11" value={fileName} onChange={(e) => setFileName(e.target.value)} placeholder="filename.md" />
                  <button type="submit" aria-label="Create named file" title="Create file" className="inline-flex h-7 w-7 items-center justify-center rounded-md text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) disabled:opacity-50 touch:size-11" disabled={busy}>
                    <FileText size={13} />
                  </button>
                </form> : <form className="flex items-center gap-1" onSubmit={(e) => {
                  e.preventDefault();
                  void createFolder();
                }}>
                  <input data-autofocus aria-label="New folder name" className="h-7 min-w-0 flex-1 rounded-md border border-(--border-1) bg-(--panel) px-2 text-base outline-hidden placeholder:text-(--muted-light) focus:border-(--border-3) sm:text-xs touch:h-11" value={folderName} onChange={(e) => setFolderName(e.target.value)} placeholder="Folder name" />
                  <button type="submit" aria-label="Create named folder" title="Create folder" className="inline-flex h-7 w-7 items-center justify-center rounded-md text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) disabled:opacity-50 touch:size-11" disabled={busy}>
                    <FolderPlus size={13} />
                  </button>
                </form>}
              </PopoverContent>
            </Popover>
            <input ref={inputRef} type="file" multiple hidden aria-label="Upload files" disabled={busy} onChange={(e) => {
              if (e.currentTarget.files) void uploadFiles(e.currentTarget.files);
              e.currentTarget.value = "";
            }} />
            <input ref={folderUploadRef} type="file" multiple hidden aria-label="Upload folder" disabled={busy} {...({ webkitdirectory: "" } as Record<string, string>)} onChange={(e) => {
              if (e.currentTarget.files) void uploadFiles(e.currentTarget.files);
              e.currentTarget.value = "";
            }} />
            <Menu>
              <MenuTrigger className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-(--border-1) bg-(--card) text-(--muted-foreground-2) transition-colors hover:bg-(--card-hover) hover:text-(--fg) disabled:opacity-50 touch:size-11" aria-label="Upload" title="Upload" disabled={busy || showArchived}>
                <Upload size={15} />
              </MenuTrigger>
              <MenuContent align="end" className="w-44 text-xs">
                <MenuItem value="file" className="gap-2" onSelect={() => inputRef.current?.click()}>
                  <FileText size={13} /> Upload File
                </MenuItem>
                <MenuItem value="folder" className="gap-2" onSelect={() => folderUploadRef.current?.click()}>
                  <FolderPlus size={13} /> Upload Folder
                </MenuItem>
              </MenuContent>
            </Menu>
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className={`mx-auto w-full ${layout === "cards" ? "max-w-[1440px]" : "max-w-3xl"}`}>
          {searchOpen && searchHits ? (
            <section aria-label="Knowledge search results" aria-live="polite" className="mb-4 overflow-hidden rounded-xl border border-(--border-1) bg-(--card) shadow-card">
              <header className="flex items-center justify-between border-b border-(--border-1) px-3 py-2 text-xs text-(--muted-foreground-2)">
                <span>Matches for <span className="font-medium text-(--fg)">{query.trim()}</span></span>
                <span className="tabular-nums">{searchHits.length} {searchHits.length === 1 ? "passage" : "passages"}</span>
              </header>
              {searchHits.length ? (
                <ol className="divide-y divide-(--border-1) text-sm">
                  {searchHits.map((hit) => (
                    <li key={hit.chunkId} className="group px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-xs font-medium">{hit.sourceName || (hit.sourceKind === "note" ? "Untitled note" : "Untitled file")}</span>
                        <span className={`shrink-0 rounded-full bg-(--surface-subtle) px-2 py-0.5 text-[12px] text-(--muted-foreground-2) ${REVEAL_ON_HOVER}`}>{hit.sourceKind === "note" ? "Note" : "File"}{hit.scope ? ` · ${hit.scope === "workspace" ? "Workspace" : "Personal"}` : ""}</span>
                        {retrievalLabel(hit) ? <span
                          className="shrink-0 rounded-full bg-(--surface-subtle) px-2 py-0.5 text-[12px] text-(--muted-foreground-2)"
                          title={hit.vectorScore === undefined ? "Retrieval channel reported by the search backend." : `Retrieval channel reported by the search backend. Raw vector similarity: ${hit.vectorScore.toFixed(3)}.`}
                        >{retrievalLabel(hit)}</span> : null}
                      </div>
                      <p className="mt-1 line-clamp-3 text-xs leading-5 text-(--muted-foreground-1)"><MarkedSnippet text={hit.text.slice(0, 600)} query={query} /></p>
                    </li>
                  ))}
                </ol>
              ) : <p className="px-3 py-3 text-xs text-(--muted-foreground-2)">No passages match. Files appear here once their ingestion state is done.</p>}
            </section>
          ) : null}

          {listError ? (() => {
            const shown = describeListLoadError(listError, authMode);
            return <LoadErrorState
              message={shown.message}
              onRetry={retryListLoad}
              {...(shown.signIn && onSignIn ? { action: { label: "Sign in again", onClick: onSignIn } } : {})}
            />;
          })() : error ? <LoadErrorState message={error} onRetry={() => void load().catch(reportFilesLoadError)} /> : null}

          {selectedFile && !listError ? renderFileDetail(selectedFile) : null}
          {!selectedFile && !listError ? <section aria-label="File list" onDragOver={(e) => e.preventDefault()} onDrop={(e) => {
            e.preventDefault();
            if (!showArchived) void uploadFiles(e.dataTransfer.files);
          }}>
            <p className="sr-only">Drop files here to upload{folderId ? " into the selected folder" : ""}.</p>
            <nav aria-label="Folder breadcrumb" className="mb-3 flex min-w-0 flex-wrap items-center gap-1 text-xs text-(--muted-foreground-2)">
              {folderTrail.length ? <>
                <button type="button" onClick={() => openFolder("")} className="rounded px-1 py-0.5 transition-colors hover:bg-(--card-hover) hover:text-(--fg) touch:min-h-11">All files</button>
                {folderTrail.map((folder, index) => {
                  const current = index === folderTrail.length - 1;
                  return <span key={folder.id} className="flex min-w-0 items-center gap-1">
                    <span aria-hidden="true" className="text-(--muted-light)">/</span>
                    {current ? <span aria-current="page" className="truncate px-1 py-0.5 font-medium text-(--fg)">{folder.name}</span> : <button type="button" onClick={() => openFolder(folder.id)} className="max-w-40 truncate rounded px-1 py-0.5 transition-colors hover:bg-(--card-hover) hover:text-(--fg) touch:min-h-11 touch:min-w-11">{folder.name}</button>}
                  </span>;
                })}
              </> : <span aria-current="page" className="px-1 py-0.5 font-medium text-(--fg)">All files</span>}
            </nav>
            {uploads.length ? <ul aria-live="polite" className="pb-3 text-xs text-(--muted-foreground-2)">
              {uploads.map((upload) => <li key={upload.id}>
                {upload.name}: {upload.state} · {upload.done} / {upload.total} parts
                {upload.error ? <span role="alert"> — {upload.error}</span> : null}
              </li>)}
            </ul> : null}
            {listLoading ? (
              <div role="status" className="flex min-h-36 items-center justify-center text-xs text-(--muted-light)">Loading files…</div>
            ) : layout === "list" ? (
              <ul className="space-y-0.5 text-sm">
                {shownFolders.map((folder) => <li key={`folder-${folder.id}`} className="group flex items-center gap-3 rounded-md border border-transparent px-3 py-2.5 transition-colors hover:border-(--border-1) hover:bg-(--panel)">
                  <Folder size={15} className="shrink-0 text-amber-700 dark:text-amber-300" />
                  <button type="button" aria-label={`Open folder ${folder.name}`} onClick={() => openFolder(folder.id)} className="min-w-0 flex-1 truncate text-left font-normal leading-relaxed touch:-my-2.5 touch:min-h-11">
                    <span className="block truncate">{folder.name}</span>
                  </button>
                  <span className="shrink-0 text-xs text-(--muted-light)">Folder</span>
                </li>)}
                {shownFiles.slice(0, rowLimit).map((file) => {
                  const canPreview = appPreviewOwner && scope === "personal" && file.scope === "personal" &&
                    file.createdBy?.trim().toLowerCase() === appPreviewOwner &&
                    file.workspaceId === "self-hosted" && file.archivedAt === null && file.mime === "application/json" &&
                    /^file_[a-f0-9]{24}$/.test(file.id) && file.name.endsWith(".app-preview.json");
                  return <li key={file.id} className={canPreview ? "group rounded-md border border-transparent px-3 py-2.5 transition-colors hover:border-(--border-1) hover:bg-(--panel)" : "group relative flex items-center gap-3 rounded-md border border-transparent px-3 py-2.5 transition-colors hover:border-(--border-1) hover:bg-(--panel) touch:max-lg:flex-wrap"}>
                    {selectMode ? <label className="inline-flex shrink-0 items-center justify-center touch:-my-2.5 touch:-ml-3.5 touch:-mr-3 touch:size-11"><input type="checkbox" aria-label={`Select ${file.name}`} checked={selectedIds.has(file.id)} onChange={() => toggleFileSelected(file.id)} className="size-4 accent-(--accent)" /></label> : iconFor(file)}
                    <button type="button" aria-label={showArchived ? `Archived ${file.name}` : `Open ${file.name}`} disabled={showArchived} onClick={() => openFile(file)} className="min-w-0 flex-1 truncate text-left font-normal leading-relaxed disabled:cursor-not-allowed disabled:opacity-60 touch:-my-2.5 touch:min-h-11">
                      <span className="block truncate">{file.name}</span>
                    </button>
                    <div className={`flex shrink-0 items-center gap-3 ${selectMode ? "" : "touch:max-lg:w-full touch:max-lg:justify-end"} ${REVEAL_ON_HOVER} ${canPreview ? "" : ROW_DETAILS_OVERLAY}`}>
                      {!selectMode ? <div className="flex shrink-0 items-center gap-0.5">{fileActions(file)}</div> : null}
                      <span className="hidden shrink-0 text-xs text-(--muted-light) lg:inline">{file.mime ?? "file"}</span>
                      <span className="hidden shrink-0 text-xs text-(--muted-light) sm:inline">{new Date(file.updatedAt).toLocaleDateString()}</span>
                      <span className="hidden shrink-0 text-xs tabular-nums text-(--muted-light) sm:inline">{file.size.toLocaleString()} bytes</span>
                      <span className="shrink-0 rounded-full bg-(--surface-subtle) px-2 py-0.5 text-[12px] leading-4 text-(--muted-foreground-2)">{file.ingestion.state}</span>
                    </div>
                    {canPreview && <div className="basis-full sm:basis-auto"><FileAppPreview key={appPreviewOwner} fileId={file.id} fileName={file.name} /></div>}
                  </li>;
                })}
              </ul>
            ) : (
              <ul className="columns-1 gap-4 gap-x-4 sm:columns-2 lg:columns-3 xl:columns-4">
                {shownFolders.map((folder) => <li key={`folder-${folder.id}`} className="group mb-4 break-inside-avoid overflow-hidden rounded-xl border border-(--border-1) bg-(--card) shadow-card transition-shadow hover:shadow-overlay">
                  <button type="button" aria-label={`Open folder ${folder.name}`} onClick={() => openFolder(folder.id)} className="block w-full text-left">
                    <span className="flex h-28 items-center justify-center bg-(--panel)">
                      <span className="inline-flex size-16 items-center justify-center rounded-lg bg-amber-100 shadow-card dark:bg-amber-950/45"><Folder size={36} className="text-amber-700 dark:text-amber-300" /></span>
                    </span>
                    <span className="block px-3 py-2">
                      <span className="line-clamp-2 text-xs font-medium">{folder.name}</span>
                      <span className="mt-1 block text-[12px] text-(--muted-foreground-2)">Folder</span>
                    </span>
                  </button>
                </li>)}
                {shownFiles.slice(0, rowLimit).map((file) => {
                  const canPreview = appPreviewOwner && scope === "personal" && file.scope === "personal" &&
                    file.createdBy?.trim().toLowerCase() === appPreviewOwner &&
                    file.workspaceId === "self-hosted" && file.archivedAt === null && file.mime === "application/json" &&
                    /^file_[a-f0-9]{24}$/.test(file.id) && file.name.endsWith(".app-preview.json");
                  return <li key={file.id} className="group mb-4 break-inside-avoid overflow-hidden rounded-xl border border-(--border-1) bg-(--card) shadow-card transition-shadow hover:shadow-overlay">
                    <div className="relative flex h-28 items-center justify-center bg-(--panel)">
                      {selectMode ? <label className="absolute left-2.5 top-2.5 z-10 inline-flex items-center justify-center touch:left-0 touch:top-0 touch:size-11"><input type="checkbox" aria-label={`Select ${file.name}`} checked={selectedIds.has(file.id)} onChange={() => toggleFileSelected(file.id)} className="size-4 accent-(--accent)" /></label> : <div className={`absolute right-2 top-2 z-10 flex items-center gap-0.5 rounded-md bg-[color-mix(in_oklch,var(--card)_90%,transparent)] p-0.5 shadow-card touch:right-1 touch:top-1 touch:gap-0 touch:p-0 ${REVEAL_ON_HOVER}`}>{fileActions(file)}</div>}
                      <span className={`inline-flex size-16 items-center justify-center rounded-lg shadow-card ${iconFrameFor(file)}`}>{iconFor(file, 36)}</span>
                    </div>
                    <div className="px-3 py-2">
                      <button type="button" aria-label={showArchived ? `Archived ${file.name}` : `Open ${file.name}`} disabled={showArchived} onClick={() => openFile(file)} className="block w-full text-left disabled:cursor-not-allowed disabled:opacity-60 touch:-mb-1 touch:-mt-2 touch:min-h-11">
                        <span className="line-clamp-2 text-xs font-medium">{file.name}</span>
                      </button>
                      <p className="mt-1 line-clamp-2 text-[12px] text-(--muted-foreground-2)">{file.folderId ? folders.find((folder) => folder.id === file.folderId)?.name ?? "Folder" : "All files"}</p>
                      <p className="mt-1 text-[12px] text-(--muted-light)">{new Date(file.updatedAt).toLocaleDateString("en-US")}</p>
                      {canPreview && <FileAppPreview key={appPreviewOwner} fileId={file.id} fileName={file.name} />}
                    </div>
                  </li>;
                })}
              </ul>
            )}
            {!listLoading && (showArchived ? !shownFiles.length : !shownFiles.length && !shownFolders.length) ? <div role="status" className="flex min-h-36 flex-col items-center justify-center gap-2 text-xs text-(--muted-light)"><FileText size={22} /><span>{nameNeedle ? `No files match “${query.trim()}”` : showArchived ? "No archived files" : folderId ? "This folder is empty" : "No files yet"}</span>{!nameNeedle && !showArchived && !folderId ? <><span className="max-w-xs text-center">Keep the files and notes here that you and your AI employees work with.</span><button type="button" disabled={busy} onClick={() => inputRef.current?.click()} className={viewButtonClass}>Upload a file</button></> : null}{nameNeedle ? <button type="button" onClick={() => setQuery("")} className="rounded-full border border-(--border-1) bg-(--card) px-2.5 py-1 text-xs text-(--fg) transition-colors hover:bg-(--card-hover) touch:min-h-11">Clear search</button> : null}</div> : null}
            {filePage.hasMore && filePage.nextCursor ? <div className="flex justify-center py-3"><button type="button" className="min-h-11 rounded-full border border-(--border-1) px-4 text-sm" disabled={loadingMoreFiles} onClick={() => void loadMoreFiles()}>{loadingMoreFiles ? "Loading…" : "Load more files"}</button></div> : null}
          </section> : null}
        </div>
      </div>
    </div>
  );
}

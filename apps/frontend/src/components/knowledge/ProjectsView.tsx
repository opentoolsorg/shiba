import type {
  KnowledgeFile,
  KnowledgeNote,
  KnowledgeProject,
  KnowledgeProjectDetail,
} from "@shiba/shared";
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import type { AppNavView } from "../AppNavRail";
import { LoadErrorState } from "../LoadErrorState";
import { confirmAction } from "../ui/ConfirmDialog";

const inputClass =
  "h-9 min-h-9 min-w-0 flex-1 rounded-md border border-(--border-1) bg-(--card) px-3 text-base text-(--fg) outline-hidden transition-shadow focus-visible:border-(--border-3) focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_oklch,var(--ring)_20%,transparent)] sm:text-sm touch:min-h-11";
const buttonClass =
  "h-9 min-h-9 shrink-0 rounded-full border border-(--border-1) bg-(--panel) px-4 text-sm text-(--fg) transition-colors hover:bg-(--card-hover) disabled:opacity-50 touch:min-h-11";

async function readJson<T>(response: Response, fallback: string): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error((body as { error?: string }).error ?? fallback);
  return body;
}

function readProjectQuery(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("project");
}

function writeProjectQuery(
  projectId: string | null,
  mode: "push" | "replace" = "push",
  workspaceId?: string | null,
) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (projectId) url.searchParams.set("project", projectId);
  else url.searchParams.delete("project");
  // The workspace selector is half of the link: without it a copy opens in
  // whichever workspace the reader last used, where the project does not exist.
  if (projectId && workspaceId) url.searchParams.set("workspace", workspaceId);
  else url.searchParams.delete("workspace");
  const next = `${url.pathname}${url.search}${url.hash}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next === current) return;
  window.history[mode === "push" ? "pushState" : "replaceState"](null, "", next);
}

export function ProjectsView({
  onNavigate,
  workspaceId,
  workspaceRole,
  actorId,
}: {
  onNavigate?: (view: AppNavView) => void;
  workspaceId?: string | null;
  workspaceRole?: "owner" | "admin" | "member";
  actorId?: string;
} = {}): JSX.Element {
  const [projects, setProjects] = useState<KnowledgeProject[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(() => readProjectQuery());
  const [loadedDetail, setDetail] = useState<KnowledgeProjectDetail | null>(null);
  // Rename and Delete act on what is on screen, so only the selected project may show.
  const detail = loadedDetail?.project.id === selectedId ? loadedDetail : null;
  const [availableFiles, setAvailableFiles] = useState<KnowledgeFile[]>([]);
  const [availableNotes, setAvailableNotes] = useState<KnowledgeNote[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState("");
  const [rename, setRename] = useState("");
  const [fileChoice, setFileChoice] = useState("");
  const [noteChoice, setNoteChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const workspaceHeaders = useMemo(
    () => teamWorkspaceHeaders(workspaceId ?? undefined),
    [workspaceId],
  );

  // Mirrored synchronously so deep-link validation never races the renderer.
  const projectsRef = useRef<KnowledgeProject[]>([]);
  const firstLoadRef = useRef<Promise<unknown> | null>(null);
  /** The selected project, for an answer that comes after the person chose another one. */
  const openId = useRef(selectedId);

  const load = useCallback(async () => {
    const response = await fetch("/api/projects", {
      credentials: "same-origin",
      cache: "no-store",
      headers: workspaceHeaders,
    });
    const body = await readJson<{ projects?: KnowledgeProject[] }>(
      response,
      "Projects unavailable.",
    );
    if (!Array.isArray(body.projects)) throw new Error("Projects unavailable.");
    const loadedProjects = body.projects;
    const firstProjectId = loadedProjects[0]?.id ?? null;
    const requestedProjectId = readProjectQuery();
    projectsRef.current = loadedProjects;
    setProjects(loadedProjects);
    setLoaded(true);
    setSelectedId((current) => {
      // A requested project keeps the benefit of the doubt here: the list is
      // capped at one page, so the detail load — not list membership — decides
      // whether the deep link can be opened.
      if (requestedProjectId) return requestedProjectId;
      if (current && loadedProjects.some((item) => item.id === current)) return current;
      return firstProjectId;
    });
  }, [workspaceHeaders]);

  const loadDetail = useCallback(
    async (projectId: string) => {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        credentials: "same-origin",
        cache: "no-store",
        headers: workspaceHeaders,
      });
      const body = await readJson<KnowledgeProjectDetail>(response, "Project unavailable.");
      if (openId.current !== projectId) return;
      setDetail(body);
      setRename(body.project.name);
      setError(null);
      // A deep-linked project can sit beyond the first list page; once its detail
      // loads it is known to exist here, so the sidebar reflects the selection.
      if (!projectsRef.current.some((item) => item.id === body.project.id)) {
        projectsRef.current = [body.project, ...projectsRef.current];
        setProjects(projectsRef.current);
      }
    },
    [workspaceHeaders],
  );

  const loadLibrary = useCallback(async () => {
    const [personalFiles, workspaceFiles, personalNotes, workspaceNotes] = await Promise.all([
      fetch("/api/files?scope=personal", {
        credentials: "same-origin",
        cache: "no-store",
        headers: workspaceHeaders,
      }).then((r) => readJson<{ files?: KnowledgeFile[] }>(r, "Files unavailable.")),
      fetch("/api/files?scope=workspace", {
        credentials: "same-origin",
        cache: "no-store",
        headers: workspaceHeaders,
      }).then((r) => readJson<{ files?: KnowledgeFile[] }>(r, "Files unavailable.")),
      fetch("/api/notes?scope=personal", {
        credentials: "same-origin",
        cache: "no-store",
        headers: workspaceHeaders,
      }).then((r) => readJson<{ notes?: KnowledgeNote[] }>(r, "Notes unavailable.")),
      fetch("/api/notes?scope=workspace", {
        credentials: "same-origin",
        cache: "no-store",
        headers: workspaceHeaders,
      }).then((r) => readJson<{ notes?: KnowledgeNote[] }>(r, "Notes unavailable.")),
    ]);
    setAvailableFiles([...(personalFiles.files ?? []), ...(workspaceFiles.files ?? [])]);
    setAvailableNotes([...(personalNotes.notes ?? []), ...(workspaceNotes.notes ?? [])]);
  }, [workspaceHeaders]);

  useEffect(() => {
    const request = load().catch((err: unknown) =>
      setError(err instanceof Error ? err.message : "Projects failed to load."),
    );
    firstLoadRef.current ??= request;
  }, [load]);
  useEffect(() => {
    openId.current = selectedId;
    if (!selectedId) return;
    let active = true;
    void (async () => {
      const failure = await loadDetail(selectedId).then(
        () => null,
        (err: unknown) => err,
      );
      if (!failure) return;
      // List membership decides whether this is a load error or a dead deep
      // link, and the list is capped at one page — so the first list load must
      // settle before the miss is believed.
      if (firstLoadRef.current) await firstLoadRef.current.catch(() => undefined);
      if (!active) return;
      if (projectsRef.current.some((item) => item.id === selectedId)) {
        setError(failure instanceof Error ? failure.message : "Project failed to load.");
        return;
      }
      // A link that names another workspace is routed by the app: keep its
      // selectors intact and show what is available here meanwhile.
      const urlWorkspace = new URLSearchParams(window.location.search).get("workspace");
      const foreign = Boolean(urlWorkspace && urlWorkspace !== (workspaceId ?? ""));
      if (!foreign) writeProjectQuery(null, "replace");
      setDetail(null);
      setSelectedId((current) =>
        current === selectedId ? (projectsRef.current[0]?.id ?? null) : current,
      );
    })();
    return () => {
      active = false;
    };
  }, [selectedId, loadDetail, workspaceId]);
  useEffect(() => {
    void loadLibrary().catch(() => {
      /* The picker remains unavailable; project contents still load. */
    });
  }, [loadLibrary]);
  useEffect(() => {
    function syncSelectionFromLocation() {
      // As with the initial load, a requested project is validated by its detail
      // load; it may simply sit beyond the first list page.
      const requestedProjectId = readProjectQuery();
      setSelectedId(requestedProjectId ?? (projects[0]?.id ?? null));
    }
    window.addEventListener("popstate", syncSelectionFromLocation);
    return () => window.removeEventListener("popstate", syncSelectionFromLocation);
  }, [projects]);

  function selectProject(projectId: string) {
    setSelectedId(projectId);
    writeProjectQuery(projectId, "push", workspaceId);
  }

  const unassignedFiles = useMemo(
    () => availableFiles.filter((file) => file.projectId !== selectedId),
    [availableFiles, selectedId],
  );
  const unassignedNotes = useMemo(
    () => availableNotes.filter((note) => note.projectId !== selectedId),
    [availableNotes, selectedId],
  );

  async function mutate(input: RequestInit & { url: string }, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      const headers = new Headers(input.headers);
      for (const [key, value] of Object.entries(workspaceHeaders)) headers.set(key, value);
      const response = await fetch(input.url, { credentials: "same-origin", ...input, headers });
      await readJson(response, fallback);
      await Promise.all([
        load(),
        selectedId ? loadDetail(selectedId) : Promise.resolve(),
        loadLibrary(),
      ]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : fallback);
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    if (!name.trim()) return;
    const response = await fetch("/api/projects", {
      method: "POST",
      credentials: "same-origin",
      headers: { ...workspaceHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    try {
      const body = await readJson<{ project?: KnowledgeProject }>(response, "Create failed.");
      setName("");
      if (body.project) selectProject(body.project.id);
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Create failed.");
    }
  }

  async function setMembership(resourceKind: "file" | "note", resourceId: string, assign: boolean) {
    if (!selectedId) return;
    await mutate(
      {
        url: `/api/projects/${encodeURIComponent(selectedId)}/membership`,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resourceKind, resourceId, assign }),
      },
      assign ? "Could not add the resource." : "Could not remove the resource.",
    );
    setFileChoice("");
    setNoteChoice("");
  }

  const project = detail?.project ?? null;
  const normalizedActorId = actorId?.trim().toLowerCase();
  const canMutateProject =
    !workspaceId ||
    workspaceRole === "owner" ||
    workspaceRole === "admin" ||
    Boolean(project?.createdBy && project.createdBy.trim().toLowerCase() === normalizedActorId);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex min-h-16 shrink-0 flex-col justify-center border-b border-(--border-1) px-6 py-3">
        <h1 className="text-sm leading-5 font-medium">Projects</h1>
        <p className="mt-1 text-xs leading-relaxed text-(--muted-foreground-2)">
          Group files and notes into focused workspaces. Deleting a project keeps every file and
          note.
        </p>
      </header>
      <div className="mx-auto w-full max-w-5xl flex-1 overflow-y-auto px-6 py-6">
        <div className="mb-4 flex max-w-xl gap-2">
          <input
            className={inputClass}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name"
            aria-label="Project name"
          />
          <button
            type="button"
            className={buttonClass}
            disabled={!name.trim()}
            onClick={() => void create()}
          >
            Create
          </button>
        </div>
        {error ? <LoadErrorState message={error} onRetry={() => void load()} /> : null}
        {loaded && !projects.length && !error ? (
          <div className="rounded-md border border-dashed border-(--border-1) px-4 py-8 text-center text-sm">
            <h2 className="font-medium">No projects yet</h2>
            <p className="mt-1 text-(--muted-foreground-2)">
              Name your first project above. A created project appears in this list.
            </p>
          </div>
        ) : null}
        {projects.length ? (
          <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
            <aside aria-label="Project list" className="space-y-2">
              {projects.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectProject(item.id)}
                  aria-current={item.id === selectedId ? "page" : undefined}
                  className={`flex min-h-12 w-full items-center justify-between rounded-md border px-4 text-left text-sm transition-colors ${item.id === selectedId ? "border-(--border-2) bg-(--panel) font-medium" : "border-(--border-1) bg-(--card) hover:bg-(--card-hover)"}`}
                >
                  <span className="truncate">{item.name}</span>
                  <span className="ml-2 shrink-0 rounded-md bg-(--surface-subtle) px-2 py-1 text-xs leading-none text-(--muted-foreground-2)">
                    {(item.fileCount ?? 0) + (item.noteCount ?? 0)}
                  </span>
                </button>
              ))}
            </aside>
            <section
              aria-label="Project detail"
              className="min-w-0 rounded-md border border-(--border-1) p-4"
            >
              {project ? (
                <>
                  <div className="mb-4 flex flex-wrap gap-2">
                    <input
                      className={`${inputClass} max-sm:basis-full`}
                      aria-label="Rename project"
                      value={rename}
                      onChange={(e) => setRename(e.target.value)}
                    />
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={
                        !canMutateProject ||
                        busy ||
                        !rename.trim() ||
                        rename.trim() === project.name
                      }
                      onClick={() =>
                        void mutate(
                          {
                            url: `/api/projects/${encodeURIComponent(project.id)}`,
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ name: rename }),
                          },
                          "Could not rename project.",
                        )
                      }
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={!canMutateProject || busy}
                      onClick={async () => {
                        if (await confirmAction({ title: `Delete ${project.name}?`, description: "Files and notes are kept.", confirmLabel: "Delete project" }))
                          void (async () => {
                            setBusy(true);
                            setError(null);
                            try {
                              const response = await fetch(
                                `/api/projects/${encodeURIComponent(project.id)}`,
                                {
                                  method: "DELETE",
                                  credentials: "same-origin",
                                  headers: workspaceHeaders,
                                },
                              );
                              await readJson(response, "Could not delete project.");
                              if (openId.current === project.id) {
                                writeProjectQuery(null, "replace");
                                setSelectedId(null);
                              }
                              await Promise.all([load(), loadLibrary()]);
                            } catch (err: unknown) {
                              setError(
                                err instanceof Error ? err.message : "Could not delete project.",
                              );
                            } finally {
                              setBusy(false);
                            }
                          })();
                      }}
                    >
                      Delete
                    </button>
                  </div>
                  {!canMutateProject ? (
                    <p className="mb-3 text-xs text-(--muted-foreground-2)">
                      Only the project creator or a workspace owner/admin can change this project.
                    </p>
                  ) : null}
                  <div className="grid gap-4 2xl:grid-cols-2">
                    <section
                      aria-label="Project files"
                      className="min-w-0 rounded-md border border-(--border-1) p-4"
                    >
                      <h2 className="mb-2 font-medium">
                        Files{" "}
                        <span className="text-xs text-(--muted-foreground-2)">
                          {detail?.files.length ?? 0}
                        </span>
                      </h2>
                      <div className="mb-2 flex gap-2">
                        <select
                          aria-label="Choose file to add"
                          className={inputClass}
                          disabled={!canMutateProject}
                          value={fileChoice}
                          onChange={(e) => setFileChoice(e.target.value)}
                        >
                          <option value="">Choose a file…</option>
                          {unassignedFiles.map((file) => (
                            <option key={file.id} value={file.id}>
                              {file.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className={buttonClass}
                          disabled={!canMutateProject || busy || !fileChoice}
                          onClick={() => void setMembership("file", fileChoice, true)}
                        >
                          Add
                        </button>
                      </div>
                      <ul className="divide-y divide-(--border-1) text-sm">
                        {detail?.files.map((file) => (
                          <li
                            key={file.id}
                            className="flex min-h-11 items-center justify-between gap-2 py-2"
                          >
                            <span className="truncate">{file.name}</span>
                            <button
                              type="button"
                              className="shrink-0 text-xs underline underline-offset-2 touch:-my-2 touch:min-h-11 touch:min-w-11"
                              disabled={!canMutateProject || busy}
                              onClick={() => void setMembership("file", file.id, false)}
                            >
                              Remove
                            </button>
                          </li>
                        ))}
                        {!detail?.files.length ? (
                          <li className="py-3 text-sm text-(--muted-foreground-2)">
                            No files in this project.
                          </li>
                        ) : null}
                      </ul>
                    </section>
                    <section
                      aria-label="Project notes"
                      className="min-w-0 rounded-md border border-(--border-1) p-4"
                    >
                      <h2 className="mb-2 font-medium">
                        Notes{" "}
                        <span className="text-xs text-(--muted-foreground-2)">
                          {detail?.notes.length ?? 0}
                        </span>
                      </h2>
                      <div className="mb-2 flex gap-2">
                        <select
                          aria-label="Choose note to add"
                          className={inputClass}
                          disabled={!canMutateProject}
                          value={noteChoice}
                          onChange={(e) => setNoteChoice(e.target.value)}
                        >
                          <option value="">Choose a note…</option>
                          {unassignedNotes.map((note) => (
                            <option key={note.id} value={note.id}>
                              {note.title}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className={buttonClass}
                          disabled={!canMutateProject || busy || !noteChoice}
                          onClick={() => void setMembership("note", noteChoice, true)}
                        >
                          Add
                        </button>
                      </div>
                      <ul className="divide-y divide-(--border-1) text-sm">
                        {detail?.notes.map((note) => (
                          <li
                            key={note.id}
                            className="flex min-h-11 items-center justify-between gap-2 py-2"
                          >
                            <span className="truncate">{note.title}</span>
                            <button
                              type="button"
                              className="shrink-0 text-xs underline underline-offset-2 touch:-my-2 touch:min-h-11 touch:min-w-11"
                              disabled={!canMutateProject || busy}
                              onClick={() => void setMembership("note", note.id, false)}
                            >
                              Remove
                            </button>
                          </li>
                        ))}
                        {!detail?.notes.length ? (
                          <li className="py-3 text-sm text-(--muted-foreground-2)">
                            No notes in this project.
                          </li>
                        ) : null}
                      </ul>
                    </section>
                  </div>
                </>
              ) : (
                <p className="text-sm text-(--muted-foreground-2)">
                  {selectedId ? "Loading project…" : "Choose a project."}
                </p>
              )}
            </section>
          </div>
        ) : null}
        {onNavigate ? (
          <p className="mt-3 text-xs text-(--muted-foreground-2)">
            <button
              type="button"
              className="font-medium text-(--fg) underline underline-offset-2 touch:min-h-11"
              onClick={() => onNavigate("files")}
            >
              Browse files
            </button>
            {" · "}
            <button
              type="button"
              className="font-medium text-(--fg) underline underline-offset-2 touch:min-h-11"
              onClick={() => onNavigate("notes")}
            >
              Open notes
            </button>
          </p>
        ) : null}
      </div>
    </div>
  );
}

import type {
  KnowledgeFile,
  KnowledgeNote,
  KnowledgeProject,
  KnowledgeProjectDetail,
} from "@shiba/shared";
import { skipToken, useQuery } from "@tanstack/react-query";
import { type JSX, useEffect, useMemo, useState } from "react";
import { queryClient, useChange } from "../../query-client";
import { isTemporaryFailure, teamWorkspaceHeaders, teamWorkspaceRequest } from "../../team-workspaces-client";
import type { AppNavView } from "../AppNavRail";
import { LoadErrorState } from "../LoadErrorState";
import { confirmAction } from "../ui/ConfirmDialog";

const inputClass =
  "h-9 min-h-9 min-w-0 flex-1 rounded-md border border-(--border-1) bg-(--card) px-3 text-base text-(--fg) outline-hidden transition-shadow focus-visible:border-(--border-3) focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_oklch,var(--ring)_20%,transparent)] sm:text-sm touch:min-h-11";
const buttonClass =
  "h-9 min-h-9 shrink-0 rounded-full border border-(--border-1) bg-(--panel) px-4 text-sm text-(--fg) transition-colors hover:bg-(--card-hover) disabled:opacity-50 touch:min-h-11";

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
  const [selectedId, setSelectedId] = useState<string | null>(() => readProjectQuery());
  const [name, setName] = useState("");
  /** A typed name for one project. A newer answer does not replace it. */
  const [draft, setDraft] = useState<{ projectId: string; name: string } | null>(null);
  const [fileChoice, setFileChoice] = useState("");
  const [noteChoice, setNoteChoice] = useState("");

  const scope = [workspaceId ?? "personal", "projects"];
  const detailKey = (projectId: string | null) => [...scope, "detail", projectId];
  const request = <T,>(path: string, init: RequestInit) =>
    teamWorkspaceRequest<T>(path, { ...init, headers: teamWorkspaceHeaders(workspaceId ?? undefined) });

  const list = useQuery({
    queryKey: [...scope, "list"],
    queryFn: async ({ signal }) => {
      const { projects } = await request<{ projects?: KnowledgeProject[] }>("/api/projects", { signal });
      if (!Array.isArray(projects)) throw new Error("Projects unavailable.");
      return projects;
    },
  }, queryClient);
  const open = useQuery({
    queryKey: detailKey(selectedId),
    queryFn: selectedId
      ? ({ signal }) => request<KnowledgeProjectDetail>(`/api/projects/${encodeURIComponent(selectedId)}`, { signal })
      : skipToken,
  }, queryClient);
  // When this fails, only the pickers stay empty. The project still shows.
  const library = useQuery({
    queryKey: [...scope, "library"],
    queryFn: async ({ signal }) => {
      const files = (of: string) => request<{ files?: KnowledgeFile[] }>(`/api/files?scope=${of}`, { signal });
      const notes = (of: string) => request<{ notes?: KnowledgeNote[] }>(`/api/notes?scope=${of}`, { signal });
      const [myFiles, teamFiles, myNotes, teamNotes] = await Promise.all([files("personal"), files("workspace"), notes("personal"), notes("workspace")]);
      return {
        files: [...(myFiles.files ?? []), ...(teamFiles.files ?? [])],
        notes: [...(myNotes.notes ?? []), ...(teamNotes.notes ?? [])],
      };
    },
  }, queryClient);
  const change = useChange<{ project?: KnowledgeProject }>(scope);
  const busy = change.isPending;

  const detail = open.data;
  const project = detail?.project ?? null;
  const listed = list.data?.some((item) => item.id === selectedId) ?? false;
  // The list is capped at one page, so a linked project can be missing from it.
  const projects = project && !listed ? [project, ...(list.data ?? [])] : (list.data ?? []);
  const rename = draft && draft.projectId === project?.id ? draft.name : (project?.name ?? "");
  const mayExist = listed || isTemporaryFailure(open.error);
  const error = change.error ?? list.error ?? (mayExist ? open.error : null);

  useEffect(() => {
    if (!list.data) return;
    const rows = list.data;
    // The detail read, and not the list, decides whether a linked project can open.
    const linked = readProjectQuery();
    setSelectedId((current) => linked ?? (rows.some((item) => item.id === current) ? current : (rows[0]?.id ?? null)));
  }, [list.data]);
  // A refused project outside the list is a dead link. The list must settle first.
  const deadLink = open.isError && !open.data && !list.isPending && !mayExist;
  useEffect(() => {
    if (!deadLink) return;
    // A link that names another workspace is routed by the app: keep its
    // selectors intact and show what is available here meanwhile.
    const urlWorkspace = new URLSearchParams(window.location.search).get("workspace");
    const foreign = Boolean(urlWorkspace && urlWorkspace !== (workspaceId ?? ""));
    if (!foreign) writeProjectQuery(null, "replace");
    setSelectedId(list.data?.[0]?.id ?? null);
  }, [deadLink, list.data, workspaceId]);
  useEffect(() => {
    function syncSelectionFromLocation() {
      // As with the initial load, a requested project is validated by its detail
      // load; it may simply sit beyond the first list page.
      const requestedProjectId = readProjectQuery();
      setSelectedId(requestedProjectId ?? (list.data?.[0]?.id ?? null));
    }
    window.addEventListener("popstate", syncSelectionFromLocation);
    return () => window.removeEventListener("popstate", syncSelectionFromLocation);
  }, [list.data]);

  function selectProject(projectId: string) {
    if (change.isError) change.reset();
    setSelectedId(projectId);
    writeProjectQuery(projectId, "push", workspaceId);
  }

  const unassignedFiles = useMemo(
    () => (library.data?.files ?? []).filter((file) => file.projectId !== selectedId),
    [library.data, selectedId],
  );
  const unassignedNotes = useMemo(
    () => (library.data?.notes ?? []).filter((note) => note.projectId !== selectedId),
    [library.data, selectedId],
  );

  function create() {
    if (!name.trim()) return;
    change.mutate({
      send: () => request("/api/projects", { method: "POST", body: JSON.stringify({ name }) }),
      done: (answer) => {
        setName("");
        if (answer.project) selectProject(answer.project.id);
      },
    });
  }

  function renameProject(projectId: string) {
    const sent = draft;
    change.mutate({
      send: () => request(`/api/projects/${encodeURIComponent(projectId)}`, { method: "PATCH", body: JSON.stringify({ name: rename }) }),
      done: ({ project: renamed }) => {
        if (renamed) queryClient.setQueryData<KnowledgeProjectDetail>(detailKey(projectId), (last) => last && { ...last, project: { ...last.project, name: renamed.name } });
        // The person may have typed another name before this answer.
        setDraft((current) => (current === sent ? null : current));
      },
    });
  }

  async function deleteProject({ id, name: title }: KnowledgeProject) {
    if (!(await confirmAction({ title: `Delete ${title}?`, description: "Files and notes are kept.", confirmLabel: "Delete project" }))) return;
    change.mutate({
      send: () => request(`/api/projects/${encodeURIComponent(id)}`, { method: "DELETE" }),
      done: () => {
        queryClient.removeQueries({ queryKey: detailKey(id) });
        // The person may have opened another project before this answer.
        if (readProjectQuery() === id) writeProjectQuery(null, "replace");
        setSelectedId((current) => (current === id ? null : current));
      },
    });
  }

  function setMembership(resourceKind: "file" | "note", resourceId: string, assign: boolean) {
    if (!selectedId) return;
    change.mutate({
      send: () => request(`/api/projects/${encodeURIComponent(selectedId)}/membership`, { method: "POST", body: JSON.stringify({ resourceKind, resourceId, assign }) }),
      done: () => {
        setFileChoice("");
        setNoteChoice("");
      },
    });
  }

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
            disabled={!name.trim() || busy}
            onClick={create}
          >
            Create
          </button>
        </div>
        {error ? <LoadErrorState message={error.message} onRetry={() => { change.reset(); void queryClient.invalidateQueries({ queryKey: scope }); }} /> : null}
        {list.data && !projects.length && !error ? (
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
                      onChange={(e) => setDraft({ projectId: project.id, name: e.target.value })}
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
                      onClick={() => renameProject(project.id)}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={!canMutateProject || busy}
                      onClick={() => void deleteProject(project)}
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
                          onClick={() => setMembership("file", fileChoice, true)}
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
                              onClick={() => setMembership("file", file.id, false)}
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
                          onClick={() => setMembership("note", noteChoice, true)}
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
                              onClick={() => setMembership("note", note.id, false)}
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

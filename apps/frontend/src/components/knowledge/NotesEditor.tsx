import { useEditor } from "@tiptap/react";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { useCallback, useEffect, useEffectEvent, useRef, useState, type JSX } from "react";
import { knowledgeNoteSchema, type KnowledgeNote, type KnowledgeScope } from "@shiba/shared";
import type { AppNavView } from "../AppNavRail";
import { LoadErrorState } from "../LoadErrorState";
import { MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { confirmAction } from "../ui/ConfirmDialog";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../ui/Menu";
import { takeLibraryTarget } from "./library-open-intent";
import { consumeNewNoteIntent } from "./new-note-intent";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { toast } from "sonner";
import { useWorkspaceEvents } from "../../state/workspace-events";
import { optimisticMutation } from "../../state/optimistic";
import { patchNotes } from "../../state/note-events";
import { createCompletionDrivenPoll, documentVisibilityPause, POLL_REQUEST_TIMEOUT_MS } from "../../polling";
import { NoteChatPanel } from "./NoteChatPanel";
import { NoteDocument } from "./NoteDocument";
import { noteEditorExtensions } from "./note-editor-extensions";
import { parseNoteMarkdown, serializeNoteMarkdown } from "./note-markdown";

function editorMarkdown(editor: NonNullable<ReturnType<typeof useEditor>>): string {
  return serializeNoteMarkdown(editor.getJSON());
}

function loadEditorBody(editor: NonNullable<ReturnType<typeof useEditor>>, markdown: string) {
  editor.commands.setContent(parseNoteMarkdown(markdown), { emitUpdate: false });
  return { markdown, doc: editor.state.doc };
}

async function readNoteBody(id: string, workspaceId: string | null) {
  const response = await fetch(`/api/notes/${encodeURIComponent(id)}/body`, { credentials: "same-origin", cache: "no-store", headers: teamWorkspaceHeaders(workspaceId ?? undefined) });
  if (!response.ok) throw new Error("Note body unavailable.");
  return response.text();
}

class NoteVersionConflict extends Error {}

export function NotesEditor({ workspaceId = null, workspaceRole, actorId, memoryAvailable = true, onNavigate, libraryVisit = 0 }: { workspaceId?: string | null; workspaceRole?: "owner" | "admin" | "member"; actorId?: string; /** False where the memory page does not open: a team whose deployment has the Company brain off. */ memoryAvailable?: boolean; onNavigate?: (view: AppNavView) => void; libraryVisit?: number }): JSX.Element {
  const [fromLibrary] = useState(() => takeLibraryTarget("notes"));
  const wantedNote = useRef(fromLibrary?.id);
  const [scope, setScope] = useState<KnowledgeScope>(fromLibrary?.scope ?? "personal");
  const [notes, setNotes] = useState<KnowledgeNote[]>([]);
  const copyingNoteIds = useRef(new Set<string>());
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const [showArchived, setShowArchived] = useState(false);
  const showArchivedRef = useRef(showArchived);
  showArchivedRef.current = showArchived;
  const [archivedNotes, setArchivedNotes] = useState<KnowledgeNote[]>([]);
  const [archivedLoading, setArchivedLoading] = useState(false);
  const [restoringIds, setRestoringIds] = useState<Set<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [title, setTitleState] = useState("Untitled");
  const titleRef = useRef(title);
  const setTitle = useCallback((value: string) => {
    titleRef.current = value;
    setTitleState(value);
  }, []);
  const activeVersionRef = useRef(1);
  const [loading, setLoading] = useState(true);
  const [bodyLoading, setBodyLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [openingMemory, setOpeningMemory] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [saveStatus, setSaveStatus] = useState("Saved");
  const [error, setError] = useState<string | null>(null);
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const saving = useRef<Promise<boolean> | null>(null);
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const bodyReady = useRef(false);
  const savedBody = useRef<{ markdown: string; doc: ProseMirrorNode } | null>(null);
  const [bodyRevision, setBodyRevision] = useState(0);
  const dirty = useRef(false);
  const conflicted = useRef(false);
  const draftRevision = useRef(0);
  const latestSave = useRef<() => Promise<boolean>>(async () => false);
  const eventRevision = useRef(0);
  const pendingIdsRef = useRef(new Set<string>());
  const normalizedActorId = actorId?.trim().toLowerCase();
  const canWriteNote = useCallback((note: KnowledgeNote) => {
    if (!workspaceId || !workspaceRole) return true;
    if (workspaceRole === "owner" || workspaceRole === "admin") return true;
    return Boolean(normalizedActorId && note.createdBy.trim().toLowerCase() === normalizedActorId);
  }, [workspaceId, workspaceRole, normalizedActorId]);

  const context = `${workspaceId}:${scope}`;
  const contextRef = useRef(context);
  contextRef.current = context;
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The unsaved text of a person who left this page. The editor is gone soon after, so the save reads it here. */
  const left = useRef<{ doc: ProseMirrorNode; markdown: string; title: string } | null>(null);
  const editor = useEditor({
    extensions: noteEditorExtensions(),
    content: "<p></p>",
    editable: false,
    shouldRerenderOnTransaction: true,
    onUpdate: () => { if (bodyReady.current) markDirty(); },
  });

  function markDirty() {
    dirty.current = true;
    draftRevision.current++;
    if (conflicted.current) return;
    setSaveStatus("Unsaved changes");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { void latestSave.current(); }, 600);
  }

  const loadNotes = useCallback(async (signal?: AbortSignal) => {
    const revision = eventRevision.current;
    const response = await fetch(`/api/notes?scope=${scope}`, { credentials: "same-origin", cache: "no-store", headers: teamWorkspaceHeaders(workspaceId ?? undefined), signal });
    const body = await response.json() as { notes?: KnowledgeNote[]; error?: string };
    if (!response.ok || !Array.isArray(body.notes)) throw new Error(body.error ?? "Notes unavailable.");
    if (contextRef.current !== context) return;
    const loaded = body.notes;
    setNotes((current) => {
      const rows = new Map(loaded.map((note) => [note.id, note]));
      for (const note of current) {
        const fetched = rows.get(note.id);
        if (pendingIdsRef.current.has(note.id) || (revision !== eventRevision.current && (!fetched || fetched.version <= note.version))) rows.set(note.id, note);
      }
      return [...rows.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    });
    const wanted = loaded.find((note) => note.id === wantedNote.current);
    if (wanted) {
      wantedNote.current = undefined;
      setActiveId(wanted.id); setTitle(wanted.title); activeVersionRef.current = wanted.version;
      return loaded;
    }
    const selected = loaded.find((note) => note.id === activeIdRef.current);
    if (selected && !dirty.current && !pendingIdsRef.current.has(selected.id) && selected.version > activeVersionRef.current) {
      activeVersionRef.current = selected.version;
      setTitle(selected.title); setBodyRevision((value) => value + 1);
    }
    return loaded;
  }, [scope, workspaceId, context, setTitle]);

  useEffect(() => { setLoading(true); void loadNotes().catch((err: unknown) => setError(err instanceof Error ? err.message : "Notes failed to load.")).finally(() => setLoading(false)); }, [loadNotes]);

  const loadArchivedNotes = useCallback(async () => {
    const response = await fetch(`/api/notes/archived?scope=${scope}`, { credentials: "same-origin", cache: "no-store", headers: teamWorkspaceHeaders(workspaceId ?? undefined) });
    const body = await response.json() as { notes?: KnowledgeNote[]; error?: string };
    if (!response.ok || !Array.isArray(body.notes)) throw new Error(body.error ?? "Archived notes unavailable.");
    setArchivedNotes(body.notes.sort((a, b) => (b.archivedAt ?? b.updatedAt) - (a.archivedAt ?? a.updatedAt)));
  }, [scope, workspaceId]);

  useEffect(() => {
    if (!showArchived) return;
    setArchivedLoading(true);
    void loadArchivedNotes()
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Archived notes failed to load."))
      .finally(() => setArchivedLoading(false));
  }, [showArchived, loadArchivedNotes]);

  const live = useWorkspaceEvents({
    workspaceId, enabled: Boolean(workspaceId),
    onEvent: (event) => {
      if (!workspaceId || !event.kind.startsWith("note.")) return;
      eventRevision.current++;
      if (pendingIdsRef.current.has(event.entityId)) return;
      const remainingAfterDelete = event.kind === "note.deleted" ? notesRef.current.filter((note) => note.id !== event.entityId) : [];
      setNotes((current) => patchNotes(current, event, workspaceId, scope));
      const parsedEventNote = knowledgeNoteSchema.safeParse(event.payload?.note);
      if (showArchivedRef.current && parsedEventNote.success) {
        const eventNote = parsedEventNote.data;
        if (eventNote.workspaceId === workspaceId && eventNote.scope === scope && event.kind === "note.deleted" && eventNote.archivedAt) {
          setArchivedNotes((current) => [eventNote, ...current.filter((note) => note.id !== eventNote.id)]
            .sort((a, b) => (b.archivedAt ?? b.updatedAt) - (a.archivedAt ?? a.updatedAt)));
        }
        if (eventNote.id === event.entityId && event.kind === "note.updated" && !eventNote.archivedAt) {
          setArchivedNotes((current) => current.filter((note) => note.id !== eventNote.id));
        }
      }
      if (event.kind === "note.deleted" && event.entityId === activeIdRef.current) {
        const recovery = dirty.current && editor ? { title: titleRef.current.trim() || "Untitled", markdown: editorMarkdown(editor) } : null;
        dirty.current = false;
        conflicted.current = false;
        if (saveTimer.current) clearTimeout(saveTimer.current);
        const next = remainingAfterDelete[0];
        if (next) selectNote(next);
        else {
          bodyReady.current = false;
          savedBody.current = null;
          setActiveId(null);
          setTitle("Untitled");
        }
        if (recovery) {
          void createNote({ title: `${recovery.title} (recovered)`, markdown: recovery.markdown }).then((note) => {
            if (note) toast.info("The note was deleted. Your unsaved draft was recovered as a copy.");
          });
        } else {
          toast.info("The open note was deleted.");
        }
      }
      if (event.entityId === activeIdRef.current && !dirty.current && event.kind === "note.updated") {
        const parsed = knowledgeNoteSchema.safeParse(event.payload?.note);
        const note = parsed.success ? parsed.data : undefined;
        if (note?.scope === scope && note.workspaceId === workspaceId && note.id === event.entityId && note.version > activeVersionRef.current) {
          activeVersionRef.current = note.version;
          setTitle(note.title); setBodyRevision((value) => value + 1);
        }
      }
    },
    onReconnect: () => { void loadNotes().catch(() => {}); },
  });

  useEffect(() => {
    if (live) return;
    const poll = createCompletionDrivenPoll({ intervalMs: 5_000, waitFirst: true, load: () => loadNotes(AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS)), pause: documentVisibilityPause() });
    return () => poll.stop();
  }, [live, loadNotes]);

  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, [scope, workspaceId]);

  // Autosave waits for a pause in the typing. A person who leaves before it must not lose the last words.
  const saveOnLeave = useEffectEvent((closing: boolean) => {
    if (!editor || !dirty.current || !bodyReady.current) return;
    if (!closing) left.current = { doc: editor.state.doc, markdown: draftMarkdown(editor), title: titleRef.current };
    void latestSave.current();
  });
  useEffect(() => {
    left.current = null;
    const onClose = () => saveOnLeave(true);
    window.addEventListener("pagehide", onClose);
    return () => { window.removeEventListener("pagehide", onClose); saveOnLeave(false); };
  }, []);

  useEffect(() => {
    bodyReady.current = false;
    savedBody.current = null;
    dirty.current = false;
    conflicted.current = false;
    if (!editor) return;
    editor.setEditable(false, false);
    if (!activeId) { setBodyLoading(false); return; }
    setBodyLoading(true);
    setSaveStatus("Saved");
    let stopped = false;
    void readNoteBody(activeId, workspaceId)
      .then((markdown) => {
        if (stopped) return;
        savedBody.current = loadEditorBody(editor, markdown);
        bodyReady.current = true;
        const loadedNote = notesRef.current.find((note) => note.id === activeId);
        editor.setEditable(loadedNote ? canWriteNote(loadedNote) : false, false);
        setBodyLoading(false);
      }).catch((cause: unknown) => {
        if (stopped) return;
        setBodyLoading(false);
        setError(cause instanceof Error ? cause.message : "Note body unavailable.");
      });
    return () => { stopped = true; if (saveTimer.current) clearTimeout(saveTimer.current); };
  }, [activeId, workspaceId, bodyRevision, editor, canWriteNote]);

  useEffect(() => {
    if (!editor || !bodyReady.current) return;
    const note = notes.find((item) => item.id === activeId);
    editor.setEditable(note ? canWriteNote(note) : false, false);
  }, [editor, notes, activeId, canWriteNote]);

  useEffect(() => { setNotes([]); setArchivedNotes([]); setActiveId(null); setError(null); }, [scope, workspaceId]);

  function pending(id: string, value: boolean) {
    if (value) pendingIdsRef.current.add(id); else pendingIdsRef.current.delete(id);
    setPendingIds((current) => {
      const next = new Set(current);
      if (value) next.add(id); else next.delete(id);
      return next;
    });
  }

  function draftMarkdown(ed: NonNullable<typeof editor>) {
    const saved = savedBody.current;
    return saved?.doc.eq(ed.state.doc) ? saved.markdown : editorMarkdown(ed);
  }

  async function persist(ed: NonNullable<typeof editor>): Promise<boolean> {
    if (saving.current) return saving.current;
    if (!dirty.current) return true;
    const id = activeIdRef.current;
    if (!id || !bodyReady.current || conflicted.current || id.startsWith("pending:")) return false;
    const stillEditing = () => activeIdRef.current === id && contextRef.current === context && (!ed.isDestroyed || left.current !== null);
    const flushDraft = async () => {
      let previous = notesRef.current.find((note) => note.id === id);
      while (stillEditing() && dirty.current) {
        const { doc, markdown, title } = left.current ?? { doc: ed.state.doc, markdown: draftMarkdown(ed), title: titleRef.current };
        const expectedVersion = activeVersionRef.current;
        const savedRevision = draftRevision.current;
        const beforeSave = previous;
        setSaveStatus("Saving…");
        const saved = await optimisticMutation({
          apply: () => setNotes((current) => current.map((note) => note.id === id ? { ...note, title, updatedAt: Date.now() } : note)),
          commit: async () => {
            const response = await fetch(`/api/notes/${encodeURIComponent(id)}`, {
              method: "PATCH", credentials: "same-origin", headers: { ...teamWorkspaceHeaders(workspaceId ?? undefined), "Content-Type": "application/json" },
              body: JSON.stringify({ title, markdown, expectedVersion }),
              // The browser finishes such a request after the tab closes. It refuses one above 64 KB.
              keepalive: markdown.length < 20_000,
            });
            if (response.status === 409) throw new NoteVersionConflict();
            const body = await response.json() as { note?: KnowledgeNote; error?: string };
            if (!response.ok || !body.note) throw new Error(body.error ?? "Autosave failed.");
            return body.note;
          },
          reconcile: (note) => {
            if (contextRef.current !== context) return;
            if (stillEditing()) {
              savedBody.current = { markdown, doc };
              activeVersionRef.current = note.version;
              if (draftRevision.current === savedRevision) dirty.current = false;
            }
            setNotes((current) => current.map((item) => item.id === id ? note : item));
          },
          rollback: () => {
            if (beforeSave && contextRef.current === context) setNotes((current) => current.map((note) => note.id === id ? beforeSave : note));
          },
          onError: (cause) => {
            if (!stillEditing()) return;
            if (left.current) {
              toast.error("Your last change to the note could not be saved.");
            } else if (cause instanceof NoteVersionConflict) {
              conflicted.current = true;
              if (saveTimer.current) clearTimeout(saveTimer.current);
            } else {
              toast.error("Note could not be saved. Your draft is still in the editor.");
            }
          },
        });
        if (!saved) {
          if (stillEditing()) setSaveStatus(conflicted.current ? "Version conflict" : "Save failed");
          return false;
        }
        previous = saved;
      }
      if (!stillEditing()) return false;
      setSaveStatus("Saved");
      return true;
    };
    pending(id, true);
    saving.current = flushDraft().finally(() => {
      pending(id, false);
      saving.current = null;
    });
    return saving.current;
  }

  latestSave.current = async () => editor ? persist(editor) : !dirty.current;

  // Resolves true once nothing unsaved remains, so callers never navigate away from a draft that failed to save.
  async function saveDraft(): Promise<boolean> {
    const id = activeIdRef.current;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    do {
      if (!await latestSave.current()) return false;
      if (contextRef.current !== context || activeIdRef.current !== id || editor?.isDestroyed) return false;
    } while (dirty.current);
    return true;
  }

  async function openMemory() {
    if (!onNavigate || openingMemory) return;
    if (!dirty.current && !saving.current) { onNavigate("memory"); return; }
    setOpeningMemory(true);
    try {
      if (await saveDraft()) onNavigate("memory");
    } finally {
      setOpeningMemory(false);
    }
  }

  async function createNote(draft = { title: "Untitled", markdown: "" }) {
    const id = `pending:${crypto.randomUUID()}`;
    const now = Date.now();
    const optimistic: KnowledgeNote = {
      id, workspaceId: workspaceId ?? "", scope, title: draft.title, sha256: "", projectId: null,
      version: 1, createdBy: "", createdAt: now, updatedAt: now, ingestion: { state: "pending" },
    };
    pending(id, true);
    const created = await optimisticMutation({
      apply: () => setNotes((current) => [optimistic, ...current]),
      commit: async () => {
        const response = await fetch(`/api/notes?scope=${scope}`, {
          method: "POST", credentials: "same-origin", headers: { ...teamWorkspaceHeaders(workspaceId ?? undefined), "Content-Type": "application/json" },
          body: JSON.stringify(draft),
        });
        const body = await response.json() as { note?: KnowledgeNote; error?: string };
        if (!response.ok || !body.note) throw new Error(body.error ?? "Create note failed.");
        return body.note;
      },
      reconcile: (note) => {
        if (contextRef.current !== context) return;
        setNotes((current) => [note, ...current.filter((item) => item.id !== id && item.id !== note.id)]);
      },
      rollback: () => setNotes((current) => current.filter((note) => note.id !== id)),
      onError: () => toast.error("Note could not be created."),
    });
    pending(id, false);
    return created;
  }

  function selectNote(note: KnowledgeNote) {
    setActiveId(note.id); setTitle(note.title); activeVersionRef.current = note.version;
  }

  async function openNote(note: KnowledgeNote) {
    if (activeIdRef.current === note.id) return;
    if (dirty.current && !await saveDraft()) return;
    selectNote(note);
  }

  // Palette navigation can arrive while this editor is already mounted.
  // Treat it like an ordinary note switch, not a remount (which would discard
  // an unresolved version-conflict draft).
  const librarySequence = useRef(0);
  const openLibraryNote = useEffectEvent(async () => {
    const target = takeLibraryTarget("notes");
    if (!target) return;
    const sequence = ++librarySequence.current;
    const currentId = activeIdRef.current;
    const stillCurrent = () => librarySequence.current === sequence && contextRef.current === context && activeIdRef.current === currentId;
    const targetScope = target.scope ?? scope;
    if (targetScope === scope && target.id === currentId) return;
    if (targetScope !== scope) {
      if ((dirty.current || saving.current) && !await saveDraft()) return;
      if (!stillCurrent()) return;
      wantedNote.current = target.id;
      setShowArchived(false);
      setScope(targetScope);
      return;
    }
    const note = notesRef.current.find((row) => row.id === target.id) ?? (await loadNotes().catch((err: unknown) => {
      if (stillCurrent()) setError(err instanceof Error ? err.message : "Notes failed to load.");
      return undefined;
    }))?.find((row) => row.id === target.id);
    if (!stillCurrent() || !note) return;
    if ((dirty.current || saving.current) && !await saveDraft()) return;
    if (!stillCurrent()) return;
    setShowArchived(false);
    selectNote(note);
  });
  useEffect(() => { void openLibraryNote(); }, [libraryVisit]);

  async function newNote() {
    if (creating || (dirty.current && !await saveDraft())) return;
    setCreating(true);
    try {
      const note = await createNote();
      if (note && contextRef.current === context) selectNote(note);
    }
    finally { setCreating(false); }
  }

  async function deleteNote(note: KnowledgeNote) {
    if (note.id.startsWith("pending:") || !canWriteNote(note)) return;
    const previousNotes = notesRef.current;
    const remaining = previousNotes.filter((item) => item.id !== note.id);
    setNotes(remaining);
    if (activeIdRef.current === note.id) {
      dirty.current = false;
      conflicted.current = false;
      const next = remaining[0];
      if (next) selectNote(next);
      else {
        setActiveId(null);
        setTitle("Untitled");
      }
    }
    try {
      const response = await fetch(`/api/notes/${encodeURIComponent(note.id)}`, {
        method: "DELETE", credentials: "same-origin", headers: teamWorkspaceHeaders(workspaceId ?? undefined),
      });
      if (!response.ok) throw new Error("Delete note failed.");
    } catch {
      if (contextRef.current === context) setNotes(previousNotes);
      toast.error("Note could not be deleted.");
    }
  }

  async function copyNoteToWorkspace(note: KnowledgeNote) {
    if (copyingNoteIds.current.has(note.id)) return;
    copyingNoteIds.current.add(note.id);
    try {
      await runCopyNoteToWorkspace(note);
    } finally {
      copyingNoteIds.current.delete(note.id);
    }
  }

  async function runCopyNoteToWorkspace(note: KnowledgeNote) {
    const title = note.title || "Untitled";
    const confirmed = await confirmAction({
      title: `Copy ${title} to the workspace?`,
      description: "Workspace members will see the copy. The original stays personal, and changes to either one never reach the other.",
      confirmLabel: "Copy to workspace",
    });
    if (!confirmed) return;
    try {
      const response = await fetch(`/api/notes/${encodeURIComponent(note.id)}/copy-to-workspace`, {
        method: "POST", credentials: "same-origin", headers: teamWorkspaceHeaders(workspaceId ?? undefined),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error ?? "Note could not be copied to the workspace.");
      }
      toast.success(response.status === 200 ? `${title} is already in the workspace.` : `Copied ${title} to the workspace.`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Note could not be copied to the workspace.");
    }
  }

  function restoring(id: string, value: boolean) {
    setRestoringIds((current) => {
      const next = new Set(current);
      if (value) next.add(id); else next.delete(id);
      return next;
    });
  }

  async function openArchivedView() {
    if (showArchived) return;
    if (dirty.current && !await saveDraft()) return;
    setShowArchived(true);
  }

  async function restoreArchivedNote(note: KnowledgeNote) {
    if (!canWriteNote(note) || restoringIds.has(note.id)) return;
    restoring(note.id, true);
    try {
      const response = await fetch(`/api/notes/${encodeURIComponent(note.id)}/restore`, {
        method: "POST", credentials: "same-origin", headers: teamWorkspaceHeaders(workspaceId ?? undefined),
      });
      const body = await response.json().catch(() => null) as { note?: KnowledgeNote; error?: string } | null;
      const restoredNote = body?.note;
      if (!response.ok || !restoredNote) throw new Error(body?.error ?? "Restore note failed.");
      setArchivedNotes((current) => current.filter((item) => item.id !== note.id));
      setNotes((current) => [restoredNote, ...current.filter((item) => item.id !== restoredNote.id)]
        .sort((a, b) => b.updatedAt - a.updatedAt));
      toast.info("Note restored.");
    } catch {
      toast.error("Note could not be restored.");
    } finally {
      restoring(note.id, false);
    }
  }

  const newNoteRef = useRef(newNote);
  newNoteRef.current = newNote;
  const queuedNoteScope = useRef<"personal" | "workspace" | null>(null);
  useEffect(() => {
    const consumedScope = consumeNewNoteIntent();
    if (consumedScope) queuedNoteScope.current = consumedScope;
    if (queuedNoteScope.current && queuedNoteScope.current !== scope) setScope(queuedNoteScope.current);
  }, []);
  useEffect(() => {
    if (!queuedNoteScope.current || queuedNoteScope.current !== scope) return;
    queuedNoteScope.current = null;
    void newNoteRef.current();
  }, [scope]);

  async function recoverConflict(action: "copy" | "reload") {
    const id = activeIdRef.current;
    if (!editor || !id || !conflicted.current || recovering) return;
    const revision = draftRevision.current;
    const isCurrent = () => contextRef.current === context && activeIdRef.current === id;
    setRecovering(true);
    try {
      if (action === "copy") {
        const note = await createNote({ title: `${titleRef.current.trim() || "Untitled"} (copy)`, markdown: draftMarkdown(editor) });
        if (note && isCurrent()) {
          if (draftRevision.current === revision) selectNote(note);
          else toast.info("Draft copied. Your newer changes are still in the editor.");
        }
        return;
      }
      const response = await fetch(`/api/notes/${encodeURIComponent(id)}`, {
        credentials: "same-origin", cache: "no-store", headers: teamWorkspaceHeaders(workspaceId ?? undefined),
      });
      if (!response.ok) throw new Error("Note unavailable.");
      const { note } = await response.json() as { note?: KnowledgeNote };
      if (note?.id !== id) throw new Error("Note unavailable.");
      const markdown = await readNoteBody(id, workspaceId);
      if (!isCurrent()) return;
      if (draftRevision.current !== revision) {
        toast.info("The draft changed while reloading and was kept.");
        return;
      }
      savedBody.current = loadEditorBody(editor, markdown);
      activeVersionRef.current = note.version;
      setTitle(note.title);
      setNotes((current) => current.map((item) => item.id === id && item.version <= note.version ? note : item));
      conflicted.current = false;
      dirty.current = false;
      setSaveStatus("Saved");
    } catch {
      if (isCurrent()) toast.error("Could not reload the latest note. Your draft is still in the editor.");
    } finally {
      setRecovering(false);
    }
  }

  const activeNotesList = loading && !notes.length
    ? <div role="status" aria-label="Loading notes" className="space-y-2 p-2">{[0, 1, 2].map((i) => <div key={i} className="h-6 rounded-md bg-(--surface-subtle) motion-safe:animate-pulse" />)}</div>
    : notes.length
      ? <ul className="space-y-0.5">{notes.map((note) => <li key={note.id} className={`group flex items-center justify-between rounded-md transition-colors ${pendingIds.has(note.id) ? "opacity-60" : ""} ${activeId === note.id ? "bg-(--surface-subtle) text-(--fg)" : "text-(--knowledge-muted) hover:bg-(--surface-subtle) hover:text-(--fg)"}`} aria-busy={pendingIds.has(note.id)}>
        <button type="button" disabled={note.id.startsWith("pending:")} aria-current={activeId === note.id ? "page" : undefined} onClick={() => void openNote(note)} className="min-w-0 flex-1 truncate rounded-l-md px-2.5 py-1.5 text-left text-xs touch:min-h-11">{note.title || "Untitled"}</button>
        {note.scope === "personal" && !note.id.startsWith("pending:") ? <Menu>
          <MenuTrigger aria-label={`More actions for ${note.title || "Untitled"}`} title="More actions" className="inline-flex size-11 shrink-0 items-center justify-center rounded-md transition-opacity hover:bg-(--border-1) focus-visible:opacity-100 [@media(hover:hover)]:size-7 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100">
            <MoreHorizontal size={13} />
          </MenuTrigger>
          <MenuContent align="end" aria-label={`Actions for ${note.title || "Untitled"}`} className="w-52 text-xs">
            <MenuItem value="copy-to-workspace" onSelect={() => void copyNoteToWorkspace(note)}>Copy to workspace</MenuItem>
          </MenuContent>
        </Menu> : null}
        {canWriteNote(note) ? <button type="button" aria-label={`Delete ${note.title || "Untitled"}`} title="Delete note" disabled={note.id.startsWith("pending:")} onClick={(event) => { event.stopPropagation(); void deleteNote(note); }} className="mr-1 inline-flex shrink-0 items-center justify-center rounded-sm p-1 opacity-0 transition-opacity hover:bg-(--border-1) focus:opacity-100 group-hover:opacity-100 disabled:opacity-0 touch:size-11 touch:enabled:opacity-100"><Trash2 size={11} /></button> : null}
      </li>)}</ul>
      : <p className="p-2 text-xs text-(--knowledge-muted)">No notes yet</p>;

  const archivedNotesList = archivedLoading && !archivedNotes.length
    ? <div role="status" aria-label="Loading archived notes" className="space-y-2 p-2">{[0, 1, 2].map((i) => <div key={i} className="h-6 rounded-md bg-(--surface-subtle) motion-safe:animate-pulse" />)}</div>
    : archivedNotes.length
      ? <ul className="space-y-0.5">{archivedNotes.map((note) => {
        const noteTitle = note.title || "Untitled";
        return <li key={note.id} className="flex items-center justify-between rounded-md px-2.5 py-1.5 text-xs text-(--knowledge-muted)" aria-busy={restoringIds.has(note.id)}>
          <div className="min-w-0 flex-1">
            <p className="truncate">{noteTitle}</p>
            <p className="text-[12px]">Archived</p>
          </div>
          {canWriteNote(note) ? <button type="button" aria-label={`Restore ${noteTitle}`} disabled={restoringIds.has(note.id)} onClick={() => void restoreArchivedNote(note)} className="ml-2 min-h-11 shrink-0 rounded-full border border-(--border-1) px-2 text-xs text-(--fg) disabled:opacity-50">Restore</button> : null}
        </li>;
      })}</ul>
      : <p className="p-2 text-xs text-(--knowledge-muted)">No archived notes</p>;

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <div data-testid="notes-workspace" className="flex min-h-0 min-w-0 flex-1 flex-col bg-(--card) text-(--fg) md:flex-row">
        <aside data-testid="secondary-panel" aria-label="Notes" className="flex w-full shrink-0 flex-col border-b border-(--border-1) bg-(--sidebar-surface) md:w-52 md:border-b-0 md:border-r">
          <div className="flex min-h-16 items-center gap-2 border-b border-(--border-1) px-3">
            {showArchived ? <span className="flex-1 px-1 text-xs font-medium text-(--knowledge-muted)">Archived notes</span> : <button type="button" disabled={creating} className="flex flex-1 items-center gap-2 rounded-xl border border-(--border-1) bg-(--card) px-3 py-2 text-left text-xs disabled:opacity-50 touch:min-h-11" onClick={() => void newNote()}><Plus size={13} /> New note</button>}
          </div>
          <div className="flex gap-1 border-b border-(--border-1) px-3 py-2">
            <button type="button" aria-pressed={!showArchived} onClick={() => setShowArchived(false)} className={`min-h-11 flex-1 rounded-full px-2 text-xs ${showArchived ? "text-(--knowledge-muted)" : "bg-(--surface-subtle) text-(--fg)"}`}>Active</button>
            <button type="button" aria-pressed={showArchived} onClick={() => void openArchivedView()} className={`min-h-11 flex-1 rounded-full px-2 text-xs ${showArchived ? "bg-(--surface-subtle) text-(--fg)" : "text-(--knowledge-muted)"}`}>Archived</button>
          </div>
          <label className="px-3 py-2 text-xs text-(--knowledge-muted)">Scope
            <select aria-label="Scope" className="ml-2 rounded-xl border border-(--border-1) bg-(--card) p-1 touch:min-h-11" value={scope} onChange={(event) => {
              const next = event.target.value as KnowledgeScope;
              if (!dirty.current) setScope(next);
              else void saveDraft().then((clean) => { if (clean) setScope(next); });
            }}><option value="personal">Personal</option><option value="workspace">Workspace</option></select>
          </label>
          <div className="max-h-48 overflow-y-auto p-2 md:max-h-none md:flex-1">
            {showArchived ? archivedNotesList : activeNotesList}
          </div>
        </aside>
        <section data-testid="note-editor" aria-label="Note editor" className="relative flex min-h-112 min-w-0 flex-1 flex-col">
          {showArchived ? <div className="flex min-h-0 flex-1 flex-col">
            {error && <LoadErrorState message={error} onRetry={() => {
              setError(null);
              void loadArchivedNotes().catch((err: unknown) => setError(err instanceof Error ? err.message : "Archived notes failed to load."));
            }} />}
            <div className="flex flex-1 items-center justify-center px-6 py-16 text-center"><div>
              <h1 className="mb-2 text-3xl font-normal" style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}>archived notes</h1>
              <p className="max-w-sm text-sm text-(--knowledge-muted)">Archived notes are read-only here. Restore a note to edit it again.</p>
            </div></div>
          </div> : <>
          {saveStatus === "Version conflict" && <div className="border-b border-(--border-1) px-5 py-2 text-sm">
            <p role="alert">This note changed elsewhere. Your draft is still here.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={recovering} className="min-h-11 px-2 underline disabled:opacity-50" onClick={() => void recoverConflict("copy")}>Save draft as a copy</button>
              <button type="button" disabled={recovering} className="min-h-11 px-2 underline disabled:opacity-50" onClick={() => void recoverConflict("reload")}>Discard draft and reload</button>
            </div>
          </div>}
          {error && <LoadErrorState message={error} onRetry={() => {
            setError(null);
            if (!dirty.current) setBodyRevision((value) => value + 1);
            void loadNotes().catch((err: unknown) => setError(err instanceof Error ? err.message : "Notes failed to load."));
          }} />}
          {activeId && editor ? <NoteDocument editor={editor} notes={notes} title={title} loading={bodyLoading} saveStatus={activeId && notes.find((note) => note.id === activeId && !canWriteNote(note)) ? "Read-only" : saveStatus} readOnly={Boolean(activeId && notes.find((note) => note.id === activeId && !canWriteNote(note)))}
            chatOpen={chatOpen} onToggleChat={() => setChatOpen((open) => !open)}
            onTitleChange={(value) => { setTitle(value); markDirty(); }} onSave={async () => { await saveDraft(); }} /> : <div className="flex flex-1 items-center justify-center px-6 py-16 text-center"><div>
              <h1 className="mb-2 text-3xl font-normal" style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}>notes</h1>
              <p className="mb-4 text-sm text-(--knowledge-muted)">Select a note or create a new one</p>
              <button type="button" disabled={creating} onClick={() => void newNote()} className="inline-flex items-center gap-2 rounded-full border border-(--border-1) px-3 py-2 text-sm touch:min-h-11"><Plus size={14} /> New Note</button>
            </div></div>}
          {onNavigate && memoryAvailable && <p className="shrink-0 border-t border-(--border-1) py-1 pl-5 pr-20 text-xs text-(--knowledge-muted)">
            Notes are not memory until you add them as a source.{" "}
            <button type="button" disabled={openingMemory} className="min-h-11 font-medium text-(--fg) underline underline-offset-2 disabled:opacity-50" onClick={() => void openMemory()}>Save reviewed text as a memory source</button>
          </p>}
          </>}
        </section>
      </div>
      {activeId ? <div hidden={!chatOpen || showArchived} className={chatOpen && !showArchived ? "border-t border-(--border-1) p-3 lg:border-l lg:border-t-0" : "hidden"}>
        <NoteChatPanel key={`${workspaceId}:${scope}:${activeId}`} noteId={activeId} notes={notes} scope={scope} workspaceId={workspaceId} disabled={bodyLoading || !editor || Boolean(activeId && notes.find((note) => note.id === activeId && !canWriteNote(note)))} getDraftBody={() => (editor ? editorMarkdown(editor).slice(0, 24000) : "")} onAdd={(text) => {
          if (!editor || !bodyReady.current) return;
          // Parsed, not inserted as plain text: the serializer escapes literal Markdown characters.
          editor.commands.insertContentAt(editor.state.doc.content.size, parseNoteMarkdown(text).content ?? []);
        }} />
      </div> : null}
    </div>
  );
}

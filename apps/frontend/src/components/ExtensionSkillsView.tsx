import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type MouseEvent } from "react";
import {
  Archive,
  Check,
  ChevronRight,
  Eye,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Users,
  UserRound,
  X,
} from "lucide-react";
import { SegmentedControlItem, SegmentedControlRoot, SegmentedControlSelection } from "./ui/Tabs";
import type { ExtensionSkillRecord, ExtensionSkillScope, ExtensionSkillView } from "@shiba/shared";
import {
  ExtensionSkillRequestError,
  archiveExtensionSkill,
  createExtensionSkill,
  deleteExtensionSkill,
  fetchExtensionSkills,
  moveExtensionSkill,
  restoreExtensionSkill,
  updateExtensionSkill,
} from "../extension-skills";
import { EmptyState, type Scope } from "./ui/ContextPanel";
import { Dialog, DialogBackdrop, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/Dialog";

const VIEWS: Array<{ id: ExtensionSkillView; label: string }> = [
  { id: "personal", label: "Personal" },
  { id: "workspace", label: "Workspace" },
  { id: "archived", label: "Archived" },
];

interface FormValues {
  name: string;
  description: string;
  instructions: string;
  enabled: boolean;
}

interface DialogState {
  mode: "create" | "edit";
  skill?: ExtensionSkillRecord;
}


export function ExtensionSkillsView({
  onOpenRunSkills,
  embedded = false,
  scope = "personal",
  workspaceId,
  canManage = true,
}: {
  onOpenRunSkills?: () => void;
  embedded?: boolean;
  scope?: Scope;
  workspaceId?: string;
  canManage?: boolean;
} = {}): JSX.Element {
  const [view, setView] = useState<ExtensionSkillView>(workspaceId || scope === "workspace" ? "workspace" : "personal");
  const [skills, setSkills] = useState<ExtensionSkillRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const loadGeneration = useRef(0);
  const controller = useRef(new AbortController());
  const requestScope = () => ({ workspaceId, signal: controller.current.signal });
  useEffect(() => { const abort = new AbortController(); controller.current = abort; return () => { abort.abort(); }; }, []);

  const load = useCallback(async () => {
    const generation = ++loadGeneration.current;
    setLoading(true);
    setLoadError(null);
    try {
      const rows = await fetchExtensionSkills(view, { workspaceId, signal: controller.current.signal });
      if (generation === loadGeneration.current) setSkills(rows);
    } catch (cause) {
      if (generation === loadGeneration.current) {
        setSkills([]);
        setDialog(null);
        setLoadError(cause instanceof Error ? cause.message : "Skills could not be loaded.");
      }
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  }, [view, workspaceId]);

  useEffect(() => {
    void load();
    return () => {
      loadGeneration.current += 1;
    };
  }, [load]);

  const filteredSkills = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return skills;
    return skills.filter((skill) =>
      [skill.name, skill.description, skill.instructions]
        .join(" ")
        .toLocaleLowerCase()
        .includes(needle)
    );
  }, [skills, query]);

  const clearRevoked = (cause: unknown) => {
    if (workspaceId && cause instanceof ExtensionSkillRequestError && [401, 403, 404].includes(cause.status)) { setSkills([]); setDialog(null); }
  };

  const save = async (values: FormValues) => {
    if (!dialog) return;
    setMutationError(null);
    try {
      if (dialog.mode === "create") {
        await createExtensionSkill({
          name: values.name || "New Skill",
          description: values.description,
          instructions: values.instructions,
          enabled: workspaceId ? false : values.enabled,
          scope: view === "workspace" ? "workspace" : "personal",
        }, requestScope());
      } else if (dialog.skill) {
        await updateExtensionSkill(dialog.skill._id, { ...values, ...(workspaceId ? { expectedVersion: dialog.skill.version } : {}) }, requestScope());
      }
      await load();
      setNotice(dialog.mode === "create" ? workspaceId ? "Team skill created disabled. Review its instructions, then enable it separately." : "Skill created." : "Skill saved.");
    } catch (cause) {
      clearRevoked(cause);
      setMutationError(cause instanceof Error ? cause.message : "Skill could not be saved.");
      throw cause;
    }
  };

  const remove = async (skill: ExtensionSkillRecord) => {
    setMutationError(null);
    try {
      await deleteExtensionSkill(skill._id, requestScope());
      await load();
      setNotice("Skill deleted.");
    } catch (cause) {
      clearRevoked(cause);
      setMutationError(cause instanceof Error ? cause.message : "Skill could not be deleted.");
      throw cause;
    }
  };

  const perform = async (skill: ExtensionSkillRecord, operation: () => Promise<void>, message: string) => {
    setBusyId(skill._id);
    setMutationError(null);
    try {
      await operation();
      await load();
      setDialog(null);
      setNotice(message);
    } catch (cause) {
      clearRevoked(cause);
      setMutationError(cause instanceof Error ? cause.message : "Skill could not be updated.");
    } finally {
      setBusyId(null);
    }
  };

  const toggle = async (skill: ExtensionSkillRecord, event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const enabled = !skill.enabled;
    setBusyId(skill._id);
    setMutationError(null);
    setNotice(null);
    setSkills((current) => current.map((item) => (item._id === skill._id ? { ...item, enabled } : item)));
    try {
      await updateExtensionSkill(skill._id, { enabled, ...(workspaceId ? { expectedVersion: skill.version } : {}) }, requestScope());
      await load();
      setNotice(enabled ? `Enabled “${skill.name}”.` : `Disabled “${skill.name}”.`);
    } catch (cause) {
      setSkills((current) => current.map((item) => item._id === skill._id ? { ...item, enabled: skill.enabled } : item));
      clearRevoked(cause);
      setMutationError(cause instanceof Error ? cause.message : "Skill state could not be saved.");
    } finally {
      setBusyId(null);
    }
  };

  const canCreate = view !== "archived" && canManage;
  const scopeCrumb = scope === "workspace" || view === "workspace" ? "Workspace" : "Personal";
  const crumbs = [scopeCrumb, "Extensions", "Skills"];

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex h-12 min-h-[48px] shrink-0 items-center justify-between border-b border-[var(--border-1)] px-4 select-none">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 min-w-0">
          <ol className="flex items-center gap-1.5 min-w-0">
            {crumbs.map((crumb, idx) => {
              const isLast = idx === crumbs.length - 1;
              return (
                <li key={`${crumb}-${idx}`} className="flex items-center gap-1.5 min-w-0">
                  {idx > 0 ? (
                    <ChevronRight className="size-3.5 text-[var(--muted-foreground-1)] shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  ) : null}
                  <span
                    className={isLast ? "truncate text-[14px] font-medium text-[var(--fg)]" : "truncate text-[14px] text-[var(--muted-foreground-1)]"}
                    aria-current={isLast ? "page" : undefined}
                  >
                    {crumb}
                  </span>
                </li>
              );
            })}
          </ol>
        </nav>

        <div className="flex items-center gap-2">
          {onOpenRunSkills ? (
            <button
              type="button"
              onClick={onOpenRunSkills}
              className="inline-flex min-h-11 items-center rounded-md border border-[var(--border-1)] px-2.5 text-xs font-medium text-[var(--muted-foreground-1)] hover:bg-[var(--panel)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              Run-attached skills
            </button>
          ) : null}
          {canCreate ? (
            <button
              type="button"
              onClick={() => {
                setMutationError(null);
                setDialog({ mode: "create" });
              }}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--fg)] px-3 text-xs font-medium text-[var(--bg)] shadow-sm hover:bg-zinc-800 dark:hover:bg-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              <Plus className="size-3.5" /> New Skill
            </button>
          ) : null}
        </div>
      </header>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--border-1)] px-4 py-2.5">
        <SegmentedControlRoot
          aria-label="Skill scope"
          value={view}
          onValueChange={(next) => {
            if (!next) return;
            setView(next as ExtensionSkillView);
            setNotice(null);
            setMutationError(null);
          }}
          className="flex-wrap rounded-md bg-[var(--panel)]"
        >
          <SegmentedControlSelection />
          {VIEWS.map((item) => (
            <SegmentedControlItem key={item.id} value={item.id} className="rounded px-3 text-xs font-medium data-[checked]:bg-white data-[checked]:shadow-sm dark:data-[checked]:bg-zinc-900">
              {item.label}
            </SegmentedControlItem>
          ))}
        </SegmentedControlRoot>

        <div className="relative ml-auto flex min-w-0 flex-[1_1_12rem] items-center sm:grow-0">
          <Search className="pointer-events-none absolute left-2.5 size-3.5 text-[var(--muted-foreground-1)]" />
          <input
            aria-label="Search skills"
            placeholder="Search skills…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="min-h-11 w-full min-w-0 rounded-md border border-[var(--border-1)] bg-[var(--panel)] pl-8 pr-2.5 text-xs text-[var(--fg)] placeholder:text-[var(--muted-foreground-3)] focus:border-[var(--border-3)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 lg:px-6">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
          <aside aria-label="Using skills with employees" className="rounded-lg border border-[var(--border-1)] bg-[var(--surface-subtle)] p-3.5 text-xs text-[var(--muted-foreground-1)]">
            <p className="font-medium text-[var(--fg)]">Skills for your employees</p>
            <p className="mt-1">
              Enabled skills can be discovered and read during Work, including connected app tasks. Personal skills stay with your account; Workspace skills are shared with workspace members. Disabled and archived skills are unavailable to agents.
            </p>
            <p className="mt-1.5">
              Review instructions before enabling them. Skills provide guidance; app connections, tool grants and human approvals are configured separately. For an approved coding run, use Run-attached skills to review, activate and pin a specific version.
            </p>
          </aside>

          {notice ? <p role="status" className="text-xs font-medium text-emerald-600 dark:text-emerald-400">{notice}</p> : null}
          {mutationError ? <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">{mutationError}</p> : null}
          {loadError ? (
            <div className="flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              <p role="alert" className="flex-1">{loadError}</p>
              <button type="button" className="font-semibold underline min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]" disabled={loading} onClick={() => void load()}>Retry</button>
            </div>
          ) : null}

          {loading ? (
            <div role="status" className="flex min-h-52 items-center justify-center text-[var(--muted-foreground-1)]">
              <Loader2 className="size-5 animate-spin" />
              <span className="sr-only">Loading skills…</span>
            </div>
          ) : filteredSkills.length === 0 ? (
            <EmptyState
              icon={Sparkles}
              title={skills.length === 0 ? "No skills yet" : "No matching skills"}
              description={
                skills.length === 0
                  ? "Create reusable instructions that are automatically injected into every conversation"
                  : "Try another name, description, or instruction keyword."
              }
              action={
                skills.length === 0 && canCreate ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMutationError(null);
                      setDialog({ mode: "create" });
                    }}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--fg)] px-3 text-xs font-medium text-[var(--bg)] shadow-sm hover:bg-zinc-800 dark:hover:bg-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                  >
                    <Plus className="size-3.5" /> New Skill
                  </button>
                ) : null
              }
            />
          ) : (
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredSkills.map((skill) => (
                <SkillCard
                  key={skill._id}
                  skill={skill}
                  busy={busyId === skill._id}
                  onEdit={() => {
                    setMutationError(null);
                    setDialog({ mode: "edit", skill });
                  }}
                  onToggle={(event) => void toggle(skill, event)}
                />
              ))}
            </ul>
          )}
        </div>
      </div>

      {dialog ? (
        <SkillDialog
          key={`${dialog.mode}:${dialog.skill?._id ?? "new"}`}
          state={dialog}
          error={mutationError}
          disabledDraft={Boolean(workspaceId)}
          onClose={() => setDialog(null)}
          onSave={save}
          onDelete={remove}
          onMove={(skill, to) => perform(skill, () => moveExtensionSkill(skill._id, to, requestScope()), to === "workspace" ? "Shared with your workspace." : "Moved to Personal.")}
          onArchive={(skill) => perform(skill, () => archiveExtensionSkill(skill._id, requestScope()), "Skill archived.")}
          onRestore={(skill) => perform(skill, () => restoreExtensionSkill(skill._id, requestScope()), "Skill restored.")}
        />
      ) : null}
    </div>
  );
}

function SkillCard({
  skill,
  busy,
  onEdit,
  onToggle,
}: {
  skill: ExtensionSkillRecord;
  busy: boolean;
  onEdit: () => void;
  onToggle: (event: MouseEvent<HTMLButtonElement>) => void;
}): JSX.Element {
  const archivedScope = skill.archivedAt !== undefined ? skill.archivedFromScope ?? skill.scope ?? "personal" : skill.scope ?? "personal";
  const scopeLabel = skill.archivedAt !== undefined ? `Archived · ${archivedScope}` : archivedScope === "workspace" ? "Workspace" : "Personal";
  return (
    <li className="group relative flex min-h-48 flex-col rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-4 shadow-sm transition hover:border-[var(--border-3)]">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/40 dark:text-amber-400">
          <Sparkles className="size-4" strokeWidth={1.75} />
        </div>
        <button
          type="button"
          onClick={onEdit}
          className="min-w-0 flex-1 text-left min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <span className="block truncate text-sm font-semibold text-[var(--fg)]">{skill.name || "Untitled"}</span>
          <span className="mt-0.5 line-clamp-2 block text-xs text-[var(--muted-foreground-1)]">{skill.description || "No description provided."}</span>
        </button>
        <span
          title={skill.enabled ? "Enabled" : "Disabled"}
          className={`mt-1 size-2 shrink-0 rounded-full ${skill.enabled ? "bg-emerald-500" : "bg-[var(--border-3)]"}`}
        />
      </div>

      <div className="mt-3 flex-1 rounded-md bg-[var(--panel)] p-2.5">
        <p className="line-clamp-3 whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-[var(--muted-foreground-1)]">
          {skill.instructions || "No instructions yet."}
        </p>
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-[var(--border-1)] pt-2.5">
        <span className="truncate text-[12px] text-[var(--muted-foreground-1)]">
          {scopeLabel}
          {skill.version > 1 ? ` · v${skill.version}` : ""}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {skill.archivedAt === undefined && skill.permissions?.canEdit !== false ? (
            <button
              type="button"
              aria-label={`${skill.enabled ? "Disable" : "Enable"} ${skill.name}`}
              title={skill.enabled ? "Disable" : "Enable"}
              disabled={busy}
              onClick={onToggle}
              className="flex min-h-11 min-w-11 items-center justify-center rounded text-[var(--muted-foreground-1)] hover:bg-[var(--panel)] hover:text-[var(--fg)] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              {skill.enabled ? <ToggleRight className="size-4 text-emerald-600 dark:text-emerald-400" /> : <ToggleLeft className="size-4" />}
            </button>
          ) : null}
          <button
            type="button"
            aria-label={`${skill.permissions?.canEdit === false ? "View" : "Edit"} ${skill.name}`}
            title={skill.permissions?.canEdit === false ? "View" : "Edit"}
            onClick={onEdit}
            className="flex min-h-11 min-w-11 items-center justify-center rounded text-[var(--muted-foreground-1)] hover:bg-[var(--panel)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
          >
            {skill.permissions?.canEdit === false ? <Eye className="size-3.5" /> : <Pencil className="size-3.5" />}
          </button>
        </div>
      </div>
    </li>
  );
}

function SkillDialog({
  state,
  error,
  onClose,
  onSave,
  onDelete,
  onMove,
  onArchive,
  onRestore,
  disabledDraft = false,
}: {
  state: DialogState;
  error: string | null;
  disabledDraft?: boolean;
  onClose: () => void;
  onSave: (values: FormValues) => Promise<void>;
  onDelete: (skill: ExtensionSkillRecord) => Promise<void>;
  onMove: (skill: ExtensionSkillRecord, to: ExtensionSkillScope) => Promise<void>;
  onArchive: (skill: ExtensionSkillRecord) => Promise<void>;
  onRestore: (skill: ExtensionSkillRecord) => Promise<void>;
}): JSX.Element {
  const skill = state.skill;
  const [values, setValues] = useState<FormValues>(() => ({
    name: skill?.name ?? "",
    description: skill?.description ?? "",
    instructions: skill?.instructions ?? "",
    enabled: skill ? skill.enabled !== false : !disabledDraft,
  }));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [saved, setSaved] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const closeTimerRef = useRef<number | undefined>(undefined);
  const archived = skill?.archivedAt !== undefined;
  const scope = archived ? skill?.archivedFromScope ?? skill?.scope ?? "personal" : skill?.scope ?? "personal";
  const canEdit = !skill || skill.permissions?.canEdit !== false;
  const canMove = skill?.permissions?.canMove ?? true;
  const canArchive = skill?.permissions?.canArchive ?? true;
  const canRestore = skill?.permissions?.canRestore ?? true;
  const canDelete = skill?.permissions?.canDelete ?? true;

  useEffect(() => () => {
    if (closeTimerRef.current !== undefined) window.clearTimeout(closeTimerRef.current);
  }, []);

  const update = <K extends keyof FormValues>(key: K, value: FormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  const submit = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave(values);
      setSaved(true);
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = undefined;
        onClose();
      }, 250);
    } catch {
      // The error is handled by mutation state
    } finally {
      setSaving(false);
    }
  };

  const deleteSkill = async () => {
    if (!skill || deleting) return;
    setDeleting(true);
    try {
      await onDelete(skill);
      onClose();
    } catch {
      // Error handled by parent
    } finally {
      setDeleting(false);
    }
  };

  const scopeAction = async (operation: () => Promise<void>) => {
    if (actionBusy || !skill) return;
    setActionBusy(true);
    await operation();
    setActionBusy(false);
  };

  return (
    <Dialog defaultOpen onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogBackdrop />
      <DialogContent initialFocus='input[aria-label="Name"]' className="max-w-xl rounded-xl border-[var(--border-1)] bg-[var(--card)] shadow-xl">
        <DialogHeader className="shrink-0 border-[var(--border-1)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex size-7 items-center justify-center rounded-md bg-[var(--panel)] text-[var(--muted-foreground-1)]">
              <Pencil className="size-3.5" />
            </div>
            <div>
              <DialogTitle className="text-sm text-[var(--fg)]">
                {!canEdit ? "View Skill" : state.mode === "edit" ? "Edit Skill" : "New Skill"}
              </DialogTitle>
              <DialogDescription className="text-[12px] text-[var(--muted-foreground-1)]">
                Instructions your agents can use.
              </DialogDescription>
            </div>
          </div>
          <DialogClose
            aria-label="Close"
            className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-[var(--muted-foreground-1)] hover:bg-[var(--panel)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
          >
            <X className="size-4" />
          </DialogClose>
        </DialogHeader>

        {skill ? (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--border-1)] px-5 py-2.5 bg-[var(--surface-subtle)]">
            <span className="text-xs text-[var(--muted-foreground-1)]">
              {archived ? "Archived" : scope === "workspace" ? "Shared with the workspace" : "Only you"}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {!archived && canMove ? (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() =>
                    void scopeAction(() => onMove(skill, scope === "workspace" ? "personal" : "workspace"))
                  }
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--border-1)] bg-[var(--card)] px-2.5 text-xs text-[var(--fg)] hover:bg-[var(--panel)] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                >
                  {scope === "workspace" ? <UserRound className="size-3.5" /> : <Users className="size-3.5" />}
                  {scope === "workspace" ? "Move to Personal" : "Share to Workspace"}
                </button>
              ) : null}
              {archived
                ? canRestore ? (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void scopeAction(() => onRestore(skill))}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--border-1)] bg-[var(--card)] px-2.5 text-xs text-[var(--fg)] hover:bg-[var(--panel)] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                    >
                      <RotateCcw className="size-3.5" /> Restore
                    </button>
                  ) : null
                : canArchive ? (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void scopeAction(() => onArchive(skill))}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--border-1)] bg-[var(--card)] px-2.5 text-xs text-[var(--fg)] hover:bg-[var(--panel)] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                    >
                      <Archive className="size-3.5" /> Archive
                    </button>
                  ) : null}
            </div>
          </div>
        ) : null}

        <DialogBody className="flex-1 space-y-4 px-5 py-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-[var(--fg)]">Name</span>
            <input
              aria-label="Name"
              disabled={!canEdit}
              value={values.name}
              onChange={(e) => update("name", e.target.value)}
              placeholder="My skill"
              className="min-h-11 w-full rounded-md border border-[var(--border-1)] bg-[var(--panel)] px-2.5 text-xs text-[var(--fg)] placeholder:text-[var(--muted-foreground-3)] focus:border-[var(--border-3)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[var(--fg)]">Description</span>
            <input
              aria-label="Description"
              disabled={!canEdit}
              value={values.description}
              onChange={(e) => update("description", e.target.value)}
              placeholder="What should this skill help with?"
              className="min-h-11 w-full rounded-md border border-[var(--border-1)] bg-[var(--panel)] px-2.5 text-xs text-[var(--fg)] placeholder:text-[var(--muted-foreground-3)] focus:border-[var(--border-3)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            />
          </label>

          <label className="block space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--fg)]">Instructions</span>
              <span className="text-[12px] text-[var(--muted-foreground-1)]">Markdown supported</span>
            </div>
            <textarea
              aria-label="Instructions"
              disabled={!canEdit}
              rows={8}
              value={values.instructions}
              onChange={(e) => update("instructions", e.target.value)}
              placeholder="Markdown is supported."
              className="w-full resize-y rounded-md border border-[var(--border-1)] bg-[var(--panel)] p-2.5 font-mono text-xs leading-relaxed text-[var(--fg)] placeholder:text-[var(--muted-foreground-3)] focus:border-[var(--border-3)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            />
          </label>

          <div className="flex items-center justify-between rounded-lg border border-[var(--border-1)] p-3">
            <div>
              <span className="text-xs font-medium text-[var(--fg)]">Active</span>
              <p className="text-[12px] text-[var(--muted-foreground-1)]">
                Make this skill available to your agents.
              </p>
            </div>
            {canEdit ? (
              <button
                type="button"
                role="switch"
                aria-checked={values.enabled}
                aria-label={values.enabled ? "Enabled" : "Disabled"}
                disabled={disabledDraft && !skill}
                onClick={() => update("enabled", !values.enabled)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground-1)] hover:text-[var(--fg)] min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
              >
                {values.enabled ? (
                  <ToggleRight className="size-6 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <ToggleLeft className="size-6" />
                )}
                <span>{values.enabled ? "Enabled" : "Disabled"}</span>
              </button>
            ) : (
              <span className="text-xs text-[var(--muted-foreground-1)]">{values.enabled ? "Enabled" : "Disabled"}</span>
            )}
          </div>
        </DialogBody>

        <DialogFooter className="shrink-0 flex-wrap justify-between border-[var(--border-1)] px-5 py-3">
          <div>
            {skill && canDelete ? (
              <button
                type="button"
                onClick={() => void deleteSkill()}
                disabled={deleting}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-xs text-red-600 hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-950/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
              >
                {deleting ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                Delete
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            {error ? <span role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</span> : null}
            <DialogClose className="inline-flex min-h-11 items-center rounded-md border border-[var(--border-1)] px-3 text-xs font-medium text-[var(--muted-foreground-1)] hover:bg-[var(--panel)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">
              Cancel
            </DialogClose>
            {canEdit ? (
              <button
                type="button"
                aria-label={state.mode === "edit" ? "Save" : "Create"}
                onClick={() => void submit()}
                disabled={saving}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--fg)] px-3 text-xs font-medium text-[var(--bg)] shadow-sm hover:bg-zinc-800 disabled:opacity-50 dark:hover:bg-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
              >
                {saving ? <Loader2 className="size-3.5 animate-spin" /> : saved ? <Check className="size-3.5" /> : null}
                {saving ? "Saving…" : saved ? "Saved" : state.mode === "edit" ? "Save" : "Create skill"}
              </button>
            ) : null}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

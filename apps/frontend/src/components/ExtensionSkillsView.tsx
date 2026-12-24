import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type MouseEvent } from "react";
import {
  Archive,
  Check,
  Loader2,
  Pencil,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Users,
  UserRound,
  X,
} from "lucide-react";
import { SwitchControl, SwitchControlThumb } from "./ui/Controls";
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
import { forgetAnswers, keepAnswer, readAhead, recallAnswer } from "../last-answers";
import { SkillsPage, type SkillsPageFrame } from "./SkillsPage";
import { primaryButtonClass } from "./ui/button-classes";
import { EmptyState, type Scope } from "./ui/ContextPanel";
import { ListGroup, ListRow } from "./ui/ListRow";
import { Dialog, DialogBackdrop, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/Dialog";

const VIEWS: Array<{ id: ExtensionSkillView; label: string }> = [
  { id: "personal", label: "Personal" },
  { id: "workspace", label: "Workspace" },
  { id: "archived", label: "Archived" },
];

const QUIET = "inline-flex min-h-11 items-center rounded-full px-2 text-[13px] font-medium text-(--muted-foreground-1) hover:text-(--fg) hover:underline disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)";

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

const memoryKeyOf = (workspaceId: string | undefined, view: ExtensionSkillView) => `extension-skills:${workspaceId ?? "personal"}:${view}`;

/** Reads a person's own skills before they open Skills. */
export const readSkillsAhead = (signal: AbortSignal) =>
  readAhead(memoryKeyOf(undefined, "personal"), signal, () => fetchExtensionSkills("personal", { signal }));

export function ExtensionSkillsView({
  page,
  scope = "personal",
  workspaceId,
  canManage = true,
}: {
  page?: SkillsPageFrame;
  scope?: Scope;
  workspaceId?: string;
  canManage?: boolean;
} = {}): JSX.Element {
  const [view, setView] = useState<ExtensionSkillView>(workspaceId || scope === "workspace" ? "workspace" : "personal");
  const memoryKey = memoryKeyOf(workspaceId, view);
  const [skills, setSkills] = useState<ExtensionSkillRecord[]>(() => recallAnswer(memoryKey) ?? []);
  const [loading, setLoading] = useState(() => !recallAnswer(memoryKey));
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

  const load = useCallback(async (opening = false) => {
    const generation = ++loadGeneration.current;
    const last = opening ? recallAnswer<ExtensionSkillRecord[]>(memoryKey) : undefined;
    if (last) setSkills(last);
    setLoading(!last);
    setLoadError(null);
    try {
      const rows = await fetchExtensionSkills(view, { workspaceId, signal: controller.current.signal });
      if (generation === loadGeneration.current) setSkills(keepAnswer(memoryKey, rows));
    } catch (cause) {
      if (generation === loadGeneration.current) {
        forgetAnswers(memoryKey);
        setSkills([]);
        setDialog(null);
        setLoadError(cause instanceof Error ? cause.message : "Skills could not be loaded.");
      }
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  }, [view, workspaceId, memoryKey]);

  useEffect(() => {
    void load(true);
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
  const newSkillButton = canCreate ? (
    <button type="button" onClick={() => { setMutationError(null); setDialog({ mode: "create" }); }} className={primaryButtonClass}>
      New skill
    </button>
  ) : null;

  return (
    <SkillsPage {...page} kind="work" canManage={canManage} action={newSkillButton}>
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedControlRoot
            aria-label="Skill scope"
            value={view}
            onValueChange={(next) => {
              if (!next) return;
              setView(next as ExtensionSkillView);
              setNotice(null);
              setMutationError(null);
            }}
            className="flex-wrap"
          >
            <SegmentedControlSelection />
            {VIEWS.map((item) => (
              <SegmentedControlItem key={item.id} value={item.id} className="text-[13px]">
                {item.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControlRoot>

          <div className="relative ml-auto flex min-w-0 flex-[1_1_12rem] items-center sm:grow-0">
            <Search className="pointer-events-none absolute left-2.5 size-3.5 text-(--muted-foreground-1)" />
            <input
              aria-label="Search skills"
              placeholder="Search skills…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="min-h-11 w-full min-w-0 rounded-md border border-(--border-1) bg-(--panel) pl-8 pr-2.5 text-xs text-(--fg) placeholder:text-(--muted-foreground-3) focus:border-(--border-3) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
            />
          </div>
        </div>

        {notice ? <p role="status" className="text-[13px] text-(--success-fg)">{notice}</p> : null}
        {mutationError ? <p role="alert" className="text-[13px] text-(--destructive-fg)">{mutationError}</p> : null}
        {loadError ? (
          <div className="flex items-center gap-3 rounded-(--radius-card-sm) border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] bg-(--destructive-soft) p-3 text-[13px] text-(--destructive-fg)">
            <p role="alert" className="flex-1">{loadError}</p>
            <button type="button" className="font-semibold underline min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)" disabled={loading} onClick={() => void load()}>Retry</button>
          </div>
        ) : null}

        {loading ? (
          <div role="status" className="flex min-h-52 items-center justify-center text-(--muted-foreground-1)">
            <Loader2 className="size-5 animate-spin" />
            <span className="sr-only">Loading skills…</span>
          </div>
        ) : filteredSkills.length === 0 ? loadError ? null : (
          <EmptyState
            icon={Sparkles}
            title={skills.length === 0 ? "No skills yet" : "No matching skills"}
            description={
              skills.length === 0
                ? view === "archived" ? "A skill that you archive comes here." : canCreate ? "Write down one way of working, such as how to answer a complaint." : "Nothing is shared with you now."
                : "Try another name, description, or instruction keyword."
            }
          />
        ) : (
          <ListGroup aria-label="Skills">
            {filteredSkills.map((skill) => (
              <SkillRow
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
          </ListGroup>
        )}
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
    </SkillsPage>
  );
}

function SkillRow({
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
  const readOnly = skill.permissions?.canEdit === false;
  const state = skill.archivedAt !== undefined ? `Archived · ${archivedScope}` : skill.enabled ? "Enabled" : "Disabled";
  return (
    <ListRow
      onClick={onEdit}
      title={skill.name || "Untitled"}
      description={skill.description || skill.instructions || "No instructions yet."}
      meta={<span className={`max-sm:hidden ${skill.enabled && skill.archivedAt === undefined ? "text-(--success-fg)" : ""}`}>{state}</span>}
      actions={<>
        {skill.archivedAt === undefined && !readOnly ? (
          <button type="button" disabled={busy} onClick={onToggle} className={QUIET}>{skill.enabled ? "Disable" : "Enable"}<span className="sr-only"> {skill.name}</span></button>
        ) : null}
        <button type="button" onClick={onEdit} className={`${QUIET} max-sm:hidden`}>{readOnly ? "View" : "Edit"}<span className="sr-only"> {skill.name}</span></button>
      </>}
    />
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
      <DialogContent initialFocus='input[aria-label="Name"]' className="max-w-xl rounded-xl border-(--border-1) bg-(--card) shadow-xl">
        <DialogHeader className="shrink-0 border-(--border-1) px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex size-7 items-center justify-center rounded-md bg-(--panel) text-(--muted-foreground-1)">
              <Pencil className="size-3.5" />
            </div>
            <div>
              <DialogTitle className="text-sm text-(--fg)">
                {!canEdit ? "View skill" : state.mode === "edit" ? "Edit skill" : "New skill"}
              </DialogTitle>
              <DialogDescription className="text-[12px] text-(--muted-foreground-1)">
                What the skill is for, and what the employee must do.
              </DialogDescription>
            </div>
          </div>
          <DialogClose
            aria-label="Close"
            className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-(--muted-foreground-1) hover:bg-(--panel) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
          >
            <X className="size-4" />
          </DialogClose>
        </DialogHeader>

        {skill ? (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-(--border-1) px-5 py-2.5 bg-(--surface-subtle)">
            <span className="text-xs text-(--muted-foreground-1)">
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
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-(--border-1) bg-(--card) px-2.5 text-xs text-(--fg) hover:bg-(--panel) disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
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
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-(--border-1) bg-(--card) px-2.5 text-xs text-(--fg) hover:bg-(--panel) disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
                    >
                      <RotateCcw className="size-3.5" /> Restore
                    </button>
                  ) : null
                : canArchive ? (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void scopeAction(() => onArchive(skill))}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-(--border-1) bg-(--card) px-2.5 text-xs text-(--fg) hover:bg-(--panel) disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
                    >
                      <Archive className="size-3.5" /> Archive
                    </button>
                  ) : null}
            </div>
          </div>
        ) : null}

        <DialogBody className="flex-1 space-y-4 px-5 py-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-(--fg)">Name</span>
            <input
              aria-label="Name"
              disabled={!canEdit}
              value={values.name}
              onChange={(e) => update("name", e.target.value)}
              placeholder="My skill"
              className="min-h-11 w-full rounded-md border border-(--border-1) bg-(--panel) px-2.5 text-xs text-(--fg) placeholder:text-(--muted-foreground-3) focus:border-(--border-3) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-(--fg)">Description</span>
            <input
              aria-label="Description"
              disabled={!canEdit}
              value={values.description}
              onChange={(e) => update("description", e.target.value)}
              placeholder="What should this skill help with?"
              className="min-h-11 w-full rounded-md border border-(--border-1) bg-(--panel) px-2.5 text-xs text-(--fg) placeholder:text-(--muted-foreground-3) focus:border-(--border-3) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
            />
          </label>

          <label className="block space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-(--fg)">Instructions</span>
              <span className="text-[12px] text-(--muted-foreground-1)">Markdown supported</span>
            </div>
            <textarea
              aria-label="Instructions"
              disabled={!canEdit}
              rows={8}
              value={values.instructions}
              onChange={(e) => update("instructions", e.target.value)}
              placeholder="Markdown is supported."
              className="w-full resize-y rounded-md border border-(--border-1) bg-(--panel) p-2.5 font-mono text-xs leading-relaxed text-(--fg) placeholder:text-(--muted-foreground-3) focus:border-(--border-3) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
            />
          </label>

          <div className="flex items-center justify-between rounded-lg border border-(--border-1) p-3">
            <div>
              <span className="text-xs font-medium text-(--fg)">Active</span>
              <p className="text-[12px] text-(--muted-foreground-1)">
                Let your AI employees use this skill.
              </p>
            </div>
            {canEdit ? (
              <label className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-(--muted-foreground-1)">
                <SwitchControl
                  aria-label={values.enabled ? "Enabled" : "Disabled"}
                  checked={values.enabled}
                  disabled={disabledDraft && !skill}
                  onCheckedChange={(checked) => update("enabled", checked)}
                  className="data-checked:bg-emerald-600"
                >
                  <SwitchControlThumb />
                </SwitchControl>
                <span>{values.enabled ? "Enabled" : "Disabled"}</span>
              </label>
            ) : (
              <span className="text-xs text-(--muted-foreground-1)">{values.enabled ? "Enabled" : "Disabled"}</span>
            )}
          </div>
        </DialogBody>

        <DialogFooter className="shrink-0 flex-wrap justify-between border-(--border-1) px-5 py-3">
          <div>
            {skill && canDelete ? (
              <button
                type="button"
                onClick={() => void deleteSkill()}
                disabled={deleting}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 text-xs text-red-600 hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-950/40 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
              >
                {deleting ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                Delete
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            {error ? <span role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</span> : null}
            <DialogClose className="inline-flex min-h-11 items-center rounded-full border border-(--border-1) px-3 text-xs font-medium text-(--muted-foreground-1) hover:bg-(--panel) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)">
              Cancel
            </DialogClose>
            {canEdit ? (
              <button
                type="button"
                aria-label={state.mode === "edit" ? "Save" : "Create"}
                onClick={() => void submit()}
                disabled={saving}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-(--primary) px-4 text-[13px] font-medium text-(--primary-text) hover:bg-(--button-primary-hover) disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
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

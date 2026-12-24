/** Authenticated, versioned skill library. Source URLs are provenance only. */
import { useEffect, useEffectEvent, useRef, useState, type JSX } from "react";
import { forgetAnswers, keepAnswer, readAhead, recallAnswer } from "../last-answers";
import { reuseSame } from "../same-answer";
import { teamWorkspaceHeaders, teamWorkspaceRequest, TeamWorkspaceRequestError } from "../team-workspaces-client";
import type { LibrarySkillCard, SavedSkill } from "../saved";
import { SkillLibraryCards } from "./SkillLibraryCards";
import {
  activateSkill,
  getSkillVersions,
  importLegacySkills,
  loadMoreSavedSkills,
  removeSkill,
  reloadSavedSkills,
  reviewSkill,
  saveSkill,
  updateSkill,
  useSavedSkills,
} from "../saved";
import { FounderSkillLibrary } from "./FounderSkillLibrary";
import { ExtensionSkillsView } from "./ExtensionSkillsView";
import type { AppNavView } from "./AppNavRail";
import { SkillsPage, type SkillKind, type SkillsPageFrame } from "./SkillsPage";
import { primaryButtonClass, viewButtonClass } from "./ui/button-classes";
import type { Scope } from "./ui/ContextPanel";
import { EmptyState } from "./ui/EmptyState";
import { ListGroup } from "./ui/ListRow";

const FIELD =
  "bg-(--panel) border border-(--border-1) rounded-(--radius-button) text-(--fg) px-2.5 py-1.5 text-xs focus:outline-none focus:border-(--accent-border) focus:ring-1 focus:ring-[color-mix(in_oklch,var(--primary)_40%,transparent)] placeholder-(--muted-foreground-3)/60 transition-colors";

export function SkillsView({
  embedded = false,
  workspaceId,
  actorId,
  workspaceRole,
  scope,
  onNavigate,
}: {
  embedded?: boolean;
  workspaceId?: string;
  actorId?: string | null;
  workspaceRole?: "owner" | "admin" | "member";
  scope?: Scope;
  onNavigate?: (view: AppNavView) => void;
} = {}): JSX.Element {
  const currentScope = `${actorId ?? ""}\0${workspaceId ?? ""}`;
  const current = useRef(currentScope); current.current = currentScope;
  return workspaceId ? (
    <TeamSkillsSurface key={currentScope} actorId={actorId?.trim().toLowerCase()} workspaceId={workspaceId} isCurrent={() => current.current === currentScope} canManage={workspaceRole === "owner" || workspaceRole === "admin"} onNavigate={onNavigate} />
  ) : (
    <PersonalSkillsView key={currentScope} embedded={embedded} scope={scope} onNavigate={onNavigate} />
  );
}

function TeamSkillsSurface({ workspaceId, actorId, isCurrent, canManage, onNavigate }: { workspaceId: string; actorId?: string; isCurrent: () => boolean; canManage: boolean; onNavigate?: (view: AppNavView) => void }): JSX.Element {
  const [kind, setKind] = useState<SkillKind>("task");
  const page: SkillsPageFrame = { onKindChange: setKind, onOpenApps: onNavigate && (() => onNavigate("integrations")) };
  return kind === "task"
    ? <TeamSkillReview page={page} actorId={actorId} workspaceId={workspaceId} isCurrent={isCurrent} canManage={canManage} />
    : <ExtensionSkillsView page={page} workspaceId={workspaceId} canManage={canManage} />;
}

function PersonalSkillsView({ embedded, scope, onNavigate }: { embedded: boolean; scope?: Scope; onNavigate?: (view: AppNavView) => void }): JSX.Element {
  const [kind, setKind] = useState<SkillKind>("work");
  const page: SkillsPageFrame = { embedded, onKindChange: setKind, onOpenApps: onNavigate && (() => onNavigate("integrations")) };
  return kind === "work" ? <ExtensionSkillsView page={page} scope={scope} /> : <RunAttachedSkillsView page={page} />;
}

interface TeamSkillVersion { version: number; name: string; instructions: string }
const PAGE_SIZE = 25;
const TEAM_FIELD = "min-h-11 w-full rounded-(--radius-control) border border-(--input-border) bg-(--input) px-3 py-2 text-sm text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)";
const QUIET = "inline-flex min-h-11 items-center rounded-full px-2 text-[13px] font-medium text-(--muted-foreground-1) hover:text-(--fg) hover:underline disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)";
const CONTROL = `${viewButtonClass} disabled:cursor-not-allowed disabled:opacity-50`;
const TEAM_STATUS: Record<SavedSkill["status"], string> = { draft: "Draft", review: "Reviewed, not active", active: "Active", disabled: "Disabled" };

/** Where a skill stands. The active version stays in use while a newer one waits. */
function teamSkillState(skill: SavedSkill): string {
  const pending = skill.status === "active" && skill.activeVersion !== undefined && skill.activeVersion !== skill.version;
  return [
    pending ? `Version ${skill.activeVersion} is active, version ${skill.version} is not` : `${TEAM_STATUS[skill.status]} · Version ${skill.version}`,
    ...(skill.owned ? [] : ["Shared with the team"]),
  ].join(" · ");
}

interface KeptSkills { skills: SavedSkill[]; cursor: string | null }
const memoryKeyOf = (actorId: string | undefined, workspaceId: string) => `team-skills:${actorId ?? ""}:${workspaceId}`;

/** Reads the first page before the person opens a team's Skills. */
export function readTeamSkillsAhead(actorId: string, workspaceId: string, signal: AbortSignal): Promise<void> {
  return readAhead(memoryKeyOf(actorId, workspaceId), signal, async (): Promise<KeptSkills> => {
    const body = await teamWorkspaceRequest<{ skills: SavedSkill[]; nextCursor?: string }>(`/api/skills?limit=${PAGE_SIZE}`, { headers: teamWorkspaceHeaders(workspaceId), signal });
    if (!Array.isArray(body.skills)) throw new Error("Invalid skill response.");
    return { skills: body.skills, cursor: body.nextCursor ?? null };
  });
}

/** Team drafts never enter the legacy module-global personal skill cache. */
function TeamSkillReview({ page, workspaceId, actorId, isCurrent, canManage }: { page: SkillsPageFrame; workspaceId: string; actorId?: string; isCurrent: () => boolean; canManage: boolean }): JSX.Element {
  const nameInput = useRef<HTMLInputElement>(null);
  const memoryKey = memoryKeyOf(actorId, workspaceId);
  const [kept] = useState(() => recallAnswer<KeptSkills>(memoryKey));
  const [skills, setSkills] = useState<SavedSkill[]>(kept?.skills ?? []);
  const [cursor, setCursor] = useState<string | null>(kept?.cursor ?? null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [editing, setEditing] = useState<SavedSkill | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [library, setLibrary] = useState<LibrarySkillCard[] | null>(null);
  const [foundersOpen, setFoundersOpen] = useState(false);
  const draftRevision = useRef(0);
  const [history, setHistory] = useState<{ id: string; versions: TeamSkillVersion[] } | null>(null);
  const historyEpoch = useRef(0);
  const requestEpoch = useRef(0);
  const alive = useRef(true);
  const controller = useRef(new AbortController());
  // The form opens above the list, so the cursor goes there.
  const newButton = useRef<HTMLButtonElement>(null);
  const formWasOpen = useRef(false);
  useEffect(() => {
    if (formOpen) nameInput.current?.focus();
    else if (formWasOpen.current) newButton.current?.focus();
    formWasOpen.current = formOpen;
  }, [formOpen, editing]);
  const closeForm = () => { draftRevision.current++; setFormOpen(false); setEditing(null); setName(""); setInstructions(""); };
  const active = () => alive.current && isCurrent() && !controller.current.signal.aborted;

  const request = async <T,>(url: string, method = "GET", body?: unknown): Promise<T> => {
    if (!active()) throw new DOMException("Workspace changed.", "AbortError");
    const response = await fetch(url, { method, credentials: "same-origin", cache: "no-store", signal: controller.current.signal,
      headers: { ...teamWorkspaceHeaders(workspaceId), ...body !== undefined ? { "Content-Type": "application/json" } : {} },
      ...body !== undefined ? { body: JSON.stringify(body) } : {} });
    const payload = await response.json().catch(() => ({})) as T & { error?: unknown; message?: unknown };
    if (!active()) throw new DOMException("Workspace changed.", "AbortError");
    if (!response.ok) throw new TeamWorkspaceRequestError(typeof payload.message === "string" ? payload.message : typeof payload.error === "string" ? payload.error : `Skill request failed (${response.status}).`, response.status);
    return payload;
  };
  const load = async (nextCursor?: string) => {
    const epoch = ++requestEpoch.current;
    setLoading(true);
    try {
      const body = await request<{ skills: SavedSkill[]; nextCursor?: string }>(`/api/skills?limit=${PAGE_SIZE}${nextCursor ? `&cursor=${encodeURIComponent(nextCursor)}` : ""}`);
      if (!active() || epoch !== requestEpoch.current) return;
      if (!Array.isArray(body.skills)) throw new Error("Invalid skill response.");
      setSkills((previous) => nextCursor ? [...new Map([...previous, ...body.skills].map((skill) => [skill.id, skill])).values()] : reuseSame(previous, body.skills));
      setCursor(typeof body.nextCursor === "string" ? body.nextCursor : null); setError(null);
    } catch (cause) {
      if (active() && epoch === requestEpoch.current) { setSkills([]); setCursor(null); setHistory(null); setError(cause instanceof Error ? cause.message : "Skills unavailable."); }
    } finally { if (active() && epoch === requestEpoch.current) setLoading(false); }
  };
  const initialLoad = useEffectEvent(() => { void load(); });
  useEffect(() => {
    alive.current = true; const abort = new AbortController(); controller.current = abort;
    initialLoad();
    return () => { alive.current = false; requestEpoch.current++; historyEpoch.current++; abort.abort(); };
    // A keyed mount owns the workspace's local data and all pending requests.
  }, []);

  // The next visit loads one page again, so only one page is kept.
  useEffect(() => {
    if (error) forgetAnswers(memoryKey);
    else if (!loading && skills.length <= PAGE_SIZE) keepAnswer(memoryKey, { skills, cursor });
  }, [memoryKey, skills, cursor, loading, error]);

  const perform = async (operation: () => Promise<void>) => {
    if (!active() || pending.current) return;
    pending.current = true; setBusy(true); setError(null); setNotice(null); requestEpoch.current++;
    try { await operation(); }
    catch (cause) {
      if (active()) {
        setHistory(null);
        if (cause instanceof TeamWorkspaceRequestError && [401, 403, 404].includes(cause.status)) { setSkills([]); setCursor(null); setLibrary(null); closeForm(); }
        setError(cause instanceof Error ? cause.message : "Skill update failed.");
      }
    } finally { if (active()) { pending.current = false; setBusy(false); setLoading(false); } }
  };
  const changeStatus = (skill: SavedSkill, action: "review" | "activate" | "disable") => {
    if (!canManage || !skill.owned) return;
    void perform(async () => {
      const body = await request<{ skill?: SavedSkill }>(`/api/skills/${encodeURIComponent(skill.id)}/${action}`, "POST", action === "disable" ? undefined : { version: skill.version, reviewedInstructions: skill.instructions });
      if (!active()) return;
      if (action !== "disable" && (!body.skill || body.skill.id !== skill.id)) throw new Error("The skill update could not be verified. Refresh before continuing.");
      setSkills((previous) => previous.map((item) => item.id === skill.id ? body.skill ?? { ...item, status: "disabled", activeVersion: undefined } : item));
      setNotice(action === "activate" ? "Reviewed version activated. No app permissions or external actions were granted." : action === "review" ? "Instructions marked reviewed. Activation still requires a separate click." : "Skill disabled.");
    });
  };
  const save = () => {
    if (!name.trim() || !instructions.trim()) return;
    const revision = draftRevision.current;
    void perform(async () => {
      const body = await request<{ skill: SavedSkill }>(editing ? `/api/skills/${encodeURIComponent(editing.id)}` : "/api/skills", editing ? "PATCH" : "POST", {
        name: name.trim(), instructions: instructions.trim(),
        ...(editing ? { expectedVersion: editing.version, ...(editing.sourceUrl ? { sourceUrl: editing.sourceUrl } : {}) } : {}),
      });
      if (!active()) return;
      if (!body.skill?.id || (body.skill.status !== "draft" && !(body.skill.status === "active" && body.skill.activeVersion !== body.skill.version))) throw new Error("A draft skill could not be verified. Refresh before continuing.");
      setSkills((previous) => editing ? previous.map((skill) => skill.id === body.skill.id ? body.skill : skill) : [...previous, body.skill]);
      if (revision === draftRevision.current) closeForm();
      setNotice(body.skill.status === "active" ? "Pending version saved in this workspace. The active version stays pinned until review and activation." : canManage ? "Draft saved in this workspace. Review its instructions before activation." : "Private draft saved. Only you can see it in this workspace.");
    });
  };
  const browseLibrary = () => { void perform(async () => {
    const body = await request<{ skills: LibrarySkillCard[] }>("/api/skills/library");
    if (!Array.isArray(body.skills)) throw new Error("Skill library unavailable.");
    if (active()) setLibrary(body.skills);
  }); };
  const installTemplate = (slug: string) => { void perform(async () => {
    const body = await request<{ skill?: { status: string } }>(`/api/skills/library/${encodeURIComponent(slug)}/install`, "POST");
    if (body.skill?.status !== "draft") throw new Error("The installed skill must be reviewed in Saved skills before use.");
    await load();
    const refreshed = await request<{ skills: LibrarySkillCard[] }>("/api/skills/library");
    if (active()) { setLibrary(refreshed.skills); setNotice("Template saved as a draft. Review it and activate it."); }
  }); };
  const versions = (skill: SavedSkill) => {
    if (pending.current) return;
    if (history?.id === skill.id) { historyEpoch.current++; setHistory(null); return; }
    const epoch = ++historyEpoch.current; setHistory(null);
    void perform(async () => {
      const body = await request<{ versions: TeamSkillVersion[] }>(`/api/skills/${encodeURIComponent(skill.id)}/versions?limit=20`);
      if (!active() || epoch !== historyEpoch.current) return;
      if (!Array.isArray(body.versions)) throw new Error("Skill history unavailable.");
      setHistory({ id: skill.id, versions: body.versions });
    });
  };

  const decision = (skill: SavedSkill): "review" | "activate" | null => {
    if (!canManage || !skill.owned) return null;
    const pending = skill.status === "active" && skill.activeVersion !== skill.version;
    if (skill.status === "draft" || (pending && skill.reviewedVersion !== skill.version)) return "review";
    return skill.status === "review" || pending ? "activate" : null;
  };
  const edit = (skill: SavedSkill) => {
    draftRevision.current++;
    setEditing(skill); setName(skill.name); setInstructions(skill.instructions); setFormOpen(true); setHistory(null);
    setNotice("Saving creates a new draft version. Review and activation are required again.");
  };

  return (
    <SkillsPage {...page} kind="task" canManage={canManage} label="Team skill review"
      action={formOpen ? null : <button ref={newButton} type="button" className={primaryButtonClass} onClick={() => setFormOpen(true)}>New skill</button>}>
      {error ? <p role="alert" className="rounded-(--radius-card-sm) border border-(--danger) px-4 py-3 text-sm text-(--danger-fg)">{error}</p> : null}
      {notice ? <p role="status" className="rounded-(--radius-card-sm) border border-(--border-1) bg-(--secondary) px-4 py-3 text-sm">{notice}</p> : null}
      {formOpen ? (
        <section aria-labelledby="team-skill-form" className="flex flex-col gap-3 rounded-(--radius-card) border border-(--border-1) bg-(--card) p-4 sm:p-5">
          <h2 id="team-skill-form" className="text-base font-semibold">{editing ? `Edit version ${editing.version}` : canManage ? "New skill" : "New private draft"}</h2>
          {canManage ? null : <p className="text-[13px] text-(--muted-foreground-1)">Only you can see your drafts. Workspace owners and admins review, activate, disable, and publish skills.</p>}
          <label className="flex flex-col gap-1 text-[13px] font-medium">Skill name
            <input ref={nameInput} className={`${TEAM_FIELD} font-normal`} value={name} maxLength={100} onChange={(event) => { draftRevision.current++; setName(event.target.value); }} />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-medium">Skill instructions
            <textarea className={`${TEAM_FIELD} min-h-32 font-normal`} value={instructions} maxLength={16000} onChange={(event) => { draftRevision.current++; setInstructions(event.target.value); }} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryButtonClass} disabled={busy || !name.trim() || !instructions.trim()} onClick={save}>{editing ? "Save new draft version" : "Save draft"}</button>
            <button type="button" className={CONTROL} disabled={busy} onClick={closeForm}>{editing ? "Cancel edit" : "Cancel"}</button>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="team-saved-skills" className="flex min-w-0 flex-col gap-2">
        <div className="flex min-h-11 items-center justify-between gap-2">
          <h2 id="team-saved-skills" className="text-sm font-semibold">Saved skills</h2>
          <button type="button" className={QUIET} disabled={busy || loading} onClick={() => { setHistory(null); void load(); }}>Refresh<span className="sr-only"> skills</span></button>
        </div>
        {loading && !kept && skills.length === 0 ? <p role="status" className="text-[13px] text-(--muted-foreground-2)">Loading skills…</p>
          : skills.length === 0 ? (error ? null : <EmptyState framed title="No skills yet" description="Write down one way of working, such as how to answer a complaint." />)
          : <ListGroup aria-label="Saved skills">{skills.map((skill) => {
            const next = decision(skill);
            const text = <pre className="whitespace-pre-wrap wrap-anywhere font-sans text-[13px] leading-6 text-(--muted-foreground-1)">{skill.instructions}</pre>;
            return (
              <li key={skill.id} className="flex min-w-0 flex-col gap-2 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <div className="min-w-0 flex-1 basis-48">
                    <h3 className="text-sm font-medium wrap-anywhere">{skill.name}</h3>
                    <p className="text-[12px] text-(--muted-foreground-2)">{teamSkillState(skill)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {next === "review" ? <button type="button" className={CONTROL} disabled={busy} onClick={() => changeStatus(skill, "review")}>Mark reviewed</button> : null}
                    {next === "activate" ? <button type="button" className={CONTROL} disabled={busy} onClick={() => changeStatus(skill, "activate")}>Activate reviewed version</button> : null}
                    {skill.owned ? <button type="button" className={QUIET} disabled={busy} onClick={() => edit(skill)}>Edit version</button> : null}
                    <button type="button" className={QUIET} disabled={busy} onClick={() => versions(skill)}>{history?.id === skill.id ? "Hide history" : "Versions"}</button>
                    {canManage && skill.owned && skill.status !== "disabled" ? <button type="button" className={QUIET} disabled={busy} onClick={() => changeStatus(skill, "disable")}>Disable</button> : null}
                  </div>
                </div>
                {/* The exact text is always open beside a review or an activation. */}
                {next ? text : <details>
                  <summary className="inline-flex min-h-6 cursor-pointer items-center text-[13px] text-(--muted-foreground-1) hover:text-(--fg) focus-visible:outline-2 focus-visible:outline-(--ring) touch:min-h-11">Read the instructions</summary>
                  <div className="pt-1">{text}</div>
                </details>}
                {history?.id === skill.id ? <ol className="flex flex-col gap-3 border-t border-(--border-1) pt-3">{history.versions.map((version) => (
                  <li key={version.version}>
                    <p className="text-[12px] font-medium">Version {version.version} · {version.name}</p>
                    <pre className="mt-1 whitespace-pre-wrap wrap-anywhere font-sans text-[13px] leading-6 text-(--muted-foreground-1)">{version.instructions}</pre>
                  </li>
                ))}</ol> : null}
              </li>
            );
          })}</ListGroup>}
        {cursor ? <button type="button" className={`${CONTROL} self-start`} disabled={busy || loading} onClick={() => { void load(cursor); }}>Load more skills</button> : null}
      </section>

      {canManage ? (
        <section aria-label="Team skill templates" className="flex min-w-0 flex-col gap-3">
          <div>
            <h2 className="text-sm font-semibold">Templates</h2>
            <p className="mt-0.5 text-[13px] text-(--muted-foreground-1)">A template becomes a draft here. You review it and activate it like your own.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {library ? null : <button type="button" className={CONTROL} disabled={busy} onClick={browseLibrary}>Browse templates</button>}
            <button type="button" className={CONTROL} aria-expanded={foundersOpen} onClick={() => setFoundersOpen((value) => !value)}>{foundersOpen ? "Close founder templates" : "Founder templates"}</button>
          </div>
          {library ? library.length ? <ListGroup aria-label="Templates">{library.map((entry) => (
            <li key={entry.slug} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3">
              <div className="min-w-0 flex-1 basis-48">
                <h3 className="text-sm font-medium wrap-anywhere">{entry.name}</h3>
                <p className="text-[13px] text-(--muted-foreground-1)">{entry.summary}</p>
              </div>
              {entry.installed
                ? <span className="text-[13px] text-(--muted-foreground-2)">Added · {TEAM_STATUS[entry.installedStatus ?? "draft"]}</span>
                : <button type="button" className={CONTROL} disabled={busy} onClick={() => installTemplate(entry.slug)}>Add draft<span className="sr-only"> of {entry.name}</span></button>}
            </li>
          ))}</ListGroup> : <p className="text-[13px] text-(--muted-foreground-1)">There are no templates now.</p> : null}
          {foundersOpen ? <FounderSkillLibrary actorId={actorId} workspaceId={workspaceId} canManage={canManage} onInstalled={() => { if (active()) void load(); }} /> : null}
        </section>
      ) : null}
    </SkillsPage>
  );
}

function RunAttachedSkillsView({ page }: { page: SkillsPageFrame }): JSX.Element {
  const savedSkills = useSavedSkills();
  const skills = savedSkills.skills;
  const [name, setName] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [instructions, setInstructions] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [history, setHistory] = useState<Array<{ version: number; name: string; instructions: string; sourceUrl?: string; createdAt: number }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [legacyImported, setLegacyImported] = useState<number | null>(null);
  const draftRevision = useRef(0);
  const historyGeneration = useRef(0);

  const resetForm = () => {
    draftRevision.current += 1;
    setName("");
    setSourceUrl("");
    setInstructions("");
    setEditingId(null);
    setFormOpen(false);
    setError(null);
  };

  const saveDraft = async () => {
    if (!name.trim() || !instructions.trim()) {
      setError("Add a name and reviewed instruction text before saving a draft.");
      return;
    }
    const submittedRevision = draftRevision.current;
    const submittedDraft = { editingId, name, instructions, sourceUrl };
    setSaving(true);
    try {
      if (submittedDraft.editingId) {
        const current = skills.find((skill) => skill.id === submittedDraft.editingId);
        if (!current) throw new Error("Skill no longer exists. Reload and try again.");
        await updateSkill(submittedDraft.editingId, current.version, { name: submittedDraft.name, instructions: submittedDraft.instructions, sourceUrl: submittedDraft.sourceUrl || undefined });
      } else {
        await saveSkill({ name: submittedDraft.name, instructions: submittedDraft.instructions, sourceUrl: submittedDraft.sourceUrl || undefined });
      }
      if (draftRevision.current === submittedRevision) resetForm();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Skill could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const perform = async (id: string, operation: () => Promise<unknown>) => {
    setBusyId(id);
    setError(null);
    try { await operation(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Skill update failed."); }
    finally { setBusyId(null); }
  };

  const toggleHistory = async (id: string) => {
    if (historyId === id) { historyGeneration.current += 1; setHistoryId(null); setHistory([]); return; }
    const generation = ++historyGeneration.current;
    setHistoryId(id);
    setHistory([]);
    setBusyId(id);
    setError(null);
    try {
      const versions = await getSkillVersions(id);
      if (historyGeneration.current === generation) setHistory(versions);
    } catch (cause) {
      if (historyGeneration.current === generation) setError(cause instanceof Error ? cause.message : "Skill history could not be loaded.");
    } finally {
      if (historyGeneration.current === generation) setBusyId(null);
    }
  };

  const loadMore = async () => {
    setSaving(true);
    try { await loadMoreSavedSkills(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "More skills could not be loaded."); }
    finally { setSaving(false); }
  };

  const retryLoad = async () => { try { await reloadSavedSkills(); } catch { /* Error is exposed by the subscribed snapshot. */ } };
  const importLegacy = async () => {
    setSaving(true);
    setError(null);
    try { setLegacyImported(await importLegacySkills()); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Legacy skills could not be imported."); }
    finally { setSaving(false); }
  };

  const loadError = savedSkills.error;
  const showLoadMore = savedSkills.hasMore;

  return (
    <SkillsPage {...page} kind="task" canManage
      action={formOpen ? null : <button type="button" className={primaryButtonClass} onClick={() => setFormOpen(true)}>New skill</button>}>
      <div className="flex min-w-0 w-full flex-col gap-4">
        {!formOpen && error ? <p role="alert" className="text-xs text-(--destructive)">{error}</p> : null}
        {formOpen ? <div className="rounded-(--radius-card) border border-(--border-1) bg-(--card) p-4 flex flex-col gap-2.5">
          <h2 className="text-sm font-semibold text-(--fg)">{editingId ? "Create a new draft version" : "New skill"}</h2>
          <input type="text" value={name} onChange={(event) => { draftRevision.current += 1; setName(event.target.value); }} placeholder="Skill name" aria-label="Skill name" className={`${FIELD} w-full`} />
          <input type="url" value={sourceUrl} onChange={(event) => { draftRevision.current += 1; setSourceUrl(event.target.value); }} placeholder="Link to the source (optional)" aria-label="Skill source URL" className={`${FIELD} w-full font-mono`} />
          <textarea value={instructions} onChange={(event) => { draftRevision.current += 1; setInstructions(event.target.value); }} placeholder="What must the employee do, step by step?" aria-label="Skill instructions" rows={5} maxLength={16000} className={`${FIELD} w-full resize-y`} />
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <button type="button" disabled={saving} onClick={() => void saveDraft()} className={primaryButtonClass}>
              {saving ? "Saving…" : editingId ? "Save new version" : "Save draft"}
            </button>
            <button type="button" onClick={resetForm} className={QUIET}>Cancel</button>
            {error ? <span role="alert" className="text-[12px] text-(--destructive)">{error}</span> : null}
          </div>
        </div> : null}

        {savedSkills.legacySkills.length > 0 ? (
          <div className="rounded-(--radius-button) border border-(--border-2) bg-(--section) p-3 flex flex-wrap items-center gap-2 text-xs">
            <span>{savedSkills.legacySkills.length} browser-local skill{savedSkills.legacySkills.length === 1 ? "" : "s"} can be imported as unreviewed drafts. Their original local records will be kept.</span>
            <button type="button" disabled={saving} onClick={() => void importLegacy()} className="text-[12px] border border-(--border-1) rounded-full px-2 py-1 disabled:opacity-50">Import legacy skills as drafts</button>
          </div>
        ) : null}
        {legacyImported !== null ? <p role="status" className="text-xs">Imported {legacyImported} legacy skill{legacyImported === 1 ? "" : "s"} as drafts. Review them before activation.</p> : null}
        {loadError ? <div className="flex items-center gap-2 text-xs text-(--destructive)"><p role="alert">{loadError}</p><button type="button" disabled={savedSkills.loading} onClick={() => void retryLoad()} className="underline disabled:opacity-50">Retry</button></div> : null}
        {savedSkills.loading && skills.length === 0 && !loadError ? <p role="status" className="text-xs text-(--muted-foreground-2)">Loading skills…</p> : null}
        {skills.length === 0 ? (
          <div className="rounded-(--radius-card) border border-dashed border-(--border-1) bg-(--card) p-6 text-center text-[13px] text-(--muted-foreground-2)">No skills yet. Write down one way of working, such as how to answer a complaint.</div>
        ) : (
          <ul className="flex flex-col gap-2">
            {skills.map((skill) => (
              <li key={skill.id} className="rounded-(--radius-card) border border-(--border-1) bg-(--card) px-4 py-3 flex flex-col gap-3">
                <div className="flex min-w-0 flex-col items-start justify-between gap-3 sm:flex-row">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-(--fg)">{skill.name}</span>
                      <span className="text-[12px] rounded-full border border-(--border-1) px-2 py-0.5">{skill.status} · v{skill.version}</span>
                      {!skill.owned ? <span className="text-[12px] text-(--muted-foreground-2)">Workspace</span> : null}
                    </div>
                    {skill.sourceUrl ? <div className="text-[12px] font-mono text-(--muted-foreground-2) truncate mt-1">Source: {skill.sourceUrl}</div> : null}
                    {skill.activeVersion !== undefined && skill.activeVersion !== skill.version ? <div className="text-[12px] text-(--muted-foreground-2)">Active version v{skill.activeVersion}</div> : null}
                  </div>
                  <div className="flex min-w-0 max-w-full flex-wrap gap-1.5 sm:justify-end">
                    {skill.owned && skill.status !== "disabled" ? <button type="button" onClick={() => { draftRevision.current += 1; setEditingId(skill.id); setName(skill.name); setSourceUrl(skill.sourceUrl ?? ""); setInstructions(skill.instructions); setFormOpen(true); }} className="text-[12px] border border-(--border-1) rounded-full px-2 py-1">Edit</button> : null}
                    <button type="button" onClick={() => void toggleHistory(skill.id)} className="text-[12px] border border-(--border-1) rounded-full px-2 py-1">{historyId === skill.id ? "Hide history" : "Versions"}</button>
                    {skill.owned && (skill.status === "draft" || (skill.status === "active" && skill.activeVersion !== skill.version && skill.reviewedVersion !== skill.version)) ? <button type="button" disabled={busyId === skill.id} onClick={() => void perform(skill.id, () => reviewSkill(skill.id, skill.version, skill.instructions))} className="text-[12px] border border-(--border-1) rounded-full px-2 py-1 disabled:opacity-50">Mark reviewed</button> : null}
                    {skill.owned && (skill.status === "review" || (skill.status === "active" && skill.activeVersion !== skill.version && skill.reviewedVersion === skill.version)) ? <button type="button" disabled={busyId === skill.id} onClick={() => void perform(skill.id, () => activateSkill(skill.id, skill.version, skill.instructions))} className="text-[12px] border border-[color-mix(in_oklch,var(--accent-border)_30%,transparent)] text-(--text-link) rounded-full px-2 py-1 disabled:opacity-50">Activate reviewed version</button> : null}
                    {skill.owned && skill.status !== "disabled" ? <button type="button" disabled={busyId === skill.id} onClick={() => void perform(skill.id, () => removeSkill(skill.id))} className="text-[12px] border border-(--border-1) rounded-full px-2 py-1 disabled:opacity-50">Disable</button> : null}
                  </div>
                </div>
                <pre className="whitespace-pre-wrap wrap-break-word text-[12px] leading-relaxed text-(--muted-foreground-2)">{skill.instructions || "No instructions saved."}</pre>
                {historyId === skill.id ? <ol className="border-t border-(--border-1) pt-2 flex flex-col gap-2">{history.map((version) => <li key={version.version} className="text-[12px]"><strong>v{version.version} · {version.name}</strong><pre className="whitespace-pre-wrap wrap-break-word mt-1 text-(--muted-foreground-2)">{version.instructions}</pre></li>)}</ol> : null}
              </li>
            ))}
          </ul>
        )}
        {showLoadMore ? <button type="button" disabled={saving} onClick={() => void loadMore()} className="self-center text-[12px] border border-(--border-1) rounded-full px-3 py-1.5 disabled:opacity-50">Load more skills</button> : null}
        <SkillLibraryCards />
        <FounderSkillLibrary />
      </div>
    </SkillsPage>
  );
}

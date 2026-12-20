import { EmployeeRoutines } from "./RoutinesView";
import { EmployeeAccessSettings } from "./EmployeeAccessSettings";
import { useCallback, useEffect, useId, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeft, MoreHorizontal, Plus, Search, ShieldCheck, Upload } from "lucide-react";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "./ui/Menu";
import { Tabs, TabsList, TabsPanel, TabsTab } from "./ui/Tabs";
import { confirmAction } from "./ui/ConfirmDialog";
import { EmployeeImportDialog } from "./EmployeeImportDialog";
import { ViewHeader } from "./ui/ViewChrome";
import { pathForView } from "../app-navigation";
import { LoadErrorState } from "./LoadErrorState";
import { EmptyPersonalWorkspaceNotice } from "./employees/EmptyPersonalWorkspaceNotice";
import { EmptyState, SkeletonLines, StatusNotice } from "./surface";
import { agentThreads, type WebThread } from "../agent-threads";
import { formatTimeAgo } from "../ui-helpers";
import { AGENT_MASCOT_ACCS, AGENT_MASCOT_EYES, AGENT_MASCOT_SHAPES, CUSTOM_AGENT_MASCOT_PRESETS, defaultLookFor, departmentForRoleTemplate, formLook, isResponseStylePreset, normalizeMascotColor, RESPONSE_STYLE_GUIDANCE, RESPONSE_STYLE_PRESETS, sanitizeCustomAgentSlug, type CustomAgentConfig, type CustomAgentDepartment, type CustomAgentRoleTemplateId } from "@shiba/shared";
import { AgentLookStyler } from "./AgentLookStyler";
import { codingModelOptions, type ConnectionOption } from "../live-status";
import { EMPLOYEE_TEMPLATES, employeeRole, employeeRoleLabel, type EmployeeTemplate } from "../employee-templates";
import { AgentAvatar as MascotAvatar } from "./AgentAvatar";
import { AgentTemplatesCatalog } from "./AgentTemplatesCatalog";
import { SuggestedAgentsPanel } from "./agent-builder/SuggestedAgentsPanel";
import { AgentAvatar } from "./AgentExperience";
import type { AgentTemplate, EmployeeAccessLevel, TeamWorkspaceMember, TeamWorkspaceRole } from "@shiba/shared";
import { PrimaryBotPicker } from "./collab/PrimaryBotPicker";
import { teamMemberIdentity, teamWorkspaceHeaders } from "../team-workspaces-client";
import type { EmployeeStatus } from "../agent-status";
import { employeeLinkHref } from "../employee-links";
import { isPlainClick } from "../employee-tool-policy-link";
import { AUTOMATION_APPROVAL, INTERACTIVE_APPROVAL } from "./employees/employee-styles";
import { EmployeeStatusChip } from "./employees/EmployeeStatusChip";

const FIELD =
  "bg-(--panel) border border-(--border-1) rounded-(--radius-button) text-(--fg) px-2.5 py-1.5 text-xs focus:outline-hidden focus:border-(--accent-border) focus:ring-1 focus:ring-[color-mix(in_oklch,var(--primary)_40%,transparent)] transition-colors w-full";

const SANDBOX_PROVIDERS = ["cloudflare", "docker-local", "computesdk", "e2b"] as const;

const OVERLINE = "text-xs text-(--muted-foreground-2)";
const BTN =
  "min-h-11 rounded-(--radius-button) border border-(--border-1) bg-(--card) px-3 text-xs font-medium text-(--fg) hover:bg-(--card-hover) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) disabled:opacity-50";
const BTN_PRIMARY =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-(--radius-button) border border-(--accent-border) bg-(--primary) px-4 text-xs font-medium text-(--primary-text) hover:opacity-90 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) disabled:cursor-not-allowed disabled:opacity-50";
const STAGE = "flex flex-col gap-4 border-t border-(--border-1) pt-5";
const QUIET_BTN =
  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-(--radius-button) border border-(--border-1) bg-(--card) px-3 text-[13px] font-medium text-(--fg) hover:bg-(--card-hover) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) disabled:opacity-50 touch:min-h-11";
const ICON_BTN =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-(--radius-button) text-(--muted-foreground-1) hover:bg-(--card-hover) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) disabled:opacity-50 touch:size-11";
type EmployeesTab = "active" | "archived" | "templates" | "suggested";
const EMPLOYEE_TABS: readonly (readonly [EmployeesTab, string])[] = [["active", "Active"], ["archived", "Archived"], ["templates", "Templates"], ["suggested", "Suggested"]];
const ROLE_FILTER_ALL = "all";
/**
 * One line a person can read on a roster card. Instructions are a system prompt,
 * so a leading "You are the …" sentence is skipped rather than shown raw.
 */
export function employeeSummary(instructions: string, fallback?: string): string {
  const sentences = instructions.replace(/\s+/g, " ").trim().match(/[^.!?]+[.!?]*/g) ?? [];
  const sentence = sentences.map((value) => value.trim()).find((value) => value && !/^(you are|you're|act as)\b/i.test(value));
  return sentence || fallback || "Custom employee";
}


/** The tool-policy page is a personal-scope view, so a team workspace gets an honest note instead of a link. */
function ToolPolicyNote({ workspaceId, onOpenToolPolicy }: { workspaceId?: string; onOpenToolPolicy?: () => void }): JSX.Element {
  if (workspaceId) return <p>Employee tool policy is currently available for personal employee profiles only.</p>;
  if (onOpenToolPolicy) return <button type="button" onClick={() => onOpenToolPolicy()} className="inline-flex min-h-11 items-center text-(--text-link) underline-offset-2 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)">Review employee tool policy</button>;
  return <a href={pathForView("employee-tools")} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-(--text-link) underline-offset-2 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)">Review employee tool policy (opens in a new tab)</a>;
}

interface EmployeeCardLinkProps {
  employee: CustomAgentWire;
  href: string | null;
  busy: boolean;
  onOpen?: (employee: CustomAgentWire) => void;
  className: string;
  title?: string;
  ariaLabel?: string;
  children: ReactNode;
}

/** A real link to the employee page; a plain click opens it in place, a modified click keeps the browser's own behaviour. */
function EmployeeCardLink({ employee, href, busy, onOpen, className, title, ariaLabel, children }: EmployeeCardLinkProps): JSX.Element {
  if (!onOpen) return <span title={title} className={className}>{children}</span>;
  if (!href) return <button type="button" disabled={busy} onClick={() => onOpen(employee)} aria-label={ariaLabel} title={title} className={className}>{children}</button>;
  return <a href={href} aria-disabled={busy || undefined} aria-label={ariaLabel} title={title} className={`${className} aria-disabled:opacity-50`}
    onClick={(event) => {
      if (!isPlainClick(event)) return;
      event.preventDefault();
      if (!busy) onOpen(employee);
    }}>{children}</a>;
}

export interface CustomAgentWire {
  id: string;
  slug: string;
  version: number;
  archivedAt?: number;
  /** When the current version was saved; absent on records from an older server. */
  updatedAt?: number;
  config: CustomAgentConfig;
}

const EMPTY_FORM = {
  slug: "",
  name: "",
  emoji: "",
  mascotPreset: "",
  lookShape: "",
  lookColor: "",
  lookEyes: "",
  lookAcc: "",
  roleTemplateId: "",
  instructions: "",
  responseStyle: "",
  model: "",
  harness: "",
  codingModel: "",
  connectionId: "",
  sandboxProvider: "",
  defaultRepoUrl: "",
  expectedDeliverables: "",
  title: "",
  managerSelection: "",
  slackIdentity: "",
  discordIdentity: "",
  emailIdentity: "",
};

const employeeManagerValue = (id: string) => `agent:${id}`;

function managerSelectionFor(reportsTo: CustomAgentConfig["reportsTo"], actorId?: string): string {
  if (reportsTo?.kind === "agent") return employeeManagerValue(reportsTo.agentId);
  if (reportsTo?.kind === "user") return reportsTo.userId === actorId ? "self" : "saved";
  return "";
}

function readRoleDraft(scope?: string): typeof EMPTY_FORM {
  if (!scope) return EMPTY_FORM;
  try {
    const draft = JSON.parse(localStorage.getItem(`shiba-role-draft-v1:${scope}`) ?? "null");
    if (draft && Object.keys(EMPTY_FORM).every((key) => key === "roleTemplateId" || key === "mascotPreset" || key.startsWith("look") || draft[key] === undefined || typeof draft[key] === "string")) {
      return {
        ...Object.fromEntries(Object.keys(EMPTY_FORM).map((key) => [key, typeof draft[key] === "string" ? draft[key] : ""])),
        managerSelection: draft.managerSelection ?? (typeof draft.reportsToAgentId === "string" && draft.reportsToAgentId ? employeeManagerValue(draft.reportsToAgentId) : ""),
        mascotPreset: CUSTOM_AGENT_MASCOT_PRESETS.includes(draft.mascotPreset) ? draft.mascotPreset : "",
        lookShape: (AGENT_MASCOT_SHAPES as readonly string[]).includes(draft.lookShape) ? draft.lookShape : "",
        lookColor: normalizeMascotColor(draft.lookColor) ?? "",
        lookEyes: (AGENT_MASCOT_EYES as readonly string[]).includes(draft.lookEyes) ? draft.lookEyes : "",
        lookAcc: (AGENT_MASCOT_ACCS as readonly string[]).includes(draft.lookAcc) ? draft.lookAcc : "",
        roleTemplateId: EMPLOYEE_TEMPLATES.some((template) => template.id === draft.roleTemplateId) ? draft.roleTemplateId : "",
      } as typeof EMPTY_FORM;
    }
  } catch { /* Storage unavailable or invalid: keep the editor usable. */ }
  return EMPTY_FORM;
}

const hasDraft = (form: typeof EMPTY_FORM) => Object.entries(EMPTY_FORM).some(([key, value]) => form[key as keyof typeof EMPTY_FORM] !== value);

export interface CustomAgentsViewProps {
  onStartThread?: (agent: CustomAgentWire) => Promise<void>;
  threads?: WebThread[];
  threadsLoading?: boolean;
  threadsUnavailable?: boolean;
  onOpenThread?: (id: string) => void;
  connections?: ConnectionOption[];
  modelSuggestions?: string[];
  initialTemplateId?: EmployeeTemplate["id"] | null;
  onInitialTemplateApplied?: () => void;
  /** Opens this saved employee for editing once the directory has loaded. */
  initialAgentId?: string | null;
  onInitialAgentApplied?: () => void;
  pageEditor?: {
    employeeId: string;
    onCancel: () => void;
    onSave: (employee: CustomAgentWire) => void;
    /** Leaves the editor and opens the hire form, after any unsaved draft is settled. */
    onHire: () => void;
  };
  /** Increment to open the hire form from outside (the Agents panel's + button). */
  newAgentRequest?: number;
  /** Opens the hire form on mount, for a hire that was waiting on the page editor closing. */
  initialHire?: boolean;
  onInitialHireApplied?: () => void;
  draftScope?: string;
  workspaceId?: string;
  workspaceRole?: TeamWorkspaceRole;
  workspaceMembers?: readonly TeamWorkspaceMember[];
  actorId?: string;
  // Receives the employee to preselect after a hire; plain links pass nothing.
  onOpenToolPolicy?: (employeeId?: string) => void;
  /** Opens the employee page; the name and Open link to it. */
  onOpenEmployee?: (employee: CustomAgentWire) => void;
  /** Status read from the one owner; the roster only shows it. */
  statusFor?: (employee: CustomAgentWire) => EmployeeStatus;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
}

/** Keep drafts and async callbacks in the account/workspace that created them. */
export function CustomAgentsView(props: CustomAgentsViewProps): JSX.Element {
  const scope = JSON.stringify([props.actorId?.trim().toLowerCase() ?? "", props.workspaceId ?? "", props.draftScope ?? ""]);
  const current = useRef({ scope, generation: 0 });
  if (current.current.scope !== scope) current.current = { scope, generation: current.current.generation + 1 };
  const generation = current.current.generation;
  return <ScopedCustomAgentsView key={generation} {...props} isCurrent={() => current.current.generation === generation} />;
}

function ScopedCustomAgentsView({
  onStartThread,
  threads = [],
  threadsLoading = false,
  threadsUnavailable = false,
  onOpenThread,
  onOpenToolPolicy,
  onOpenEmployee,
  statusFor,
  sidebarCollapsed,
  onToggleSidebar,
  connections = [],
  modelSuggestions = [],
  initialTemplateId = null,
  onInitialTemplateApplied,
  initialAgentId = null,
  onInitialAgentApplied,
  pageEditor,
  newAgentRequest = 0,
  initialHire = false,
  onInitialHireApplied,
  draftScope,
  workspaceId,
  workspaceRole,
  workspaceMembers = [],
  actorId,
  isCurrent,
}: CustomAgentsViewProps & { isCurrent: () => boolean }): JSX.Element {
  const alive = useRef(true);
  const currentScope = useRef(isCurrent);
  currentScope.current = isCurrent;
  const isActive = useCallback(() => alive.current && currentScope.current(), []);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const [agents, setAgents] = useState<CustomAgentWire[] | null>(null);
  /** What the form held when this editor opened; a different value means an unsaved draft. */
  const openedForm = useRef<string | null>(null);
  const draftIsUnsaved = () => openedForm.current !== null && JSON.stringify(form) !== openedForm.current;
  const [callerLevels, setCallerLevels] = useState<Record<string, EmployeeAccessLevel>>({});
  const canManage = (id: string) => !workspaceId || callerLevels[id] === "manage";
  useEffect(() => {
    if (!workspaceId || !agents) return;
    let cancelled = false;
    setCallerLevels({});
    void Promise.all(agents.map(async (agent) => {
      try {
        const response = await fetch(`/api/governance/employees/${encodeURIComponent(agent.id)}/access`, { headers: teamWorkspaceHeaders(workspaceId) });
        if (!response.ok) return [agent.id, "none"] as const;
        const body = await response.json() as { level: EmployeeAccessLevel };
        return [agent.id, body.level] as const;
      } catch { return [agent.id, "none"] as const; }
    })).then((levels) => { if (!cancelled && isActive()) setCallerLevels(Object.fromEntries(levels)); });
    return () => { cancelled = true; };
  }, [agents, workspaceId, isActive]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [createdAgentForToolSetup, setCreatedAgentForToolSetup] = useState<CustomAgentWire | null>(null);
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [directoryQuery, setDirectoryQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState(ROLE_FILTER_ALL);
  const [departmentFilter, setDepartmentFilter] = useState("");
  const rosterQuery = directoryQuery.trim().toLocaleLowerCase();
  // Only roles that saved employees actually carry are offered; a role is a label, not a department or reporting line.
  const rosterRoles = [...new Set((agents ?? []).map((agent) => employeeRole(agent.slug, agent.config.roleTemplateId)))];
  const rosterRolesKey = rosterRoles.join("\0");
  useEffect(() => {
    if (agents && roleFilter !== ROLE_FILTER_ALL && !rosterRolesKey.split("\0").includes(roleFilter)) {
      setRoleFilter(ROLE_FILTER_ALL);
    }
  }, [agents, roleFilter, rosterRolesKey]);
  const departmentOf = (agent: CustomAgentWire): CustomAgentDepartment => agent.config.department ?? departmentForRoleTemplate(agent.config.roleTemplateId);
  const rosterDepartments = [...new Set((agents ?? []).map(departmentOf))].sort();
  const visibleAgents = agents?.filter((agent) => (roleFilter === ROLE_FILTER_ALL || employeeRole(agent.slug, agent.config.roleTemplateId) === roleFilter)
    && (!departmentFilter || departmentOf(agent) === departmentFilter)
    && [agent.config.name, agent.slug, agent.config.title ?? "", agent.config.harness ?? "", departmentOf(agent),
    agent.config.codingModel ?? "", employeeRoleLabel(employeeRole(agent.slug, agent.config.roleTemplateId))]
    .some((value) => value.toLocaleLowerCase().includes(rosterQuery)));
  const [form, setForm] = useState(() => readRoleDraft(draftScope));
  const [draftStorageAvailable, setDraftStorageAvailable] = useState(true);
  const [expectedVersion, setExpectedVersion] = useState<number | undefined>(undefined);
  const [startingAgentId, setStartingAgentId] = useState<string | null>(null);
  const [tab, setTab] = useState<EmployeesTab>("active");
  const showArchived = tab === "archived";
  // The hire/edit form is its own screen; the roster, profile and catalog never share a page with it.
  const [formOpen, setFormOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const scroller = useRef<HTMLDivElement | null>(null);
  const [editingConfig, setEditingConfig] = useState<CustomAgentConfig | null>(null);
  const managerOptions = new Map<string, { label: string; reportsTo?: CustomAgentConfig["reportsTo"] }>();
  managerOptions.set("", { label: "No manager" });
  // "default" is the whoami fallback when no auth lane identifies a person;
  // self-assignment must not persist it as a fictitious manager.
  if (actorId && actorId !== "default") {
    managerOptions.set("self", { label: "Directly to you", reportsTo: { kind: "user", userId: actorId } });
  }
  for (const agent of agents ?? []) {
    if (agent.id !== editingId && agent.archivedAt === undefined) {
      managerOptions.set(employeeManagerValue(agent.id), {
        label: `${agent.config.name} (${agent.config.department ?? departmentForRoleTemplate(agent.config.roleTemplateId)})`,
        reportsTo: { kind: "agent", agentId: agent.id },
      });
    }
  }
  const savedManager = editingConfig?.reportsTo;
  const savedManagerSelection = managerSelectionFor(savedManager, actorId);
  if (savedManager && !managerOptions.has(savedManagerSelection)) {
    managerOptions.set(savedManagerSelection, {
      label: savedManager.kind === "user"
        ? `Keep saved manager (${teamMemberIdentity(workspaceMembers, savedManager.userId) ?? "a workspace member"})`
        : "Keep saved manager (unavailable employee)",
      reportsTo: savedManager,
    });
  }
  const selectedManager = managerOptions.get(form.managerSelection);
  const [access, setAccess] = useState<"only-me" | "workspace">("workspace");
  const [conflict, setConflict] = useState(false);
  const directoryRequest = useRef(0);
  const startingThread = useRef(false);
  const savingAgent = useRef(false);
  const [pendingTemplate, setPendingTemplate] = useState<EmployeeTemplate | null>(null);
  const appliedInitialTemplate = useRef<EmployeeTemplate["id"] | null>(null);
  const templateTrigger = useRef<HTMLButtonElement | null>(null);
  const keepDraftButton = useRef<HTMLButtonElement | null>(null);
  // Only the content area scrolls. Moving between screens starts at its top, and focus never scrolls anything.
  const toTop = useCallback(() => { if (scroller.current) scroller.current.scrollTop = 0; }, []);
  const nameInput = useRef<HTMLInputElement | null>(null);
  const hireButton = useRef<HTMLButtonElement | null>(null);
  const wasFormOpen = useRef(false);
  // Leaving the form returns focus to where it was opened from (the profile, or Hire employee).
  useEffect(() => {
    if (wasFormOpen.current && !formOpen) hireButton.current?.focus({ preventScroll: true });
    wasFormOpen.current = formOpen;
  }, [formOpen]);
  const [focusNameRequest, setFocusNameRequest] = useState(0);
  /** Opens the form screen at its top with Name focused; focus itself never scrolls. */
  const focusName = useCallback(() => setFocusNameRequest((request) => request + 1), []);
  useEffect(() => {
    if (!focusNameRequest) return;
    toTop();
    nameInput.current?.focus({ preventScroll: true });
  }, [focusNameRequest, toTop]);
  /** The step list scrolls the content area only, never the app shell. */
  const scrollToStage = (id: string) => {
    const area = scroller.current;
    const target = document.getElementById(id);
    if (!area || !target) return;
    area.scrollTop += target.getBoundingClientRect().top - area.getBoundingClientRect().top - 16;
  };
  const templateTitleId = useId();
  const templateDescriptionId = useId();
  const roleHelpId = useId();
  const stageRoleId = useId();
  const stageBoundariesId = useId();
  const stageReviewId = useId();
  const reviewRoleSlug = sanitizeCustomAgentSlug(form.slug.trim() || form.name.trim()) ?? "";
  const reviewRole = employeeRoleLabel(employeeRole(reviewRoleSlug, (form.roleTemplateId as CustomAgentRoleTemplateId) || undefined));
  const reviewDeliverables = form.expectedDeliverables.split(/\r?\n/).filter((value) => value.trim()).length;
  const reviewConnection = form.connectionId
    ? connections.find((connection) => connection.id === form.connectionId)?.label ?? "Saved connection (unavailable)"
    : null;
  // A saved avatar wins over the look controls, so an edit must preview it rather than the look.
  const savedAvatar = editingId ? editingConfig?.avatar : undefined;

  useEffect(() => {
    if (!draftScope || editingId) return;
    try {
      const key = `shiba-role-draft-v1:${draftScope}`;
      if (hasDraft(form)) localStorage.setItem(key, JSON.stringify(form));
      else localStorage.removeItem(key);
      setDraftStorageAvailable(true);
    } catch { setDraftStorageAvailable(false); }
  }, [draftScope, editingId, form]);

  useEffect(() => {
    if (pendingTemplate) keepDraftButton.current?.focus();
  }, [pendingTemplate]);

  const keepCurrentDraft = () => {
    setPendingTemplate(null);
    setNotice(null);
    templateTrigger.current?.focus();
  };

  const applyTemplate = useCallback((template: EmployeeTemplate) => {
    if (editingId || busy) return;
    setForm((current) => ({
      ...current,
      slug: template.slug,
      name: template.config.name,
      emoji: template.config.emoji ?? "",
      roleTemplateId: template.id,
      instructions: template.config.instructions,
      expectedDeliverables: template.config.expectedDeliverables?.join("\n") ?? "",
    }));
    setPendingTemplate(null);
    setConflict(false);
    setFormOpen(true);
    focusName();
    setNotice({ tone: "ok", text: `${template.label} role loaded as an editable draft. Review it before creating an employee.` });
  }, [editingId, busy, focusName]);

  const chooseTemplate = (template: EmployeeTemplate, trigger: HTMLButtonElement) => {
    if (editingId || busy) return;
    templateTrigger.current = trigger;
    if ([form.slug, form.name, form.emoji, form.instructions, form.expectedDeliverables].some((value) => value.trim())) {
      setPendingTemplate(template);
      return;
    }
    applyTemplate(template);
  };

  const startThread = async (agent: CustomAgentWire) => {
    if (!isActive() || !onStartThread || startingThread.current) return;
    startingThread.current = true;
    setStartingAgentId(agent.id);
    try {
      await onStartThread(agent);
    } catch (error) {
      if (isActive()) setNotice({ tone: "err", text: error instanceof Error ? error.message : "Could not start a thread." });
    } finally {
      if (isActive()) { startingThread.current = false; setStartingAgentId(null); }
    }
  };

  const refresh = useCallback(() => {
    if (!isActive()) return;
    const request = ++directoryRequest.current;
    setLoadError(null);
    fetch(showArchived ? "/api/custom-agents?archived=true" : "/api/custom-agents", { headers: teamWorkspaceHeaders(workspaceId) })
      .then(async (r) => {
        if (!r.ok) throw new Error(`Employees could not be loaded (${r.status}).`);
        return (await r.json()) as { agents?: CustomAgentWire[] };
      })
      .then((body) => { if (isActive() && request === directoryRequest.current) setAgents(body.agents ?? []); })
      .catch((error: unknown) => {
        if (isActive() && request === directoryRequest.current) setLoadError(error instanceof Error ? error.message : "Employees could not be loaded.");
      });
  }, [showArchived, workspaceId, isActive]);

  useEffect(() => { setAgents(null); refresh(); return () => { directoryRequest.current++; }; }, [refresh]);

  useEffect(() => {
    if (!initialTemplateId || appliedInitialTemplate.current === initialTemplateId || editingId || busy) return;
    const template = EMPLOYEE_TEMPLATES.find((item) => item.id === initialTemplateId);
    if (!template) return;
    appliedInitialTemplate.current = initialTemplateId;
    setFormOpen(true);
    if (hasDraft(form)) setPendingTemplate(template);
    else applyTemplate(template);
    onInitialTemplateApplied?.();
  }, [initialTemplateId, editingId, busy, applyTemplate, onInitialTemplateApplied, form]);

  const resetForm = (discardDraft = false) => {
    if (discardDraft && draftScope) {
      try { localStorage.removeItem(`shiba-role-draft-v1:${draftScope}`); } catch { /* Storage is optional. */ }
    }
    setPendingTemplate(null);
    setFormOpen(false);
    setEditingId(null);
    setForm(discardDraft ? EMPTY_FORM : readRoleDraft(draftScope));
    setExpectedVersion(undefined);
    setEditingConfig(null);
    setConflict(false);
    openedForm.current = null;
  };

  const cancelForm = () => {
    if (busy) return;
    if (pageEditor) {
      pageEditor.onCancel();
      return;
    }
    setNotice(null);
    resetForm(!editingId);
  };

  const startEdit = (agent: CustomAgentWire) => {
    if (!canManage(agent.id)) return;
    focusName();
    setFormOpen(true);
    setPendingTemplate(null);
    setEditingId(agent.id);
    setExpectedVersion(agent.version);
    setEditingConfig(agent.config);
    setConflict(false);
    const nextForm = {
      slug: agent.slug,
      name: agent.config.name,
      emoji: agent.config.emoji ?? "",
      mascotPreset: agent.config.mascotPreset ?? "",
      lookShape: agent.config.look?.shape ?? "",
      lookColor: agent.config.look?.color ?? "",
      lookEyes: agent.config.look?.eyes ?? "",
      lookAcc: agent.config.look?.acc ?? "",
      roleTemplateId: agent.config.roleTemplateId ?? (employeeRole(agent.slug) === "custom" ? "" : employeeRole(agent.slug)),
      instructions: agent.config.instructions,
      responseStyle: agent.config.responseStyle ?? "",
      model: agent.config.model ?? "",
      harness: agent.config.harness ?? "",
      codingModel: agent.config.codingModel ?? "",
      connectionId: agent.config.connectionId ?? "",
      sandboxProvider: agent.config.sandboxProvider ?? "",
      defaultRepoUrl: agent.config.defaultRepoUrl ?? "",
      expectedDeliverables: agent.config.expectedDeliverables?.join("\n") ?? "",
      title: agent.config.title ?? "",
      managerSelection: managerSelectionFor(agent.config.reportsTo, actorId),
      slackIdentity: agent.config.channelIdentities?.slack ?? "",
      discordIdentity: agent.config.channelIdentities?.discord ?? "",
      emailIdentity: agent.config.channelIdentities?.email ?? "",
    };
    setForm(nextForm);
    openedForm.current = JSON.stringify(nextForm);
  };

  /** Hire employee: the form opens on its own screen, at its top, with Name focused. */
  const openHireForm = () => {
    resetForm();
    if (tab === "archived") { setAgents(null); setTab("active"); }
    setFormOpen(true);
    focusName();
  };

  /** Tabs never carry search text, filters or an open form across. */
  const changeTab = (next: EmployeesTab) => {
    if (next === tab || busy) return;
    if ((next === "archived") !== showArchived) setAgents(null);
    setDirectoryQuery("");
    setRoleFilter(ROLE_FILTER_ALL);
    setDepartmentFilter("");
    resetForm();
    setTab(next);
    toTop();
  };

  const appliedInitialAgent = useRef<string | null>(null);
  // startEdit only sets component state; it is intentionally not a dependency.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    const target = pageEditor?.employeeId ?? initialAgentId;
    if (!target || appliedInitialAgent.current === target || !agents) return;
    const agent = agents.find((item) => item.id === target);
    if (workspaceId && agent && !callerLevels[agent.id]) return;
    appliedInitialAgent.current = target;
    if (agent && canManage(target)) startEdit(agent);
    else if (pageEditor) pageEditor.onCancel();
    if (!pageEditor) onInitialAgentApplied?.();
  }, [initialAgentId, agents, onInitialAgentApplied, callerLevels, workspaceId, pageEditor]);

  const appliedInitialHire = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the request is read once on mount
  useEffect(() => {
    if (!initialHire || appliedInitialHire.current) return;
    appliedInitialHire.current = true;
    openHireForm();
    onInitialHireApplied?.();
  }, [initialHire]);

  const handledNewAgentRequest = useRef(newAgentRequest);
  const hireConfirmOpen = useRef(false);
  // resetForm/focusName only set component state; the request counter is the sole trigger.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    if (newAgentRequest === handledNewAgentRequest.current) return;
    handledNewAgentRequest.current = newAgentRequest;
    if (!pageEditor) { openHireForm(); return; }
    // The editor owns the screen, so a hire request leaves it. An unsaved draft is
    // the reader's to keep: ask before it goes, and only then open the hire form.
    if (!draftIsUnsaved()) { pageEditor.onHire(); return; }
    if (hireConfirmOpen.current) return;
    hireConfirmOpen.current = true;
    void (async () => {
      const discard = await confirmAction({
        title: "Discard unsaved changes?",
        description: "The edits you made to this employee are not saved. Opening the hire form discards them.",
        confirmLabel: "Discard and open hire form",
        cancelLabel: "Keep editing",
      });
      hireConfirmOpen.current = false;
      if (!discard || !isActive()) return;
      pageEditor.onHire();
    })();
  }, [newAgentRequest]);


  const saveAgent = async () => {
    if (!isActive() || savingAgent.current || busy) return;
    if (editingId && !canManage(editingId)) return;
    if (pendingTemplate) {
      setNotice({ tone: "err", text: "Keep your current draft or confirm its replacement before saving." });
      return;
    }
    const slug = sanitizeCustomAgentSlug(form.slug.trim() || form.name.trim());
    const name = form.name.trim();
    const instructions = form.instructions.trim();
    const expectedDeliverables = form.expectedDeliverables.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
    if (!name || !instructions) {
      setNotice({ tone: "err", text: "Name and instructions are required." });
      return;
    }
    if (!slug) {
      setNotice({ tone: "err", text: "Choose a slug of 1–48 letters, numbers, or hyphens in Advanced settings." });
      return;
    }
    if (expectedDeliverables.length > 8) {
      setNotice({ tone: "err", text: "Use at most 8 required deliverable paths, one per line." });
      return;
    }
    if (!selectedManager) {
      setNotice({ tone: "err", text: "The selected manager is unavailable. Choose another manager or No manager." });
      return;
    }
    savingAgent.current = true;
    setBusy(true);
    setNotice(null);
    const look = formLook(form.lookShape, form.lookColor, form.lookEyes, form.lookAcc);
    const config: CustomAgentConfig = {
      ...editingConfig,
      name,
      instructions,
      ...(isResponseStylePreset(form.responseStyle) ? { responseStyle: form.responseStyle } : {}),
      ...(form.model.trim() ? { model: form.model.trim() } : {}),
      ...(form.harness.trim() ? { harness: form.harness.trim() } : {}),
      ...(EMPLOYEE_TEMPLATES.some((template) => template.id === form.roleTemplateId) ? { roleTemplateId: form.roleTemplateId as CustomAgentConfig["roleTemplateId"] } : {}),
      ...(form.emoji.trim() ? { emoji: form.emoji.trim() } : {}),
      ...(CUSTOM_AGENT_MASCOT_PRESETS.some((preset) => preset === form.mascotPreset) ? { mascotPreset: form.mascotPreset as CustomAgentConfig["mascotPreset"] } : {}),
      ...(look ? { look } : {}),
      ...(form.codingModel.trim() ? { codingModel: form.codingModel.trim() } : {}),
      ...(form.connectionId.trim() ? { connectionId: form.connectionId.trim() } : {}),
      ...(form.sandboxProvider ? { sandboxProvider: form.sandboxProvider as CustomAgentConfig["sandboxProvider"] } : {}),
      ...(form.defaultRepoUrl.trim() ? { defaultRepoUrl: form.defaultRepoUrl.trim() } : {}),
      ...(expectedDeliverables.length ? { expectedDeliverables } : {}),
      ...(form.title.trim() ? { title: form.title.trim() } : {}),
    };
    // Clearing an optional field must clear its old value while other saved
    // settings survive an edit of the visible fields.
    for (const key of ["emoji", "mascotPreset", "roleTemplateId", "responseStyle", "model", "harness", "codingModel", "connectionId", "sandboxProvider", "defaultRepoUrl", "expectedDeliverables", "title"] as const) {
      if (!form[key].trim()) delete config[key];
    }
    if (!look) delete config.look;
    if (EMPLOYEE_TEMPLATES.some((template) => template.id === form.roleTemplateId)) {
      // An explicit department survives edits that leave the role alone; a role
      // change (or a missing value) re-derives it from the template.
      const roleChanged = (editingConfig?.roleTemplateId ?? "") !== form.roleTemplateId;
      if (roleChanged || !editingConfig?.department) {
        config.department = departmentForRoleTemplate(form.roleTemplateId as CustomAgentRoleTemplateId);
      } else {
        config.department = editingConfig.department;
      }
    }
    if (selectedManager.reportsTo) {
      config.reportsTo = selectedManager.reportsTo;
    } else {
      delete config.reportsTo;
    }
    const channelIdentities = {
      ...(form.slackIdentity.trim() ? { slack: form.slackIdentity.trim() } : {}),
      ...(form.discordIdentity.trim() ? { discord: form.discordIdentity.trim() } : {}),
      ...(form.emailIdentity.trim() ? { email: form.emailIdentity.trim() } : {}),
    };
    if (Object.keys(channelIdentities).length) {
      config.channelIdentities = channelIdentities;
    } else {
      delete config.channelIdentities;
    }
    try {
      const response = editingId
        ? await fetch(`/api/custom-agents/${encodeURIComponent(editingId)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", ...teamWorkspaceHeaders(workspaceId) },
            body: JSON.stringify({ config, expectedVersion }),
          })
        : await fetch("/api/custom-agents", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...teamWorkspaceHeaders(workspaceId) },
            body: JSON.stringify({ slug, config }),
          });
      const body = (await response.json().catch(() => ({}))) as { error?: string; agent?: CustomAgentWire };
      if (!isActive()) return;
      if (!response.ok || !body.agent) {
        setConflict(response.status === 409);
        setNotice({ tone: "err", text: response.status === 409
          ? "This employee changed since you opened it. Your draft is preserved. Reload the latest version before saving."
          : body.error ?? `Save failed (${response.status}).` });
      } else {
        const saved = body.agent;
        // Only an edit of the page's own employee belongs to the page editor; a hire
        // opened from the rail while the editor is up must not be saved through it.
        if (pageEditor && editingId) {
          pageEditor.onSave(saved);
          return;
        }
        setAgents((current) => {
          const rest = (current ?? []).filter((agent) => agent.id !== saved.id);
          return [saved, ...rest];
        });
        const created = !editingId;
        setNotice({ tone: "ok", text: editingId ? "Employee updated." : "Employee created." });
        setCreatedAgentForToolSetup(created && !workspaceId ? saved : null);
        resetForm(created);
        refresh();
        if (created && onStartThread) await startThread(saved);
      }
    } catch {
      if (isActive()) setNotice({ tone: "err", text: "Save failed: the backend could not be reached." });
    } finally {
      if (isActive()) { savingAgent.current = false; setBusy(false); }
    }
  };

  const changeLifecycle = async (agent: CustomAgentWire, action: "archive" | "restore") => {
    if (!isActive() || busy || !canManage(agent.id)) return;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/custom-agents/${encodeURIComponent(agent.id)}/${action}`, {
        method: "POST", headers: { "content-type": "application/json", ...teamWorkspaceHeaders(workspaceId) }, body: JSON.stringify({}),
      });
      const body = await response.json().catch(() => ({})) as { error?: string; agent?: CustomAgentWire };
      if (!isActive()) return;
      if (!response.ok || !body.agent) throw new Error(body.error ?? `Could not ${action} employee (${response.status}).`);
      setAgents((current) => (current ?? []).filter((item) => item.id !== agent.id));
      if (editingId === agent.id) resetForm();
      setNotice({ tone: "ok", text: action === "archive" ? "Employee archived. Its conversation history is preserved." : "Employee restored." });
      refresh();
    } catch (error) {
      if (isActive()) setNotice({ tone: "err", text: error instanceof Error ? error.message : "Employee could not be updated." });
    } finally { if (isActive()) setBusy(false); }
  };

  const reloadEditingAgent = async () => {
    if (!isActive() || !editingId || busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/custom-agents/${encodeURIComponent(editingId)}`, { headers: teamWorkspaceHeaders(workspaceId) });
      const body = await response.json() as { agent?: CustomAgentWire; error?: string };
      if (!isActive()) return;
      if (!response.ok || !body.agent) throw new Error(body.error ?? "Employee could not be reloaded.");
      startEdit(body.agent);
      setNotice({ tone: "ok", text: "Latest employee loaded. Review it before saving." });
    } catch (error) { if (isActive()) setNotice({ tone: "err", text: error instanceof Error ? error.message : "Employee could not be reloaded." }); }
    finally { if (isActive()) setBusy(false); }
  };

  const deleteAgent = async (id: string) => {
    if (!isActive() || busy || !canManage(id)) return;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/custom-agents/${encodeURIComponent(id)}`, { method: "DELETE", headers: teamWorkspaceHeaders(workspaceId) });
      if (!isActive()) return;
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        if (!isActive()) return;
        setNotice({ tone: "err", text: body.error ?? `Delete failed (${response.status}).` });
      } else {
        setAgents((current) => (current ?? []).filter((agent) => agent.id !== id));
        if (editingId === id) resetForm();
        setNotice({ tone: "ok", text: "Employee deleted." });
        refresh();
      }
    } catch {
      if (isActive()) setNotice({ tone: "err", text: "Delete failed: the backend could not be reached." });
    } finally {
      if (isActive()) setBusy(false);
    }
  };

  const confirmDelete = async (agent: CustomAgentWire) => {
    const confirmed = await confirmAction({
      title: `Delete ${agent.config.name}?`,
      description: "This permanently removes the employee. Archive it instead if you might need it again.",
      confirmLabel: "Delete employee",
    });
    if (confirmed) await deleteAgent(agent.id);
  };

  const onFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void saveAgent();
    }
  };

  const canChat = (agent: CustomAgentWire) => startingAgentId === null && !busy && (!workspaceId || ["chat", "manage"].includes(callerLevels[agent.id] ?? "none"));
  const screen = formOpen ? "form" : pageEditor ? "loading-editor" : "roster";
  const viewLabel = pageEditor || editingId ? "Edit employee" : screen === "form" ? "New employee" : EMPLOYEE_TABS.find(([id]) => id === tab)?.[1];
  const backButton = (label: string, onClick: () => void) => (
    <button type="button" onClick={onClick} aria-label={`Back to ${label}`} className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-(--radius-button) pr-2 text-[13px] text-(--muted-foreground-1) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) touch:min-h-11">
      <ArrowLeft className="size-4" aria-hidden="true" />{label}
    </button>
  );
  const noticeLine = notice ? <StatusNotice tone={notice.tone}>{notice.text}</StatusNotice> : null;

  return (
    <div className="employee-directory flex h-full min-w-0 flex-1 flex-col overflow-hidden border border-(--border-1) bg-(--bg) text-(--fg)">
      <ViewHeader workspace={workspaceId ? "Workspace" : "Personal"} section="Employees" view={viewLabel} sidebarCollapsed={sidebarCollapsed} onToggleSidebar={onToggleSidebar} />

      {/* The only scroller on this page. `relative` keeps absolutely positioned descendants (sr-only text) inside it. */}
      <div ref={scroller} data-employees-scroll="" className="relative flex-1 overflow-y-auto overscroll-contain p-4 lg:p-8">
        <div className="mx-auto flex max-w-6xl flex-col gap-6">
          {screen === "loading-editor" ? <>
            {backButton("employee profile", cancelForm)}
            {loadError ? <LoadErrorState message={loadError} onRetry={refresh} /> : <p role="status">Loading employee editor…</p>}
          </> : screen === "form" ? (
            <>
              {backButton(pageEditor ? "employee profile" : "Employees", cancelForm)}
              {noticeLine}
                <form
                  className={`rounded-(--radius-card) border border-(--border-1) bg-(--card) p-5 flex flex-col gap-5 shadow-card w-full max-w-3xl`}
                  aria-busy={busy}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveAgent();
                  }}
                  onKeyDown={onFormKeyDown}
                >
                  <div className="flex items-center justify-between gap-2 border-b border-(--border-1) pb-3">
                    <div className="flex items-center gap-2.5">
                      <MascotAvatar id={editingId ?? (form.slug || form.name || "new-agent")} name={form.name || "New agent"} mascotPreset={(form.mascotPreset as CustomAgentConfig["mascotPreset"]) || undefined} look={formLook(form.lookShape, form.lookColor, form.lookEyes, form.lookAcc)} avatar={savedAvatar} role={employeeRole(form.slug || form.name, (form.roleTemplateId as CustomAgentRoleTemplateId) || undefined)} size={40} decorative />
                      <div>
                        <h1 className="font-(family-name:--font-display) text-xl font-semibold tracking-tight text-(--fg)">
                          {editingId ? "Edit employee" : "New employee"}
                        </h1>
                        <p className="text-[12px] text-(--muted-foreground-2)">
                          {editingId ? "Update your custom agent settings" : "Create a custom agent with standing instructions"}
                        </p>
                      </div>
                    </div>
                    {editingId ? (
                      <button type="button" onClick={cancelForm} disabled={busy} className="text-xs text-(--text-link) hover:underline">
                        Cancel edit
                      </button>
                    ) : hasDraft(form) ? (
                      <button type="button" disabled={busy} onClick={() => resetForm(true)} className="text-xs text-(--text-link) hover:underline">
                        Discard draft
                      </button>
                    ) : null}
                  </div>

                  {!editingId && draftScope ? (
                    <p role="status" className="text-xs text-(--muted-foreground-2)">
                      {draftStorageAvailable ? "Draft saved only on this browser for your account. Return here after setup or reload to continue." : "Browser storage is unavailable. Keep this page open to retain your draft."}
                    </p>
                  ) : null}

                  <div className={editingId ? "space-y-5" : "grid gap-5 md:grid-cols-[9rem_minmax(0,1fr)]"}>
                    {!editingId ? <ol aria-label="Hire steps" className="flex gap-3 overflow-x-auto md:flex-col md:gap-4 md:border-r md:border-(--border-1) md:pr-4">{[[stageRoleId, "1 · Define the role"], [stageBoundariesId, "2 · Set boundaries"], [stageReviewId, "3 · Review the hire"]].map(([id, label]) => (
                      // All three stages are on one page, so each step jumps to its section instead of faking progress.
                      <li key={id} className="min-w-max"><button type="button" onClick={() => scrollToStage(id as string)} className="min-h-11 border-l-2 border-(--border-1) pl-3 text-left text-xs text-(--muted-foreground-2) hover:text-(--fg)">{label}</button></li>
                    ))}</ol> : null}
                    <div className="min-w-0 space-y-5">
                  <section aria-labelledby={stageRoleId} className="flex flex-col gap-4">
                  <div>
                    {!editingId ? <p className={OVERLINE}>Step 1 of 3</p> : null}
                    <h3 id={stageRoleId} className="text-base font-semibold text-(--fg)">Define the role</h3>
                    <p className="mt-1 text-xs text-(--muted-foreground-2)">Start with a clear responsibility. The employee prepares work; people keep approval authority.</p>
                  </div>
                  <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                    Name
                    <input
                      type="text"
                      ref={nameInput}
                      value={form.name}
                      onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                      placeholder="Research partner"
                      className={FIELD}
                    />
                  </label>

                  <div className="flex flex-col gap-1">
                    <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                      Role
                      <select
                        value={form.roleTemplateId}
                        disabled={busy}
                        aria-describedby={roleHelpId}
                        onChange={(e) => setForm((f) => ({ ...f, roleTemplateId: e.target.value }))}
                        className={`${FIELD} min-h-11`}
                      >
                        <option value="">Custom (role may be inferred from slug)</option>
                        {EMPLOYEE_TEMPLATES.map((template) => <option key={template.id} value={template.id}>{template.label}</option>)}
                      </select>
                    </label>
                    <p id={roleHelpId} className="text-xs text-(--muted-foreground-2)">Role labels grant no tools or access. Recognized slugs may still receive a role label.</p>
                  </div>

                  <details className="rounded-(--radius-button) border border-(--border-1) px-3">
                    <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-xs font-semibold text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)">
                      <span>Customize</span>
                      <span className="text-[12px] font-normal text-(--muted-foreground-2)">Avatar and look</span>
                    </summary>
                    <div className="flex flex-col gap-3 pb-3">
                    <fieldset disabled={busy || (editingId !== null && !canManage(editingId))} className="min-w-0">
                    <AgentLookStyler
                      id={form.slug || form.name || "new-agent"}
                      role={employeeRole(form.slug || form.name, (form.roleTemplateId as CustomAgentRoleTemplateId) || undefined)}
                      preset={(form.mascotPreset as CustomAgentConfig["mascotPreset"]) || undefined}
                      shape={form.lookShape}
                      color={form.lookColor}
                      eyes={form.lookEyes}
                      acc={form.lookAcc}
                      onAutomatic={() => setForm((current) => ({ ...current, mascotPreset: "", lookShape: "", lookColor: "", lookEyes: "", lookAcc: "" }))}
                      onCustomize={(next) => setForm((current) => ({ ...current, mascotPreset: "", lookShape: next.shape, lookColor: next.color, lookEyes: next.eyes, lookAcc: next.acc }))}
                    />
                    </fieldset>
                    {savedAvatar ? <p className="text-xs text-(--muted-foreground-2)">This employee has a saved avatar, which takes precedence over this look. Change it with Edit avatar on the employee page.</p> : null}
                    </div>
                  </details>

                  <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                    Job title
                    <input
                      type="text"
                      value={form.title}
                      onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                      placeholder="Support lead"
                      className={FIELD}
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                    Reports to
                    <select
                      value={form.managerSelection}
                      onChange={(e) => setForm((f) => ({ ...f, managerSelection: e.target.value }))}
                      className={FIELD}
                    >
                      {!selectedManager && <option value={form.managerSelection} disabled>Selected manager unavailable</option>}
                      {[...managerOptions].map(([value, { label }]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                  </label>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                      Slack handle
                      <input
                        type="text"
                        value={form.slackIdentity}
                        onChange={(e) => setForm((f) => ({ ...f, slackIdentity: e.target.value }))}
                        placeholder="@seba-support"
                        className={FIELD}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                      Discord handle
                      <input
                        type="text"
                        value={form.discordIdentity}
                        onChange={(e) => setForm((f) => ({ ...f, discordIdentity: e.target.value }))}
                        placeholder="seba#1234"
                        className={FIELD}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                      Work email
                      <input
                        type="email"
                        value={form.emailIdentity}
                        onChange={(e) => setForm((f) => ({ ...f, emailIdentity: e.target.value }))}
                        placeholder="seba@tuempresa.cl"
                        className={FIELD}
                      />
                    </label>
                  </div>

                  <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                    Instructions
                    <textarea
                      aria-label="Instructions"
                      value={form.instructions}
                      onChange={(e) => setForm((f) => ({ ...f, instructions: e.target.value }))}
                      placeholder="Finds evidence and challenges assumptions."
                      rows={4}
                      className={`${FIELD} resize-y min-h-[88px]`}
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                    Response style
                    <select
                      aria-label="Response style"
                      value={form.responseStyle}
                      onChange={(e) => setForm((f) => ({ ...f, responseStyle: e.target.value }))}
                      className={FIELD}
                    >
                      <option value="">Workspace default</option>
                      {RESPONSE_STYLE_PRESETS.map((preset) => (
                        <option key={preset} value={preset}>{RESPONSE_STYLE_GUIDANCE[preset].label}</option>
                      ))}
                    </select>
                  </label>

                  {workspaceId ? (
                    <p className="text-xs text-(--muted-foreground-2)">After you save this employee, manage who can use it under Access on its saved profile.</p>
                  ) : null}

                  {pendingTemplate ? (
                    <div role="alertdialog" aria-modal="false" aria-labelledby={templateTitleId} aria-describedby={templateDescriptionId}
                      onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); keepCurrentDraft(); } }}
                      className="rounded-(--radius-button) border border-(--border-2) bg-(--panel) p-3">
                      <h3 id={templateTitleId} className="text-sm font-semibold text-(--fg)">Replace this draft with the {pendingTemplate.label} role?</h3>
                      <p id={templateDescriptionId} className="mt-1 text-xs text-(--muted-foreground-2)">This replaces the name, slug, mark, instructions, and required deliverables in this unsaved draft. Your harness, model, connection, sandbox, and repository stay selected.</p>
                      <div className="mt-3 flex flex-wrap gap-3 text-xs">
                        <button ref={keepDraftButton} type="button" onClick={keepCurrentDraft}>Keep current draft</button>
                        <button type="button" onClick={() => applyTemplate(pendingTemplate)} className="text-(--text-link)">Replace draft</button>
                      </div>
                    </div>
                  ) : null}

                  <details className="border-t border-(--border-1) pt-3">
                    <summary className="cursor-pointer text-xs font-semibold text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)">Use a role template</summary>
                    <div className="mt-3 flex flex-col gap-3">
                      <fieldset className="flex flex-col gap-2">
                        <legend className="mb-1 text-xs font-semibold text-(--fg)">Start from a role</legend>
                        <p className="text-xs text-(--muted-foreground-2)">
                          Role templates fill an editable employee draft. Tasks produce files in an approved repository. External posting needs a supported connection and separate approval.
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {EMPLOYEE_TEMPLATES.map((template) => (
                            <button key={template.id} type="button" aria-label={template.label} disabled={busy || editingId !== null}
                              onClick={(event) => chooseTemplate(template, event.currentTarget)}
                              className="rounded-(--radius-button) border border-(--border-1) bg-(--bg) p-3 text-left disabled:opacity-50">
                              <MascotAvatar id={template.id} name={template.label} role={template.id} size={36} decorative className="mb-2" />
                              <span className="block text-xs font-medium text-(--fg)">{template.label}</span>
                              <span className="mt-1 block text-[12px] text-(--muted-foreground-2)">{template.description}</span>
                            </button>
                          ))}
                        </div>
                        {editingId ? <p className="text-xs text-(--muted-foreground-2)">Role templates start new employees. Finish or cancel editing before choosing a role.</p> : null}
                      </fieldset>
                    </div>
                  </details>
                  </section>

                  <section aria-labelledby={stageBoundariesId} className={STAGE}>
                  <div>
                    {!editingId ? <p className={OVERLINE}>Step 2 of 3</p> : null}
                    <h3 id={stageBoundariesId} className="text-base font-semibold text-(--fg)">Set boundaries</h3>
                  </div>
                  <div className="flex gap-3 rounded-(--radius-card) border border-(--border-1) bg-(--panel) p-4">
                    <ShieldCheck className="mt-0.5 size-5 shrink-0 text-(--text-link)" aria-hidden="true" />
                    <div className="min-w-0 text-xs leading-relaxed text-(--muted-foreground-2)">
                      <p className="text-sm font-medium text-(--fg)">Interactive task approval</p>
                      <p className="mt-1">A profile grants no tool or app access. {INTERACTIVE_APPROVAL}</p>
                      <p className="mt-1">{AUTOMATION_APPROVAL}</p>
                      <div className="mt-1"><ToolPolicyNote workspaceId={workspaceId} onOpenToolPolicy={editingId ? undefined : onOpenToolPolicy} /></div>
                    </div>
                  </div>

                  <details key={editingId ?? "new"} open={editingId ? true : undefined} className="border-t border-(--border-1) pt-3">
                    <summary className="cursor-pointer text-xs font-semibold text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) flex items-center justify-between">
                      <span>Advanced settings</span>
                      <span className="text-[12px] font-normal text-(--muted-foreground-2)">
                        {form.model.trim() || form.codingModel ? `${form.model.trim() || "deployment chat model"} · ${form.codingModel.trim() || "default coding model"}` : "Default models"}
                      </span>
                    </summary>
                    <div className="mt-3 flex flex-col gap-3">
                      <p className="text-xs text-(--muted-foreground-2)">Optional overrides. Model and sandbox availability are checked before a task is queued. Leave these settings unchanged to use existing defaults.</p>
                      <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                        Conversation model
                        <input aria-label="Conversation model" value={form.model} placeholder="Use the deployment default"
                          onChange={(event) => setForm((current) => ({ ...current, model: event.target.value }))} className={FIELD} />
                        <span className="normal-case tracking-normal text-[12px] text-(--muted-foreground-2)">Used for direct employee chat when available. Coding work uses the coding settings below.</span>
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                          Coding model
                          <input value={form.codingModel} list="custom-agent-models" placeholder="Use the harness default"
                            onChange={(event) => setForm((current) => ({ ...current, codingModel: event.target.value }))} className={FIELD} />
                          <datalist id="custom-agent-models">
                            {codingModelOptions(modelSuggestions, connections, form.connectionId).map((model) => <option key={model} value={model} />)}
                          </datalist>
                        </label>
                        <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                          Model connection
                          <select value={form.connectionId} onChange={(event) => setForm((current) => ({ ...current, connectionId: event.target.value }))} className={FIELD}>
                            <option value="">Use deployment default</option>
                            {form.connectionId && !connections.some((connection) => connection.id === form.connectionId)
                              ? <option value={form.connectionId}>Saved connection (unavailable)</option> : null}
                            {connections.filter((connection) => connection.status === "ready").map((connection) => <option key={connection.id} value={connection.id}>{connection.label}</option>)}
                          </select>
                        </label>
                      </div>
                      {editingConfig?.toolScopes?.length ? <button type="button" onClick={() => setEditingConfig((current) => current ? { ...current, toolScopes: [] } : current)} className="text-xs text-(--warning-fg) text-left">
                        Custom tool grants are unsupported. Use default tool permissions to save this profile.
                      </button> : null}
                      <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                        Slug
                        <input
                          type="text"
                          value={form.slug}
                          disabled={Boolean(editingId)}
                          onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))}
                          placeholder="security-reviewer"
                          className={FIELD}
                        />
                      </label>
                      <p className="text-xs text-(--muted-foreground-2)">Slug is generated from the name when left blank. Choose a unique slug if that name is already in use.</p>
                      <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                        Mark
                        <input
                          type="text"
                          value={form.emoji}
                          onChange={(e) => setForm((f) => ({ ...f, emoji: e.target.value }))}
                          placeholder="Optional short mark"
                          className={FIELD}
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                        Required deliverables
                        <textarea aria-label="Required deliverables" value={form.expectedDeliverables} onChange={(event) => setForm((current) => ({ ...current, expectedDeliverables: event.target.value }))}
                          placeholder={"reports/summary.md\nreports/sources.json"} rows={3} className={`${FIELD} resize-y`} />
                      </label>
                      <p className="text-xs text-(--muted-foreground-2)">Optional: one repository path per line, up to 8 .md, .txt, .json, or .csv files. Presence and format checks confirm returned files; they do not guarantee accuracy or quality.</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                          Harness
                          <input
                            type="text"
                            aria-label="Harness"
                            value={form.harness}
                            onChange={(e) => setForm((f) => ({ ...f, harness: e.target.value }))}
                            placeholder="Workspace default"
                            aria-describedby="employee-harness-hint"
                            className={FIELD}
                          />
                          <span id="employee-harness-hint" className="normal-case tracking-normal text-[12px] text-(--muted-foreground-2)">Leave blank to use the deployment provider only for approved coding work.</span>
                        </label>
                        <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                          Sandbox
                          <select
                            value={form.sandboxProvider}
                            onChange={(e) => setForm((f) => ({ ...f, sandboxProvider: e.target.value }))}
                            className={FIELD}
                          >
                            <option value="">Org default</option>
                            {SANDBOX_PROVIDERS.map((id) => (
                              <option key={id} value={id}>{id}</option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <label className="flex flex-col gap-1 text-[12px] font-mono text-(--muted-foreground-2)">
                        Default repository
                        <input
                          type="url"
                          value={form.defaultRepoUrl}
                          onChange={(e) => setForm((f) => ({ ...f, defaultRepoUrl: e.target.value }))}
                          placeholder="https://github.com/owner/repo"
                          className={`${FIELD} font-mono`}
                        />
                      </label>
                    </div>
                  </details>

                  </section>

                  <section aria-labelledby={stageReviewId} className={STAGE}>
                  <div>
                    {!editingId ? <p className={OVERLINE}>Step 3 of 3</p> : null}
                    <h3 id={stageReviewId} className="text-base font-semibold text-(--fg)">{editingId ? "Review changes" : "Review the hire"}</h3>
                  </div>
                  <dl className="grid grid-cols-[minmax(0,8.5rem)_minmax(0,1fr)] gap-x-4 gap-y-2 text-xs">
                    <dt className="text-(--muted-foreground-2)">Employee</dt><dd className="wrap-break-word">{form.name.trim() || "Not named yet"} · {reviewRole}</dd>
                    <dt className="text-(--muted-foreground-2)">Runs on</dt><dd className="wrap-break-word font-mono">{form.harness.trim() || "workspace default"} · {form.codingModel.trim() || "default coding model"} · chat {form.model.trim() || "deployment default"}</dd>
                    <dt className="text-(--muted-foreground-2)">Connection</dt><dd className="wrap-break-word">{reviewConnection || "Deployment default"}</dd>
                    <dt className="text-(--muted-foreground-2)">Sandbox</dt><dd>{form.sandboxProvider || "Organization default"}</dd>
                    <dt className="text-(--muted-foreground-2)">Repository</dt><dd className="break-all">{form.defaultRepoUrl.trim() || "Chosen when starting work"}</dd>
                    <dt className="text-(--muted-foreground-2)">Deliverables</dt><dd>{reviewDeliverables ? `${reviewDeliverables} required path${reviewDeliverables === 1 ? "" : "s"}` : "None required"}</dd>
                    <dt className="text-(--muted-foreground-2)">Approval</dt><dd>Interactive tasks and automated runs require human approval.</dd>
                  </dl>
                  <p className="text-xs text-(--muted-foreground-2)">Creating a profile opens its first conversation; it does not start a computer or run. Tool access is not granted by the profile.</p>

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-(--border-1)">
                    <button
                      type="button"
                      onClick={cancelForm}
                      disabled={busy}
                      className={BTN}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busy || (editingId !== null && !canManage(editingId)) || pendingTemplate !== null || !form.name.trim() || !form.instructions.trim()}
                      aria-label={editingId ? "Save changes" : "Create employee"}
                      className={BTN_PRIMARY}
                    >
                      {busy ? "Saving…" : editingId ? "Save changes" : "Create employee"}
                    </button>
                  </div>
                  </section>
                    </div>
                  </div>
                  {conflict ? <button type="button" disabled={busy} onClick={() => void reloadEditingAgent()} className="self-start text-xs text-(--text-link)">Reload latest employee</button> : null}
                </form>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <h1 className="min-w-0 font-(family-name:--font-display) text-2xl font-semibold tracking-tight text-(--fg)">Employees</h1>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className={`${BTN} inline-flex items-center gap-1.5`} onClick={() => setImportOpen(true)}>
                    <Upload className="size-4" aria-hidden="true" />Import
                  </button>
                  <button ref={hireButton} type="button" disabled={busy} className={BTN_PRIMARY} onClick={openHireForm}>
                    <Plus className="size-4" aria-hidden="true" />Hire employee
                  </button>
                </div>
              </div>
              <Tabs value={tab} onValueChange={(next) => { if (next) changeTab(next as EmployeesTab); }}>
                <TabsList aria-label="Employee views">
                  {EMPLOYEE_TABS.map(([id, label]) => <TabsTab key={id} value={id} disabled={busy}>{label}</TabsTab>)}
                </TabsList>
                <TabsPanel key={tab} value={tab} className="mt-5 flex flex-col gap-4">
                  {noticeLine}
                  {createdAgentForToolSetup && !workspaceId && onOpenToolPolicy ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-(--radius-card) border border-(--border-1) bg-(--panel) px-4 py-2 text-xs text-(--muted-foreground-2)">
                      <p>Tool access is a separate decision; this profile granted nothing.</p>
                      <button type="button" className={BTN_PRIMARY} onClick={() => onOpenToolPolicy(createdAgentForToolSetup.id)}>Set up tool access</button>
                    </div>
                  ) : null}
                  {tab === "suggested" ? (
                    <SuggestedAgentsPanel workspaceId={workspaceId} />
                  ) : tab === "templates" ? (
          <AgentTemplatesCatalog workspaceId={workspaceId} onUse={async (template: AgentTemplate, savedConfig?: CustomAgentConfig) => {
                      if (!isActive()) return;
                      // Email routing is employee- and address-specific. Cloning a saved
                      // template must not copy even its disabled routing tombstone; the
                      // create route correctly reserves email setup for the email route.
                      const cloneConfig = savedConfig ? Object.fromEntries(Object.entries(savedConfig).filter(([key]) => key !== "emailRouting")) as CustomAgentConfig : undefined;
                      const response = await fetch("/api/custom-agents", { method: "POST", headers: { "Content-Type": "application/json", ...teamWorkspaceHeaders(workspaceId) }, body: JSON.stringify({ slug: savedConfig ? `${template.id.slice(0, 39)}-${crypto.randomUUID().slice(0, 8)}` : template.id, config: cloneConfig ?? { name: template.name, look: defaultLookFor(template.id, template.roleTemplateId), instructions: template.instructions, ...(template.harness ? { harness: template.harness } : {}), ...(template.roleTemplateId ? { roleTemplateId: template.roleTemplateId } : {}), ...(template.expectedDeliverables ? { expectedDeliverables: template.expectedDeliverables } : {}), ...(template.appearance ? { emoji: template.appearance } : {}) } }) });
                      const body = await response.json().catch(() => ({})) as { error?: string; agent?: { id?: string } };
                      if (!isActive()) return;
                      if (!response.ok) throw new Error(body.error ?? `Could not add template (${response.status}).`);
                      refresh();
                      return body.agent;
                    }} onReviewToolPolicy={onOpenToolPolicy ? (employeeId) => onOpenToolPolicy(employeeId) : undefined} />
                  ) : (
                    <>
                      {workspaceId && !showArchived && (agents !== null || !loadError) && (workspaceRole === "owner" || workspaceRole === "admin") ? (
                        <PrimaryBotPicker
                          workspaceId={workspaceId}
                          agents={agents?.filter((agent) => !agent.archivedAt).map((agent) => ({ id: agent.id, name: agent.config.name })) ?? null}
                        />
                      ) : null}
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="relative flex min-w-0 flex-1 basis-64 items-center">
                          <span className="sr-only">Search employees</span>
                          <Search className="pointer-events-none absolute left-3 size-4 text-(--muted-foreground-3)" aria-hidden="true" />
                          <input type="search" value={directoryQuery} onChange={(event) => setDirectoryQuery(event.target.value)}
                            placeholder="Search by name, role, harness or model" className={`${FIELD} min-h-10 w-full pl-9 text-sm touch:min-h-11`} />
                        </label>
                        {rosterRoles.length > 1 || roleFilter !== ROLE_FILTER_ALL ? (
                          <label className="flex items-center">
                            <span className="sr-only">Filter by role</span>
                            <select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)} className={`${FIELD} min-h-10 text-sm touch:min-h-11`}>
                              <option value={ROLE_FILTER_ALL}>All roles</option>
                              {rosterRoles.map((role) => <option key={role} value={role}>{employeeRoleLabel(role)}</option>)}
                            </select>
                          </label>
                        ) : null}
                        {rosterDepartments.length > 0 || departmentFilter ? (
                          <label className="flex min-w-0 items-center">
                            <span className="sr-only">Filter by department</span>
                            <select value={departmentFilter} onChange={(event) => setDepartmentFilter(event.target.value)} className={`${FIELD} min-h-11 text-sm`}>
                              <option value="">All departments</option>
                              {rosterDepartments.map((department) => <option key={department} value={department}>{department[0]?.toUpperCase()}{department.slice(1)}</option>)}
                              {departmentFilter && !rosterDepartments.some((department) => department === departmentFilter) ?
                                <option value={departmentFilter} disabled>{departmentFilter}</option> : null}
                            </select>
                          </label>
                        ) : null}
                        {agents && agents.length > 0 ? (
                          <p className="w-full text-[13px] tabular-nums text-(--muted-foreground-3) sm:w-auto">
                            {visibleAgents?.length ?? 0} of {agents.length} {showArchived ? "archived" : "saved"}
                          </p>
                        ) : null}
                      </div>
                      {loadError ? <LoadErrorState message={loadError} onRetry={refresh} /> : null}
                      {agents === null && !loadError ? (
                        <div role="status" aria-busy="true" aria-label="Loading employees">
                          <SkeletonLines rows={4} />
                        </div>
                      ) : null}
                      {agents && agents.length === 0 ? (
                        <div className="flex flex-col gap-3">
                          {!workspaceId && !showArchived ? <EmptyPersonalWorkspaceNotice /> : null}
                          <EmptyState
                            title={showArchived ? "No archived employees" : "No employees"}
                            detail={showArchived ? "Archived employees appear here and can be restored." : "Hire an employee, or start from one in Templates."}
                          />
                        </div>
                      ) : null}
                      {agents && agents.length > 0 && visibleAgents?.length === 0 ? (
                        <div className="rounded-(--radius-card) border border-dashed border-(--border-2) p-5 text-sm text-(--muted-foreground-2)">
                          <p>No employees match your search.</p>
                          <button type="button" onClick={() => { setDirectoryQuery(""); setRoleFilter(ROLE_FILTER_ALL); setDepartmentFilter(""); }} className={`${BTN} mt-2`}>Clear employee search</button>
                        </div>
                      ) : null}
                      {visibleAgents && visibleAgents.length > 0 ? (
                        <ul aria-label={showArchived ? "Archived employees" : "Saved employees"} className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                          {visibleAgents.map((agent) => {
                            const roleId = employeeRole(agent.slug, agent.config.roleTemplateId);
                            const summary = employeeSummary(agent.config.instructions, EMPLOYEE_TEMPLATES.find((item) => item.id === roleId)?.description);
                            const lastThread = agentThreads(threads, agent.id)[0];
                            const manageable = canManage(agent.id);
                            const employeeHref = employeeLinkHref({ employeeId: agent.id, workspaceId: workspaceId ?? null });
                            const roleLine = [agent.config.title, employeeRoleLabel(roleId)].filter(Boolean).join(" · ");
                            return (
                              <li key={agent.id} className="flex min-w-0 flex-col gap-3 rounded-(--radius-card) border border-(--border-1) bg-(--card) p-4 shadow-card">
                                <div className="flex items-start gap-3">
                                  <AgentAvatar agentId={agent.id} name={agent.config.name} mascotPreset={agent.config.mascotPreset} look={agent.config.look} avatar={agent.config.avatar} slug={agent.slug} role={roleId} />
                                  <div className="min-w-0 flex-1">
                                    {/* Names and titles are user-entered: clamp them so one long value can't stretch the card; the employee page shows the full name. */}
                                    <EmployeeCardLink employee={agent} href={employeeHref} busy={busy} onOpen={onOpenEmployee} title={agent.config.name}
                                      className="line-clamp-2 max-w-full wrap-break-word text-left text-base font-semibold leading-snug text-(--fg) hover:text-(--text-link) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) touch:py-3">{agent.config.name}</EmployeeCardLink>
                                    <p title={roleLine} className="line-clamp-2 wrap-break-word text-[13px] text-(--muted-foreground-1)">{roleLine}</p>
                                  </div>
                                  <Menu>
                                    <MenuTrigger aria-label={`More actions for ${agent.config.name}`} disabled={busy} className={ICON_BTN}>
                                      <MoreHorizontal className="size-4" aria-hidden="true" />
                                    </MenuTrigger>
                                    <MenuContent align="end" className="w-52">
                                      {!showArchived ? <MenuItem value="edit" disabled={!manageable} onSelect={() => startEdit(agent)}>Edit employee</MenuItem> : null}
                                      <MenuItem value="lifecycle" disabled={!manageable} onSelect={() => void changeLifecycle(agent, showArchived ? "restore" : "archive")}>{showArchived ? "Restore employee" : "Archive employee"}</MenuItem>
                                      <MenuSeparator />
                                      <MenuItem value="delete" destructive disabled={!manageable} onSelect={() => void confirmDelete(agent)}>Delete employee</MenuItem>
                                    </MenuContent>
                                  </Menu>
                                </div>
                                <p className="line-clamp-2 text-[13px] leading-relaxed text-(--muted-foreground-1)">{summary}</p>
                                {statusFor ? (
                                  <div><EmployeeStatusChip status={statusFor(agent)} /></div>
                                ) : onOpenThread && !threadsLoading && !threadsUnavailable ? (
                                  <p className="text-[12px] text-(--muted-foreground-3)">{lastThread ? `Last chat ${formatTimeAgo(lastThread.updatedAt)}` : "No chats yet"}</p>
                                ) : null}
                                <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                                  {showArchived ? (
                                    <button type="button" disabled={busy || !manageable} onClick={() => void changeLifecycle(agent, "restore")} aria-label={`Restore employee ${agent.config.name}`} className={`${BTN_PRIMARY} min-h-9 px-3 text-[13px] touch:min-h-11`}>Restore</button>
                                  ) : onStartThread ? (
                                    <button type="button" disabled={!canChat(agent)} onClick={() => void startThread(agent)} aria-label={`Chat with ${agent.config.name}`} className={`${BTN_PRIMARY} min-h-9 px-3 text-[13px] touch:min-h-11`}>
                                      {startingAgentId === agent.id ? "Opening chat…" : "Chat"}
                                    </button>
                                  ) : null}
                                  <EmployeeCardLink employee={agent} href={employeeHref} busy={busy} onOpen={onOpenEmployee} ariaLabel={`Open ${agent.config.name}`} className={QUIET_BTN}>Open</EmployeeCardLink>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                    </>
                  )}
                </TabsPanel>
              </Tabs>
            </>
          )}
        </div>
      </div>
      <EmployeeImportDialog open={importOpen} onOpenChange={setImportOpen} workspaceId={workspaceId} onImported={refresh} />
    </div>
  );
}

const REVALIDATE_JOIN_MS = 500;

/** Picker options are isolated by the verified account and selected workspace. */
export function useCustomAgentOptions(enabled = true, workspaceId?: string, actorId?: string, archived = false): {
  agents: CustomAgentWire[];
  loading: boolean;
  error: string | null;
  refresh: () => void;
  /** Reload for entering a view: joins a load that just started; never use it after a write. */
  revalidate: () => void;
  /** Replace one record with the server's answer, so its version stays current. */
  applyAgent: (agent: CustomAgentWire) => void;
} {
  const scope = enabled ? JSON.stringify([actorId?.trim().toLowerCase() ?? "", workspaceId ?? "", archived]) : "";
  const current = useRef({ scope, generation: 0 });
  const requestSequence = useRef(0);
  const controller = useRef<AbortController | null>(null);
  if (current.current.scope !== scope) {
    current.current = { scope, generation: current.current.generation + 1 };
    requestSequence.current++;
  }
  const generation = current.current.generation;
  const [state, setState] = useState<{
    scope: string; generation: number; agents: CustomAgentWire[]; loading: boolean; error: string | null;
  }>({ scope, generation, agents: [], loading: enabled, error: null });

  const lastStart = useRef(0);
  const refresh = useCallback(() => {
    if (!enabled || current.current.scope !== scope || current.current.generation !== generation) return;
    lastStart.current = Date.now();
    controller.current?.abort();
    const requestController = new AbortController();
    controller.current = requestController;
    const request = ++requestSequence.current;
    const active = () => !requestController.signal.aborted && request === requestSequence.current &&
      current.current.scope === scope && current.current.generation === generation;
    setState((previous) => ({ scope, generation,
      agents: previous.scope === scope && previous.generation === generation ? previous.agents : [],
      loading: true, error: null }));
    void fetch(archived ? "/api/custom-agents?archived=true" : "/api/custom-agents", { headers: teamWorkspaceHeaders(workspaceId), signal: requestController.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        return (await response.json()) as { agents?: CustomAgentWire[] };
      })
      .then((body) => {
        if (active()) setState({ scope, generation, agents: body.agents ?? [], loading: false, error: null });
      })
      .catch(() => {
        if (active()) setState({ scope, generation, agents: [], loading: false, error: "unavailable" });
      });
  }, [enabled, scope, generation, workspaceId, archived]);

  // A view-entry reload right behind the load that just started would read the
  // same list twice; a scope change starts its own load, so the latest start is always this scope's.
  const revalidate = useCallback(() => {
    if (Date.now() - lastStart.current < REVALIDATE_JOIN_MS) return;
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (enabled) refresh();
    return () => { controller.current?.abort(); requestSequence.current++; };
  }, [refresh, enabled]);

  // A saved record replaces its own row instead of waiting for the next list
  // fetch: a second edit must carry the version the first save returned.
  const applyAgent = useCallback((agent: CustomAgentWire) => {
    setState((previous) => previous.scope !== scope || previous.generation !== generation
      ? previous
      : { ...previous, agents: previous.agents.map((item) => item.id === agent.id ? agent : item) });
  }, [scope, generation]);

  const visible = enabled && state.scope === scope && state.generation === generation;
  return {
    agents: visible ? state.agents : [], loading: enabled && (!visible || state.loading),
    error: visible ? state.error : null, refresh, revalidate, applyAgent,
  };
}

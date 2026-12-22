import { useEffect, useRef, useState, type JSX } from "react";
import { ArrowLeft } from "lucide-react";
import { departmentForRoleTemplate, type TeamWorkspaceMember } from "@shiba/shared";
import { employeeLinkHref, EMPLOYEE_SECTIONS, type EmployeeSection } from "../../employee-links";
import { isPlainClick } from "../../employee-tool-policy-link";
import { employeeRole, employeeRoleLabel } from "../../employee-templates";
import type { WebThread } from "../../agent-threads";
import type { TeamWorkItem } from "../../team-work-items";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import type { RetainedRun } from "../../types";
import type { WorkTaskPatch } from "../../work-mutations";
import { AgentAvatar } from "../AgentAvatar";
import type { CustomAgentWire } from "../CustomAgentsView";
import { EmployeeGoalsPanel } from "../EmployeeGoalsPanel";
import { StatusNotice } from "../surface";
import { ACTION, MUTED, PRIMARY } from "./employee-styles";
import type { EmployeeStatus } from "../../agent-status";
import { EmployeeAvatarEditor } from "./EmployeeAvatarEditor";
import { EmployeeStatusChip } from "./EmployeeStatusChip";
import { EmployeeAccessSection } from "./EmployeeAccessSection";
import { EmployeeChatSection } from "./EmployeeChatSection";
import { EmployeeSlackSection } from "./EmployeeSlackSection";
import { EmployeeProfileSection } from "./EmployeeProfileSection";
import { EmployeeToolsSection } from "./EmployeeToolsSection";
import { EmployeeWorkSection } from "./EmployeeWorkSection";
import { useEmployeeAccessLevel } from "./useEmployeeAccessLevel";
import { useEmployeeToolPolicy } from "./useEmployeeToolPolicy";

const SECTION_LABEL: Record<EmployeeSection, string> = { profile: "Profile", chat: "Chat", work: "Work", goals: "Goals", tools: "Tools", slack: "Slack", access: "Access" };

export interface EmployeePageProps {
  employee: CustomAgentWire;
  /** Active employees of the same scope: names the manager and fills reassign choices. */
  employees?: readonly CustomAgentWire[];
  section?: EmployeeSection;
  /** Read from the one status owner; the page never derives it. */
  status?: EmployeeStatus;
  actorId?: string;
  /** Tool policy is personal-only, so a team workspace passes its id and the policy is never fetched. */
  workspaceId?: string;
  workspaceName?: string;
  workspaceMembers?: readonly TeamWorkspaceMember[];
  onBack: () => void;
  onSelectSection: (section: EmployeeSection) => void;
  onOpenEmployee?: (employeeId: string) => void;
  /** Starts or resumes a conversation. Absent where the viewer cannot start one. */
  onChat?: (employee: CustomAgentWire) => Promise<unknown> | unknown;
  /** Team only: makes a room that other members can join, with this employee in it. */
  onStartRoom?: (employee: CustomAgentWire) => Promise<unknown> | unknown;
  /** Team only: opens "AI for this workspace". */
  onOpenAiSettings?: () => void;
  onEdit?: (employee: CustomAgentWire) => void;
  onRestored?: (employee: CustomAgentWire) => void;
  /** Receives the server's record after an avatar save, so the roster and this page show the same version. */
  onChanged?: (employee: CustomAgentWire) => void;
  /** Absent in team scope: the grant surface is not reachable there. */
  onOpenToolPolicy?: (employeeId: string) => void;
  onOpenOutputs?: (employeeId: string) => void;
  onOpenMemory?: (employeeId: string) => void;
  onInspectRun?: (runId: string) => void;
  onOpenThread?: (threadId: string) => void;
  threads?: readonly WebThread[];
  threadsLoading?: boolean;
  threadsUnavailable?: boolean;
  sharedTasks?: readonly TeamWorkItem[];
  sharedTasksLoading?: boolean;
  onCreateSharedTask?: (title: string, patch: WorkTaskPatch) => Promise<unknown> | unknown;
  onUpdateSharedTask?: (id: string, patch: WorkTaskPatch) => unknown;
  onOpenSharedTask?: (task: TeamWorkItem) => void;
  /** False for a person who joined by invitation: the server refuses their runs. */
  canStartRuns?: boolean;
  /** Opens the exact team room handoff that owns a goal execution. */
  onOpenHandoff?: (roomId: string, handoffId: string) => void;
  runs?: readonly RetainedRun[];
}

/** An opened employee belongs to the scope it was opened in. After a workspace switch it is never read or shown under the new scope, so no request pairs its id with another workspace. */
export function EmployeePage(props: EmployeePageProps): JSX.Element {
  const [openedIn] = useState(props.workspaceId ?? null);
  if ((props.workspaceId ?? null) !== openedIn) {
    return <div className="flex flex-col gap-3 p-4 lg:p-8">
      <p role="status" className={`text-xs ${MUTED}`}>The workspace changed. Go back to employees and open this employee again.</p>
      <div><button type="button" className={ACTION} onClick={props.onBack}>Back to employees</button></div>
    </div>;
  }
  return <EmployeePageBody {...props} />;
}

/** The one page for an employee. Sections are addressable URLs; nothing here grants access, credentials or approval. */
function EmployeePageBody({
  employee, employees, section: requestedSection = "profile", status, actorId, workspaceId, workspaceName, workspaceMembers, onBack, onSelectSection, onOpenEmployee, onChat, onStartRoom, onOpenAiSettings, onEdit, onRestored, onChanged,
  onOpenToolPolicy, onOpenOutputs, onOpenMemory, onInspectRun, onOpenThread, threads, threadsLoading, threadsUnavailable,
  sharedTasks, sharedTasksLoading, onCreateSharedTask, onUpdateSharedTask, onOpenSharedTask, canStartRuns, onOpenHandoff, runs,
}: EmployeePageProps): JSX.Element {
  const { config } = employee;
  const archived = employee.archivedAt !== undefined;
  const role = employeeRole(employee.slug, config.roleTemplateId);
  const department = config.department ?? departmentForRoleTemplate(config.roleTemplateId);
  const policy = useEmployeeToolPolicy(employee.id, !workspaceId);
  const [access, refreshAccess] = useEmployeeAccessLevel(employee.id, workspaceId, actorId);
  const level = access.status === "ready" ? access.level : null;
  const canManage = !workspaceId || level === "manage";
  const canChat = !workspaceId || level === "chat" || level === "manage";
  // A personal chat has its own page with threads, so only a team employee has the Chat section.
  const sections = EMPLOYEE_SECTIONS.filter((id) => id === "chat" ? workspaceId && !archived : id !== "slack" || !archived || canManage);
  const section = sections.includes(requestedSection) ? requestedSection : "profile";
  const [busy, setBusy] = useState<"chat" | "room" | "restore" | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [employee.id]);

  const start = async (kind: "chat" | "room", open: typeof onChat) => {
    if (!open || busy) return;
    setBusy(kind);
    setNotice(null);
    try { await open(employee); } catch (error) { setNotice({ tone: "err", text: error instanceof Error ? error.message : "Could not start a conversation." }); } finally { setBusy(null); }
  };
  const restore = async () => {
    if (!onRestored || busy || !canManage) return;
    setBusy("restore");
    setNotice(null);
    try {
      const response = await fetch(`/api/custom-agents/${encodeURIComponent(employee.id)}/restore`, {
        method: "POST", headers: { "content-type": "application/json", ...teamWorkspaceHeaders(workspaceId) }, body: JSON.stringify({}),
      });
      const body = await response.json().catch(() => ({})) as { error?: string; agent?: CustomAgentWire };
      if (!response.ok || !body.agent) throw new Error(body.error ?? `Could not restore employee (${response.status}).`);
      onRestored(body.agent);
    } catch (error) { setNotice({ tone: "err", text: error instanceof Error ? error.message : "Employee could not be restored." }); } finally { setBusy(null); }
  };

  return <section aria-label={`${config.name} employee page`} className="flex flex-col gap-5 p-4 lg:p-8">
    <button type="button" onClick={onBack} className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-(--radius-button) pr-2 text-[13px] text-(--muted-foreground-1) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)">
      <ArrowLeft className="size-4" aria-hidden="true" />Back to employees
    </button>
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-center gap-4">
        <AgentAvatar id={employee.id} name={config.name} mascotPreset={config.mascotPreset} look={config.look} avatar={config.avatar} role={role} size={56} decorative />
        <div className="min-w-0">
          <h1 ref={heading} tabIndex={-1} className="wrap-break-word font-(family-name:--font-display) text-xl font-semibold text-(--fg) focus:outline-hidden">{config.name}</h1>
          <p className={`text-xs ${MUTED}`}>{[config.title, employeeRoleLabel(role)].filter(Boolean).join(" · ")}</p>
          {department.toLowerCase() !== employeeRoleLabel(role).toLowerCase() ? <p className={`text-xs capitalize ${MUTED}`}>{department} department</p> : null}
          <p className={`mt-1 text-xs ${MUTED}`}>v{employee.version}{archived ? " · Archived, read-only" : ""}</p>
          {status ? <div className="mt-1"><EmployeeStatusChip status={status} /></div> : null}
          {onChanged && !archived ? <button type="button" disabled={!canManage || busy !== null} onClick={() => setAvatarOpen(true)} className="mt-1 min-h-11 rounded-(--radius-button) border border-(--border-1) px-2 text-[12px] hover:bg-(--card-hover) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) disabled:opacity-50">Edit avatar</button> : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {onChat && !archived && section !== "chat" ? <button type="button" className={PRIMARY} disabled={!canChat || busy !== null} onClick={() => void start("chat", onChat)}>{busy === "chat" ? "Opening chat…" : "Chat"}<span className="sr-only"> with {config.name}</span></button> : null}
        {onStartRoom && !archived ? <button type="button" className={ACTION} disabled={!canChat || busy !== null} onClick={() => void start("room", onStartRoom)}>{busy === "room" ? "Opening room…" : "Start a group chat"}<span className="sr-only"> with {config.name}</span></button> : null}
        {onEdit && !archived ? <button type="button" className={ACTION} disabled={!canManage || busy !== null} onClick={() => onEdit(employee)}>Edit profile</button> : null}
        {archived && onRestored && canManage ? <button type="button" className={PRIMARY} disabled={busy !== null} onClick={() => void restore()}>{busy === "restore" ? "Restoring…" : "Restore employee"}</button> : null}
      </div>
    </header>
    {notice ? <StatusNotice tone={notice.tone}>{notice.text}</StatusNotice> : null}
    <nav aria-label={`${config.name} sections`} className="-mx-1 flex gap-1 overflow-x-auto border-b border-(--border-1) px-1">
      {sections.map((id) => {
        const current = id === section;
        return <a
          key={id}
          href={employeeLinkHref({ employeeId: employee.id, workspaceId: workspaceId ?? null, section: id }) ?? undefined}
          aria-current={current ? "page" : undefined}
          onClick={(event) => { if (!isPlainClick(event)) return; event.preventDefault(); onSelectSection(id); }}
          className={`inline-flex min-h-11 shrink-0 items-center border-b-2 px-3 text-xs font-medium focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) ${current ? "border-(--primary) text-(--fg)" : `border-transparent ${MUTED} hover:text-(--fg)`}`}
        >{SECTION_LABEL[id]}</a>;
      })}
    </nav>
    <div aria-label={SECTION_LABEL[section]} role="region" className="min-w-0">
      {section === "profile" ? <EmployeeProfileSection employee={employee} employees={employees} actorId={actorId} workspaceId={workspaceId}
        workspaceName={workspaceName} workspaceMembers={workspaceMembers} manageGrants={access.status === "ready" && access.level === "manage" ? access.grants : undefined}
        onOpenEmployee={onOpenEmployee} onOpenToolPolicy={onOpenToolPolicy}
        onEditInstructions={onEdit && !archived && canManage ? () => onEdit(employee) : undefined} /> : null}
      {section === "chat" && workspaceId ? level === null ? <p role="status" className={`text-xs ${MUTED}`}>Loading chat…</p>
        : canChat ? <EmployeeChatSection employee={employee} employees={employees} workspaceId={workspaceId} workspaceMembers={workspaceMembers} onOpenAiSettings={onOpenAiSettings} />
          : <p className={`text-xs ${MUTED}`}>You can view {config.name}, but not chat. Ask a person with manage access to change this.</p> : null}
      {section === "work" ? <EmployeeWorkSection employee={employee} employees={employees} workspaceId={workspaceId} status={status} readOnly={archived || !canChat}
        threads={threads} threadsLoading={threadsLoading} threadsUnavailable={threadsUnavailable} onOpenThread={onOpenThread}
        sharedTasks={sharedTasks} sharedTasksLoading={sharedTasksLoading} onCreateSharedTask={onCreateSharedTask} onUpdateSharedTask={onUpdateSharedTask} onOpenSharedTask={onOpenSharedTask}
        runs={runs} onInspectRun={onInspectRun} onOpenOutputs={onOpenOutputs} onOpenMemory={onOpenMemory} /> : null}
      {section === "goals" ? <EmployeeGoalsPanel
        employee={employee}
        workspaceId={workspaceId}
        workspaceName={workspaceName}
        actorId={actorId}
        canStartRuns={canStartRuns}
        {...(onOpenHandoff ? { onOpenHandoff } : {})}
      /> : null}
      {section === "tools" ? <EmployeeToolsSection employeeId={employee.id} workspaceId={workspaceId} policy={policy} onOpenToolPolicy={onOpenToolPolicy} /> : null}
      {section === "slack" ? workspaceId && level === null ? <p role="status" className={`text-xs ${MUTED}`}>Loading Slack settings…</p>
        : canManage ? <EmployeeSlackSection employeeId={employee.id} employeeName={config.name} workspaceId={workspaceId} archived={archived} />
          : <p className={`text-xs ${MUTED}`}>Only a person with manage access can connect {config.name} to Slack.</p> : null}
      {section === "access" ? <EmployeeAccessSection employeeId={employee.id} workspaceId={workspaceId} policy={policy} onOpenToolPolicy={onOpenToolPolicy} onAccessChange={refreshAccess} /> : null}
    </div>
    {avatarOpen && onChanged ? <EmployeeAvatarEditor employee={employee} workspaceId={workspaceId} onSaved={onChanged} onClose={() => setAvatarOpen(false)} /> : null}
  </section>;
}

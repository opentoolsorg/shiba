import { useEffect, useLayoutEffect, useRef, useState, type JSX } from "react";
import { ArrowLeft, MoreHorizontal, PanelRight } from "lucide-react";
import type { TeamWorkspaceMember } from "@shiba/shared";
import { employeeJob } from "../../employee-departments";
import { changeEmployeeLifecycle, deleteEmployee, deleteEmployeeQuestion } from "../../employee-lifecycle";
import { employeeLinkHref, type EmployeeSection } from "../../employee-links";
import { latestEmployeeResult } from "../../employee-result";
import { isPlainClick } from "../../employee-tool-policy-link";
import { employeeRole } from "../../employee-roles";
import type { WebThread } from "../../agent-threads";
import type { TeamWorkItem } from "../../team-work-items";
import type { RetainedRun } from "../../types";
import type { WorkTaskPatch } from "../../work-mutations";
import { AgentAvatar } from "../AgentAvatar";
import type { CustomAgentWire } from "../CustomAgentsView";
import { EmployeeGoalsPanel } from "../EmployeeGoalsPanel";
import { StatusNotice } from "../surface";
import { confirmAction } from "../ui/ConfirmDialog";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "../ui/Menu";
import { ACTION, MUTED, PRIMARY } from "./employee-styles";
import type { EmployeeStatus } from "../../agent-status";
import { EmployeeAvatarEditor } from "./EmployeeAvatarEditor";
import { EmployeeStatusChip } from "./EmployeeStatusChip";
import { EmployeeChatSection } from "./EmployeeChatSection";
import { EmployeeComputerSection } from "./EmployeeComputerSection";
import { EmployeeResultSection } from "./EmployeeResultSection";
import { EmployeeSetup, FoldRow } from "./EmployeeSetup";
import { EmployeeThreadsSection } from "./EmployeeThreadsSection";
import { EmployeeWorkSection } from "./EmployeeWorkSection";
import { useEmployeeAccessLevel } from "./useEmployeeAccessLevel";
import { useEmployeeToolPolicy } from "./useEmployeeToolPolicy";

const ICON = "inline-flex size-9 shrink-0 items-center justify-center rounded-(--radius-button) text-(--muted-foreground-1) hover:bg-(--card-hover) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) disabled:opacity-50 touch:size-11";

type Tab = "chat" | "result" | "tasks" | "computer" | "setup";
const TAB_LABEL: Record<Tab, string> = { chat: "Chat", result: "Result", tasks: "Tasks", computer: "Computer", setup: "Setup" };
/** The section that a tab opens. */
const TAB_SECTION: Record<Tab, EmployeeSection> = { chat: "chat", result: "result", tasks: "work", computer: "browser", setup: "profile" };
const SECTION_TAB: Record<EmployeeSection, Tab> = { chat: "chat", result: "result", work: "tasks", goals: "tasks", profile: "setup", tools: "setup", browser: "computer", slack: "setup", access: "setup" };

/** From this width the chat and the panel fit beside each other. Below it, the panel takes the place of the chat. */
const BESIDE_WIDTH = 660;
/** From this width the panel is open until the person hides it. Between the two, a button opens it. */
const WIDE_WIDTH = 880;

const PANEL_HIDDEN_KEY = "shiba:employee-panel-hidden";

/** Whether the person hid the panel on a wide page. This browser remembers it for every employee. */
function usePanelHidden() {
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(PANEL_HIDDEN_KEY) === "true"; } catch { return false; }
  });
  const change = (next: boolean) => {
    setHidden(next);
    try { localStorage.setItem(PANEL_HIDDEN_KEY, String(next)); } catch { /* Private mode: the choice lasts until the page closes. */ }
  };
  return [hidden, change] as const;
}

/** The room the page has. The menu and the employee list take their part of the window, so the window's own width does not say it. */
function usePageWidth() {
  const ref = useRef<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const page = ref.current;
    if (!page) return;
    setWidth(page.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(page.clientWidth));
    observer.observe(page);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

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
  /** After an archive or a delete, when the list no longer has this employee. */
  onRemoved?: (employee: CustomAgentWire) => void;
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
  /** The conversation that owns `runs`. */
  runsSessionId?: string;
  /** Opens the list of every computer. */
  onOpenComputers?: () => void;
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

/**
 * The one page for an employee: the chat in the middle, and Result, Tasks, Computer and Setup at the right.
 * The section in the address says what is open, so each part has a link. Nothing here grants access,
 * credentials or approval.
 */
function EmployeePageBody({
  employee, employees, section = "chat", status, actorId, workspaceId, workspaceName, workspaceMembers, onBack, onSelectSection, onOpenEmployee, onChat, onStartRoom, onOpenAiSettings, onEdit, onRestored, onRemoved, onChanged,
  onOpenToolPolicy, onOpenOutputs, onOpenMemory, onInspectRun, onOpenThread, threads, threadsLoading, threadsUnavailable,
  sharedTasks = [], sharedTasksLoading, onCreateSharedTask, onUpdateSharedTask, onOpenSharedTask, canStartRuns, onOpenHandoff, runs = [], runsSessionId, onOpenComputers,
}: EmployeePageProps): JSX.Element {
  const { config } = employee;
  const archived = employee.archivedAt !== undefined;
  const role = employeeRole(employee.slug, config.roleTemplateId);
  const policy = useEmployeeToolPolicy(employee.id, !workspaceId);
  const [access, refreshAccess] = useEmployeeAccessLevel(employee.id, workspaceId, actorId);
  const level = access.status === "ready" ? access.level : null;
  const canManage = !workspaceId || level === "manage";
  const canChat = !workspaceId || level === "chat" || level === "manage";
  const result = latestEmployeeResult(employee.id, runs, sharedTasks);
  const [page, width] = usePageWidth();
  const [panelHidden, setPanelHidden] = usePanelHidden();
  // An archived team employee answers nobody, so its page is only the panel. A person can still read their own old chats.
  const hasChat = !workspaceId || !archived;
  const beside = hasChat && width >= BESIDE_WIDTH;
  const wide = hasChat && width >= WIDE_WIDTH;
  const first: Tab = archived ? "setup" : result ? "result" : "tasks";
  const asked = SECTION_TAB[section];
  // An archived employee opens no browser and starts no task.
  const tab: Tab = asked === "result" && !result ? "tasks" : asked === "computer" && archived ? "setup" : asked === "chat" && ((wide && !panelHidden) || !hasChat) ? first : asked;
  const chatShown = hasChat && (tab === "chat" || beside);
  // A chat that was on screen stays in the page, so the text in its message box is not lost.
  const chatOpened = useRef(false);
  if (chatShown) chatOpened.current = true;
  const tabs: Tab[] = [...(hasChat && !beside ? ["chat" as const] : []), ...(result ? ["result" as const] : []), "tasks", ...(archived ? [] : ["computer" as const]), "setup"];
  const [busy, setBusy] = useState<"chat" | "room" | "lifecycle" | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [employee.id]);

  const run = async (kind: NonNullable<typeof busy>, work: () => unknown, failure: string) => {
    if (busy) return;
    setBusy(kind);
    setNotice(null);
    try { await work(); } catch (error) { setNotice({ tone: "err", text: error instanceof Error ? error.message : failure }); } finally { setBusy(null); }
  };
  const restore = () => run("lifecycle", async () => onRestored?.(await changeEmployeeLifecycle(employee.id, "restore", workspaceId)), "Employee could not be restored.");
  const archive = () => run("lifecycle", async () => { await changeEmployeeLifecycle(employee.id, "archive", workspaceId); onRemoved?.(employee); }, "Employee could not be archived.");
  const remove = async () => {
    if (!await confirmAction(deleteEmployeeQuestion(config.name))) return;
    await run("lifecycle", async () => { await deleteEmployee(employee.id, workspaceId); onRemoved?.(employee); }, "Employee could not be deleted.");
  };
  const editable = !archived && canManage;

  const nav = <nav aria-label={`${config.name} sections`} className="flex shrink-0 gap-1 overflow-x-auto border-b border-(--border-1) px-3">
    {tabs.map((id) => <a
      key={id}
      href={employeeLinkHref({ employeeId: employee.id, workspaceId: workspaceId ?? null, section: TAB_SECTION[id] }) ?? undefined}
      aria-current={id === tab ? "page" : undefined}
      onClick={(event) => { if (!isPlainClick(event)) return; event.preventDefault(); onSelectSection(TAB_SECTION[id]); }}
      className={`inline-flex min-h-11 shrink-0 items-center border-b-2 px-3 text-xs font-medium focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring) ${id === tab ? "border-(--primary) text-(--fg)" : `border-transparent ${MUTED} hover:text-(--fg)`}`}
    >{TAB_LABEL[id]}</a>)}
  </nav>;

  return <section ref={page} aria-label={`${config.name} employee page`} className="flex min-h-112 min-w-0 flex-1 flex-col">
    <header className="flex shrink-0 items-center gap-2 border-b border-(--border-1) px-2 py-2 sm:px-3">
      <button type="button" aria-label="Back to employees" title="Back to employees" onClick={onBack} className={ICON}><ArrowLeft className="size-4" aria-hidden="true" /></button>
      <AgentAvatar id={employee.id} name={config.name} mascotPreset={config.mascotPreset} look={config.look} avatar={config.avatar} role={role} size={36} decorative />
      <div className="min-w-0 flex-1">
        <h1 ref={heading} tabIndex={-1} title={config.name} className="truncate font-(family-name:--font-display) text-base font-semibold text-(--fg) focus:outline-hidden">{config.name}</h1>
        <div className="flex min-w-0 items-center gap-2">
          <p className={`min-w-0 truncate text-xs ${MUTED}`}>{archived ? "Archived, read-only" : employeeJob(employee) ?? "AI employee"}</p>
          {status && !archived && status.kind !== "quiet" ? <span className="shrink-0"><EmployeeStatusChip status={status} /></span> : null}
        </div>
      </div>
      {archived && onRestored && canManage ? <button type="button" className={PRIMARY} disabled={busy !== null} onClick={() => void restore()}>{busy === "lifecycle" ? "Restoring…" : "Restore employee"}</button> : null}
      {beside ? <button type="button" aria-expanded={tab !== "chat"} onClick={() => { if (wide) setPanelHidden(tab !== "chat"); onSelectSection(tab === "chat" ? TAB_SECTION[first] : "chat"); }} className={`${ACTION} gap-1.5`}>
        <PanelRight className="size-4" aria-hidden="true" />{tab === "chat" ? "Show details" : "Hide details"}
      </button> : null}
      {archived && !(onRemoved && canManage) ? null : <Menu>
        <MenuTrigger aria-label={`More actions for ${config.name}`} disabled={busy !== null} className={ICON}><MoreHorizontal className="size-4" aria-hidden="true" /></MenuTrigger>
        <MenuContent align="end" className="w-52">
          {onStartRoom && !archived ? <MenuItem value="room" disabled={!canChat} onSelect={() => void run("room", () => onStartRoom(employee), "Could not start a conversation.")}>New chat</MenuItem> : null}
          {onEdit && !archived ? <MenuItem value="edit" disabled={!editable} onSelect={() => onEdit(employee)}>Edit profile</MenuItem> : null}
          {onChanged && !archived ? <MenuItem value="avatar" disabled={!editable} onSelect={() => setAvatarOpen(true)}>Edit avatar</MenuItem> : null}
          {onRemoved ? <>
            {archived ? null : <MenuSeparator />}
            {archived ? null : <MenuItem value="archive" disabled={!canManage} onSelect={() => void archive()}>Archive employee</MenuItem>}
            <MenuItem value="delete" destructive disabled={!canManage} onSelect={() => void remove()}>Delete employee</MenuItem>
          </> : null}
        </MenuContent>
      </Menu>}
    </header>
    {notice ? <div className="shrink-0 px-3 pt-3"><StatusNotice tone={notice.tone}>{notice.text}</StatusNotice></div> : null}
    {beside ? null : nav}
    <div className="flex min-h-0 min-w-0 flex-1">
      {chatShown || (chatOpened.current && hasChat) ? <section hidden={!chatShown} aria-label="Chat" className={`min-h-0 min-w-0 flex-1 flex-col ${chatShown ? "flex" : ""}`}>
        {!workspaceId ? <EmployeeThreadsSection employee={employee} threads={threads} loading={threadsLoading} unavailable={threadsUnavailable} onOpenThread={onOpenThread}
          onChat={onChat && !archived ? () => void run("chat", () => onChat(employee), "Could not start a conversation.") : undefined} busy={busy === "chat"} />
          : level === null ? <p role="status" className={`p-4 text-xs ${MUTED}`}>Loading chat…</p>
          : canChat ? <div className="flex min-h-0 flex-1 flex-col px-3 pt-2 lg:px-4"><EmployeeChatSection employee={employee} employees={employees} workspaceId={workspaceId} workspaceMembers={workspaceMembers} onOpenAiSettings={onOpenAiSettings} /></div>
          : <p className={`p-4 text-xs ${MUTED}`}>You can view {config.name}, but not chat. Ask a person with manage access to change this.</p>}
      </section> : null}
      {tab === "chat" ? null : <div className={beside ? `flex min-h-0 shrink-0 flex-col border-l border-(--border-1) ${wide ? "w-88" : "w-80"}` : "flex min-h-0 min-w-0 flex-1 flex-col"}>
        {beside ? nav : null}
        <section aria-label={TAB_LABEL[tab]} className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4">
          {tab === "result" && result ? <EmployeeResultSection key={`${result.kind}:${result.at}`} result={result} onInspectRun={onInspectRun} onOpenSharedTask={onOpenSharedTask} /> : null}
          {tab === "tasks" ? <div className="flex flex-col gap-5">
            <EmployeeWorkSection employee={employee} employees={employees} workspaceId={workspaceId} readOnly={archived || !canChat}
              sharedTasks={sharedTasks} sharedTasksLoading={sharedTasksLoading} onCreateSharedTask={onCreateSharedTask} onUpdateSharedTask={onUpdateSharedTask} onOpenSharedTask={onOpenSharedTask}
              runs={runs} onInspectRun={onInspectRun} onOpenOutputs={onOpenOutputs} onOpenMemory={onOpenMemory} />
            <FoldRow label="Goals" open={section === "goals"} onToggle={() => onSelectSection(section === "goals" ? "work" : "goals")}>
              <EmployeeGoalsPanel
                employee={employee}
                workspaceId={workspaceId}
                workspaceName={workspaceName}
                actorId={actorId}
                canStartRuns={canStartRuns}
                onOpenHandoff={onOpenHandoff}
              />
            </FoldRow>
          </div> : null}
          {tab === "computer" ? <EmployeeComputerSection employee={employee} workspaceId={workspaceId} level={level} runs={runs} runsSessionId={runsSessionId} onOpenComputers={onOpenComputers} /> : null}
          {tab === "setup" ? <EmployeeSetup employee={employee} employees={employees} section={section} onSelectSection={onSelectSection} level={level} policy={policy} actorId={actorId}
            workspaceId={workspaceId} workspaceName={workspaceName} workspaceMembers={workspaceMembers} manageGrants={access.status === "ready" && access.level === "manage" ? access.grants : undefined}
            onAccessChange={refreshAccess} onOpenEmployee={onOpenEmployee} onOpenToolPolicy={onOpenToolPolicy}
            onEdit={onEdit && editable ? () => onEdit(employee) : undefined} onChanged={editable ? onChanged : undefined} /> : null}
        </section>
      </div>}
    </div>
    {avatarOpen && onChanged ? <EmployeeAvatarEditor employee={employee} workspaceId={workspaceId} onSaved={onChanged} onClose={() => setAvatarOpen(false)} /> : null}
  </section>;
}

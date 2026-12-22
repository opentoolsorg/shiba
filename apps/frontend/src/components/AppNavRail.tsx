import { useEffect, useId, useRef, useState, type JSX, type ComponentPropsWithRef } from "react";
import {
  Bell,
  Blocks,
  Bot,
  Brain,
  ChevronDown,
  FileText,
  HelpCircle,
  Home,
  ListChecks,
  MessageSquare,
  Moon,
  MoreHorizontal,
  PanelLeft,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Zap,
  X,
} from "lucide-react";
import type { TeamWorkspaceSummary } from "@shiba/shared";
import type { SessionItem } from "./SessionsSidebar";
import type { CustomAgentWire } from "./CustomAgentsView";
import type { WebThread } from "../agent-threads";
import type { EmployeeStatus } from "../agent-status";
import { employeeRole } from "../employee-templates";
import { formatTimeAgo, statusLabel } from "../ui-helpers";
import { AgentAvatar } from "./AgentAvatar";
import { AgentSidebar } from "./AgentExperience";
import { ShibaMark } from "./ShibaMark";
import { WorkspaceHeaderSwitcher, WorkspaceMenuList } from "./WorkspaceSwitcher";
import { Dialog, DialogContent } from "./ui/Dialog";
import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuTrigger } from "./ui/Menu";
import { ListboxOption, ListboxRoot } from "./ui/Listbox";
import {
  APP_AREAS,
  type AppArea,
  areaEntryView,
  areaForView,
  areaViewsForScope,
  MORE_MENU_AREAS,
  pathForView,
  navigationLabel,
  type AppNavView,
} from "../app-navigation";
export { type AppNavView } from "../app-navigation";
export interface AppNavRailProps {
  activeView: AppNavView;
  onNavigate: (view: AppNavView) => void;
  sidebarPanelId?: string;
  theme?: "dark" | "light";
  onToggleTheme?: () => void;
  activeSandboxCount?: number;
  /** Everything open on the Needs you page. */
  pendingApprovalCount?: number;
  /** Opens the first-run guide. The rail checklist is the one place that counts setup steps. */
  onOpenSetup?: () => void;
  onOpenShortcuts?: () => void;
  variant?: "rail" | "sheet";
  onClose?: () => void;
  accountEmail?: string | null;
  onSignOut?: () => void;
  sessions?: SessionItem[];
  selectedSessionId?: string | null;
  onSelectSession?: (id: string) => void;
  onNewTask?: () => void;
  onOpenSearch?: () => void;
  onToggleCollapse?: () => void;
  /** Get-started checklist control, rendered in the rail footer when supplied. */
  checklist?: React.ReactNode;
  connectionLabel?: string;
  connectionTone?: "ok" | "pending" | "error";
  collapsed?: boolean;
  /** True until the first sessions + runs response. Keeps the list from flashing empty. */
  threadsLoading?: boolean;
  customAgentRecords?: CustomAgentWire[];
  agentThreads?: WebThread[];
  onNewAgentThread?: (agent?: CustomAgentWire) => void;
  /** Opens one bot's page and panel; falls back to the sheet's own navigation. */
  onOpenAgent?: (agentId?: string) => void;
  /** Opens the roster page of every employee (the sheet's "new employee" action). */
  onOpenRoster?: () => void;
  /** The roster is on screen, not the default employee's conversation that Employees opens for a person. */
  rosterActive?: boolean;
  /** Lists the employees in the desktop menu. Off while the Employees side panel shows the same people. */
  showEmployees?: boolean;
  employeeStatusFor?: (employee: CustomAgentWire) => EmployeeStatus;
  /** Title of the employee's newest thread or task, when there is one. */
  latestWorkFor?: (employeeId: string) => string | null;
  onOpenEmployee?: (employeeId: string) => void;
  onHireEmployee?: () => void;
  /** False hides a team's Company brain link where the deployment has the brain off. */
  companyBrainAvailable?: boolean;
  workspaceSwitcher?: React.ReactNode;
  workspaces?: TeamWorkspaceSummary[];
  selectedWorkspaceId?: string;
  onSelectWorkspace?: (workspaceId: string) => void;
  onCreateWorkspace?: () => void;
  remoteLabel?: string;
}

export function workspaceLabel(accountEmail: string | null | undefined): {
  name: string;
  detail: string;
} {
  const email = accountEmail?.trim();
  if (!email) return { name: "Signed in", detail: "This workspace" };
  if (email.includes("@")) {
    const name = email.split("@")[0] || email;
    return { name, detail: email };
  }
  return { name: email, detail: "This workspace" };
}

export function navStatusDotClass(status: string, live?: boolean): string {
  if (live || status === "live" || status === "running") {
    return "bg-(--primary) animate-pulse-subtle";
  }
  if (status === "waiting-approval" || status === "pending") {
    return "bg-(--warning-fg)";
  }
  if (status === "completed") {
    return "bg-(--success)";
  }
  if (status === "unknown") {
    return "bg-(--attention)";
  }
  if (status === "error" || status === "aborted" || status === "cancelled") {
    return "bg-(--destructive)";
  }
  return "bg-(--muted-foreground-3)";
}

const AREA_ICONS: Record<AppArea, typeof Bot> = {
  home: Home,
  "needs-you": Bell,
  chat: MessageSquare,
  work: ListChecks,
  extensions: Blocks,
  agents: Bot,
  files: FileText,
  skills: Sparkles,
  memory: Brain,
  automations: Zap,
  settings: Settings,
};

/** The desktop menu lists this many employees; the roster has the rest. */
const MENU_EMPLOYEE_LIMIT = 8;

/** The state shown under an employee's name. Quiet and unknown say nothing, so the menu never claims an employee is ready. */
export function menuStatusWord(status: EmployeeStatus | undefined): string | null {
  if (status?.kind === "needs-you") return "Needs you";
  if (status?.kind === "working") return "Working";
  return null;
}

export function AppNavRail({
  activeView,
  onNavigate,
  sidebarPanelId,
  variant = "rail",
  collapsed = false,
  onToggleCollapse,
  onClose,
  pendingApprovalCount = 0,
  onOpenSearch,
  onNewTask,
  onOpenSetup,
  onOpenShortcuts,
  theme,
  onToggleTheme,
  accountEmail,
  onSignOut,
  activeSandboxCount = 0,
  workspaceSwitcher,
  workspaces,
  selectedWorkspaceId = "",
  onSelectWorkspace,
  onCreateWorkspace,
  remoteLabel,
  connectionLabel = "Connecting",
  connectionTone = "pending",
  sessions = [],
  selectedSessionId,
  onSelectSession,
  threadsLoading = false,
  customAgentRecords = [],
  agentThreads = [],
  onNewAgentThread,
  onOpenAgent,
  onOpenRoster,
  rosterActive = false,
  showEmployees = false,
  employeeStatusFor,
  latestWorkFor,
  onOpenEmployee,
  onHireEmployee,
  companyBrainAvailable = true,
  checklist,
}: AppNavRailProps): JSX.Element {
  const [threadQuery, setThreadQuery] = useState("");
  const navigationRef = useRef<HTMLElement>(null);
  const restoreToggleFocus = useRef(false);
  const navigationId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const filteredSessions = sessions.filter((session) =>
    `${session.title} ${session.repoName}`.toLowerCase().includes(threadQuery.trim().toLowerCase()),
  );
  const identity = workspaceLabel(accountEmail);
  const activeArea = areaForView(activeView);
  const sheet = variant === "sheet";
  const teamSelected = Boolean(selectedWorkspaceId);
  // Closed until the reader opens it or stands on one of its pages; after that their choice holds.
  const [moreChoice, setMoreChoice] = useState<boolean | null>(null);
  const moreActive = MORE_MENU_AREAS.includes(activeArea.id);
  const moreOpen = moreChoice ?? moreActive;
  const moreId = useId();
  // An area with no page that opens in this workspace is left out everywhere.
  const areas = APP_AREAS.filter((area) =>
    areaViewsForScope(area, teamSelected).length > 0 && !(area.id === "memory" && teamSelected && !companyBrainAvailable));
  const employees = customAgentRecords.filter((agent) => agent.archivedAt === undefined);
  function go(view: AppNavView) {
    onNavigate(view);
    if (sheet) onClose?.();
  }
  useEffect(() => {
    if (restoreToggleFocus.current) {
      restoreToggleFocus.current = false;
      navigationRef.current
        ?.querySelector<HTMLButtonElement>(`[data-sidebar-toggle][aria-expanded="${!collapsed}"]`)
        ?.focus();
    }
  }, [collapsed]);
  function areaEntry(area: (typeof APP_AREAS)[number]) {
    const Icon = AREA_ICONS[area.id];
    const inArea = activeArea.id === area.id;
    // The heading opens the area's own page, so only the area's other pages are listed under it. For a
    // person, Employees opens the default employee's conversation, so the roster needs its own link.
    const rosterLink = area.id === "agents" && !teamSelected && onOpenRoster ? onOpenRoster : null;
    const entry = areaEntryView(area, teamSelected);
    const pages = areaViewsForScope(area, teamSelected).filter((view) => view !== entry);
    const onPage = pages.includes(activeView) || (rosterLink !== null && rosterActive);
    const label = area.id === "memory" && teamSelected ? "Company brain" : area.label;
    return (
      <div key={area.id} className={sheet ? "pb-2" : "pb-px"}>
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => go(entry)}
            aria-current={inArea ? (onPage ? "true" : "page") : undefined}
            data-rail-area={area.id}
            className="shiba-area-heading"
          >
            <Icon className="size-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
            {/* The visible text names the button, so the pending count is read with it. */}
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {area.id === "needs-you" && pendingApprovalCount > 0 ? (
              <>
                <span className="shiba-app-rail-badge" aria-hidden="true">
                  {pendingApprovalCount > 99 ? "99+" : pendingApprovalCount}
                </span>
                <span className="sr-only">, {pendingApprovalCount} waiting</span>
              </>
            ) : null}
          </button>
          {!sheet && area.id === "agents" && onHireEmployee ? (
            <button type="button" className="shiba-shell-icon" aria-label="Hire an employee" onClick={onHireEmployee}>
              <Plus className="size-4" />
            </button>
          ) : null}
        </div>
        {(sheet || inArea) && (pages.length > 0 || rosterLink) ? (
          <nav aria-label={`${area.label} destinations`} className="pl-6">
            {rosterLink ? (
              <button
                type="button"
                className="shiba-area-link"
                aria-current={rosterActive ? "page" : undefined}
                onClick={() => {
                  rosterLink();
                  if (sheet) onClose?.();
                }}
              >
                All employees
              </button>
            ) : null}
            {pages.map((view) => (
              <button
                type="button"
                key={view}
                className="shiba-area-link"
                aria-current={view === activeView ? "page" : undefined}
                onClick={() => go(view)}
              >
                {navigationLabel(view)}
              </button>
            ))}
          </nav>
        ) : null}
        {!sheet && area.id === "agents" && showEmployees && onOpenEmployee && employees.length > 0 ? (
          <ul aria-label="AI employees" className="flex flex-col gap-px pt-px">
            {employees.slice(0, MENU_EMPLOYEE_LIMIT).map((employee) => {
              const word = menuStatusWord(employeeStatusFor?.(employee));
              const work = latestWorkFor?.(employee.id);
              return (
                <li key={employee.id}>
                  <button type="button" className="shiba-area-link py-1" onClick={() => onOpenEmployee(employee.id)}>
                    <AgentAvatar id={employee.id} name={employee.config.name} size={20} role={employeeRole(employee.slug, employee.config.roleTemplateId)} mascotPreset={employee.config.mascotPreset} look={employee.config.look} avatar={employee.config.avatar} decorative />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-(--fg)">{employee.config.name}</span>
                      {word || work ? (
                        <span className="block truncate text-[12px] text-(--muted-foreground-3)">
                          {word ? <span className={word === "Needs you" ? "text-(--warning-fg)" : "text-(--success-fg)"}>{word}</span> : null}
                          {word && work ? " · " : null}
                          {work}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
            {employees.length > MENU_EMPLOYEE_LIMIT ? (
              <li>
                <button type="button" className="shiba-area-link" onClick={onOpenRoster ?? (() => go("custom-agents"))}>
                  All {employees.length} employees
                </button>
              </li>
            ) : null}
          </ul>
        ) : null}
      </div>
    );
  }
  const moreSection = (
    <div className="pb-px">
      <button
        type="button"
        aria-expanded={moreOpen}
        aria-controls={moreId}
        aria-current={moreActive && !moreOpen ? "true" : undefined}
        onClick={() => setMoreChoice(!moreOpen)}
        className="shiba-area-heading"
      >
        <MoreHorizontal className="size-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">More</span>
        <ChevronDown className={`size-3.5 shrink-0 motion-safe:transition-transform ${moreOpen ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {/* Always present, so aria-controls points at a real element. */}
      <div id={moreId}>
        {moreOpen ? areas.filter((area) => MORE_MENU_AREAS.includes(area.id)).map(areaEntry) : null}
      </div>
    </div>
  );
  return (
    <NavigationContainer
      sheet={sheet}
      onSheetClose={onClose}
      containerRef={(node) => { navigationRef.current = node; }}
      id={navigationId}
      aria-label={sheet ? "Workspace navigation" : "Primary Left Rail"}
      className={
        sheet
          ? "shiba-navigation-sheet"
          : "shiba-app-rail hidden lg:flex shrink-0 flex-col px-2 py-1.5 h-full"
      }
      onFocusCapture={() => {
        restoreToggleFocus.current = true;
      }}
      onBlurCapture={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          restoreToggleFocus.current = false;
      }}
    >
      <div className={sheet ? "flex w-full shrink-0 items-center gap-2" : "flex w-full shrink-0 items-center gap-0.5 pb-1"}>
        <a
          href={pathForView(selectedWorkspaceId ? "home" : "work")}
          onClick={(event) => {
            if (
              event.button === 0 &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey
            ) {
              event.preventDefault();
              go(selectedWorkspaceId ? "home" : "work");
            }
          }}
          aria-label="Shiba Home"
          className="shiba-shell-icon"
        >
          <ShibaMark className="size-[22px]" small decorative />
        </a>
        {sheet ? (
          <>
            <span className="mr-auto font-display text-2xl">Shiba</span>
            <button
              type="button"
              className="shiba-shell-icon"
              aria-label="Close sidebar"
              onClick={onClose}
            >
              <X className="size-5" />
            </button>
          </>
        ) : (
          <>
            <WorkspaceHeaderSwitcher scope={teamSelected ? "workspace" : "personal"} className="min-w-0 flex-1" />
            {onOpenSearch ? (
              <button type="button" className="shiba-shell-icon" aria-label="Search" onClick={onOpenSearch}>
                <Search className="size-4" />
              </button>
            ) : null}
          </>
        )}
      </div>
      {sheet ? <div className="shrink-0 pb-3">{workspaceSwitcher}</div> : null}
      <nav
        aria-label="Workspace areas"
        className="w-full min-h-0 flex-1 overflow-y-auto"
      >
        {/* The drawer has no More, so it lists every area with its pages. */}
        {sheet ? areas.map(areaEntry) : (
          <>
            {areas.filter((area) => area.id !== "settings" && !MORE_MENU_AREAS.includes(area.id)).map(areaEntry)}
            {moreSection}
            {areas.filter((area) => area.id === "settings").map(areaEntry)}
          </>
        )}
        {sheet && onNewAgentThread ? (
          <AgentSidebar
            agents={customAgentRecords}
            threads={agentThreads}
            selectedId={selectedSessionId}
            team={teamSelected}
            onOpenThread={(id) => {
              onSelectSession?.(id);
              onClose?.();
            }}
            onNewThread={(agent) => {
              onNewAgentThread(agent);
              onClose?.();
            }}
            onManage={() => {
              if (onOpenRoster) {
                onOpenRoster();
                onClose?.();
              } else go("custom-agents");
            }}
            onOpenAgent={onOpenAgent ? (agent) => { onOpenAgent(agent?.id); onClose?.(); } : undefined}
          />
        ) : null}
        {/* Private threads belong to the personal workspace. */}
        {sheet && !teamSelected ? (
          <section aria-label="Threads" className="border-t border-(--border-1) pt-3">
            <button
              type="button"
              className="shiba-area-link"
              onClick={() => {
                if (onNewTask) onNewTask();
                else onNavigate("tasks");
                onClose?.();
              }}
            >
              New thread
            </button>
            <label className="block px-2 text-xs">
              Search threads
              <input
                className="mt-2 min-h-11 w-full border border-(--border-1) bg-(--card) px-2"
                value={threadQuery}
                onChange={(event) => setThreadQuery(event.target.value)}
              />
            </label>
            {threadsLoading ? (
              <p role="status" className="p-2 text-xs">
                Loading threads…
              </p>
            ) : filteredSessions.length === 0 ? (
              <p className="p-2 text-xs text-(--muted-foreground-2)">
                {threadQuery.trim() ? "No sessions match your search." : "No threads yet."}
              </p>
            ) : (
              <ListboxRoot
                activation="manual"
                aria-label="Threads"
                value={selectedSessionId ?? null}
                onValueChange={(next: string | null) => {
                  if (next) {
                    onSelectSession?.(next);
                    onClose?.();
                  }
                }}
              >
                {filteredSessions.map((session) => (
                  <ListboxOption
                    id={`${navigationId}-thread-${session.id}`}
                    key={session.id}
                    value={session.id}
                    className="shiba-area-link flex cursor-pointer"
                    onClick={() => {
                      if (session.id === selectedSessionId) {
                        onSelectSession?.(session.id);
                        onClose?.();
                      }
                    }}
                    onKeyDown={(event) => {
                      if ((event.key === "Enter" || event.key === " ") && session.id === selectedSessionId) {
                        onSelectSession?.(session.id);
                        onClose?.();
                      }
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className={`size-2 shrink-0 rounded-full ${navStatusDotClass(session.status, session.live)}`}
                    />
                    <span className="min-w-0">
                      <span className="block truncate">{session.title || "Untitled thread"}</span>
                      <span className="block truncate text-[12px] text-(--muted-foreground-3)">
                        {[
                          statusLabel(session.status),
                          session.repoName,
                          session.updatedAt > 0 ? formatTimeAgo(session.updatedAt) : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </ListboxOption>
                ))}
              </ListboxRoot>
            )}
          </section>
        ) : null}
      </nav>
      <div
        className={
          sheet
            ? "shiba-rail-footer flex shrink-0 items-center justify-between border-t border-(--border-1) pt-2"
            : "shiba-rail-footer flex w-full shrink-0 items-center justify-between pt-1"
        }
      >
        {checklist}
        {!sheet && onToggleCollapse ? (
          <button
            type="button"
            className="shiba-shell-icon"
            data-sidebar-toggle
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            aria-controls={collapsed ? undefined : (sidebarPanelId ?? navigationId)}
            onClick={() => {
              restoreToggleFocus.current = true;
              onToggleCollapse();
            }}
          >
            <PanelLeft className="size-4" />
          </button>
        ) : null}
        {sheet && onOpenSearch ? (
          <button
            type="button"
            className="shiba-shell-icon"
            aria-label="Search"
            onClick={() => {
              onOpenSearch();
              onClose?.();
            }}
          >
            <Search className="size-4" />
          </button>
        ) : null}
        {onToggleTheme ? (
          <button
            type="button"
            className="shiba-shell-icon"
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            onClick={onToggleTheme}
          >
            {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
        ) : null}
        {onOpenShortcuts ? (
          <button
            type="button"
            className="shiba-shell-icon"
            aria-label="Help & shortcuts"
            onClick={() => {
              onOpenShortcuts();
              if (sheet) onClose?.();
            }}
          >
            <HelpCircle className="size-4" />
          </button>
        ) : null}
        <Menu>
          <MenuTrigger
            className="shiba-shell-icon"
            aria-label={accountEmail ? `${accountEmail} · workspace` : "Workspace profile"}
          >
            <ShibaMark className="size-5" small decorative />
          </MenuTrigger>
          <MenuContent flush side="top" align="end" className="w-60">
            <div className="border-b border-(--border-1) px-3 py-2 text-xs">
              <p className="truncate font-medium">{identity.name}</p>
              <p className="truncate text-(--muted-foreground-2)">{identity.detail}</p>
              <p className="pt-2" data-tone={connectionTone}>
                {connectionLabel}
              </p>
              <p>{activeSandboxCount} active sandboxes</p>
            </div>
            {workspaces && onSelectWorkspace ? (
              <WorkspaceMenuList
                workspaces={workspaces}
                selectedWorkspaceId={selectedWorkspaceId}
                onSelect={(id) => {
                  onSelectWorkspace(id);
                  if (sheet) onClose?.();
                }}
                onCreate={onCreateWorkspace ?? (() => go("team"))}
              />
            ) : null}
            {!workspaces && workspaceSwitcher && !sheet ? (
              <div className="p-2">{workspaceSwitcher}</div>
            ) : null}
            <MenuGroup className="p-1.5">
              <MenuGroupLabel className="sr-only">Account actions</MenuGroupLabel>
              {onOpenSetup ? (
                <MenuItem
                  value="get-started"
                  className="text-[13px]"
                  onSelect={() => {
                    onOpenSetup();
                    if (sheet) onClose?.();
                  }}
                >
                  Get started
                </MenuItem>
              ) : null}
              <MenuItem value="remote" className="text-[13px]" onSelect={() => go("remote")}>
                Remote access<span className="ml-auto text-xs">{remoteLabel ?? "fleet"}</span>
              </MenuItem>
              <MenuItem value="settings" className="text-[13px]" onSelect={() => go("settings")}>
                Settings
              </MenuItem>
              {onSignOut ? (
                <MenuItem
                  value="sign-out"
                  destructive
                  className="text-[13px]"
                  onSelect={() => {
                    onSignOut();
                    if (sheet) onClose?.();
                  }}
                >
                  Sign out
                </MenuItem>
              ) : null}
            </MenuGroup>
          </MenuContent>
        </Menu>
      </div>
    </NavigationContainer>
  );
}

function NavigationContainer({
  sheet,
  onSheetClose,
  containerRef,
  ...props
}: Omit<ComponentPropsWithRef<"aside">, "ref"> & { sheet: boolean; onSheetClose?: () => void; containerRef?: (node: HTMLElement | null) => void }) {
  if (!sheet) return <aside ref={containerRef} {...props} />;
  return (
    <Dialog defaultOpen modal="trap-focus" onOpenChange={(next) => { if (!next) onSheetClose?.(); }}>
      <DialogContent
        position="none"
        ref={containerRef}
        {...props}
        className="shiba-navigation-sheet fixed inset-y-0 left-0 z-50 h-dvh max-h-none w-[min(340px,calc(100vw-1rem))] max-w-none rounded-none border-y-0 border-l-0 shadow-none"
      />
    </Dialog>
  );
}

import type { ComponentPropsWithRef, JSX } from "react";
import { HelpCircle, Moon, MoreHorizontal, Plus, Search, Sun, X } from "lucide-react";
import type { TeamWorkspaceSummary } from "@shiba/shared";
import type { CustomAgentWire } from "./CustomAgentsView";
import type { EmployeeStatus } from "../agent-status";
import { employeeRole } from "../employee-roles";
import { AgentAvatar } from "./AgentAvatar";
import { AREA_ICONS, NAV_ITEM_CLASS, NavItemFace } from "./NavItem";
import { ShibaMark } from "./ShibaMark";
import { AccountMenu, MoreMenu, NavigationDrawer } from "./rail-parts";
import { WorkspaceHeaderSwitcher } from "./WorkspaceSwitcher";
import {
  type APP_AREAS,
  areaEntryView,
  areaForView,
  areaLabel,
  areasForScope,
  areaSubpages,
  MORE_MENU_AREAS,
  pathForView,
  type AppNavView,
} from "../app-navigation";
export { type AppNavView } from "../app-navigation";
export interface AppNavRailProps {
  activeView: AppNavView;
  onNavigate: (view: AppNavView) => void;
  theme?: "dark" | "light";
  onToggleTheme?: () => void;
  activeSandboxCount?: number;
  /** Everything open on the Needs you page, shown on Agents. */
  pendingApprovalCount?: number;
  /** Opens the first-run guide. The rail checklist is the one place that counts setup steps. */
  onOpenSetup?: () => void;
  onOpenShortcuts?: () => void;
  /** The computer's bar of icons, or the phone's drawer with every page. */
  variant?: "rail" | "sheet";
  onClose?: () => void;
  accountEmail?: string | null;
  onSignOut?: () => void;
  /** The drawer has Search; on a computer it is in the strip above the page. */
  onOpenSearch?: () => void;
  /** Get-started checklist control, rendered in the rail footer when supplied. */
  checklist?: React.ReactNode;
  connectionLabel?: string;
  connectionTone?: "ok" | "pending" | "error";
  /** The employees that the drawer lists. On a computer the list beside the bar has them. */
  customAgentRecords?: CustomAgentWire[];
  /** Opens the roster page of every employee. */
  onOpenRoster?: () => void;
  /** The roster is on screen, not the default employee's conversation that Agents opens for a person. */
  rosterActive?: boolean;
  employeeStatusFor?: (employee: CustomAgentWire) => EmployeeStatus;
  /** Title of the employee's newest thread or task, when there is one. */
  latestWorkFor?: (employeeId: string) => string | null;
  onOpenEmployee?: (employeeId: string) => void;
  onHireEmployee?: () => void;
  /** False hides a team's Company brain link where the deployment has the brain off. */
  companyBrainAvailable?: boolean;
  /** False where the deployment has hosted pages off: Files then lists no Pages. */
  pagesAvailable?: boolean;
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

/** The drawer lists this many employees; the roster has the rest. */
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
  variant = "rail",
  onClose,
  pendingApprovalCount = 0,
  onOpenSearch,
  onOpenSetup,
  onOpenShortcuts,
  theme,
  onToggleTheme,
  accountEmail,
  onSignOut,
  activeSandboxCount = 0,
  workspaces,
  selectedWorkspaceId = "",
  onSelectWorkspace,
  onCreateWorkspace,
  remoteLabel,
  connectionLabel = "Connecting",
  connectionTone = "pending",
  customAgentRecords = [],
  onOpenRoster,
  rosterActive = false,
  employeeStatusFor,
  latestWorkFor,
  onOpenEmployee,
  onHireEmployee,
  companyBrainAvailable = true,
  pagesAvailable = true,
  checklist,
}: AppNavRailProps): JSX.Element {
  const identity = workspaceLabel(accountEmail);
  const activeArea = areaForView(activeView);
  const sheet = variant === "sheet";
  const teamSelected = Boolean(selectedWorkspaceId);
  const scope = { team: teamSelected, companyBrainAvailable, pagesAvailable };
  const areas = areasForScope(scope);
  const mainAreas = areas.filter((area) => area.id !== "settings" && !MORE_MENU_AREAS.includes(area.id));
  const moreAreas = areas.filter((area) => MORE_MENU_AREAS.includes(area.id));
  const settingsArea = areas.filter((area) => area.id === "settings");
  const homeView = teamSelected ? "home" : "custom-agents";
  const employees = customAgentRecords.filter((agent) => agent.archivedAt === undefined);
  /** Runs a menu action. The phone drawer closes after it. */
  function leave(action: () => void) {
    action();
    if (sheet) onClose?.();
  }
  const go = (view: AppNavView) => leave(() => onNavigate(view));
  /** One item of the computer's bar. */
  function barItem(area: (typeof APP_AREAS)[number]) {
    const entry = areaEntryView(area, teamSelected);
    return (
      <button
        key={area.id}
        type="button"
        className={`${NAV_ITEM_CLASS} w-full shrink-0`}
        data-rail-area={area.id}
        aria-current={activeArea.id === area.id ? (activeView === entry ? "page" : "true") : undefined}
        onClick={() => go(entry)}
      >
        <NavItemFace icon={AREA_ICONS[area.id]} label={area.label} waiting={area.id === "agents" ? pendingApprovalCount : 0} />
      </button>
    );
  }
  /** One area of the drawer, with its other pages under it while it is open. */
  function areaEntry(area: (typeof APP_AREAS)[number]) {
    const Icon = AREA_ICONS[area.id];
    const inArea = activeArea.id === area.id;
    // Agents opens one employee, so the roster needs its own link.
    const rosterLink = area.id === "agents" && onOpenRoster ? onOpenRoster : null;
    const entry = areaEntryView(area, teamSelected);
    const pages = areaSubpages(area, scope);
    const onPage = pages.some((page) => page.view === activeView) || (rosterLink !== null && rosterActive);
    return (
      <div key={area.id} className="pb-px">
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
            <span className="min-w-0 flex-1 truncate">{areaLabel(area, teamSelected)}</span>
            {area.id === "agents" && pendingApprovalCount > 0 ? (
              <>
                <span className="shiba-app-rail-badge" aria-hidden="true">
                  {pendingApprovalCount > 99 ? "99+" : pendingApprovalCount}
                </span>
                <span className="sr-only">, {pendingApprovalCount} waiting</span>
              </>
            ) : null}
          </button>
          {area.id === "agents" && onHireEmployee ? (
            <button type="button" className="shiba-shell-icon" aria-label="Add an agent" onClick={() => leave(onHireEmployee)}>
              <Plus className="size-4" />
            </button>
          ) : null}
        </div>
        {inArea && (pages.length > 0 || rosterLink) ? (
          <nav aria-label={`${area.label} destinations`} className="pl-6">
            {rosterLink ? (
              <button
                type="button"
                className="shiba-area-link"
                aria-current={rosterActive ? "page" : undefined}
                onClick={() => leave(rosterLink)}
              >
                All agents
              </button>
            ) : null}
            {pages.map(({ view, label }) => (
              <button
                type="button"
                key={view}
                className="shiba-area-link"
                aria-current={view === activeView ? "page" : undefined}
                onClick={() => go(view)}
              >
                {label}
              </button>
            ))}
          </nav>
        ) : null}
        {area.id === "agents" && onOpenEmployee && employees.length > 0 ? (
          <ul aria-label="AI employees" className="flex flex-col gap-px pt-px">
            {employees.slice(0, MENU_EMPLOYEE_LIMIT).map((employee) => {
              const word = menuStatusWord(employeeStatusFor?.(employee));
              const work = latestWorkFor?.(employee.id);
              return (
                <li key={employee.id}>
                  <button type="button" className="shiba-area-link py-1" onClick={() => leave(() => onOpenEmployee(employee.id))}>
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
                <button type="button" className="shiba-area-link" onClick={() => (onOpenRoster ? leave(onOpenRoster) : go("custom-agents"))}>
                  All {employees.length} agents
                </button>
              </li>
            ) : null}
          </ul>
        ) : null}
      </div>
    );
  }
  return (
    <NavigationContainer
      sheet={sheet}
      onSheetClose={onClose}
      aria-label={sheet ? "Workspace navigation" : "Primary Left Rail"}
      className={
        sheet
          ? "shiba-navigation-sheet"
          : "shiba-app-rail hidden lg:flex shrink-0 flex-col items-center py-1.5 h-full"
      }
    >
      <div className={sheet ? "flex w-full shrink-0 items-center gap-0.5 pb-2" : "flex shrink-0 pb-2"}>
        <a
          href={pathForView(homeView)}
          onClick={(event) => {
            if (
              event.button === 0 &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey
            ) {
              event.preventDefault();
              go(homeView);
            }
          }}
          aria-label="Shiba Home"
          className="shiba-shell-icon"
        >
          <ShibaMark className="size-[22px]" small decorative />
        </a>
        {sheet ? <WorkspaceHeaderSwitcher scope={teamSelected ? "workspace" : "personal"} className="min-w-0 flex-1" /> : null}
        {sheet && onOpenSearch ? (
          <button type="button" className="shiba-shell-icon" aria-label="Search" onClick={() => leave(onOpenSearch)}>
            <Search className="size-4" />
          </button>
        ) : null}
        {sheet ? (
          <button type="button" className="shiba-shell-icon" aria-label="Close menu" onClick={onClose}>
            <X className="size-5" />
          </button>
        ) : null}
      </div>
      <nav
        aria-label="Workspace areas"
        className="w-full min-h-0 flex-1 overflow-y-auto"
      >
        {/* More opens the drawer, so inside it the pages behind More are in the list. */}
        {sheet ? [...mainAreas, ...moreAreas, ...settingsArea].map(areaEntry) : (
          <>
            {mainAreas.map(barItem)}
            <MoreMenu
              trigger={{
                className: `${NAV_ITEM_CLASS} w-full`,
                "aria-current": moreAreas.includes(activeArea) ? "true" : undefined,
                children: <NavItemFace icon={MoreHorizontal} label="More" />,
              }}
              areas={moreAreas.map((area) => ({
                id: area.id,
                pages: [{ view: areaEntryView(area, teamSelected), label: areaLabel(area, teamSelected) }, ...areaSubpages(area, scope)],
              }))}
              activeView={activeView}
              onNavigate={go}
            />
          </>
        )}
      </nav>
      <div
        className={
          sheet
            ? "shiba-rail-footer flex shrink-0 items-center justify-between border-t border-(--border-1) pt-2"
            : "shiba-rail-footer flex w-full shrink-0 flex-col items-center gap-1 pt-1"
        }
      >
        {checklist}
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
        {sheet ? null : settingsArea.map(barItem)}
        <AccountMenu
          side={sheet ? "top" : "right"}
          trigger={{
            className: "shiba-shell-icon",
            "aria-label": accountEmail ? `${accountEmail} · workspace` : "Workspace profile",
            children: (
              <span aria-hidden="true" className="grid size-7 place-items-center rounded-full bg-(--secondary-hover) text-[12px] font-semibold text-(--fg)">
                {identity.name.slice(0, 1).toUpperCase()}
              </span>
            ),
          }}
          identity={identity}
          connectionTone={connectionTone}
          connectionLabel={connectionLabel}
          activeSandboxCount={activeSandboxCount}
          workspaces={workspaces}
          selectedWorkspaceId={selectedWorkspaceId}
          onSelectWorkspace={onSelectWorkspace}
          onCreateWorkspace={onCreateWorkspace}
          remoteLabel={remoteLabel}
          onOpenSetup={onOpenSetup}
          onNavigate={go}
          onSignOut={onSignOut}
          onDone={sheet ? onClose : undefined}
        />
      </div>
    </NavigationContainer>
  );
}

function NavigationContainer({
  sheet,
  onSheetClose,
  ...props
}: Omit<ComponentPropsWithRef<"aside">, "ref"> & { sheet: boolean; onSheetClose?: () => void }) {
  if (!sheet) return <aside {...props} />;
  return <NavigationDrawer onClose={onSheetClose} {...props} />;
}

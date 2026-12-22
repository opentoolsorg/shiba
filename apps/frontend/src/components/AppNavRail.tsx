import { useEffect, useId, useRef, useState, type JSX, type ComponentPropsWithRef } from "react";
import {
  FileText,
  HelpCircle,
  Blocks,
  Bot,
  ListChecks,
  MessageSquare,
  Moon,
  MoreHorizontal,
  PanelLeft,
  Pin,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  Zap,
  X,
} from "lucide-react";
import type { TeamWorkspaceSummary } from "@shiba/shared";
import type { SessionItem } from "./SessionsSidebar";
import type { CustomAgentWire } from "./CustomAgentsView";
import type { WebThread } from "../agent-threads";
import { formatTimeAgo, statusLabel } from "../ui-helpers";
import { AgentSidebar } from "./AgentExperience";
import { ShibaMark } from "./ShibaMark";
import { WorkspaceMenuList } from "./WorkspaceSwitcher";
import { Dialog, DialogContent } from "./ui/Dialog";
import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuSeparator, MenuTrigger } from "./ui/Menu";
import { ListboxOption, ListboxRoot } from "./ui/Listbox";
import { lazyView } from "../lazy-view";
import { pinRailArea, railPlacement, useRailLayout } from "../rail-layout";
import {
  APP_AREAS,
  areaForView,
  areaViewsForScope,
  pathForView,
  navigationLabel,
  type AppNavView,
} from "../app-navigation";
export { type AppNavView } from "../app-navigation";

export const RailCustomizeDialog = lazyView(() => import("./RailCustomizeDialog").then((m) => ({ default: m.RailCustomizeDialog })), { quiet: true });

export interface AppNavRailProps {
  activeView: AppNavView;
  onNavigate: (view: AppNavView) => void;
  sidebarPanelId?: string;
  theme?: "dark" | "light";
  onToggleTheme?: () => void;
  activeSandboxCount?: number;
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

const AREA_ICONS = {
  agents: Bot,
  chat: MessageSquare,
  work: ListChecks,
  files: FileText,
  extensions: Blocks,
  automations: Zap,
  settings: Settings,
};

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
  // The viewer's own rail order; areas not on the rail live in More.
  const [railLayout, setRailLayout] = useRailLayout();
  const [customizeOpen, setCustomizeOpen] = useState(false);
  // Mounts at the first opening and then stays, so it can animate out.
  const [customizeMounted, setCustomizeMounted] = useState(false);
  const pinnedArea = useRef<string | null>(null);
  const placement = railPlacement(railLayout);
  // An area with no page that opens in this workspace is left out everywhere.
  const areas = APP_AREAS.filter((area) => areaViewsForScope(area, Boolean(selectedWorkspaceId)).length > 0);
  const byIds = (ids: readonly string[]) => areas.filter((area) => ids.includes(area.id)).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  // The drawer has no More menu, so it lists every area with its views.
  const railAreas = sheet ? areas : byIds(placement.rail);
  const moreAreas = byIds(placement.more);
  const railMoreButton = () => navigationRef.current?.querySelector<HTMLElement>("[data-rail-more]");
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
          : "shiba-app-rail hidden lg:flex w-12 shrink-0 flex-col items-center px-1 py-1.5 h-full"
      }
      onFocusCapture={() => {
        restoreToggleFocus.current = true;
      }}
      onBlurCapture={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          restoreToggleFocus.current = false;
      }}
    >
      <div className="flex w-full shrink-0 items-center justify-center gap-2">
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
        ) : null}
      </div>
      {sheet ? <div className="shrink-0 pb-3">{workspaceSwitcher}</div> : null}
      <nav
        aria-label="Workspace areas"
        className={
          sheet ? "min-h-0 flex-1 overflow-y-auto" : "w-full min-h-0 flex-1 overflow-y-auto"
        }
        onContextMenu={
          sheet
            ? undefined
            : (event) => {
                event.preventDefault();
                setCustomizeOpen(true);
              }
        }
      >
        {railAreas.map((area) => {
          const Icon = AREA_ICONS[area.id];
          return (
            <div key={area.id} className={sheet ? "pb-2" : "flex justify-center"}>
              <button
                type="button"
                onClick={() => go(area.defaultView)}
                aria-current={activeArea.id === area.id ? "page" : undefined}
                data-rail-area={area.id}
                className={sheet ? "shiba-area-heading" : "shiba-app-rail-button shiba-area-button"}
              >
                <Icon className="size-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                {/* The visible text names the button, so the pending count is read with it. */}
                <span className={sheet ? "" : "shiba-app-rail-label"}>{area.label}</span>
                {area.id === "work" && pendingApprovalCount > 0 ? (
                  <>
                    <span className="shiba-app-rail-badge" aria-hidden="true">
                      {pendingApprovalCount > 99 ? "99+" : pendingApprovalCount}
                    </span>
                    <span className="sr-only">, {pendingApprovalCount} pending approvals</span>
                  </>
                ) : null}
              </button>
              {sheet ? (
                <div className="pl-4">
                  {areaViewsForScope(area, Boolean(selectedWorkspaceId)).map((view) => (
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
                </div>
              ) : null}
            </div>
          );
        })}
        {sheet ? null : moreAreas.length === 0 ? (
          // Every area is on the rail, so More has nothing left but the way back to Customize.
          <div className="flex justify-center">
            <button
              type="button"
              data-rail-more
              aria-haspopup="dialog"
              onClick={() => setCustomizeOpen(true)}
              className="shiba-app-rail-button shiba-area-button"
            >
              <SlidersHorizontal className="size-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
              <span className="shiba-app-rail-label">Customize rail</span>
            </button>
          </div>
        ) : (
          <div className="flex justify-center">
            <Menu>
              <MenuTrigger
                aria-label="More"
                data-rail-more
                aria-current={moreAreas.some((area) => area.id === activeArea.id) ? "page" : undefined}
                className="shiba-app-rail-button shiba-area-button"
              >
                <MoreHorizontal className="size-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                <span className="shiba-app-rail-label">More</span>
              </MenuTrigger>
              <MenuContent
                side="right"
                align="start"
                className="w-56"
                // A pin moves the area onto the rail, so focus follows it there.
                finalFocus={() => {
                  const pinned = pinnedArea.current;
                  pinnedArea.current = null;
                  return (
                    (pinned
                      ? navigationRef.current?.querySelector<HTMLElement>(`[data-rail-area="${pinned}"]`)
                      : null) ?? railMoreButton()
                  );
                }}
              >
                <MenuGroup>
                  <MenuGroupLabel className="sr-only">More areas</MenuGroupLabel>
                  {moreAreas.map((area) => {
                    const Icon = AREA_ICONS[area.id];
                    const current = area.id === activeArea.id;
                    return (
                      <div key={area.id} className="flex items-center gap-1">
                        <MenuItem
                          value={area.id}
                          aria-current={current ? "page" : undefined}
                          data-active={current ? "" : undefined}
                          className="min-w-0 flex-1 text-[13px] data-active:bg-(--secondary) data-active:font-medium"
                          onSelect={() => go(area.defaultView)}
                        >
                          <Icon className="size-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                          {area.label}
                        </MenuItem>
                        <MenuItem
                          value={`pin-${area.id}`}
                          aria-label={`Pin ${area.label} to rail`}
                          className="w-11! shrink-0 justify-center px-0text-[var(--muted-foreground-2)] data-highlighted:text-(--fg)"
                          onSelect={() => {
                            pinnedArea.current = area.id;
                            setRailLayout(pinRailArea(railLayout, area.id));
                          }}
                        >
                          <Pin className="size-4" strokeWidth={1.8} aria-hidden="true" />
                        </MenuItem>
                      </div>
                    );
                  })}
                </MenuGroup>
                <MenuSeparator />
                <MenuItem value="customize-rail" className="text-[13px]" onSelect={() => { setCustomizeMounted(true); setCustomizeOpen(true); }}>
                  <SlidersHorizontal className="size-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                  Customize rail…
                </MenuItem>
              </MenuContent>
            </Menu>
          </div>
        )}
        {sheet && onNewAgentThread ? (
          <AgentSidebar
            agents={customAgentRecords}
            threads={agentThreads}
            selectedId={selectedSessionId}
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
        {sheet ? (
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
      {customizeMounted ? (
        <RailCustomizeDialog
          open={customizeOpen}
          onOpenChange={setCustomizeOpen}
          layout={railLayout}
          onLayoutChange={setRailLayout}
          icons={AREA_ICONS}
          teamWorkspaceSelected={Boolean(selectedWorkspaceId)}
        />
      ) : null}
      <div
        className={
          sheet
            ? "shiba-rail-footer flex shrink-0 items-center justify-between border-t border-(--border-1) pt-2"
            : "shiba-rail-footer flex shrink-0 flex-col items-center gap-1"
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
        {onOpenSearch ? (
          <button
            type="button"
            className="shiba-shell-icon"
            aria-label="Search"
            onClick={() => {
              onOpenSearch();
              if (sheet) onClose?.();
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
          <MenuContent flush side={sheet ? "top" : "right"} align="end" className="w-60">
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

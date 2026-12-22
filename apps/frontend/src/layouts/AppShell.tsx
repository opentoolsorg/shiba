import { Blocks, BookOpen, Bot, Brain, ChevronDown, CheckSquare, FileText, Folder, Home, Images, LayoutGrid, Plug, Server, Sparkles, UserCheck, Users } from "lucide-react";
import { createContext, type ReactNode, useContext, useId, useState } from "react";
import type { TeamWorkspaceSummary } from "@shiba/shared";
import { type AppNavView, areaForView, areaViewsForScope, navigationLabel } from "../app-navigation";

/** The same workspace choices the account menu offers, for side-panel headers. */
export interface ShellWorkspaceMenu {
  workspaces: TeamWorkspaceSummary[];
  selectedWorkspaceId: string;
  /** False while first-run seeding and membership verification are still deciding the scope. */
  authorityReady?: boolean;
  onSelect: (workspaceId: string) => void;
  onCreate: () => void;
}

interface ShellNavigation {
  activeView: AppNavView;
  onNavigate: (view: AppNavView) => void;
  pendingApprovalCount: number;
  workspaceMenu?: ShellWorkspaceMenu;
}
const ShellNavigationContext = createContext<ShellNavigation | null>(null);

export function useShellWorkspaceMenu(): ShellWorkspaceMenu | undefined {
  return useContext(ShellNavigationContext)?.workspaceMenu;
}

/** True while a team workspace is selected; side panels use it to list only pages that open there. */
export function useTeamWorkspaceSelected(): boolean {
  return Boolean(useShellWorkspaceMenu()?.selectedWorkspaceId);
}
const AREA_VIEW_ICONS: Partial<Record<AppNavView, typeof FileText>> = {
  home: Home,
  "custom-agents": Bot,
  jobs: CheckSquare,
  "chief-of-staff": UserCheck,
  "employee-tools": Blocks,
  providers: Plug,
  marketplace: Plug,
  skills: Sparkles,
  agents: Server,
  team: Users,
  memory: Brain,
  files: FileText,
  notes: BookOpen,
  projects: Folder,
  outputs: Images,
  spaces: LayoutGrid,
};

/** Provides the same area navigation to existing context panels without moving their state. */
export function AppShell({ children, ...navigation }: ShellNavigation & { children: ReactNode }) {
  return (
    <ShellNavigationContext.Provider value={navigation}>
      {/* `relative` makes the shell the containing block for absolutely positioned descendants without a
          closer positioned ancestor (sr-only text, for one). Otherwise they extend the document, which then
          scrolls under scrollIntoView/focus and shifts the whole app up. Only content areas scroll. */}
      <div className="shiba-app-shell relative h-dvh overflow-hidden bg-(--bg) text-(--fg) font-sans selection:bg-(--primary) selection:text-(--primary-text) flex pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
        {children}
      </div>
    </ShellNavigationContext.Provider>
  );
}

const DIRECTORY_OPEN_KEY = "shiba:area-directory-open";

/** Open by default so area links and the pending-approvals count are visible; keeps the user's last choice. */
function readDirectoryOpen(): boolean {
  try {
    return localStorage.getItem(DIRECTORY_OPEN_KEY) !== "false";
  } catch {
    return true;
  }
}

/** Rendered above the current surface's own filters, lists and actions. */
export function AppAreaNavigation() {
  const shell = useContext(ShellNavigationContext);
  const [open, setOpen] = useState(readDirectoryOpen);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(DIRECTORY_OPEN_KEY, String(next));
    } catch {
      // Storage is optional; the toggle still works for this page.
    }
  };
  const listId = useId();
  if (!shell) return null;
  const area = areaForView(shell.activeView);
  const views = areaViewsForScope(area, Boolean(shell.workspaceMenu?.selectedWorkspaceId));
  return (
    <nav aria-label={`${area.label} destinations`} className="shiba-area-navigation">
      {views.length > 1 ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={toggle}
          className="shiba-area-disclosure"
        >
          <span className="min-w-0 flex-1 truncate">{area.label} directory</span>
          <ChevronDown className={`size-3.5 shrink-0 motion-safe:transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
        </button>
      ) : (
        <div className="shiba-area-disclosure">
          <span className="min-w-0 flex-1 truncate">{area.label} directory</span>
        </div>
      )}
      {/* Always present so the toggle's aria-controls points at a real element. */}
      <div id={listId} className="contents">
        {open
          ? views.map((view) => {
              const Icon = AREA_VIEW_ICONS[view];
              return (
                <button
                  type="button"
                  key={view}
                  className="shiba-area-link"
                  aria-current={shell.activeView === view ? "page" : undefined}
                  onClick={() => shell.onNavigate(view)}
                >
                  {Icon ? (
                    <Icon
                      className="size-4 shrink-0 text-(--muted-foreground-2)"
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className="min-w-0 flex-1 truncate">{navigationLabel(view)}</span>
                  {view === "approvals" && shell.pendingApprovalCount > 0 ? (
                    <>
                      <span className="font-mono text-xs tabular-nums" aria-hidden="true">
                        {shell.pendingApprovalCount}
                      </span>
                      <span className="sr-only">, {shell.pendingApprovalCount} pending approvals</span>
                    </>
                  ) : null}
                </button>
              );
            })
          : null}
      </div>
    </nav>
  );
}

export function AppAreaSidebar() {
  return (
    <aside
      id="app-area-panel"
      aria-label="Area navigation"
      className="shiba-destination-panel overflow-y-auto"
    >
      <AppAreaNavigation />
    </aside>
  );
}

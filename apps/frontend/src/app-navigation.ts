import { legacyDashboardTarget, legacyDashboardTargetForPath } from "@shiba/shared";

/**
 * Navigation target ids. The six canonical ids own flat URLs; legacy ids remain
 * internal surface targets rendered beneath their canonical container.
 */
export type AppNavView =
  | "home"
  | "work"
  | "operations"
  | "dashboard"
  | "tasks"
  | "threads"
  | "activity"
  | "analytics"
  | "diff"
  | "approvals"
  | "swarm"
  | "collaboration"
  | "team"
  | "agents"
  | "inbox"
  | "memory"
  | "files"
  | "notes"
  | "projects"
  | "outputs"
  | "automations"
  | "providers"
  | "integrations"
  | "skills"
  | "spaces"
  | "custom-agents"
  | "employee-tools"
  | "chief-of-staff"
  | "remote"
  | "settings";

export interface AppNavItem {
  id: AppNavView;
  label: string;
  description: string;
}

export const APP_NAV_ITEMS: AppNavItem[] = [
  { id: "home", label: "Home", description: "Needs you, working now, and recent completions" },
  { id: "threads", label: "Chat", description: "Conversations and live sessions" },
  { id: "work", label: "Work", description: "Tasks, runs, automations, and outputs" },
  { id: "custom-agents", label: "Team", description: "Employees, members, access, and agents" },
  { id: "memory", label: "Knowledge", description: "Memory, files, notes, projects, and skills" },
  { id: "settings", label: "Settings", description: "Deployment, integrations, and operator settings" },
];

/** Canonical flat destinations. This list intentionally has exactly the six rail destinations. */
export const APP_NAV_DESTINATIONS: AppNavItem[] = APP_NAV_ITEMS;

/** Labels for canonical destinations plus the surfaces hosted beneath them. */
export const APP_SURFACE_ITEMS: AppNavItem[] = [
  ...APP_NAV_ITEMS,
  { id: "operations", label: "Inbox", description: "Operational approvals, stalls and orphaned work" },
  { id: "tasks", label: "Tasks", description: "Agent task queues & handoff" },
  { id: "diff", label: "Pull requests", description: "Code Changes & Git Diffs" },
  { id: "automations", label: "Automations", description: "Automations & Triggers" },
  { id: "activity", label: "Activity", description: "Workspace activity & event log" },
  { id: "analytics", label: "Analytics", description: "Usage & Run Insights" },
  { id: "approvals", label: "Approvals", description: "Review & Decision Queue" },
  { id: "swarm", label: "Swarm", description: "Run Lanes, Modes & Share Links" },
  { id: "collaboration", label: "Collaboration", description: "Private rooms for people and agents" },
  { id: "team", label: "Team", description: "Workspaces, members and invitations" },
  { id: "providers", label: "Providers", description: "Connect AI Coding Agents" },
  { id: "skills", label: "Skills", description: "Your Saved Skills" },
  { id: "spaces", label: "Spaces", description: "Hosted coworker mini-apps" },
  { id: "employee-tools", label: "Tool policy", description: "Employee tool grants & approvals" },
  { id: "agents", label: "MCP", description: "Client configuration, gateway & agent tokens" },
  { id: "inbox", label: "Mailbox", description: "Cloudflare Email Routing & Send" },
  { id: "files", label: "Files", description: "Folders, uploads and document previews" },
  { id: "notes", label: "Notes", description: "Markdown notes with slash commands" },
  { id: "projects", label: "Projects", description: "Group files and notes" },
  { id: "outputs", label: "Outputs", description: "Run deliverables and generated media" },
  { id: "integrations", label: "Integrations", description: "Providers, Channels & Platform Services" },
  { id: "remote", label: "Remote Access", description: "Paired Local Computers & Daemon Fleet" },
];

const APP_NAV_TARGET_IDS = new Set<string>([
  ...APP_SURFACE_ITEMS.map((item) => item.id),
  "dashboard",
  "chief-of-staff",
]);

export type AppArea = "home" | "work" | "chat" | "team" | "knowledge" | "settings";
interface AppAreaDefinition {
  id: AppArea;
  label: string;
  defaultView: AppNavView;
  views: readonly AppNavView[];
}
// Still routable (old links, a task's diff tab), but Shiba is AI employees, not a coding-agent
// console, so coding-run pull requests are not a navigation destination.
const NAV_HIDDEN_VIEWS: ReadonlySet<AppNavView> = new Set<AppNavView>(["diff"]);
const AREA_DEFINITIONS: readonly AppAreaDefinition[] = [
  { id: "home", label: "Home", defaultView: "home", views: ["home", "operations", "approvals"] },
  { id: "chat", label: "Chat", defaultView: "threads", views: ["threads", "collaboration"] },
  { id: "work", label: "Work", defaultView: "work", views: ["work", "tasks", "diff", "swarm", "automations", "outputs"] },
  { id: "team", label: "Team", defaultView: "custom-agents", views: ["custom-agents", "employee-tools", "team"] },
  { id: "knowledge", label: "Knowledge", defaultView: "memory", views: ["memory", "skills", "spaces", "files", "notes", "projects"] },
  {
    id: "settings",
    label: "Settings",
    defaultView: "settings",
    views: ["settings", "integrations", "inbox", "activity", "analytics", "providers", "agents", "remote"],
  },
];
/** Areas as navigation shows them: hidden views are left out of every destination list. */
export const APP_AREAS: readonly AppAreaDefinition[] = AREA_DEFINITIONS.map((area) => ({
  ...area,
  views: area.views.filter((view) => !NAV_HIDDEN_VIEWS.has(view)),
}));
export function areaForView(view: AppNavView) {
  const normalized = view === "dashboard" || view === "chief-of-staff" ? "home" : view;
  const area = APP_AREAS[AREA_DEFINITIONS.findIndex((item) => item.views.includes(normalized))];
  if (!area) throw new Error(`Unmapped dashboard view: ${view}`);
  return area;
}
export function isAppNavView(raw: string | null): raw is AppNavView {
  return raw !== null && APP_NAV_TARGET_IDS.has(raw);
}
const QUERY_VIEW_ALIASES: Record<string, AppNavView> = {
  "run-registry": "analytics",
  orchestrator: "activity",
  mailbox: "inbox",
};
function readView(raw: string | null): AppNavView | null {
  const view = raw ? (QUERY_VIEW_ALIASES[raw] ?? raw) : null;
  return isAppNavView(view) ? view : null;
}

function navigationForTarget(target: string): { container: string; surface: AppNavView | null } {
  const [pathname = "/", query = ""] = target.split("?", 2);
  const container = pathname.split("/")[1] ?? "home";
  const tab = new URLSearchParams(query).get("tab");
  return { container, surface: readView(tab) };
}

/** Canonical URLs are emitted here; legacy target ids become a container path plus a surface query. */
export function pathForView(view: AppNavView): string {
  return legacyDashboardTarget(view) ?? `/${view}/`;
}

export function isKnowledgeWikiPath(pathname: string): boolean {
  return pathname === "/knowledge/wiki" || pathname === "/knowledge/wiki/";
}

export function pathForMemoryView(view: string): string {
  return view === "wiki" ? "/knowledge/wiki/" : pathForView("memory");
}

function surfaceForTab(container: string, rawTab: string | null): AppNavView | null {
  const tab = readView(rawTab);
  if (!tab) return null;
  const target = legacyDashboardTarget(tab);
  if (!target) return null;
  const hosted = navigationForTarget(target);
  return hosted.container === container && hosted.surface ? hosted.surface : null;
}

export function readNavigationView(pathname: string, search: string): AppNavView | null {
  if (isKnowledgeWikiPath(pathname)) return "memory";
  const params = new URLSearchParams(search);
  const segment = pathname.split("/")[1] ?? null;
  // Work's layout uses ?view=; it is not the legacy destination selector. A task
  // inspector owns ?tab= too, so it must win over surface selection.
  if (
    params.has("task") ||
    ["list", "board", "timeline", "organization"].includes(params.get("view") ?? "")
  )
    return "work";

  const legacyTarget = legacyDashboardTargetForPath(pathname);
  if (legacyTarget) {
    const hosted = navigationForTarget(legacyTarget);
    return hosted.surface ?? (readView(hosted.container) ?? null);
  }

  if (segment && readView(segment)) {
    return surfaceForTab(segment, params.get("tab")) ?? readView(segment);
  }

  const querySelected = readView(params.get("tab")) ?? readView(params.get("view"));
  if (querySelected) return querySelected;
  return ["/", "/app", "/app/"].includes(pathname) ? "home" : null;
}

/** Destination labels distinguish a surface from its containing area. */
export function navigationLabel(view: AppNavView): string {
  const labels: Partial<Record<AppNavView, string>> = {
    work: "Board & timeline",
    settings: "General",
    team: "Members",
    collaboration: "Rooms",
  };
  return labels[view] ?? APP_SURFACE_ITEMS.find((item) => item.id === view)?.label ?? view;
}

import { KNOWLEDGE_BRAIN_PATH, KNOWLEDGE_WIKI_PATH, legacyDashboardTarget, legacyDashboardTargetForPath } from "@shiba/shared";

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
  | "library"
  | "notes"
  | "pages"
  | "projects"
  | "outputs"
  | "automations"
  | "providers"
  | "integrations"
  | "skills"
  | "spaces"
  | "custom-agents"
  | "employee-tools"
  | "jobs"
  | "chief-of-staff"
  | "remote"
  | "settings"
  | "marketplace";

export interface AppNavItem {
  id: AppNavView;
  label: string;
  description: string;
}

export const APP_NAV_ITEMS: AppNavItem[] = [
  { id: "custom-agents", label: "Agents", description: "AI employees, their chats and their tools" },
  { id: "threads", label: "Chats", description: "Conversations, rooms, and live sessions" },
  { id: "work", label: "All tasks", description: "Tasks, board, timeline, and runs" },
  { id: "library", label: "Library", description: "Your files, media, notes, pages and finished work in one place" },
  { id: "integrations", label: "Apps", description: "Connected apps and apps to add" },
  { id: "automations", label: "Automations", description: "Automations & Triggers" },
  { id: "settings", label: "Settings", description: "Members, AI and spending, your account and more" },
];


/** Labels for canonical destinations plus the surfaces hosted beneath them. */
export const APP_SURFACE_ITEMS: AppNavItem[] = [
  ...APP_NAV_ITEMS,
  { id: "home", label: "Home", description: "Needs you, working now, and recent completions" },
  { id: "memory", label: "Memory", description: "Facts, sources, sessions and wiki" },
  { id: "operations", label: "Needs you", description: "Approvals, questions and problems" },
  { id: "tasks", label: "Task queue", description: "Agent task queues & handoff" },
  { id: "diff", label: "Pull requests", description: "Code Changes & Git Diffs" },
  { id: "activity", label: "Activity", description: "Workspace activity & event log" },
  { id: "analytics", label: "Analytics", description: "Usage & Run Insights" },
  { id: "approvals", label: "Needs you", description: "Approvals, questions and problems" },
  { id: "swarm", label: "Swarm", description: "Run Lanes, Modes & Share Links" },
  { id: "collaboration", label: "Collaboration", description: "Group chats for people and AI employees" },
  { id: "team", label: "Team", description: "Workspaces, members and invitations" },
  { id: "providers", label: "Providers", description: "Connect AI Coding Agents" },
  { id: "skills", label: "Skills", description: "Your Saved Skills" },
  { id: "spaces", label: "Spaces", description: "Hosted coworker mini-apps" },
  { id: "jobs", label: "Jobs", description: "Ready-made work: give Shiba a call, get a draft" },
  { id: "employee-tools", label: "What it may do", description: "The tools that each AI employee may use" },
  { id: "agents", label: "MCP", description: "Client configuration, gateway & agent tokens" },
  { id: "inbox", label: "Mailbox", description: "Cloudflare Email Routing & Send" },
  { id: "files", label: "Files", description: "Folders and uploads" },
  { id: "notes", label: "Notes", description: "Markdown notes with slash commands" },
  { id: "pages", label: "Pages", description: "Hosted pages, dashboards and reports" },
  { id: "projects", label: "Projects", description: "Group files and notes" },
  { id: "outputs", label: "Outputs", description: "Run deliverables and generated media" },
  { id: "marketplace", label: "Apps", description: "Old address of the Apps page" },
  { id: "remote", label: "Remote Access", description: "Paired Local Computers & Daemon Fleet" },
];

/** The pages that Search opens: one per area, and Files, because people look for that word. */
export const APP_NAV_DESTINATIONS: AppNavItem[] = [...APP_NAV_ITEMS, ...APP_SURFACE_ITEMS.filter((item) => item.id === "files")];

const APP_NAV_TARGET_IDS = new Set<string>([
  ...APP_SURFACE_ITEMS.map((item) => item.id),
  "dashboard",
  "chief-of-staff",
]);

export type AppArea =
  | "agents"
  | "files"
  | "extensions"
  | "automations"
  | "work"
  | "memory"
  | "skills"
  | "activity"
  | "settings";
interface AppAreaDefinition {
  id: AppArea;
  label: string;
  defaultView: AppNavView;
  views: readonly AppNavView[];
}
// Still routable (old links, a task's diff tab), but Shiba is AI employees, not a coding-agent
// console, so coding-run pull requests are not a navigation destination.
// `approvals` is the older address of the Needs you page, which the menu opens as `operations`.
// Apps is one page: the old Marketplace address opens it, and its lists open MCP, Spaces and Mailbox.
// Settings lists its own pages beside itself, so the menu shows only the heading.
// Group chats are a tab of a team's Chats page, so their own address opens the same page.
// Home opens from the Shiba mark, and Needs you from the row above the agents.
const NAV_HIDDEN_VIEWS: ReadonlySet<AppNavView> = new Set<AppNavView>(["home", "operations", "diff", "approvals", "collaboration", "marketplace", "agents", "spaces", "inbox", "team", "providers", "remote", "analytics"]);
// Menu order: the five main areas, then the areas behind More, then Settings.
// The menu opens `defaultView`; the list beside the page has the area's other views. Each view is in exactly one area.
const AREA_DEFINITIONS: readonly AppAreaDefinition[] = [
  { id: "agents", label: "Agents", defaultView: "custom-agents", views: ["custom-agents", "threads", "collaboration", "home", "operations", "approvals", "jobs", "employee-tools", "chief-of-staff"] },
  { id: "files", label: "Library", defaultView: "library", views: ["library", "files", "notes", "pages", "projects", "outputs"] },
  { id: "extensions", label: "Apps", defaultView: "integrations", views: ["integrations", "marketplace", "agents", "spaces", "inbox"] },
  { id: "automations", label: "Automations", defaultView: "automations", views: ["automations"] },
  { id: "skills", label: "Skills", defaultView: "skills", views: ["skills"] },
  { id: "work", label: "All tasks", defaultView: "work", views: ["work", "tasks", "swarm", "diff"] },
  { id: "memory", label: "Memory", defaultView: "memory", views: ["memory"] },
  { id: "activity", label: "Activity", defaultView: "activity", views: ["activity"] },
  { id: "settings", label: "Settings", defaultView: "settings", views: ["settings", "team", "providers", "remote", "analytics"] },
];
/** Areas as navigation shows them: hidden views are left out of every destination list. */
export const APP_AREAS: readonly AppAreaDefinition[] = AREA_DEFINITIONS.map((area) => ({
  ...area,
  views: area.views.filter((view) => !NAV_HIDDEN_VIEWS.has(view)),
}));
// These views stay routable but are only listed while a team workspace is selected: Team chat needs a
// team, and Home is where a team lands. The personal workspace opens the employee chat instead.
const TEAM_ONLY_VIEWS: ReadonlySet<AppNavView> = new Set<AppNavView>(["collaboration", "home"]);
/** Views that work inside a team workspace; every other view is personal-only and shows a notice there. */
export const TEAM_WORKSPACE_VIEWS: ReadonlySet<AppNavView> = new Set<AppNavView>([
  "home",
  "remote",
  "dashboard",
  "team",
  "work",
  "operations",
  "approvals",
  "threads",
  "collaboration",
  "custom-agents",
  "skills",
  "agents",
  "providers",
  "integrations",
  "marketplace",
  "files",
  "library",
  "notes",
  "pages",
  "projects",
  "jobs",
  "settings",
]);
/** Views that carry no header of their own; the app renders the shared view header above them. */
export const AREA_HEADER_VIEWS: readonly AppNavView[] = [
  "files",
  "notes",
  "pages",
  "projects",
  "outputs",
  "team",
  "remote",
  "employee-tools",
  "jobs",
  "chief-of-staff",
];
/**
 * Whether menus, side panels, search and shortcuts offer a view in the selected workspace scope. An
 * unlisted view stays routable. Memory is listed for a team because it opens the shared Company brain there.
 */
export function isViewListedForScope(view: AppNavView, teamWorkspaceSelected: boolean): boolean {
  return teamWorkspaceSelected
    ? view === "memory" || TEAM_WORKSPACE_VIEWS.has(view)
    : !TEAM_ONLY_VIEWS.has(view);
}
/** An area's listed views for the selected workspace scope. */
export function areaViewsForScope(
  area: Pick<AppAreaDefinition, "views">,
  teamWorkspaceSelected: boolean,
): readonly AppNavView[] {
  return area.views.filter((view) => isViewListedForScope(view, teamWorkspaceSelected));
}
/** The page an area's menu heading opens: its default, or the first page that opens in this workspace. */
export function areaEntryView(
  area: Pick<AppAreaDefinition, "defaultView" | "views">,
  teamWorkspaceSelected: boolean,
): AppNavView {
  const listed = areaViewsForScope(area, teamWorkspaceSelected);
  return listed.includes(area.defaultView) ? area.defaultView : (listed[0] ?? area.defaultView);
}
/** Areas the desktop menu keeps behind More. */
export const MORE_MENU_AREAS: readonly AppArea[] = ["work", "memory", "activity"];

export interface AreaScope {
  team: boolean;
  /** False where the deployment has a team's Company brain off. */
  companyBrainAvailable?: boolean;
  /** False where the deployment has hosted pages off. */
  pagesAvailable?: boolean;
}
/** The areas that open in this workspace, in menu order. An area with no such page is left out everywhere. */
export function areasForScope({ team, companyBrainAvailable = true }: AreaScope): readonly AppAreaDefinition[] {
  return APP_AREAS.filter((area) => areaViewsForScope(area, team).length > 0 && !(area.id === "memory" && team && !companyBrainAvailable));
}
/** A team has one memory page, the Company brain. */
export function areaLabel(area: Pick<AppAreaDefinition, "id" | "label">, team: boolean): string {
  return area.id === "memory" && team ? "Company brain" : area.label;
}
/** An area's pages besides the one that the menu opens. A person's own chats are what Agents opens, so only a team has Group chats. */
export function areaSubpages(area: AppAreaDefinition, { team, pagesAvailable = true }: AreaScope): { view: AppNavView; label: string }[] {
  const entry = areaEntryView(area, team);
  return areaViewsForScope(area, team)
    .filter((view) => view !== entry && (view !== "pages" || pagesAvailable) && (view !== "threads" || team))
    .map((view) => ({ view, label: view === "threads" ? "Group chats" : navigationLabel(view) }));
}

/** Alt+1..7 jump targets. The keys stay the same when a page moves in the menu. */
const SHORTCUT_VIEWS: readonly AppNavView[] = ["custom-agents", "threads", "work", "library", "integrations", "automations", "settings"];
export function areaShortcutTarget(digit: number): AppNavView | null {
  return SHORTCUT_VIEWS[digit - 1] ?? null;
}
export function areaForView(view: AppNavView) {
  const normalized = view === "dashboard" ? "home" : view;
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
  return `${pathname}/` === KNOWLEDGE_WIKI_PATH || pathname === KNOWLEDGE_WIKI_PATH;
}

export function isKnowledgeBrainPath(pathname: string): boolean {
  return `${pathname}/` === KNOWLEDGE_BRAIN_PATH || pathname === KNOWLEDGE_BRAIN_PATH;
}

export function pathForMemoryView(view: string): string {
  if (view === "brain") return KNOWLEDGE_BRAIN_PATH;
  return view === "wiki" ? KNOWLEDGE_WIKI_PATH : pathForView("memory");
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
  if (isKnowledgeWikiPath(pathname) || isKnowledgeBrainPath(pathname)) return "memory";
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
  return ["/", "/app", "/app/"].includes(pathname) ? "custom-agents" : null;
}

/** Destination labels distinguish a surface from its containing area. */
export function navigationLabel(view: AppNavView): string {
  const labels: Partial<Record<AppNavView, string>> = {
    settings: "General",
    team: "Members",
    collaboration: "Group chats",
    "chief-of-staff": "Chief of staff",
  };
  return labels[view] ?? APP_SURFACE_ITEMS.find((item) => item.id === view)?.label ?? view;
}

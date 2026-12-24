import { type AppNavView, isKnowledgeBrainPath, isKnowledgeWikiPath, readNavigationView } from "./app-navigation";
import type { WorkViewMode } from "./components/WorkView";
import { readRoomLink } from "./room-links";
import { readPromptParam } from "./ui-helpers";

export type MainView = AppNavView;
export const DEFAULT_VIEW: MainView = "custom-agents";

/** A bare /, /app or /app/ lands on the default employee's conversation, not the roster. A link that names a view is not bare. */
export function isBareLanding(): boolean {
  if (typeof window === "undefined" || !["/", "/app", "/app/"].includes(window.location.pathname)) return false;
  const params = new URLSearchParams(window.location.search);
  return !params.has("view") && !params.has("tab") && viewFromUrl() === "custom-agents";
}

// Room/run links retain precedence over a view selector, including legacy /app links.
export function viewFromUrl(): AppNavView | null {
  if (typeof window === "undefined") return null;
  const search = window.location.search;
  const params = new URLSearchParams(search);
  const link = readRoomLink(search);
  // A link that names only a workspace keeps the view in its path.
  const toRoom = link === "invalid" || Boolean(link?.roomId);
  if (toRoom || params.has("run") || readPromptParam(search).prompt !== null)
    return "threads";
  const view = readNavigationView(window.location.pathname, search);
  // Marketplace is part of Apps now. Its links keep their query, which picks the part to open.
  return view === "marketplace" ? "integrations" : view;
}

// WorkView writes ?view=/?task= itself; app state only seeds from them and follows back/forward.
const WORK_VIEW_MODES: readonly WorkViewMode[] = ["list", "board", "timeline", "organization"];
export function workViewFromUrl(): WorkViewMode {
  if (typeof window === "undefined") return "list";
  const view = new URLSearchParams(window.location.search).get("view");
  return WORK_VIEW_MODES.find((mode) => mode === view) ?? "list";
}

export function memoryViewFromUrl(): "facts" | "sources" | "sessions" | "wiki" | "brain" {
  if (typeof window !== "undefined" && isKnowledgeBrainPath(window.location.pathname)) return "brain";
  if (typeof window !== "undefined" && isKnowledgeWikiPath(window.location.pathname)) return "wiki";
  return "facts";
}

export function splitNavTarget(target: string): [string, string] {
  const [pathname = "/", query = ""] = target.split("?", 2);
  return [pathname, query];
}

export function mergedNavTarget(target: string, preservedSearch = "", preservedHash = ""): string {
  const [pathname, targetQuery] = splitNavTarget(target);
  const params = new URLSearchParams(targetQuery);
  for (const [key, value] of new URLSearchParams(preservedSearch).entries()) {
    if (!params.has(key)) params.append(key, value);
  }
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ""}${preservedHash}`;
}

export const ANALYTICS_RUN_PARAM = "inspectRun";

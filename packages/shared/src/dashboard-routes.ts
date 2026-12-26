/**
 * Dashboard shell route contract shared by the Worker host, SPA, and desktop shell.
 * Canonical dashboard URLs are only the six rail destinations; legacy flat paths are aliases.
 */
export const CANONICAL_DASHBOARD_VIEWS = ["home", "threads", "work", "custom-agents", "memory", "settings"] as const;
export type CanonicalDashboardView = (typeof CANONICAL_DASHBOARD_VIEWS)[number];

/** Memory pages that have an address of their own. */
export const KNOWLEDGE_WIKI_PATH = "/knowledge/wiki/";
export const KNOWLEDGE_BRAIN_PATH = "/knowledge/brain/";

/** Legacy view ids preserved as tabs inside a canonical destination. */
export const LEGACY_DASHBOARD_ROUTE_TARGETS = {
  operations: "/home/?tab=operations",
  approvals: "/home/?tab=approvals",
  collaboration: "/threads/?tab=collaboration",
  tasks: "/work/?tab=tasks",
  diff: "/work/?tab=diff",
  swarm: "/work/?tab=swarm",
  automations: "/work/?tab=automations",
  outputs: "/work/?tab=outputs",
  team: "/custom-agents/?tab=team",
  "employee-tools": "/custom-agents/?tab=employee-tools",
  jobs: "/custom-agents/?tab=jobs",
  skills: "/memory/?tab=skills",
  spaces: "/memory/?tab=spaces",
  files: "/memory/?tab=files",
  library: "/memory/?tab=library",
  notes: "/memory/?tab=notes",
  pages: "/memory/?tab=pages",
  projects: "/memory/?tab=projects",
  activity: "/settings/?tab=activity",
  analytics: "/settings/?tab=analytics",
  providers: "/settings/?tab=providers",
  agents: "/settings/?tab=agents",
  inbox: "/settings/?tab=inbox",
  integrations: "/settings/?tab=integrations",
  marketplace: "/settings/?tab=marketplace",
  remote: "/settings/?tab=remote",
  dashboard: "/home/",
  "chief-of-staff": "/home/?tab=chief-of-staff",
  "run-registry": "/settings/?tab=analytics",
  orchestrator: "/settings/?tab=activity",
  mailbox: "/settings/?tab=inbox",
} as const;
export type LegacyDashboardRoute = keyof typeof LEGACY_DASHBOARD_ROUTE_TARGETS;

export function isCanonicalDashboardView(value: string): value is CanonicalDashboardView {
  return (CANONICAL_DASHBOARD_VIEWS as readonly string[]).includes(value);
}

export function legacyDashboardTarget(view: string): string | null {
  return Object.prototype.hasOwnProperty.call(LEGACY_DASHBOARD_ROUTE_TARGETS, view)
    ? LEGACY_DASHBOARD_ROUTE_TARGETS[view as LegacyDashboardRoute]
    : null;
}

/** First path segment for a flat dashboard path, without a trailing slash. */
export function dashboardPathSegment(pathname: string): string | null {
  const match = pathname.match(/^\/([^/?]+)\/?$/);
  return match?.[1] ?? null;
}

/** Canonical target for a legacy flat dashboard path, or null when the path is not a legacy alias. */
export function legacyDashboardTargetForPath(pathname: string): string | null {
  const segment = dashboardPathSegment(pathname);
  return segment ? legacyDashboardTarget(segment) : null;
}

/** Merge the alias target query with the original query. Alias-owned keys win; other deep-link keys survive. */
/** Inspector-tab values are deep-link state below the surface-selector layer;
 * they share the `tab` key with surface ids but are value-disjoint. */
const INSPECTOR_TAB_VALUES = new Set(["steps", "approval", "output"]);

export function mergeDashboardRedirectTarget(target: string, originalSearch: string): string {
  const [pathname, targetQuery = ""] = target.split("?", 2);
  const merged = new URLSearchParams(targetQuery);
  const original = new URLSearchParams(originalSearch);
  const originalTab = original.get("tab");
  const integrationsSurface = merged.get("tab") === "integrations";
  for (const [key, value] of original.entries()) {
    if (key === "tab" && integrationsSurface && value !== "integrations") {
      // Legacy integrations deep links used tab as the integration selector.
      // It is only a fallback: an explicit integration param in the original
      // URL always wins, regardless of parameter order.
      if (!merged.has("integration") && !original.has("integration")) merged.set("integration", value);
      continue;
    }
    if (key === "tab" && merged.has("tab") && INSPECTOR_TAB_VALUES.has(value)) {
      // The alias-owned surface selector (e.g. tab=tasks) is redundant with the
      // container's default surface, while the original inspector tab
      // (tab=steps / tab=approval) is the deep link's actual payload. Since the
      // surface ids and inspector values are disjoint, the inspector wins.
      merged.set("tab", value);
      continue;
    }
    if (!merged.has(key)) merged.append(key, value);
  }
  const query = merged.toString();
  return `${pathname}${query ? `?${query}` : ""}`;
}

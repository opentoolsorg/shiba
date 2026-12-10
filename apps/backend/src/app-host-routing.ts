/** Lazy app-host path sets — built on first dashboard or marketing routing decision. */

let marketingSections: Set<string> | undefined;
let dashboardViews: Set<string> | undefined;

const MARKETING_SECTION_IDS = [
  "docs",
  "blog",
  "why-shiba",
  "privacy",
  "terms",
  "waitlist",
  "welcome",
] as const;

const DASHBOARD_VIEW_IDS = [
  "slack-canvas",
  "quick-panel",
  "signin",
  "login",
  "",
  "home",
  "work",
  "threads",
  "memory",
  "custom-agents",
  "settings",
] as const;

function marketingSectionsSet(): Set<string> {
  marketingSections ??= new Set(MARKETING_SECTION_IDS);
  return marketingSections;
}

function dashboardViewsSet(): Set<string> {
  dashboardViews ??= new Set(DASHBOARD_VIEW_IDS);
  return dashboardViews;
}

export function isMarketingSection(section: string): boolean {
  return marketingSectionsSet().has(section);
}

export function isDashboardViewPath(section: string, pathname: string): boolean {
  return dashboardViewsSet().has(section) && /^\/[^/]*\/?$/.test(pathname);
}

/** Canonical flat dashboard paths the app host shell serves. Legacy ids redirect before this check. */
export function getDashboardViews(): ReadonlySet<string> {
  return dashboardViewsSet();
}

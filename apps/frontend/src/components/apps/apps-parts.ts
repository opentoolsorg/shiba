import { pathForView, readNavigationView } from "../../app-navigation";

/** The pages behind Advanced on Apps. Each one has its own address: `integration=<part>`. */
const APPS_PARTS = ["connectors", "channels", "mcp", "apis", "logins", "skill-library", "marketplace", "plugins", "reads", "templates", "skills", "memory"] as const;
export type AppsPart = (typeof APPS_PARTS)[number];

/** Older names for a part, from links that people and docs still hold. */
const PART_ALIASES: ReadonlyMap<string, AppsPart> = new Map([["mcps", "mcp"], ["custom-apis", "apis"]]);
/** `?marketplace=` belonged to the old Marketplace page, where Skills was the bundle library. */
const MARKETPLACE_ALIASES: ReadonlyMap<string, AppsPart> = new Map([...PART_ALIASES, ["agents", "templates"], ["skills", "skill-library"]]);

function partNamed(value: string | null, aliases: ReadonlyMap<string, AppsPart>): AppsPart | null {
  if (!value) return null;
  return aliases.get(value) ?? APPS_PARTS.find((part) => part === value) ?? null;
}

/** The part that an address opens, or null for the list of apps. */
export function readAppsPart(pathname: string, search: string): AppsPart | null {
  const view = readNavigationView(pathname, search);
  // While another page is on screen its own query must not pick a part here.
  if (view !== "integrations" && view !== "marketplace") return null;
  const params = new URLSearchParams(search);
  // In these two the page names itself, and "marketplace" is also the name of a part.
  const legacy = [params.get("view"), params.get("tab")].filter((value) => value !== "marketplace");
  // Slack and Discord send the person back here after they approve the install.
  if (params.has("slackInstall") || params.has("discordInstall")) return "channels";
  return partNamed(params.get("integration"), PART_ALIASES)
    ?? partNamed(params.get("marketplace"), MARKETPLACE_ALIASES)
    ?? legacy.map((value) => partNamed(value, PART_ALIASES)).find((part) => part !== null)
    ?? null;
}

export function currentAppsPart(): AppsPart | null {
  return typeof window === "undefined" ? null : readAppsPart(window.location.pathname, window.location.search);
}

export function appsPartPath(part: AppsPart | null): string {
  const base = pathForView("integrations");
  return part ? `${base}&integration=${part}` : base;
}

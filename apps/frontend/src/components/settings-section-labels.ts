export type SettingsSectionId =
  | "providers"
  | "account"
  | "api-keys"
  | "webhooks"
  | "appearance"
  | "connected-apps"
  | "repositories"
  | "automations"
  | "mailbox"
  | "models"
  | "sandbox"
  | "environments"
  | "deployment"
  | "notifications"
  | "slack"
  | "slack-import"
  | "workspace-facts";

/** Single source for section labels — the modal nav groups render from this. */
export const SETTINGS_SECTION_LABELS: Record<SettingsSectionId, { label: string; blurb: string }> =
  {
    providers: { label: "Providers", blurb: "Your AI accounts & default provider" },
    account: { label: "Account", blurb: "Identity, auth lane & sign out" },
    "api-keys": { label: "API keys", blurb: "Org-scoped /api/v1 bearer keys" },
    webhooks: { label: "Webhooks", blurb: "Signed outbound event deliveries" },
    appearance: { label: "Appearance", blurb: "Theme" },
    "connected-apps": { label: "Connected apps", blurb: "External MCP clients authorized for /mcp" },
    repositories: { label: "Repositories", blurb: "Saved GitHub targets" },
    automations: { label: "Automations", blurb: "Kill switch & TypeSafe key" },
    mailbox: { label: "Mailbox", blurb: "Agent mailbox & email sending" },
    models: { label: "Models", blurb: "Per-role agent routing" },
    sandbox: { label: "Sandbox", blurb: "Org sandbox provider & capabilities" },
    environments: {
      label: "Environments",
      blurb: "Deployment configuration the Worker proves",
    },
    deployment: { label: "Deployment", blurb: "Serving host, experimental flags & kill switches" },
    notifications: { label: "Notifications", blurb: "Mentions and Needs you inbox" },
    slack: { label: "Slack and Teams", blurb: "Slack app setup and deployment requirements" },
    "slack-import": { label: "Slack and Teams", blurb: "Synchronize Slack/Teams channels or copy Slack history into a room" },
    "workspace-facts": { label: "Workspace facts", blurb: "Shared Slack notes (deployment admin)" },
  };

export type SettingsPageSectionId = SettingsSectionId | "ai" | "workspace" | "members" | "connections" | "billing" | "usage" | "integrations" | "team" | "remote" | "groups" | "sharing" | "archived" | "admin";

const SETTINGS_PAGE_SECTION_IDS: readonly SettingsPageSectionId[] = [
  "workspace",
  "members",
  "ai",
  "connections",
  "billing",
  "usage",
  "integrations",
  "providers",
  "account",
  "api-keys",
  "webhooks",
  "appearance",
  "connected-apps",
  "team",
  "remote",
  "groups",
  "sharing",
  "archived",
  "admin",
  "workspace-facts",
  "models",
  "sandbox",
  "repositories",
  "environments",
  "slack",
  "slack-import",
  "automations",
  "mailbox",
  "notifications",
  "deployment",
];

/** Old ids keep resolving: experimental flags live in Deployment, and General took the place of the Overview page. */
export const canonicalSection = (id: string): string => (id === "experimental" ? "deployment" : id === "overview" ? "workspace" : id);

export function isSettingsPageSectionId(id: string): id is SettingsPageSectionId {
  return (SETTINGS_PAGE_SECTION_IDS as readonly string[]).includes(id);
}

/** Returns `id` when it names a known settings section, otherwise "account". */
export function normalizeSettingsSection(id: string | null | undefined): string {
  const section = id ? canonicalSection(id) : id;
  return section && isSettingsPageSectionId(section) ? section : "account";
}

/** The section that an address opens. A bare /settings/ opens General. */
export function settingsSectionFromSearch(search: string): string {
  const params = new URLSearchParams(search);
  // Slack sends a member back here after they link their own account.
  if (!params.has("section") && params.has("slackSyncMember")) return "slack-import";
  // The AI key and the billing card left the Team page. Stripe and older links still name its General tab.
  if (params.get("section") === "team" && params.get("teamTab") === "settings") return "ai";
  return normalizeSettingsSection(params.get("section") || "workspace");
}

/** Pages that read their own scope (personal or the selected team) and never need the personal-workspace notice. */
export const SCOPED_PAGE_SECTIONS: readonly string[] = ["workspace", "members", "ai", "connections", "billing", "usage", "integrations"];

/** The rest of what works while a team is selected: team records, team chat channels, and what belongs to the person. */
const TEAM_SECTIONS: readonly string[] = [...SCOPED_PAGE_SECTIONS, "team", "slack", "slack-import", "groups", "sharing", "archived", "account", "notifications", "appearance"];

/** Sections that open inside a selected team workspace. Any other one belongs to the person or to the deployment. */
export const isTeamScopeSection = (section: string): boolean => TEAM_SECTIONS.includes(section);

export interface SettingsLink {
  id: SettingsPageSectionId | "analytics";
  label: string;
  /** Words that search also finds, such as an older name of the page. */
  words: string;
  /** Pages without a link of their own that mark this one. */
  sections?: readonly SettingsPageSectionId[];
  /** Opens this app view instead of a section. */
  view?: "remote" | "analytics";
  /** Left out where the page does not work in that scope. */
  only?: "team" | "personal";
}

/** The seven links that everyone sees, in order. */
export const SETTINGS_LINKS: readonly SettingsLink[] = [
  { id: "workspace", label: "General", words: "workspace name instructions response style brand logo memory company brain overview" },
  { id: "team", label: "Members", words: "team people invite invitations roles workspace", sections: ["members"] },
  { id: "ai", label: "AI and spending", words: "providers model api key claude openai credits billing plan usage cost limit", sections: ["providers", "billing", "usage"] },
  { id: "slack", label: "Slack and Teams", words: "microsoft channel sync import history", sections: ["slack-import"] },
  { id: "account", label: "Account", words: "profile password email sessions sign out" },
  { id: "notifications", label: "Notifications", words: "alerts push mentions check-ins weekly digest" },
  { id: "appearance", label: "Appearance", words: "theme dark light" },
];

/** Behind the Advanced switch: pages for developers and for the person who runs the deployment. */
export const SETTINGS_ADVANCED_GROUPS: readonly { heading: string; links: readonly SettingsLink[] }[] = [
  {
    heading: "Work",
    links: [
      { id: "repositories", label: "Repositories", words: "github code", only: "personal" },
      { id: "models", label: "Models", words: "routing roles agent", only: "personal" },
      { id: "sandbox", label: "Sandbox", words: "computer provider", only: "personal" },
      { id: "remote", label: "Remote access", words: "computers daemon pair local", view: "remote" },
      { id: "automations", label: "Automations", words: "kill switch triggers", only: "personal" },
      { id: "mailbox", label: "Mailbox", words: "email", only: "personal" },
      { id: "analytics", label: "Analytics", words: "usage runs report", view: "analytics", only: "personal" },
    ],
  },
  {
    heading: "Connections and access",
    links: [
      { id: "connections", label: "Connections", words: "app accounts" },
      { id: "integrations", label: "App service", words: "integrations connector composio github" },
      { id: "connected-apps", label: "Connected apps", words: "mcp clients oauth", only: "personal" },
      { id: "api-keys", label: "API keys", words: "token bearer", only: "personal" },
      { id: "webhooks", label: "Webhooks", words: "events delivery", only: "personal" },
      { id: "groups", label: "Groups", words: "grants authorization", only: "team" },
      { id: "sharing", label: "Sharing", words: "public links guests", only: "team" },
    ],
  },
  {
    heading: "Records and deployment",
    links: [
      { id: "archived", label: "Archived", words: "restore skills tasks employees", only: "team" },
      { id: "workspace-facts", label: "Workspace facts", words: "slack notes", only: "personal" },
      { id: "environments", label: "Environments", words: "status checks configuration", only: "personal" },
      { id: "deployment", label: "Deployment", words: "host experimental kill switches flags", only: "personal" },
      { id: "admin", label: "Admin", words: "operator console tables", only: "personal" },
    ],
  },
];

const inScope = (team: boolean) => (link: SettingsLink): boolean => link.only === undefined || link.only === (team ? "team" : "personal");

/** The advanced groups that have a page in this scope. */
export function advancedGroupsForScope(team: boolean): { heading: string; links: SettingsLink[] }[] {
  return SETTINGS_ADVANCED_GROUPS
    .map((group) => ({ heading: group.heading, links: group.links.filter(inScope(team)) }))
    .filter((group) => group.links.length > 0);
}

/** Every link of a scope, main ones first, for search. */
export const settingsLinksForScope = (team: boolean): SettingsLink[] =>
  [...SETTINGS_LINKS, ...advancedGroupsForScope(team).flatMap((group) => group.links)];

/** The link to mark while a section or a hosted view is open. */
export function settingsLinkFor(section: string): SettingsLink | undefined {
  const id = canonicalSection(section);
  return [...SETTINGS_LINKS, ...SETTINGS_ADVANCED_GROUPS.flatMap((group) => group.links)]
    .find((link) => link.id === id || link.sections?.some((hosted) => hosted === id));
}

export function settingsLinkMatches(link: SettingsLink, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return `${link.label} ${link.words} ${link.id}`.toLowerCase().includes(needle);
}

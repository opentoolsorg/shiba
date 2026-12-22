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
    slack: { label: "Slack", blurb: "Slack app setup and deployment requirements" },
    "slack-import": { label: "Chat sync & import", blurb: "Synchronize Slack/Teams channels or copy Slack history into a room" },
    "workspace-facts": { label: "Workspace facts", blurb: "Shared Slack notes (deployment admin)" },
  };

export type SettingsPageSectionId = SettingsSectionId | "overview" | "workspace" | "members" | "connections" | "billing" | "usage" | "integrations" | "team" | "remote" | "groups" | "sharing" | "archived" | "admin";

const SETTINGS_PAGE_SECTION_IDS: readonly SettingsPageSectionId[] = [
  "overview",
  "workspace",
  "members",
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

/** Experimental flags now live in Deployment; the retired id keeps resolving for old deep links. */
export const canonicalSection = (id: string): string => (id === "experimental" ? "deployment" : id);

export function isSettingsPageSectionId(id: string): id is SettingsPageSectionId {
  return (SETTINGS_PAGE_SECTION_IDS as readonly string[]).includes(id);
}

/** Returns `id` when it names a known settings section, otherwise "account". */
export function normalizeSettingsSection(id: string | null | undefined): string {
  const section = id ? canonicalSection(id) : id;
  return section && isSettingsPageSectionId(section) ? section : "account";
}

/** Pages that read their own scope (personal or the selected team) and never need the personal-workspace notice. */
export const SCOPED_PAGE_SECTIONS: readonly string[] = ["workspace", "members", "connections", "billing", "usage", "integrations"];

/** Sections that apply inside a selected team workspace; any other section lands on Team there. */
export const isTeamScopeSection = (section: string): boolean => section === "team" || SCOPED_PAGE_SECTIONS.includes(section);

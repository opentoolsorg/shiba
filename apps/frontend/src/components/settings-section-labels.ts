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

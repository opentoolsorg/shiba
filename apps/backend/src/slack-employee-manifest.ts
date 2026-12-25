/**
 * The Slack app manifest for one AI employee.
 *
 * Slack creates the app from it, so an admin types no scope, event or address
 * by hand. The app belongs to the company that creates it. Its name and
 * picture are theirs, and "Shiba" appears nowhere in it.
 */
import type { CustomAgentRecord } from "@shiba/shared";
import type { Env } from "./env.js";

export const SLACK_EMPLOYEE_EVENTS_PATH = /^\/api\/slack\/employees\/(sla_[a-f0-9]{32})\/events$/;
/** Clicks on the buttons of an approval card. */
export const SLACK_EMPLOYEE_INTERACT_PATH = /^\/api\/slack\/employees\/(sla_[a-f0-9]{32})\/interact$/;

/** What the employee needs to read a request, check who may read the answer, and reply. */
export const SLACK_EMPLOYEE_SCOPES = [
  "app_mentions:read",
  "channels:history",
  "channels:read",
  "chat:write",
  "groups:history",
  "groups:read",
  "im:history",
  "im:read",
  "users:read",
  // Shows which person in the dashboard clicked Approve.
  "users:read.email",
] as const;

const clip = (text: string, max: number) => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
};

/** The public address that Slack can reach. */
export function slackEmployeeOrigin(env: Pick<Env, "WORKER_HOSTNAME">, requestUrl: string): string {
  const host = env.WORKER_HOSTNAME?.trim();
  if (!host) return new URL(requestUrl).origin;
  return new URL(host.includes("://") ? host : `https://${host}`).origin;
}

export const slackEmployeeInteractUrl = (origin: string, connectionId: string) => `${origin}/api/slack/employees/${connectionId}/interact`;

export function slackEmployeeManifest(
  employee: Pick<CustomAgentRecord, "slug" | "config">,
  connectionId: string,
  origin: string,
) {
  const name = employee.config.name.trim() || employee.slug;
  return {
    display_information: {
      name: clip(name, 35),
      description: clip(employee.config.title?.trim() || `${name}, AI employee`, 140),
    },
    features: {
      app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      bot_user: { display_name: clip(name, 80), always_online: true },
    },
    oauth_config: { scopes: { bot: [...SLACK_EMPLOYEE_SCOPES] } },
    settings: {
      event_subscriptions: {
        request_url: `${origin}/api/slack/employees/${connectionId}/events`,
        bot_events: [
          "app_mention", "app_uninstalled", "message.channels", "message.groups", "message.im", "tokens_revoked",
        ],
      },
      interactivity: { is_enabled: true, request_url: slackEmployeeInteractUrl(origin, connectionId) },
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false,
    },
  };
}

export function slackEmployeeCreateUrl(manifest: ReturnType<typeof slackEmployeeManifest>): string {
  return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(manifest))}`;
}

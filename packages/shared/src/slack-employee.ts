import { z } from "zod";

/** Wire contracts for an AI employee in Slack. */

export const SLACK_EMPLOYEE_REPLY_MODES = ["mentions", "all"] as const;
export type SlackEmployeeReplyMode = (typeof SLACK_EMPLOYEE_REPLY_MODES)[number];

/** An `app` is the employee's own Slack app. A `channel` is answered by the shared Shiba app. */
export type SlackEmployeeConnectionKind = "app" | "channel";

export interface SlackEmployeeConnection {
  id: string;
  kind: SlackEmployeeConnectionKind;
  state: "pending" | "active";
  teamId: string | null;
  teamName: string | null;
  channelId: string | null;
  channelName: string | null;
  iconUrl: string | null;
  replyMode: SlackEmployeeReplyMode;
  /** The person whose connected apps the employee may use from Slack. */
  toolActorId: string | null;
  createdAt: number;
  lastMessageAt: number | null;
  lastProblem: string | null;
  /** Where Slack sends button clicks. Only an own app has it. */
  interactUrl?: string;
}

export interface SlackEmployeeState {
  connections: SlackEmployeeConnection[];
  /** Whether the shared Shiba app can answer a channel for this employee. */
  sharedApp: { available: boolean; reason: string | null };
  /** Whether Slack tokens can be stored. */
  storage: { available: boolean };
}

export interface SlackEmployeeAppSetup {
  connection: SlackEmployeeConnection;
  /** The app description to paste into Slack, as JSON. */
  manifest: string;
  /** Opens Slack's page for a new app with the manifest already filled in. */
  createUrl: string;
  /** Where Slack sends messages. An app that already exists needs it as its Request URL. */
  eventsUrl: string;
  /** Where Slack sends button clicks. An app that already exists needs it under Interactivity. */
  interactUrl: string;
}

export const slackEmployeeAppConnectSchema = z.object({
  botToken: z.string().trim().regex(/^xoxb-[A-Za-z0-9-]{8,250}$/),
  signingSecret: z.string().trim().regex(/^[a-fA-F0-9]{32}$/),
}).strict();
export type SlackEmployeeAppConnect = z.infer<typeof slackEmployeeAppConnectSchema>;

/** A public picture. Slack downloads it, so it must be an HTTPS address. */
const iconUrlSchema = z.url({ protocol: /^https$/ }).max(500);

export const slackEmployeeChannelSchema = z.object({
  channelId: z.string().trim().regex(/^[CG][A-Z0-9]{6,20}$/),
  replyMode: z.enum(SLACK_EMPLOYEE_REPLY_MODES).default("mentions"),
  iconUrl: iconUrlSchema.nullable().optional(),
}).strict();

export const slackEmployeeUpdateSchema = z.object({
  replyMode: z.enum(SLACK_EMPLOYEE_REPLY_MODES).optional(),
  /** `true` lets the employee use the connected apps of the person who asks. */
  useMyApps: z.boolean().optional(),
  iconUrl: iconUrlSchema.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, { message: "Nothing to change." });
export type SlackEmployeeUpdate = z.infer<typeof slackEmployeeUpdateSchema>;

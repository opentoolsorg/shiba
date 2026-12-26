/**
 * Slack events for AI employees.
 *
 * An employee with its own Slack app receives signed events at its own
 * address, checked with that app's own secret. A channel that the shared app
 * answers as an employee arrives through the shared events route. Both end in
 * the employee's own Durable Object, which answers after Slack has its ack.
 *
 * Whoever owns an app also owns its signing secret, so a valid signature
 * proves only that app. Nothing here reads another app's threads or keys.
 */
import { parseChatCommand } from "@shiba/shared";
import { createSlackAdapter, slackMentions } from "./channels/slack/index.js";
import { isChatEmployeeRosterCommand, resolveChatEmployeeOrgId, stripChatEmployeeToken } from "./chat-employee.js";
import { chatCommandsEnabled, isChatThreadMuted } from "./chat-commands.js";
import { getCustomAgentById } from "./custom-agents-store.js";
import { employeeRuntimeStub } from "./employee-runtime-do.js";
import type { Env } from "./env.js";
import { log } from "./obs/log.js";
import { redactSecrets } from "./security.js";
import { applyThreadControls, isSlackPersonSubtype, slackFileNote } from "./slack-context.js";
import {
  claimSlackThread,
  getSlackChannelConnection,
  getSlackConnection,
  noteSlackMessage,
  releaseSlackThread,
  revokeSlackConnection,
  slackAppSecret,
  type SlackEmployeeConnectionRow,
  slackThreadConnectionId,
  type SlackThreadRef,
} from "./slack-employee-store.js";
import { SLACK_EMPLOYEE_EVENTS_PATH } from "./slack-employee-manifest.js";
import type { SlackEmployeeMessage } from "./slack-employee-reply.js";
import type { SlackEventCallbackBody } from "./slack-events.js";
import { buildSlackThreadName, slackWorkspaceTarget } from "./slack-thread.js";
import { verifySlackBotInstallation, verifySlackRequest } from "./slack.js";

const MAX_BODY_BYTES = 262_144;
const SLACK_ID = /^[A-Z0-9]{2,32}$/;
/** Slack writes an event ID as `Ev` and then letters and numbers. */
const SLACK_EVENT_ID = /^[A-Za-z0-9]{2,64}$/;
const SLACK_TS = /^\d{1,12}\.\d{1,12}$/;

interface PersonMessage {
  userId: string;
  text: string;
  ts: string;
  threadTs: string | null;
  channelId: string;
  /** Slack sends `app_mention` for a mention, and a plain message event too. */
  mentionEvent: boolean;
  direct: boolean;
}

/** Only a person's own words can address an employee: no bots, edits, joins or deletions. */
function personMessage(event: unknown): PersonMessage | null {
  if (typeof event !== "object" || event === null) return null;
  const raw = event as Record<string, unknown>;
  if (raw.type !== "app_mention" && raw.type !== "message") return null;
  if (typeof raw.bot_id === "string" || !isSlackPersonSubtype(raw.subtype)) return null;
  const { user, channel, ts, thread_ts: thread } = raw;
  if (typeof user !== "string" || !SLACK_ID.test(user) || typeof channel !== "string" || !SLACK_ID.test(channel)) return null;
  if (typeof ts !== "string" || !SLACK_TS.test(ts)) return null;
  const words = typeof raw.text === "string" ? raw.text.trim() : "";
  const files = slackFileNote(raw.files).replace("available to Shiba", "available to you");
  if (!words) return null;
  return {
    userId: user,
    text: files ? `${words}\n${files}` : words,
    ts,
    threadTs: typeof thread === "string" && SLACK_TS.test(thread) ? thread : null,
    channelId: channel,
    mentionEvent: raw.type === "app_mention",
    // The channel type is only a claim in the event. The ID says what Slack really has.
    direct: channel.startsWith("D"),
  };
}

/** Decides whether this message is for this employee, and remembers the thread when it is. */
async function acceptMessage(
  env: Env,
  row: SlackEmployeeConnectionRow,
  message: PersonMessage,
  teamId: string,
  botUserId: string | null,
): Promise<boolean> {
  if (message.userId === botUserId || isAside(message.text)) return false;
  if (message.direct) return row.kind === "app" && !message.mentionEvent;
  const thread = threadOf(row.org_id, teamId, message);
  if (!message.mentionEvent) {
    // The `app_mention` copy of the same message carries it.
    if (botUserId && slackMentions(message.text).includes(botUserId)) return false;
    const engaged = message.threadTs !== null && await slackThreadConnectionId(env, thread) === row.id;
    if (!engaged && !(row.reply_mode === "all" && message.threadTs === null)) return false;
  }
  await claimSlackThread(env, thread, row.id);
  return true;
}

/** People write "aside" before words that are not for the assistant. The coding lane skips them too. */
function isAside(text: string): boolean {
  return applyThreadControls([{ user: "", text, ts: 0 }]).length === 0;
}

function threadOf(orgId: string, teamId: string, message: PersonMessage): SlackThreadRef {
  return { orgId, teamId, channelId: message.channelId, threadTs: message.threadTs ?? message.ts };
}

async function handToEmployee(
  env: Env,
  row: SlackEmployeeConnectionRow,
  eventId: string,
  message: PersonMessage,
): Promise<void> {
  const payload: SlackEmployeeMessage = {
    connectionId: row.id,
    eventId,
    userId: message.userId,
    text: message.text.slice(0, 8000),
    ts: message.ts,
    threadTs: message.threadTs,
    channelId: message.channelId,
    direct: message.direct,
    addressed: message.direct || message.mentionEvent,
  };
  await queueForEmployee(env, row, payload);
}

export async function queueForEmployee(env: Env, row: SlackEmployeeConnectionRow, payload: SlackEmployeeMessage, requireAdmission = false): Promise<void> {
  const response = await employeeRuntimeStub(env, row.org_id, row.employee_id).fetch(
    "https://internal/internal/employee-runtime/surfaces/slack",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) },
  );
  if (!response.ok) throw new Error(`Employee runtime refused a Slack message (${response.status}).`);
  if (!requireAdmission) return;
  const admission = await response.json().catch(() => null) as { accepted?: boolean; duplicate?: boolean } | null;
  if (admission?.accepted !== true && admission?.duplicate !== true) throw new Error("Employee runtime did not admit the Slack message.");
}

export async function readSlackBody(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let used = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    used += part.value.length;
    if (used > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(used);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(bytes);
}

export const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
export const ack = () => new Response("", { status: 200 });

/** Slack removed the app or its token, so the saved keys are useless and go away. */
function endsConnection(event: Record<string, unknown> | undefined, botUserId: string | null): boolean {
  if (event?.type === "app_uninstalled") return true;
  if (event?.type !== "tokens_revoked") return false;
  const bots = (event.tokens as { bot?: unknown } | undefined)?.bot;
  return Array.isArray(bots) && botUserId !== null && bots.includes(botUserId);
}

/** `null` when the request comes from this app, else the refusal to send. */
export async function refuseUnsigned(env: Env, row: SlackEmployeeConnectionRow, raw: string, headers: Headers): Promise<Response | null> {
  let secret: string;
  try {
    secret = await slackAppSecret(env, row, "secret");
  } catch (error) {
    log.error("Slack employee secret unavailable", redactSecrets(String(error)));
    return reply({ error: "This Slack app cannot be checked now." }, 503);
  }
  return await verifySlackRequest(raw, headers, secret) ? null : reply({ error: "Invalid Slack signature." }, 401);
}

/** POST /api/slack/employees/:id/events: one employee's own Slack app. */
export async function handleSlackEmployeeEvents(request: Request, env: Env): Promise<Response | null> {
  const id = SLACK_EMPLOYEE_EVENTS_PATH.exec(new URL(request.url).pathname)?.[1];
  if (!id) return null;
  if (request.method !== "POST") return reply({ error: "Method not allowed." }, 405);
  if (!env.AGENT_AUDIT) return reply({ error: "Slack storage is unavailable." }, 503);
  const raw = await readSlackBody(request);
  if (raw === null) return reply({ error: "The Slack event is empty or too large." }, 413);
  const row = await getSlackConnection(env, id);
  if (!row || row.kind !== "app") return reply({ error: "Not found." }, 404);
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch {
    return reply({ error: "The Slack event is not valid JSON." }, 400);
  }
  // Slack checks the address while the app is created. Its secret is not known
  // here yet, and returning Slack's own random word gives nothing away.
  if (body.type === "url_verification") {
    return typeof body.challenge === "string" && /^[A-Za-z0-9_.-]{1,512}$/.test(body.challenge)
      ? reply({ challenge: body.challenge })
      : reply({ error: "The Slack challenge is not valid." }, 400);
  }
  if (row.state !== "active") return ack();
  const refused = await refuseUnsigned(env, row, raw, request.headers);
  if (refused) return refused;
  if (body.type !== "event_callback" || body.api_app_id !== row.app_id || body.team_id !== row.team_id || !row.team_id) return ack();
  const event = body.event as Record<string, unknown> | undefined;
  if (endsConnection(event, row.bot_user_id)) {
    await revokeSlackConnection(env, row.id);
    return ack();
  }
  const message = personMessage(event);
  if (!message || typeof body.event_id !== "string" || !SLACK_EVENT_ID.test(body.event_id)) return ack();
  try {
    if (await acceptMessage(env, row, message, row.team_id, row.bot_user_id))
      await handToEmployee(env, row, body.event_id, message);
    return ack();
  } catch (error) {
    // Slack sends the event again after a failure, and the employee drops a copy it already has.
    log.error("Slack employee message not queued", redactSecrets(String(error)));
    return reply({ error: "The message was not queued. Slack will retry." }, 503);
  }
}

/** The bot user that the shared app acts as in this delivery. */
function sharedBotUserId(body: SlackEventCallbackBody): string | null {
  if (!Array.isArray(body.authorizations)) return null;
  for (const item of body.authorizations as unknown[]) {
    const auth = item as { is_bot?: unknown; user_id?: unknown } | null;
    if (auth?.is_bot === true && typeof auth.user_id === "string") return auth.user_id;
  }
  return null;
}

const withoutMentions = (text: string) => text.replace(/<@[A-Z0-9]+(?:\|[^>]*)?>/gi, " ").trim();

/** Commands and the list of names keep their meaning in an assigned channel. */
function isSharedCommand(env: Env, words: string): boolean {
  return (chatCommandsEnabled(env) && parseChatCommand(words) !== null) || isChatEmployeeRosterCommand(words);
}

/** Words that start a coding task. */
function startsCodingTask(words: string): boolean {
  return stripChatEmployeeToken(words).slug !== null || slackWorkspaceTarget(words) !== undefined;
}

/**
 * Whether the shared app already spoke in a thread that no employee owns. That
 * thread belongs to a coding task, also when it is older than this setup.
 */
async function isCodingThread(env: Env, message: PersonMessage): Promise<boolean> {
  const token = env.SLACK_BOT_TOKEN?.trim();
  if (!token || message.threadTs === null) return false;
  const [bot, history] = await Promise.all([
    verifySlackBotInstallation(token),
    createSlackAdapter({ token }).history(message.channelId, message.threadTs, 100),
  ]);
  return history.some(({ authorId }) => authorId === bot.userId || authorId === bot.botId);
}

/**
 * Called after the shared app's signature check. Returns true when an assigned
 * employee took the message, so the coding lane must not answer it as well.
 */
export async function routeSlackChannelEmployee(body: SlackEventCallbackBody, env: Env): Promise<boolean> {
  const message = personMessage(body.event);
  if (!message || message.direct || !env.AGENT_AUDIT || typeof body.team_id !== "string") return false;
  const teamId = body.team_id;
  let row: SlackEmployeeConnectionRow | null;
  try {
    row = await getSlackChannelConnection(env, teamId, message.channelId);
    // The shared app belongs to the workspace that runs it, and to no other.
    if (!row || row.org_id !== resolveChatEmployeeOrgId(env)) return false;
    // An archived employee does not answer, so the shared app keeps its channel.
    if (!(await getCustomAgentById(env, row.org_id, row.employee_id))) return false;
    const words = withoutMentions(message.text);
    if (isSharedCommand(env, words)) return false;
    const thread = threadOf(row.org_id, teamId, message);
    if (startsCodingTask(words)) {
      if (message.mentionEvent) await releaseSlackThread(env, thread);
      return false;
    }
    if (message.threadTs !== null) {
      if (!message.mentionEvent && await isChatThreadMuted(env, buildSlackThreadName(teamId, message.channelId, message.threadTs))) return false;
      if (message.mentionEvent && await slackThreadConnectionId(env, thread) === null && await isCodingThread(env, message)) return false;
    }
    if (!(await acceptMessage(env, row, message, teamId, sharedBotUserId(body)))) return false;
  } catch (error) {
    log.error("Slack channel employee unavailable", redactSecrets(String(error)));
    return false;
  }
  try {
    await handToEmployee(env, row, body.event_id, message);
  } catch (error) {
    // The message is this employee's. The coding lane must not answer it instead.
    log.error("Slack channel employee message not queued", redactSecrets(String(error)));
    await noteSlackMessage(env, row.id, "The last message did not reach the employee. Send it again.").catch(() => undefined);
  }
  return true;
}

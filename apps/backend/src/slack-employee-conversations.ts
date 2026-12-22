/**
 * What the dashboard may show of an employee's Slack conversations.
 *
 * Only a public channel is shown. Slack is asked again before a read when its
 * last answer is some minutes old, so a channel that turned private
 * disappears. Direct messages never come here. A channel that nobody checked,
 * or that Slack does not answer about, counts as private.
 */
import { createSlackAdapter } from "./channels/slack/index.js";
import type { EmployeeSurfaceConversations, EmployeeSurfaceMessage, EmployeeSurfaceTranscript } from "@shiba/shared";
import { employeeRuntimeStub } from "./employee-runtime-do.js";
import type { SurfaceConversationRecord, surfaceReadSchema } from "./employee-surface-read.js";
import type { Env } from "./env.js";
import { log } from "./obs/log.js";
import { redactSecrets } from "./security.js";
import { connectionToken, SLACK_ONLY_MENTION, SLACK_THREAD_CONTEXT } from "./slack-employee-reply.js";
import {
  listPublicSlackChannels, listSlackConnections, noteSlackChannel, type SlackEmployeeConnectionRow,
} from "./slack-employee-store.js";
import type { z } from "zod";

const SHOWN = 30;
const OPENING_CHARS = 200;
const RUNTIME_TIMEOUT_MS = 8_000;
/** Slack's answer about a channel is good for this long. The page reads again more often than that. */
const CHANNEL_CHECK_MS = 5 * 60_000;
const SLACK_TIMEOUT_MS = 5_000;
/** A direct message has a `D` channel or no thread time, so its ID never matches. */
const CONVERSATION_ID = /^slack:(sl[ac]_[a-f0-9]{32}):([A-CE-Z][A-Z0-9]{1,31}):\d{1,12}\.\d{1,12}$/;

async function readRuntime(
  env: Env, orgId: string, employeeId: string, input: z.input<typeof surfaceReadSchema>,
): Promise<SurfaceConversationRecord[]> {
  const response = await employeeRuntimeStub(env, orgId, employeeId).fetch(
    "https://internal/internal/employee-runtime/surfaces/slack/conversations",
    {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
      signal: AbortSignal.timeout(RUNTIME_TIMEOUT_MS),
    },
  );
  if (!response.ok) throw new Error(`Employee runtime refused a conversation read (${response.status}).`);
  return (await response.json<{ conversations: SurfaceConversationRecord[] }>()).conversations;
}

type PublicChannels = Awaited<ReturnType<typeof listPublicSlackChannels>>;

/** The channel's name while Slack still calls it public, or null. */
async function publicChannelName(
  env: Env, orgId: string, row: SlackEmployeeConnectionRow, channelId: string, known: PublicChannels,
): Promise<string | null> {
  const last = known.get(`${row.team_id}:${channelId}`);
  if (!last || !row.team_id) return null;
  const now = Date.now();
  if (now - last.checkedAt < CHANNEL_CHECK_MS) return last.name;
  try {
    const token = await connectionToken(env, row);
    if (!token) return null;
    const adapter = createSlackAdapter({
      token, fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(SLACK_TIMEOUT_MS) }),
    });
    const channel = await adapter.channelInfo(channelId);
    await noteSlackChannel(env, { orgId, teamId: row.team_id, channelId, ...channel }, now);
    return channel.isPublic ? `#${channel.name ?? channelId}` : null;
  } catch (error) {
    log.warn("Slack channel not checked for the dashboard", { error: redactSecrets(String(error)) });
    return null;
  }
}

/** Slack's markup as plain words. A person that Slack did not name stays unnamed, so no user ID is shown. */
export function slackPlainText(text: string): string {
  return redactSecrets(text
    .replace(/<@[A-Z0-9]+\|([^>]+)>/g, "@$1")
    .replace(/<@[A-Z0-9]+>/g, "@someone")
    .replace(/<#[A-Z0-9]+\|([^>]+)>/g, "#$1")
    .replace(/<#[A-Z0-9]+\|?>/g, "#channel")
    .replace(/<!subteam\^[A-Z0-9]+\|@?([^>]+)>/g, "@$1")
    .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, "@$1")
    .replace(/<((?:https?:\/\/|mailto:)[^>|]+)\|([^>]+)>/g, (_link, url: string, label: string) => url.endsWith(label) ? url : `${label} (${url})`)
    .replace(/<((?:https?:\/\/|mailto:)[^>|]+)>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
}

/** What the person wrote, without the earlier thread that the employee got with it. */
function spoken(content: string): { name: string | null; text: string } {
  const own = content.startsWith(SLACK_THREAD_CONTEXT) ? content.slice(content.indexOf("\n\n") + 2) : content;
  const at = own.indexOf(": ");
  if (at < 1) return { name: null, text: slackPlainText(own) };
  const words = own.slice(at + 2);
  return { name: slackPlainText(own.slice(0, at)), text: words === SLACK_ONLY_MENTION ? "(a mention without words)" : slackPlainText(words) };
}

export async function listSlackConversations(env: Env, orgId: string, employeeId: string): Promise<EmployeeSurfaceConversations> {
  const hidden: EmployeeSurfaceConversations["hidden"] = { count: 0, lastAt: null };
  const active = (await listSlackConnections(env, orgId, employeeId)).filter((row) => row.state === "active");
  if (active.length === 0) return { conversations: [], hidden };
  const connections = new Map(active.map((row) => [row.id, row]));
  const [records, channels] = await Promise.all([readRuntime(env, orgId, employeeId, {}), listPublicSlackChannels(env, orgId)]);
  const found = records.flatMap((record) => {
    const [, connectionId = "", channelId = ""] = CONVERSATION_ID.exec(record.id) ?? [];
    const row = connections.get(connectionId);
    return row?.team_id ? [{ record, row, channelId, key: `${row.team_id}:${channelId}` }] : [];
  });
  // Only the channels on the page are checked, so one read asks Slack a limited number of times.
  const checks = new Map<string, Promise<string | null>>();
  let publicOnes = 0;
  for (const { row, channelId, key } of found) {
    if (publicOnes >= SHOWN) break;
    if (!channels.has(key)) continue;
    publicOnes += 1;
    if (!checks.has(key)) checks.set(key, publicChannelName(env, orgId, row, channelId, channels));
  }
  const names = new Map(await Promise.all([...checks].map(async ([key, name]) => [key, await name] as const)));
  const places = new Map<string, string>();
  for (const { record, key } of found) {
    const placeName = names.get(key);
    if (placeName) {
      if (places.size < SHOWN) places.set(record.id, placeName);
    } else if (placeName === null || !channels.has(key)) {
      hidden.count += 1;
      hidden.lastAt = Math.max(hidden.lastAt ?? 0, record.lastAt);
    }
  }
  if (places.size === 0) return { conversations: [], hidden };
  const shown = await readRuntime(env, orgId, employeeId, { ids: [...places.keys()] });
  return {
    hidden,
    conversations: shown.map((record) => {
      const first = record.messages[0] ? spoken(record.messages[0].content) : { name: null, text: "" };
      return {
        id: record.id, surface: "slack", placeName: places.get(record.id)!, startedBy: first.name,
        opening: first.text.replace(/\s+/g, " ").trim().slice(0, OPENING_CHARS),
        messageCount: record.messageCount, lastAt: record.lastAt,
      };
    }),
  };
}

/** `null` for a conversation that does not exist and for one that may not be shown. The two look the same. */
export async function readSlackConversation(
  env: Env, orgId: string, employeeId: string, id: string,
): Promise<EmployeeSurfaceTranscript | null> {
  const [, connectionId, channelId] = CONVERSATION_ID.exec(id) ?? [];
  if (!connectionId || !channelId) return null;
  const connection = (await listSlackConnections(env, orgId, employeeId)).find((row) => row.id === connectionId && row.state === "active");
  if (!connection?.team_id) return null;
  const placeName = await publicChannelName(env, orgId, connection, channelId, await listPublicSlackChannels(env, orgId));
  if (!placeName) return null;
  const record = (await readRuntime(env, orgId, employeeId, { ids: [id], messages: "all" }))[0];
  if (!record) return null;
  return {
    id, surface: "slack", placeName,
    truncated: record.messageCount > record.messages.length,
    messages: record.messages.map((message): EmployeeSurfaceMessage => ({
      id: message.id, at: message.createdAt,
      ...(message.role === "user"
        ? { from: "person", ...spoken(message.content) }
        : { from: "employee", name: null, text: slackPlainText(message.content) }),
    })),
  };
}

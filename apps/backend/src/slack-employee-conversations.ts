/**
 * What the dashboard may show of an employee's Slack channels and conversations.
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
  endSlackChannelCheck, getPublicSlackChannel, listPublicSlackChannels, listSlackConnections, noteSlackChannel,
  type PublicSlackChannel, type SlackChannelRef, type SlackEmployeeConnectionRow, startSlackChannelCheck,
} from "./slack-employee-store.js";
import type { z } from "zod";

const SHOWN = 30;
const OPENING_CHARS = 200;
const RUNTIME_TIMEOUT_MS = 8_000;
/** Slack's answer about a channel is good for this long. The pages read again more often than that. */
const CHANNEL_CHECK_MS = 5 * 60_000;
/** Bounds for one read: checks at once, the wait for each, and the time to start new ones. */
const CHECKS_AT_ONCE = 4;
const SLACK_TIMEOUT_MS = 3_000;
const START_CHECKS_MS = 3_000;
const OTHER_CHECK_WAIT_MS = 200;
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

const checkIsNew = (last: PublicSlackChannel, now = Date.now()) => now - last.checkedAt < CHANNEL_CHECK_MS;

/** Whether Slack is asked, or another read asks it now, before this name is shown. */
export const channelCheckIsDue = (last: PublicSlackChannel) => !checkIsNew(last) || last.checkRuns;

/** The result of a check that another read started a moment ago. */
async function nameFromOtherCheck(env: Env, channel: SlackChannelRef): Promise<string | null> {
  const until = Date.now() + SLACK_TIMEOUT_MS;
  for (;;) {
    const last = await getPublicSlackChannel(env, channel);
    const now = Date.now();
    // A check that never ended, such as after a restart, is not worth a wait.
    if (!last?.checkRuns || now >= until || now - last.checkedAt >= SLACK_TIMEOUT_MS) return last?.name ?? null;
    await new Promise((resolve) => setTimeout(resolve, OTHER_CHECK_WAIT_MS));
  }
}

/** Asks Slack about a channel, at most once in five minutes for all readers. It never throws. */
async function checkChannel(env: Env, row: SlackEmployeeConnectionRow, channel: SlackChannelRef, last: PublicSlackChannel): Promise<string | null> {
  const now = Date.now();
  try {
    if (checkIsNew(last, now) || !(await startSlackChannelCheck(env, channel, last.checkedAt, now))) return await nameFromOtherCheck(env, channel);
    try {
      const token = await connectionToken(env, row);
      if (!token) throw new Error("This connection has no Slack token.");
      const adapter = createSlackAdapter({
        token, fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(SLACK_TIMEOUT_MS) }),
      });
      const answer = await adapter.channelInfo(channel.channelId);
      await noteSlackChannel(env, { ...channel, ...answer }, now);
      return answer.isPublic ? `#${answer.name ?? channel.channelId}` : null;
    } catch (error) {
      await endSlackChannelCheck(env, channel, now);
      throw error;
    }
  } catch (error) {
    log.warn("Slack channel not checked for the dashboard", { error: redactSecrets(String(error)) });
    return null;
  }
}

export interface SlackChannelPlace {
  /** A connection that can ask Slack about the channel. */
  row: SlackEmployeeConnectionRow;
  channelId: string;
}

/**
 * The name of each channel while Slack still calls it public, or null. An old
 * answer is checked again, a few channels at a time. A channel that gets no
 * turn in time has no name now, and gets its turn at a later read.
 */
export async function publicChannelNames(
  env: Env, orgId: string, places: ReadonlyMap<string, SlackChannelPlace>, known: ReadonlyMap<string, PublicSlackChannel>,
): Promise<Map<string, string | null>> {
  const names = new Map<string, string | null>();
  const waiting: Array<() => Promise<void>> = [];
  for (const [key, { row, channelId }] of places) {
    const last = known.get(key);
    names.set(key, last && checkIsNew(last) ? last.name : null);
    if (!last || !row.team_id || !channelCheckIsDue(last)) continue;
    const channel = { orgId, teamId: row.team_id, channelId };
    waiting.push(async () => { names.set(key, await checkChannel(env, row, channel, last)); });
  }
  const until = Date.now() + START_CHECKS_MS;
  await Promise.all(Array.from({ length: CHECKS_AT_ONCE }, async () => {
    for (let next = waiting.shift(); next && Date.now() < until; next = waiting.shift()) await next();
  }));
  return names;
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
  const wanted = new Map<string, SlackChannelPlace>();
  let publicOnes = 0;
  for (const { row, channelId, key } of found) {
    if (publicOnes >= SHOWN) break;
    if (!channels.has(key)) continue;
    publicOnes += 1;
    wanted.set(key, { row, channelId });
  }
  const names = await publicChannelNames(env, orgId, wanted, channels);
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
  const key = `${connection.team_id}:${channelId}`;
  const placeName = (await publicChannelNames(env, orgId, new Map([[key, { row: connection, channelId }]]), await listPublicSlackChannels(env, orgId))).get(key);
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

/** Copies the history of one Slack channel into one room, once. Channel sync is the live link. */
import type { WorkflowStep } from "cloudflare:workers";
import { createSlackAdapter } from "../channels/slack/index.js";
import type { Env } from "../env.js";
import { log } from "../obs/log.js";
import { SlackInstallationError } from "../slack-installations-crypto.js";
import { slackBotToken } from "../slack-installations-store.js";
import { copiedSlackMessageId, ensureSlackAuthor, slackMessageBody, slackTsMillis } from "../slack-sync.js";
import {
  isSlackPersonMessage, readSlackMessages, slackChannelPage, SlackRateLimited, SlackReadError, slackRepliesPage,
  startsSlackThread, type SlackHistoryMessage, type SlackPersonMessage,
} from "../slack-sync-backfill.js";
import { activeLinkForChannel, connectionForWorkspace, isShibaSlackUpload, syncIdentityMap, upsertSyncIdentity } from "../sync-store.js";
import {
  addSlackImportCount, continueSlackImport, COPY_START, endSlackImport, getSlackImport,
  type CopyPlace, type SlackImport, type SlackImportKey, type SlackImportParams,
} from "./store.js";

/** Cloudflare limits the calls of one workflow instance, so a long copy goes on in a new instance. */
const STEPS_PER_INSTANCE = 50;
const THREAD_READS_PER_STEP = 5;
const MESSAGES_PER_BATCH = 50;
const RATE_LIMIT_WAITS = 5;

const NOT_VISIBLE = "Slack does not show this channel to Shiba. Check the channel ID, and invite the Shiba app to the channel in Slack.";
const CONNECT_AGAIN = "Slack no longer accepts the connection. Connect Slack again.";
/** Slack answers that stay the same on a second try, with the text for the person who started the copy. */
const REFUSALS: Record<string, string> = {
  channel_not_found: NOT_VISIBLE,
  not_in_channel: NOT_VISIBLE,
  missing_scope: "The Shiba app cannot read this channel. Install it again with the permission channels:history, or groups:history for a private channel.",
  invalid_auth: CONNECT_AGAIN,
  token_revoked: CONNECT_AGAIN,
  account_inactive: CONNECT_AGAIN,
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Waits as long as Slack asks, then repeats that one read. */
function patientRead(wait: typeof sleep): typeof readSlackMessages {
  return async (...request) => {
    for (let waits = 0; ; waits += 1) {
      try {
        return await readSlackMessages(...request);
      } catch (error) {
        if (!(error instanceof SlackRateLimited) || waits >= RATE_LIMIT_WAITS) throw error;
        await wait(error.retryAfterMs);
      }
    }
  };
}

type OpenImport = SlackImport & { connectionId: string };

/** The copy, or null when it is over. Slack can take minutes to answer, so this runs again before each save. */
async function openImport(env: Env, key: SlackImportKey): Promise<OpenImport | null> {
  const job = await getSlackImport(env, key);
  if (job?.status !== "running") return null;
  const connection = await connectionForWorkspace(env, job.tenantId, job.workspaceId);
  if (connection?.status !== "connected" || connection.externalWorkspaceId !== job.slackTeamId) {
    await endSlackImport(env, job, "failed", "Slack is no longer connected to this workspace.");
    return null;
  }
  const link = await activeLinkForChannel(env, job.tenantId, job.workspaceId, connection.connectionId, job.slackChannelId);
  if (link?.roomId === job.roomId) {
    await endSlackImport(env, job, "failed", "This channel is now linked to the room, so channel sync adds its messages.");
    return null;
  }
  return { ...job, connectionId: connection.connectionId };
}

/** Returns null when the copy is over. */
async function withSlack<T>(env: Env, key: SlackImportKey, work: (job: OpenImport, token: string) => Promise<T | null>): Promise<T | null> {
  const job = await openImport(env, key);
  if (!job) return null;
  try {
    return await work(job, await slackBotToken(env, job.workspaceId, job.slackTeamId));
  } catch (error) {
    const refusal = error instanceof SlackInstallationError ? CONNECT_AGAIN : error instanceof SlackReadError ? REFUSALS[error.code] : undefined;
    if (!refusal) throw error;
    await endSlackImport(env, job, "failed", refusal);
    return null;
  }
}

/** Reads the missing replies first, then the next channel page. Returns the new place, or null when the copy is over. */
export function copyNext(env: Env, key: SlackImportKey, place: CopyPlace, wait = sleep): Promise<CopyPlace | null> {
  return withSlack(env, key, async (job, token) => {
    const read = patientRead(wait);
    if (place.threads.length === 0) {
      const page = await slackChannelPage(token, job.slackChannelId, place.cursor, read);
      if (!await saveMessages(env, job, token, page.messages)) return null;
      return { cursor: page.hasMore ? page.cursor : null, threads: page.messages.filter(startsSlackThread).map((message) => message.ts), repliesCursor: null };
    }
    let { threads, repliesCursor } = place;
    for (let reads = 0; reads < THREAD_READS_PER_STEP && threads[0]; reads += 1) {
      const page = await slackRepliesPage(token, job.slackChannelId, threads[0], repliesCursor, read);
      if (!await saveMessages(env, job, token, page.messages, page.root)) return null;
      repliesCursor = page.cursor;
      if (!repliesCursor) threads = threads.slice(1);
    }
    return { cursor: place.cursor, threads, repliesCursor };
  });
}

/** `app` is the name of the app that wrote it. An app is not a user that Slack can look up. */
type CopiedMessage = SlackPersonMessage & { app?: string };

/** The first message of a thread, when an app or Slack itself wrote it. */
function threadStart(root: SlackHistoryMessage): CopiedMessage {
  const text = root.text?.trim() || root.attachments?.[0]?.fallback || "This message shows only in Slack.";
  if (root.user && !root.bot_id) return { ...root, user: root.user, text };
  const app = `${root.username ?? root.bot_profile?.name ?? "Slack"} (app)`;
  return { ...root, user: `app:${app}`, text, app };
}

/**
 * Each message has a fixed ID, so a step that failed halfway can run again. Only the count can then be too low.
 * Returns false when the copy is over, and then saves nothing.
 */
async function saveMessages(env: Env, job: OpenImport, token: string, found: SlackHistoryMessage[], root?: SlackHistoryMessage): Promise<boolean> {
  const messages: CopiedMessage[] = [];
  for (const message of found.filter(isSlackPersonMessage)) {
    const upload = { tenantId: job.tenantId, workspaceId: job.workspaceId, channelId: job.slackChannelId, externalUserId: message.user, files: message.files };
    if (!await isShibaSlackUpload(env, upload)) messages.push(message);
  }
  // Messages of apps are not copied. But without the first message, the replies of people would lose their thread.
  if (root && messages.length > 0 && !isSlackPersonMessage(root)) messages.unshift(threadStart(root));
  const identities = await learnAuthorNames(env, job, token, messages);
  if (!await openImport(env, job)) return false;

  const authors = new Map<string, Author>();
  for (const { user, app } of messages) {
    if (authors.has(user)) continue;
    const name = app ?? identities.get(user)?.displayName ?? null;
    // The author is not a member of the room: an employee answers without a mention only while one person is in it.
    authors.set(user, await ensureSlackAuthor(env, job, job.roomId, "copy", job.slackTeamId, user, name, Date.now(), "removed"));
  }
  for (let start = 0; start < messages.length; start += MESSAGES_PER_BATCH) {
    const batch = messages.slice(start, start + MESSAGES_PER_BATCH);
    const inserts = await Promise.all(batch.map((message) => insertCopy(env, job, message, authors.get(message.user)!, slackMessageBody(message.text, message.files, identities))));
    const threads = await Promise.all(batch.filter(isReply).map((message) => putInThread(env, job, message)));
    const results = await env.AGENT_AUDIT.batch([...inserts, ...threads, keepLatestActivity(env, job)]);
    await addSlackImportCount(env, job, results.slice(0, inserts.length).reduce((sum, result) => sum + result.results.length, 0));
  }
  return true;
}

async function learnAuthorNames(env: Env, { tenantId, workspaceId, connectionId }: OpenImport, token: string, messages: CopiedMessage[]) {
  const identities = await syncIdentityMap(env, tenantId, workspaceId, connectionId);
  const slack = createSlackAdapter({ token });
  for (const user of new Set(messages.filter((message) => !message.app).map((message) => message.user))) {
    const known = identities.get(user);
    if (known?.displayName) continue;
    const displayName = await slack.authorName(user).catch(() => user);
    // Without a name, the room shows the Slack user ID. A later page asks again.
    if (displayName === user) continue;
    await upsertSyncIdentity(env, { tenantId, workspaceId, connectionId, externalUserId: user, displayName, now: Date.now() });
    identities.set(user, { shibaUserId: known?.shibaUserId ?? null, displayName });
  }
  return identities;
}

type Author = Pick<Awaited<ReturnType<typeof ensureSlackAuthor>>, "userId" | "actorId">;
type SlackReply = SlackPersonMessage & { thread_ts: string };
const isReply = (message: SlackPersonMessage): message is SlackReply => Boolean(message.thread_ts) && message.thread_ts !== message.ts;
const copiedId = (job: SlackImport, ts: string) => copiedSlackMessageId(job.tenantId, job.workspaceId, job.roomId, job.slackChannelId, ts);
const SYNCED = `SELECT synced.message_id FROM sync_message_map synced
  WHERE synced.tenant_id=?1 AND synced.workspace_id=?2 AND synced.room_id=?3 AND synced.provider='slack' AND synced.external_channel_id=?4 AND synced.external_message_id=?5`;

/**
 * Adds one message with its Slack author and time, unless channel sync already put it in this room.
 * It gets no `seq`, because old messages must not count as unread. It returns a row only for a new message:
 * D1 also counts the rows of the search triggers in `meta.changes`.
 */
async function insertCopy(env: Env, job: SlackImport, message: SlackPersonMessage, author: Author, body: string) {
  return env.AGENT_AUDIT.prepare(
    `INSERT OR IGNORE INTO collaboration_messages (tenant_id,workspace_id,room_id,message_id,sender_user_id,sender_actor_id,sender_kind,body,created_at)
     SELECT ?1,?2,?3,?6,?7,?8,'human',?9,?10 WHERE NOT EXISTS (${SYNCED}) RETURNING message_id`,
  ).bind(
    job.tenantId, job.workspaceId, job.roomId, job.slackChannelId, message.ts,
    await copiedId(job, message.ts), author.userId, author.actorId, body, slackTsMillis(message.ts),
  );
}

/** A reply that was also sent to the channel is saved before its thread is known, so the thread is a second statement. */
async function putInThread(env: Env, job: SlackImport, reply: SlackReply) {
  return env.AGENT_AUDIT.prepare(
    `UPDATE collaboration_messages SET thread_root_id=(SELECT root.message_id FROM collaboration_messages root
       WHERE root.tenant_id=?1 AND root.workspace_id=?2 AND root.message_id IN (?6,(${SYNCED})) LIMIT 1)
     WHERE tenant_id=?1 AND workspace_id=?2 AND message_id=?7 AND thread_root_id IS NULL`,
  ).bind(
    job.tenantId, job.workspaceId, job.roomId, job.slackChannelId, reply.thread_ts,
    await copiedId(job, reply.thread_ts), await copiedId(job, reply.ts),
  );
}

/** A database trigger shows each new message as the latest activity of an employee. A copied message is often older than that. */
function keepLatestActivity(env: Env, job: SlackImport) {
  return env.AGENT_AUDIT.prepare(
    `UPDATE bot_room_activity SET (last_message_id,preview,last_speaker_actor_id,last_at)=(
       SELECT latest.message_id,substr(latest.body,1,140),latest.sender_actor_id,latest.created_at FROM collaboration_messages latest
       WHERE latest.tenant_id=?1 AND latest.workspace_id=?2 AND latest.room_id=?3 AND latest.deleted_at IS NULL
       ORDER BY latest.created_at DESC,latest.message_id DESC LIMIT 1)
     WHERE tenant_id=?1 AND workspace_id=?2 AND room_id=?3 AND last_speaker_actor_id LIKE 'slack:copy:%'`,
  ).bind(job.tenantId, job.workspaceId, job.roomId);
}

/** Workflow steps keep their results, so no step returns the Slack token or a message. */
export async function runSlackImport(env: Env, { part = 1, place = COPY_START, ...key }: SlackImportParams, step: Pick<WorkflowStep, "do">): Promise<void> {
  try {
    for (let steps = 0; steps < STEPS_PER_INSTANCE; steps += 1) {
      const from = place;
      const next = await step.do(`copy-${steps}`, { timeout: "30 minutes" }, (): Promise<CopyPlace | null> => copyNext(env, key, from));
      if (!next) return;
      if (next.cursor === null && next.threads.length === 0) {
        await step.do("completed", () => endSlackImport(env, key, "completed"));
        return;
      }
      place = next;
    }
    await step.do("continue", () => continueSlackImport(env, { ...key, part: part + 1, place }));
  } catch (error) {
    log.error("slack import failed", { jobId: key.jobId, error: error instanceof Error ? error.message : String(error) });
    await step.do("failed", () => endSlackImport(env, key, "failed", "Slack did not answer. Copy the history again: messages that are already in the room stay as they are."));
  }
}

/** Copies the history of one Slack channel into one room, once. Channel sync is the live link. */
import type { WorkflowStep } from "cloudflare:workers";
import { createSlackAdapter } from "../channels/slack/index.js";
import type { Env } from "../env.js";
import { log } from "../obs/log.js";
import { slackBotToken } from "../slack-installations-store.js";
import { copiedSlackMessageId, ensureSlackAuthor, slackMessageBody, slackTsMillis } from "../slack-sync.js";
import {
  isSlackPersonMessage, readSlackMessages, slackChannelPage, SlackRateLimited, SlackReadError, slackThreadReplies,
  startsSlackThread, type SlackHistoryMessage, type SlackPersonMessage,
} from "../slack-sync-backfill.js";
import { activeLinkForChannel, connectionForWorkspace, isShibaSlackUpload, syncIdentityMap, upsertSyncIdentity } from "../sync-store.js";
import { addSlackImportCount, endSlackImport, getSlackImport, type SlackImport, type SlackImportKey } from "./store.js";

/** The smallest Cloudflare plan stops a workflow after 1,024 steps. */
const MAX_STEPS = 1_000;
const THREADS_PER_STEP = 5;
const MESSAGES_PER_BATCH = 50;
const RATE_LIMIT_WAITS = 5;

const NOT_VISIBLE = "Slack does not show this channel to Shiba. Check the channel ID, and invite the Shiba app to the channel in Slack.";
const CONNECT_AGAIN = "Slack no longer accepts the connection. Connect Slack again.";
/** Slack answers that stay the same on a second try, with the text for the person who started the copy. */
const REFUSALS: Record<string, string> = {
  channel_not_found: NOT_VISIBLE,
  not_in_channel: NOT_VISIBLE,
  missing_scope: "The Shiba app has no permission to read the history of this channel. Install it in Slack again.",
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
  const token = await slackBotToken(env, job.workspaceId, job.slackTeamId);
  try {
    return await work(job, token);
  } catch (error) {
    const refusal = error instanceof SlackReadError ? REFUSALS[error.code] : undefined;
    if (!refusal) throw error;
    await endSlackImport(env, job, "failed", refusal);
    return null;
  }
}

interface CopiedPage {
  /** Slack times of the messages on this page that started a thread. */
  threads: string[];
  /** Slack's cursor for the next page, or null after the last page. */
  cursor: string | null;
}

export function copyChannelPage(env: Env, key: SlackImportKey, cursor: string | null, wait = sleep): Promise<CopiedPage | null> {
  return withSlack(env, key, async (job, token) => {
    const page = await slackChannelPage(token, job.slackChannelId, cursor, patientRead(wait));
    if (!await saveMessages(env, job, token, page.messages)) return null;
    return { threads: page.messages.filter(startsSlackThread).map((message) => message.ts), cursor: page.hasMore ? page.cursor : null };
  });
}

function copyThreads(env: Env, key: SlackImportKey, threads: string[]): Promise<true | null> {
  return withSlack(env, key, async (job, token) => {
    for (const ts of threads) {
      const replies = await slackThreadReplies(token, job.slackChannelId, ts, patientRead(sleep));
      if (!await saveMessages(env, job, token, replies)) return null;
    }
    return true;
  });
}

/**
 * Each message has a fixed ID, so a step that failed halfway can run again. Only the count can then be too low.
 * Returns false when the copy is over, and then saves nothing.
 */
async function saveMessages(env: Env, job: OpenImport, token: string, found: SlackHistoryMessage[]): Promise<boolean> {
  const messages: SlackPersonMessage[] = [];
  for (const message of found.filter(isSlackPersonMessage)) {
    const upload = { tenantId: job.tenantId, workspaceId: job.workspaceId, channelId: job.slackChannelId, externalUserId: message.user, files: message.files };
    if (!await isShibaSlackUpload(env, upload)) messages.push(message);
  }
  const identities = await learnAuthorNames(env, job, token, messages);
  if (!await openImport(env, job)) return false;

  const authors = new Map<string, Author>();
  for (const user of new Set(messages.map((message) => message.user))) {
    const name = identities.get(user)?.displayName ?? null;
    // The author is not a member of the room: an employee answers without a mention only while one person is in it.
    authors.set(user, await ensureSlackAuthor(env, job, job.roomId, "copy", job.slackTeamId, user, name, Date.now(), "removed"));
  }
  for (let start = 0; start < messages.length; start += MESSAGES_PER_BATCH) {
    const batch = messages.slice(start, start + MESSAGES_PER_BATCH);
    const inserts = await Promise.all(batch.map((message) => insertCopy(env, job, message, authors.get(message.user)!, slackMessageBody(message.text, message.files, identities))));
    const threads = await Promise.all(batch.filter(isReply).map((message) => putInThread(env, job, message)));
    const results = await env.AGENT_AUDIT.batch([...inserts, ...threads]);
    await addSlackImportCount(env, job, results.slice(0, inserts.length).reduce((sum, result) => sum + result.results.length, 0));
  }
  return true;
}

async function learnAuthorNames(env: Env, { tenantId, workspaceId, connectionId }: OpenImport, token: string, messages: SlackPersonMessage[]) {
  const identities = await syncIdentityMap(env, tenantId, workspaceId, connectionId);
  const slack = createSlackAdapter({ token });
  for (const user of new Set(messages.map((message) => message.user))) {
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

/** Workflow steps keep their results, so no step returns the Slack token or a message. */
export async function runSlackImport(env: Env, key: SlackImportKey, step: Pick<WorkflowStep, "do">): Promise<void> {
  try {
    let cursor: string | null = null;
    for (let steps = 0; steps < MAX_STEPS;) {
      const from: string | null = cursor;
      const page = await step.do(`read-${steps++}`, { timeout: "30 minutes" }, (): Promise<CopiedPage | null> => copyChannelPage(env, key, from));
      if (!page) return;
      for (let start = 0; start < page.threads.length; start += THREADS_PER_STEP) {
        const threads = page.threads.slice(start, start + THREADS_PER_STEP);
        if (!await step.do(`read-${steps++}`, { timeout: "30 minutes" }, () => copyThreads(env, key, threads))) return;
      }
      if (!page.cursor) {
        await step.do("completed", () => endSlackImport(env, key, "completed"));
        return;
      }
      cursor = page.cursor;
    }
    await step.do("too-long", () => endSlackImport(env, key, "failed", "This channel has more history than one copy can take. The room has the newest messages."));
  } catch (error) {
    log.error("slack import failed", { jobId: key.jobId, error: error instanceof Error ? error.message : String(error) });
    await step.do("failed", () => endSlackImport(env, key, "failed", "Slack did not answer. Copy the history again: messages that are already in the room stay as they are."));
  }
}

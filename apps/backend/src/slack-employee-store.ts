/** Storage for the Slack connections of AI employees: own apps and assigned channels. */
import type {
  SlackEmployeeConnection,
  SlackEmployeeConnectionKind,
  SlackEmployeeReplyMode,
} from "@shiba/shared";
import type { Env } from "./env.js";
import { decryptSecret, encryptSecret, type VaultEnv } from "./vault.js";

type StoreEnv = Pick<Env, "AGENT_AUDIT">;
type SecretEnv = StoreEnv & VaultEnv;

const PURPOSE = "slack-employee";
/** Enough for several Slack workspaces and channels, and a bound on one employee. */
export const MAX_SLACK_CONNECTIONS_PER_EMPLOYEE = 20;

export class SlackEmployeeError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "SlackEmployeeError";
  }
}

export interface SlackEmployeeConnectionRow {
  id: string;
  org_id: string;
  employee_id: string;
  kind: SlackEmployeeConnectionKind;
  state: "pending" | "active" | "revoked";
  app_id: string | null;
  team_id: string | null;
  team_name: string | null;
  channel_id: string | null;
  channel_name: string | null;
  bot_user_id: string | null;
  icon_url: string | null;
  reply_mode: SlackEmployeeReplyMode;
  tool_actor_id: string | null;
  token_cipher: string | null;
  secret_cipher: string | null;
  created_by: string;
  created_at: number;
  updated_at: number;
  last_message_at: number | null;
  last_answer_at: number | null;
  last_problem: string | null;
}

export function publicSlackConnection(row: SlackEmployeeConnectionRow): SlackEmployeeConnection {
  return {
    id: row.id,
    kind: row.kind,
    state: row.state === "active" ? "active" : "pending",
    teamId: row.team_id,
    teamName: row.team_name,
    channelId: row.channel_id,
    channelName: row.channel_name,
    iconUrl: row.icon_url,
    replyMode: row.reply_mode,
    toolActorId: row.tool_actor_id,
    createdAt: row.created_at,
    lastMessageAt: row.last_message_at,
    lastProblem: row.last_problem,
  };
}

/** Binds a stored secret to its own row, so a copied value cannot be read under another row. */
function aad(id: string, orgId: string, field: "token" | "secret"): { aad: Uint8Array<ArrayBuffer> } {
  return { aad: new TextEncoder().encode(JSON.stringify([PURPOSE, id, orgId, field])) };
}

/** Whether this installation can store a Slack token at all. */
export async function slackSecretStorageReady(env: SecretEnv): Promise<boolean> {
  try {
    await encryptSecret("probe", env, PURPOSE, aad("probe", "probe", "token"));
    return true;
  } catch {
    return false;
  }
}

export async function listSlackConnections(
  env: StoreEnv,
  orgId: string,
  employeeId: string,
): Promise<SlackEmployeeConnectionRow[]> {
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM slack_employee_connections WHERE org_id = ? AND employee_id = ? AND state != 'revoked'
     ORDER BY created_at, id LIMIT ?`,
  )
    .bind(orgId, employeeId, MAX_SLACK_CONNECTIONS_PER_EMPLOYEE)
    .all<SlackEmployeeConnectionRow>();
  return rows.results ?? [];
}

export async function getSlackConnection(
  env: StoreEnv,
  id: string,
): Promise<SlackEmployeeConnectionRow | null> {
  return env.AGENT_AUDIT.prepare(
    "SELECT * FROM slack_employee_connections WHERE id = ? AND state != 'revoked'",
  )
    .bind(id)
    .first<SlackEmployeeConnectionRow>();
}

/** The employee that answers this channel through the shared Shiba app. */
export async function getSlackChannelConnection(
  env: StoreEnv,
  teamId: string,
  channelId: string,
): Promise<SlackEmployeeConnectionRow | null> {
  return env.AGENT_AUDIT.prepare(
    `SELECT * FROM slack_employee_connections
     WHERE kind = 'channel' AND state = 'active' AND team_id = ? AND channel_id = ?`,
  )
    .bind(teamId, channelId)
    .first<SlackEmployeeConnectionRow>();
}

/** One unfinished app per employee: opening the setup again shows the same one. */
export async function ensurePendingSlackApp(
  env: StoreEnv,
  input: { orgId: string; employeeId: string; actorId: string },
  now = Date.now(),
): Promise<SlackEmployeeConnectionRow> {
  const current = await listSlackConnections(env, input.orgId, input.employeeId);
  const pending = current.find((row) => row.kind === "app" && row.state === "pending");
  if (pending) return pending;
  if (current.length >= MAX_SLACK_CONNECTIONS_PER_EMPLOYEE)
    throw new SlackEmployeeError("This employee has too many Slack connections. Remove one first.", 409);
  const id = `sla_${crypto.randomUUID().replaceAll("-", "")}`;
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO slack_employee_connections (id, org_id, employee_id, kind, state, created_by, created_at, updated_at)
     VALUES (?, ?, ?, 'app', 'pending', ?, ?, ?)`,
  )
    .bind(id, input.orgId, input.employeeId, input.actorId, now, now)
    .run();
  const row = await getSlackConnection(env, id);
  if (!row) throw new SlackEmployeeError("The Slack setup was not saved. Try again.", 503);
  return row;
}

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

export async function activateSlackApp(
  env: SecretEnv,
  row: SlackEmployeeConnectionRow,
  input: {
    appId: string;
    teamId: string;
    teamName: string | null;
    botUserId: string;
    botToken: string;
    signingSecret: string;
    actorId: string;
  },
  now = Date.now(),
): Promise<void> {
  const token = await encryptSecret(input.botToken, env, PURPOSE, aad(row.id, row.org_id, "token"));
  const secret = await encryptSecret(input.signingSecret, env, PURPOSE, aad(row.id, row.org_id, "secret"));
  try {
    // The person who enters the keys is the person who answers for this app.
    const saved = await env.AGENT_AUDIT.prepare(
      `UPDATE slack_employee_connections SET state = 'active', app_id = ?, team_id = ?, team_name = ?, bot_user_id = ?,
         token_cipher = ?, secret_cipher = ?, created_by = ?, updated_at = ?, last_problem = NULL
       WHERE id = ? AND org_id = ? AND kind = 'app' AND state != 'revoked'`,
    )
      .bind(
        input.appId, input.teamId, input.teamName, input.botUserId, token, secret, input.actorId, now,
        row.id, row.org_id,
      )
      .run();
    if (saved.meta.changes !== 1) throw new SlackEmployeeError("This Slack setup was removed. Start again.", 409);
  } catch (error) {
    if (isUniqueConflict(error))
      throw new SlackEmployeeError("This Slack app is already connected to an AI employee.", 409);
    throw error;
  }
}

export async function addSlackChannel(
  env: StoreEnv,
  input: {
    orgId: string;
    employeeId: string;
    actorId: string;
    teamId: string;
    botUserId: string;
    teamName: string | null;
    channelId: string;
    channelName: string | null;
    iconUrl: string | null;
    replyMode: SlackEmployeeReplyMode;
  },
  now = Date.now(),
): Promise<void> {
  if ((await listSlackConnections(env, input.orgId, input.employeeId)).length >= MAX_SLACK_CONNECTIONS_PER_EMPLOYEE)
    throw new SlackEmployeeError("This employee has too many Slack connections. Remove one first.", 409);
  try {
    await env.AGENT_AUDIT.prepare(
      `INSERT INTO slack_employee_connections
         (id, org_id, employee_id, kind, state, team_id, team_name, bot_user_id, channel_id, channel_name, icon_url, reply_mode, created_by, created_at, updated_at)
       VALUES (?, ?, ?, 'channel', 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        `slc_${crypto.randomUUID().replaceAll("-", "")}`, input.orgId, input.employeeId, input.teamId,
        input.teamName, input.botUserId, input.channelId, input.channelName, input.iconUrl, input.replyMode, input.actorId, now, now,
      )
      .run();
  } catch (error) {
    if (isUniqueConflict(error))
      throw new SlackEmployeeError("An AI employee already answers this channel. Remove it there first.", 409);
    throw error;
  }
}

/** Writes only the named settings, so two people who change different ones do not undo each other. */
export async function updateSlackConnection(
  env: StoreEnv,
  row: Pick<SlackEmployeeConnectionRow, "id" | "org_id">,
  patch: { replyMode?: SlackEmployeeReplyMode; toolActorId?: string | null; iconUrl?: string | null },
  now = Date.now(),
): Promise<void> {
  const changes: Array<[string, string | null]> = [];
  if (patch.replyMode !== undefined) changes.push(["reply_mode", patch.replyMode]);
  if (patch.toolActorId !== undefined) changes.push(["tool_actor_id", patch.toolActorId]);
  if (patch.iconUrl !== undefined) changes.push(["icon_url", patch.iconUrl]);
  await env.AGENT_AUDIT.prepare(
    `UPDATE slack_employee_connections SET ${changes.map(([column]) => `${column} = ?, `).join("")}updated_at = ?
     WHERE id = ? AND org_id = ? AND state != 'revoked'`,
  )
    .bind(...changes.map(([, value]) => value), now, row.id, row.org_id)
    .run();
}

/** Ends a connection and erases its keys and its thread links. */
export async function revokeSlackConnection(env: StoreEnv, id: string, now = Date.now()): Promise<void> {
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      `UPDATE slack_employee_connections SET state = 'revoked', token_cipher = NULL, secret_cipher = NULL,
         tool_actor_id = NULL, updated_at = ? WHERE id = ?`,
    ).bind(now, id),
    env.AGENT_AUDIT.prepare("DELETE FROM slack_employee_threads WHERE connection_id = ?").bind(id),
  ]);
}

/** A deleted employee keeps no Slack keys. */
export async function revokeSlackConnectionsForEmployee(
  env: StoreEnv,
  orgId: string,
  employeeId: string,
): Promise<void> {
  for (const row of await listSlackConnections(env, orgId, employeeId)) await revokeSlackConnection(env, row.id);
}

export async function slackAppSecret(
  env: SecretEnv,
  row: SlackEmployeeConnectionRow,
  field: "token" | "secret",
): Promise<string> {
  const cipher = field === "token" ? row.token_cipher : row.secret_cipher;
  if (!cipher) throw new SlackEmployeeError("This Slack app has no saved keys.", 409);
  return decryptSecret(cipher, env, PURPOSE, aad(row.id, row.org_id, field));
}

/** Records the outcome of the latest message. `null` means that the employee answered. */
export async function noteSlackMessage(
  env: StoreEnv,
  id: string,
  problem: string | null,
  now = Date.now(),
): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `UPDATE slack_employee_connections SET last_message_at = ?, last_problem = ?, last_answer_at = COALESCE(?, last_answer_at)
     WHERE id = ? AND state = 'active'`,
  )
    .bind(now, problem, problem === null ? now : null, id)
    .run();
}

export interface SlackThreadRef {
  orgId: string;
  teamId: string;
  channelId: string;
  threadTs: string;
}

/** A thread that nobody used for this long needs a new mention. */
const THREAD_IDLE_MS = 30 * 24 * 60 * 60 * 1000;

export async function claimSlackThread(
  env: StoreEnv,
  thread: SlackThreadRef,
  connectionId: string,
  now = Date.now(),
): Promise<void> {
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      `INSERT INTO slack_employee_threads (org_id, team_id, channel_id, thread_ts, connection_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (org_id, team_id, channel_id, thread_ts)
       DO UPDATE SET connection_id = excluded.connection_id, updated_at = excluded.updated_at`,
    ).bind(thread.orgId, thread.teamId, thread.channelId, thread.threadTs, connectionId, now),
    env.AGENT_AUDIT.prepare("DELETE FROM slack_employee_threads WHERE connection_id = ? AND updated_at < ?")
      .bind(connectionId, now - THREAD_IDLE_MS),
  ]);
}

export async function slackThreadConnectionId(env: StoreEnv, thread: SlackThreadRef): Promise<string | null> {
  const row = await env.AGENT_AUDIT.prepare(
    "SELECT connection_id FROM slack_employee_threads WHERE org_id = ? AND team_id = ? AND channel_id = ? AND thread_ts = ?",
  )
    .bind(thread.orgId, thread.teamId, thread.channelId, thread.threadTs)
    .first<{ connection_id: string }>();
  return row?.connection_id ?? null;
}

/** A coding task that starts in an employee's thread takes that thread over. */
export async function releaseSlackThread(env: StoreEnv, thread: SlackThreadRef): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    "DELETE FROM slack_employee_threads WHERE org_id = ? AND team_id = ? AND channel_id = ? AND thread_ts = ?",
  )
    .bind(thread.orgId, thread.teamId, thread.channelId, thread.threadTs)
    .run();
}

export interface SlackChannelRef {
  orgId: string;
  teamId: string;
  channelId: string;
}

/** Keeps the newest thing that Slack said about a channel. Only a public channel keeps its name. */
export async function noteSlackChannel(
  env: StoreEnv,
  channel: SlackChannelRef & { isPublic: boolean; name: string | null },
  /** The time before Slack was asked, so a slow older answer cannot replace a newer one. */
  checkedAt: number,
): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO slack_employee_channels (org_id, team_id, channel_id, channel_name, is_public, checked_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (org_id, team_id, channel_id)
     DO UPDATE SET channel_name = excluded.channel_name, is_public = excluded.is_public, checked_at = excluded.checked_at
     WHERE excluded.checked_at >= slack_employee_channels.checked_at`,
  )
    .bind(
      channel.orgId, channel.teamId, channel.channelId,
      channel.isPublic ? (channel.name || channel.channelId).slice(0, 100) : null, channel.isPublic ? 1 : 0, checkedAt,
    )
    .run();
}

/** This name shows that a check runs now. After a check that failed, the name is NULL. */
const CHECK_RUNS = "";

/**
 * Takes the next check of a public channel, so many open pages ask Slack once.
 * The old name is erased first: when the check fails, no name is left to show.
 * False means that another read was faster.
 */
export async function startSlackChannelCheck(env: StoreEnv, channel: SlackChannelRef, lastCheckedAt: number, now: number): Promise<boolean> {
  const taken = await env.AGENT_AUDIT.prepare(
    `UPDATE slack_employee_channels SET channel_name = ?, checked_at = ?
     WHERE org_id = ? AND team_id = ? AND channel_id = ? AND is_public = 1 AND checked_at = ?`,
  )
    .bind(CHECK_RUNS, now, channel.orgId, channel.teamId, channel.channelId, lastCheckedAt)
    .run();
  return taken.meta.changes === 1;
}

/** Ends a check without an answer. The channel still counts as public, but has no name. */
export async function endSlackChannelCheck(env: StoreEnv, channel: SlackChannelRef, startedAt: number): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `UPDATE slack_employee_channels SET channel_name = NULL
     WHERE org_id = ? AND team_id = ? AND channel_id = ? AND checked_at = ? AND channel_name = ?`,
  )
    .bind(channel.orgId, channel.teamId, channel.channelId, startedAt, CHECK_RUNS)
    .run();
}

/** A channel that Slack last called public. */
export interface PublicSlackChannel {
  /** Such as `#support`. Null while a check runs, and after one that Slack did not answer. */
  name: string | null;
  checkRuns: boolean;
  /** The start of the last check, with or without an answer. */
  checkedAt: number;
}

type PublicChannelRow = { team_id: string; channel_id: string; channel_name: string | null; checked_at: number };

const publicSlackChannel = (row: PublicChannelRow): PublicSlackChannel => ({
  name: row.channel_name ? `#${row.channel_name}` : null, checkRuns: row.channel_name === CHECK_RUNS, checkedAt: Number(row.checked_at),
});

const MAX_PUBLIC_CHANNELS = 1000;

/** The channels that Slack last called public and where a company's employees worked. The key is `team:channel`. */
export async function listPublicSlackChannels(env: StoreEnv, orgId: string): Promise<Map<string, PublicSlackChannel>> {
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT team_id, channel_id, channel_name, checked_at FROM slack_employee_channels WHERE org_id = ? AND is_public = 1
     ORDER BY checked_at DESC LIMIT ?`,
  )
    .bind(orgId, MAX_PUBLIC_CHANNELS)
    .all<PublicChannelRow>();
  return new Map((rows.results ?? []).map((row) => [`${row.team_id}:${row.channel_id}`, publicSlackChannel(row)]));
}

export async function getPublicSlackChannel(env: StoreEnv, channel: SlackChannelRef): Promise<PublicSlackChannel | null> {
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT team_id, channel_id, channel_name, checked_at FROM slack_employee_channels
     WHERE org_id = ? AND team_id = ? AND channel_id = ? AND is_public = 1`,
  )
    .bind(channel.orgId, channel.teamId, channel.channelId)
    .first<PublicChannelRow>();
  return row ? publicSlackChannel(row) : null;
}

const MAX_PLACES = 500;

/** Every place in Slack where a company's employees work. */
export async function listSlackPlaces(env: StoreEnv, orgId: string): Promise<SlackEmployeeConnectionRow[]> {
  const rows = await env.AGENT_AUDIT.prepare(
    "SELECT * FROM slack_employee_connections WHERE org_id = ? AND state = 'active' ORDER BY created_at, id LIMIT ?",
  )
    .bind(orgId, MAX_PLACES)
    .all<SlackEmployeeConnectionRow>();
  return rows.results ?? [];
}

/** The threads of each connection since a time. `public` has only channels that Slack last called public. */
export async function countSlackThreads(env: StoreEnv, orgId: string, since: number): Promise<Map<string, { all: number; public: number }>> {
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT t.connection_id, COUNT(*) AS all_threads, COUNT(CASE WHEN p.is_public = 1 THEN 1 END) AS public_threads
     FROM slack_employee_threads t
     LEFT JOIN slack_employee_channels p ON p.org_id = t.org_id AND p.team_id = t.team_id AND p.channel_id = t.channel_id
     WHERE t.org_id = ? AND t.updated_at >= ? GROUP BY t.connection_id`,
  )
    .bind(orgId, since)
    .all<{ connection_id: string; all_threads: number; public_threads: number }>();
  return new Map((rows.results ?? []).map((row) => [row.connection_id, { all: Number(row.all_threads), public: Number(row.public_threads) }]));
}

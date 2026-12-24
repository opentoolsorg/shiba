/** The state of each copy. The column `cursor_ts` and the tables `slack_import_mappings` and `slack_imported_messages` are from an older version, and nothing uses them. */
import type { SlackImportJob } from "@shiba/shared";
import type { Env } from "../env.js";
import { randomHex } from "../mailbox-store.js";
import { SlackInstallationError } from "../slack-installations-crypto.js";

type Db = Pick<Env, "AGENT_AUDIT">;

export interface SlackImportKey {
  tenantId: string;
  workspaceId: string;
  jobId: string;
}

/** Where a copy goes on. Each workflow step returns it. */
export interface CopyPlace {
  /** Slack's cursor for the next channel page: empty for the first page, null after the last one. */
  cursor: string | null;
  /** Slack times of the messages whose replies are still missing. */
  threads: string[];
  /** Slack's cursor in the first of these threads. */
  repliesCursor: string | null;
}
export const COPY_START: CopyPlace = { cursor: "", threads: [], repliesCursor: null };

/** A long copy uses more than one workflow instance. The first one has only the key. */
export interface SlackImportParams extends SlackImportKey {
  part?: number;
  place?: CopyPlace;
}

export interface SlackImport extends SlackImportKey, SlackImportJob {
  slackTeamId: string;
}

const BY_KEY = "tenant_id=? AND workspace_id=? AND job_id=?";
const keyValues = (key: SlackImportKey) => [key.tenantId, key.workspaceId, key.jobId];

/** The part of a row that the browser gets. */
function importJob(row: Record<string, unknown>): SlackImportJob {
  return {
    jobId: String(row.job_id),
    roomId: String(row.room_id),
    slackChannelId: String(row.slack_channel_id),
    status: row.status as SlackImportJob["status"],
    importedCount: Number(row.imported_count),
    error: typeof row.error_detail === "string" ? row.error_detail : null,
    createdAt: Number(row.created_at),
  };
}

export async function getSlackImport(env: Db, key: SlackImportKey): Promise<SlackImport | null> {
  const row = await env.AGENT_AUDIT.prepare(`SELECT * FROM slack_import_jobs WHERE ${BY_KEY}`)
    .bind(...keyValues(key))
    .first<Record<string, unknown>>();
  return row && { ...importJob(row), tenantId: key.tenantId, workspaceId: key.workspaceId, slackTeamId: String(row.slack_team_id) };
}

/** All running copies, so that each one can be stopped, and the last five that ended. Only the older version wrote `pending` or `cursor_ts`, and it copied nothing. */
export async function listSlackImports(env: Db, tenantId: string, workspaceId: string): Promise<SlackImportJob[]> {
  const rows = await env.AGENT_AUDIT.prepare(
    `WITH jobs AS (SELECT * FROM slack_import_jobs WHERE tenant_id=? AND workspace_id=? AND status<>'pending' AND cursor_ts IS NULL)
     SELECT * FROM jobs WHERE status='running' OR job_id IN (SELECT job_id FROM jobs WHERE status<>'running' ORDER BY created_at DESC LIMIT 5)
     ORDER BY status='running' DESC, created_at DESC`,
  )
    .bind(tenantId, workspaceId)
    .all<Record<string, unknown>>();
  return rows.results.map(importJob);
}

export async function startSlackImport(
  env: Pick<Env, "AGENT_AUDIT" | "SLACK_IMPORT_WORKFLOW">,
  input: { tenantId: string; workspaceId: string; roomId: string; slackTeamId: string; slackChannelId: string; userId: string; now: number },
): Promise<void> {
  if (!env.SLACK_IMPORT_WORKFLOW) throw new SlackInstallationError("slack_import_unavailable", 503);
  const key = { tenantId: input.tenantId, workspaceId: input.workspaceId, jobId: `sij_${randomHex(10)}` };
  const inserted = await env.AGENT_AUDIT.prepare(
    `INSERT INTO slack_import_jobs (job_id,tenant_id,workspace_id,room_id,slack_team_id,slack_channel_id,requested_by_user_id,status,created_at,updated_at)
     SELECT ?1,?2,?3,?4,?5,?6,?7,'running',?8,?8 WHERE NOT EXISTS
       (SELECT 1 FROM slack_import_jobs WHERE tenant_id=?2 AND workspace_id=?3 AND room_id=?4 AND slack_channel_id=?6 AND status='running' AND cursor_ts IS NULL)`,
  )
    .bind(key.jobId, key.tenantId, key.workspaceId, input.roomId, input.slackTeamId, input.slackChannelId, input.userId, input.now)
    .run();
  if (Number(inserted.meta?.changes ?? 0) !== 1) throw new SlackInstallationError("slack_import_running");
  try {
    await env.SLACK_IMPORT_WORKFLOW.create({ id: `slack-import-${key.jobId}`, params: key });
  } catch (error) {
    await endSlackImport(env, key, "failed", "The copy could not start. Try again.");
    throw error;
  }
}

/** A step can run again after it started the instance, so an instance that is already there is fine. */
export async function continueSlackImport(env: Pick<Env, "SLACK_IMPORT_WORKFLOW">, params: SlackImportParams & { part: number }): Promise<void> {
  if (!env.SLACK_IMPORT_WORKFLOW) throw new SlackInstallationError("slack_import_unavailable", 503);
  try {
    await env.SLACK_IMPORT_WORKFLOW.create({ id: `slack-import-${params.jobId}-${params.part}`, params });
  } catch (error) {
    if (!String(error).includes("already_exists")) throw error;
  }
}

/** Returns false when the copy already ended, and then changes nothing. */
export async function endSlackImport(env: Db, key: SlackImportKey, status: Exclude<SlackImportJob["status"], "running">, error: string | null = null): Promise<boolean> {
  const now = Date.now();
  const result = await env.AGENT_AUDIT.prepare(
    `UPDATE slack_import_jobs SET status=?, error_detail=?, updated_at=?, completed_at=? WHERE ${BY_KEY} AND status='running'`,
  ).bind(status, error, now, now, ...keyValues(key)).run();
  return Number(result.meta?.changes ?? 0) === 1;
}

export async function addSlackImportCount(env: Db, key: SlackImportKey, copied: number): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `UPDATE slack_import_jobs SET imported_count=imported_count+?, updated_at=? WHERE ${BY_KEY}`,
  ).bind(copied, Date.now(), ...keyValues(key)).run();
}

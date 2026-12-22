/**
 * Brain extraction job: read one source version, extract claims, match entities and write
 * them as `pending`. A person accepts or dismisses each one (`brain-confirm.ts`); only then
 * do freshness rules run and the claim become searchable. A fact that was dismissed, or that
 * already exists, is skipped by its fingerprint. A confirmed claim is never changed here.
 *
 * Triggers:
 * - files and notes: the end of `runIngestionJob` (knowledge-ingestion.ts), after chunks commit;
 *   a kept meeting summary is a note (`POST /api/brain/meetings/:id/keep`), so it follows this path;
 * - synced Slack and Teams rooms: the `brain.rooms` scheduled job (`brain-rooms.ts`).
 *
 * The job keeps the version fence of `runIngestionJob`: it writes nothing when a newer
 * version of a file or note exists.
 */
import {
  BRAIN_LINK_PREDICATES,
  type BrainExtractedClaim,
  type BrainExtractMessage,
  brainExtractMessageSchema,
} from "@shiba/shared";
import { COLLAB_TENANT_ID } from "../collaboration-store.js";
import { flag } from "../config/flags.js";
import type { Env } from "../env.js";
import { redactContextImportText } from "../owner-memory-ingestion.js";
import { enqueue, type QueuePayload } from "../platform/queues.js";
import { collaborationWorkspaceFor } from "./brain-access.js";
import { pruneBrainVectors } from "./brain-confirm.js";
import { resolveEntity } from "./brain-entities.js";
import { BRAIN_EXTRACT_MAX_INPUT_CHARS, extractBrainClaims } from "./brain-extract.js";
import { BrainStore, claimFingerprint, claimSearchText, claimTextHash } from "./brain-store.js";
import { autoAcceptTrustedClaims } from "./brain-trusted.js";
export const BRAIN_ROOM_BATCH_MESSAGES = 200;
/** Part size for room text. Below the extraction budget, so redaction never pushes a part over. */
const BRAIN_ROOM_PART_CHARS = BRAIN_EXTRACT_MAX_INPUT_CHARS - 1_000;

/**
 * Room text in parts for extraction. Redaction runs on the whole text first, so a secret's label
 * and its value never fall into two parts that are redacted apart.
 */
export function roomTextParts(text: string, size = BRAIN_ROOM_PART_CHARS): string[] {
  return splitBrainText(redactContextImportText(text), size);
}

/**
 * Split text into parts of at most `size` characters, on line breaks where it can and inside a
 * line only when one line is longer than `size`.
 */
export function splitBrainText(text: string, size: number): string[] {
  const parts: string[] = [];
  let current = "";
  for (const line of text.split("\n")) {
    const pieces: string[] = [];
    for (let start = 0; start < line.length || start === 0; start += size) {
      pieces.push(line.slice(start, start + size));
      if (line.length <= size) break;
    }
    for (const piece of pieces) {
      const joined = current ? `${current}\n${piece}` : piece;
      if (joined.length <= size) current = joined;
      else {
        if (current) parts.push(current);
        current = piece;
      }
    }
  }
  if (current) parts.push(current);
  // Every part is read: the job marks the message read afterwards, so a dropped part would be
  // lost for good. A window holds at most one message longer than the budget.
  return parts;
}

/** Deployment gate. One install serves many workspaces, so each one also opts in (`companyBrainOnFor`). */
export function companyBrainEnabled(env: unknown): boolean {
  return flag(env, "SHIBA_COMPANY_BRAIN") === "1";
}

/** Brain workspace id for an org scope: the bare `ws_…` id, or "self-hosted" for the personal workspace. */
export function brainWorkspaceForOrg(orgId: string | null | undefined): string {
  return (orgId ?? "self-hosted").replace(/^team:/, "");
}

/**
 * The brain runs for a workspace only when the deployment flag is on and the workspace's owner
 * or admin turned it on. A missing row, or any read error, means off.
 */
export async function companyBrainOnFor(
  env: Pick<Env, "AGENT_AUDIT">,
  workspaceId: string,
): Promise<boolean> {
  try {
    return await readCompanyBrainSwitch(env, workspaceId);
  } catch {
    return false;
  }
}

/** Like companyBrainOnFor, but a read error throws, so the settings page never shows "off" by mistake. */
export async function readCompanyBrainSwitch(
  env: Pick<Env, "AGENT_AUDIT">,
  workspaceId: string,
): Promise<boolean> {
  if (!companyBrainEnabled(env) || !env.AGENT_AUDIT) return false;
  const row = await env.AGENT_AUDIT.prepare(
    "SELECT enabled FROM brain_workspace_settings WHERE workspace_id=?",
  )
    .bind(workspaceId)
    .first<{ enabled: number }>();
  return Number(row?.enabled) === 1;
}

export async function setCompanyBrainEnabled(
  env: Pick<Env, "AGENT_AUDIT">,
  workspaceId: string,
  enabled: boolean,
  userId: string,
  now = Date.now(),
): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO brain_workspace_settings (workspace_id, enabled, updated_by, updated_at) VALUES (?,?,?,?)
     ON CONFLICT(workspace_id) DO UPDATE SET enabled=excluded.enabled, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
  )
    .bind(workspaceId, enabled ? 1 : 0, userId, now)
    .run();
}

interface SourceText {
  text: string;
  label: string;
  scope: "personal" | "workspace";
  createdBy: string;
  /** Fallback statement time when a claim has no date of its own. */
  statedAt: number;
}

export function parseBrainExtractMessage(body: unknown): BrainExtractMessage | null {
  const wrapped = body as Partial<QueuePayload> | null;
  const candidate =
    wrapped && typeof wrapped === "object" && wrapped.kind === "INGEST_QUEUE" && wrapped.v === 1
      ? wrapped.body
      : body;
  const parsed = brainExtractMessageSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

/** Queue the job when the ingest queue exists; otherwise run it inline. Never throws into the caller. */
export async function scheduleBrainExtraction(
  env: Env,
  message: BrainExtractMessage,
): Promise<void> {
  if (!(await companyBrainOnFor(env, message.workspaceId))) return;
  try {
    if (env.INGEST_QUEUE)
      await enqueue("INGEST_QUEUE", message as unknown as Record<string, unknown>, env);
    // With no queue the job runs now, still through the workspace's writer.
    else await (await import("./brain-writer.js")).runBrainExtractionWrite(env, message);
  } catch (error) {
    console.error(
      "brain extraction could not be scheduled",
      error instanceof Error ? error.message : String(error),
    );
  }
}

export async function knowledgeSourceText(
  env: Env,
  message: BrainExtractMessage,
): Promise<SourceText | null> {
  const table = message.sourceKind === "file" ? "files" : "notes";
  const nameColumn = message.sourceKind === "file" ? "name" : "title";
  const source = await env.AGENT_AUDIT.prepare(
    `SELECT ${nameColumn} AS name, version, scope, created_by, updated_at FROM ${table} WHERE id=? AND workspace_id=? AND archived_at IS NULL`,
  )
    .bind(message.sourceId, message.workspaceId)
    .first<{
      name: string;
      version: number;
      scope: string;
      created_by: string;
      updated_at: number;
    }>();
  if (!source || Number(source.version) !== message.version) return null;
  const chunks = await env.AGENT_AUDIT.prepare(
    "SELECT text FROM knowledge_chunks WHERE source_kind=? AND source_id=? AND version=? ORDER BY ordinal",
  )
    .bind(message.sourceKind, message.sourceId, message.version)
    .all<{ text: string }>();
  const text = chunks.results.map((row) => row.text).join("\n");
  if (!text.trim()) return null;
  return {
    text,
    label: `${message.sourceKind} "${String(source.name).slice(0, 120)}"`,
    scope: source.scope === "workspace" ? "workspace" : "personal",
    createdBy: String(source.created_by),
    statedAt: Number(source.updated_at) || Date.now(),
  };
}

export async function roomSourceText(env: Env, message: BrainExtractMessage): Promise<SourceText | null> {
  const workspaceId = collaborationWorkspaceFor(message.workspaceId);
  const room = await env.AGENT_AUDIT.prepare(
    "SELECT title, created_by_user_id FROM collaboration_rooms WHERE tenant_id=? AND workspace_id=? AND room_id=?",
  )
    .bind(COLLAB_TENANT_ID, workspaceId, message.sourceId)
    .first<{ title: string; created_by_user_id: string }>();
  if (!room) return null;
  const rows = await env.AGENT_AUDIT.prepare(
    // Slack sync stores each author as a room membership with a display name; mirrored
    // messages carry source_slack_user_id instead. Either gives the person's name.
    `SELECT m.body, m.created_at, m.sender_user_id, COALESCE(si.display_name, cm.display_name) AS display_name
     FROM collaboration_messages m
     LEFT JOIN sync_identities si ON si.workspace_id = m.workspace_id AND si.provider = 'slack' AND si.external_user_id = m.source_slack_user_id
     LEFT JOIN collaboration_memberships cm ON cm.tenant_id = m.tenant_id AND cm.workspace_id = m.workspace_id AND cm.room_id = m.room_id AND cm.actor_id = m.sender_actor_id
     WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.deleted_at IS NULL AND m.sender_kind='human'
       AND m.message_id IN (SELECT value FROM json_each(?))
     ORDER BY m.created_at, m.message_id`,
  )
    .bind(COLLAB_TENANT_ID, workspaceId, message.sourceId, JSON.stringify(message.messageIds ?? []))
    .all<{
      body: string;
      created_at: number;
      sender_user_id: string;
      display_name: string | null;
    }>();
  if (!rows.results.length) return null;
  const lines = rows.results.map(
    (row) =>
      `[${new Date(row.created_at).toISOString().slice(0, 10)}] ${row.display_name ?? row.sender_user_id}: ${row.body}`,
  );
  return {
    text: lines.join("\n"),
    label: `chat room "${String(room.title).slice(0, 120)}"`,
    scope: "workspace",
    createdBy: String(room.created_by_user_id),
    statedAt: rows.results.at(-1)!.created_at,
  };
}

function statedAtFor(claim: BrainExtractedClaim, fallback: number): number {
  if (!claim.statedOn) return fallback;
  const parsed = Date.parse(`${claim.statedOn}T00:00:00Z`);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export interface BrainExtractionResult {
  pending: number;
  unresolved: number;
  known: number;
  /** Of `pending`, how many a trusted source accepted at once. */
  autoAccepted?: number;
  skipped?: "disabled" | "stale" | "empty";
}

export async function runBrainExtraction(
  env: Env,
  message: BrainExtractMessage,
  extract: typeof extractBrainClaims = extractBrainClaims,
): Promise<BrainExtractionResult> {
  const empty = { pending: 0, unresolved: 0, known: 0 };
  // Checked again when the job runs: the workspace can be switched off while a job is queued.
  if (!(await companyBrainOnFor(env, message.workspaceId))) return { ...empty, skipped: "disabled" };
  const store = new BrainStore(env.AGENT_AUDIT);
  await pruneBrainVectors(env, store).catch(() => undefined);
  const source =
    message.sourceKind === "room"
      ? await roomSourceText(env, message)
      : await knowledgeSourceText(env, message);
  if (!source) return { ...empty, skipped: message.sourceKind === "room" ? "empty" : "stale" };
  // A room window holds at most one message longer than the budget; read such text in parts,
  // so nothing past the budget is cut. Files and notes keep one call per version.
  const claims: BrainExtractedClaim[] = [];
  const parts = message.sourceKind === "room" ? roomTextParts(source.text) : [source.text];
  for (const part of parts) claims.push(...(await extract(env, source.label, part)));
  // Fence again: the model call can outlast an edit, archive or a newer version.
  if (message.sourceKind !== "room" && !(await knowledgeSourceText(env, message)))
    return { ...empty, skipped: "stale" };
  if (message.sourceKind !== "room")
    await store.retireSource(message.sourceKind, message.sourceId, message.version);
  const result: BrainExtractionResult = { ...empty };
  /** New claims with a record; a trusted source accepts them after the fence below. */
  const matched: string[] = [];
  for (const claim of claims) {
    const value = (
      claim.object && !claim.value.toLowerCase().includes(claim.object.toLowerCase())
        ? `${claim.value} (${claim.object})`
        : claim.value
    ).slice(0, 400);
    const fingerprint = await claimFingerprint(
      message.workspaceId,
      claim.subject,
      claim.predicate,
      value,
    );
    if (
      await store.knownFingerprint(message.workspaceId, fingerprint, {
        kind: message.sourceKind,
        id: message.sourceId,
        version: message.version,
      })
    ) {
      result.known += 1;
      continue;
    }
    const subject = await resolveEntity(
      env,
      store,
      message.workspaceId,
      claim.subject,
      claim.subjectKind,
      claim.aliases ?? [],
    );
    let objectEntityId: string | null = null;
    if (
      claim.object &&
      claim.objectKind &&
      (BRAIN_LINK_PREDICATES as readonly string[]).includes(claim.predicate)
    ) {
      objectEntityId = (
        await resolveEntity(env, store, message.workspaceId, claim.object, claim.objectKind, [])
      ).entityId;
    }
    const claimId = await store.insertClaim({
      workspaceId: message.workspaceId,
      entityId: subject.entityId,
      subject: claim.subject,
      predicate: claim.predicate,
      value,
      objectEntityId,
      sourceKind: message.sourceKind,
      sourceId: message.sourceId,
      sourceVersion: message.version,
      sourceScope: source.scope,
      sourceCreatedBy: source.createdBy,
      statedAt: statedAtFor(claim, source.statedAt),
      invalidAt: null,
      status: subject.entityId ? "pending" : "unresolved",
      supersedes: null,
      fingerprint,
      textHash: await claimTextHash(claimSearchText(claim.subject, claim.predicate, value)),
      confirmedBy: null,
      confirmedAt: null,
      pendingAliases: subject.aliases,
    });
    if (subject.entityId) {
      result.pending += 1;
      matched.push(claimId);
    } else result.unresolved += 1;
  }
  // A newer version can land while this job inserts. Its claims win: drop this version's
  // unconfirmed rows, so nothing stale waits for review.
  if (message.sourceKind !== "room" && !(await knowledgeSourceText(env, message))) {
    await store.retireSource(message.sourceKind, message.sourceId, message.version);
    return { ...empty, skipped: "stale" };
  }
  const autoAccepted = await autoAcceptTrustedClaims(
    env,
    store,
    message.workspaceId,
    { kind: message.sourceKind, id: message.sourceId },
    matched,
  );
  if (autoAccepted) result.autoAccepted = autoAccepted;
  return result;
}

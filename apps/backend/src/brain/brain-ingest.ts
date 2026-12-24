/**
 * Brain extraction job: read one source version, extract claims, match entities and write
 * them as `pending`. A person accepts or dismisses each one (`brain-confirm.ts`); only then
 * do freshness rules run and the claim become searchable. A fact that was dismissed, or that
 * already exists, is skipped by its fingerprint. A confirmed claim is never changed here.
 *
 * Triggers:
 * - files and notes: the end of `runIngestionJob` (knowledge-ingestion.ts), after chunks commit;
 *   a kept meeting summary is a note (`POST /api/brain/meetings/:id/keep`), so it follows this path;
 * - files and notes from before the brain was turned on: the `brain.backfill` scheduled job
 *   (`brain-backfill.ts`);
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
import { joinChunks } from "../knowledge/knowledge-chunk.js";
import { enqueue, type QueuePayload } from "../platform/queues.js";
import { collaborationWorkspaceFor } from "./brain-access.js";
import { resolveEntity } from "./brain-entities.js";
import { extractSourceClaims } from "./brain-extract.js";
import { BrainSourceReads } from "./brain-source-reads.js";
import { BrainStore, claimFingerprint, claimSearchText, claimTextHash } from "./brain-store.js";
import { autoAcceptTrustedClaims } from "./brain-trusted.js";

export const BRAIN_ROOM_BATCH_MESSAGES = 200;
/** Look-back for messages delivered late after the newest read. */
export const BRAIN_ROOM_LATE_MS = 24 * 60 * 60 * 1000;
/** Each writer request has its own D1 query budget. */
export const BRAIN_MAX_CLAIMS_PER_WRITE = 100;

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
  await env.AGENT_AUDIT.batch([
    // First, because it acts only while the saved switch is still off.
    ...(enabled ? [new BrainSourceReads(env.AGENT_AUDIT).forgetDroppedJobs(workspaceId)] : []),
    env.AGENT_AUDIT.prepare(
      `INSERT INTO brain_workspace_settings (workspace_id, enabled, updated_by, updated_at) VALUES (?,?,?,?)
       ON CONFLICT(workspace_id) DO UPDATE SET enabled=excluded.enabled, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
    ).bind(workspaceId, enabled ? 1 : 0, userId, now),
  ]);
}

interface SourceText {
  text: string;
  label: string;
  scope: "personal" | "workspace";
  createdBy: string;
  /** Fallback statement time when a claim has no date of its own. */
  statedAt: number;
  roomMessages?: Array<{ message_id: string; created_at: number }>;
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
  const { workspaceId, sourceKind, sourceId, version } = message;
  try {
    // A job the queue refuses throws here and gets no lease, so the next backfill run tries it again.
    if (env.INGEST_QUEUE)
      await enqueue("INGEST_QUEUE", message as unknown as Record<string, unknown>, env);
    if (sourceKind !== "room")
      await new BrainSourceReads(env.AGENT_AUDIT).markSourceQueued(workspaceId, sourceKind, sourceId, version);
    // With no queue the job runs now, still through the workspace's writer.
    if (!env.INGEST_QUEUE)
      await (await import("./brain-writer.js")).runBrainExtractionWrite(env, message);
  } catch (error) {
    console.error(
      "brain extraction could not be scheduled",
      error instanceof Error ? error.message : String(error),
    );
  }
}

async function knowledgeSourceText(
  env: Env,
  message: BrainExtractMessage,
): Promise<SourceText | null> {
  const table = message.sourceKind === "file" ? "files" : "notes";
  const nameColumn = message.sourceKind === "file" ? "name" : "title";
  const source = await env.AGENT_AUDIT.prepare(
    `SELECT ${nameColumn} AS name, version, scope, created_by FROM ${table} WHERE id=? AND workspace_id=? AND archived_at IS NULL`,
  )
    .bind(message.sourceId, message.workspaceId)
    .first<{
      name: string;
      version: number;
      scope: string;
      created_by: string;
    }>();
  if (!source || Number(source.version) !== message.version) return null;
  const chunks = await env.AGENT_AUDIT.prepare(
    "SELECT text, created_at FROM knowledge_chunks WHERE source_kind=? AND source_id=? AND version=? ORDER BY ordinal",
  )
    .bind(message.sourceKind, message.sourceId, message.version)
    .all<{ text: string; created_at: number }>();
  const text = joinChunks(chunks.results.map((row) => row.text));
  if (!text.trim()) return null;
  return {
    text,
    label: `${message.sourceKind} "${String(source.name).slice(0, 120)}"`,
    scope: source.scope === "workspace" ? "workspace" : "personal",
    createdBy: String(source.created_by),
    // Not `updated_at`: a rename or a move changes it, and old facts would then look new.
    statedAt: chunks.results[0]!.created_at,
  };
}

async function roomSourceText(env: Env, message: BrainExtractMessage): Promise<SourceText | null> {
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
    `SELECT m.message_id, m.body, m.created_at, m.sender_user_id, COALESCE(si.display_name, cm.display_name) AS display_name
     FROM collaboration_messages m
     LEFT JOIN sync_identities si ON si.workspace_id = m.workspace_id AND si.provider = 'slack' AND si.external_user_id = m.source_slack_user_id
     LEFT JOIN collaboration_memberships cm ON cm.tenant_id = m.tenant_id AND cm.workspace_id = m.workspace_id AND cm.room_id = m.room_id AND cm.actor_id = m.sender_actor_id
     WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.deleted_at IS NULL AND m.sender_kind='human'
       AND m.message_id IN (SELECT value FROM json_each(?))
     ORDER BY m.created_at, m.message_id`,
  )
    .bind(COLLAB_TENANT_ID, workspaceId, message.sourceId, JSON.stringify(message.messageIds ?? []))
    .all<{
      message_id: string;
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
    roomMessages: rows.results.map(({ message_id, created_at }) => ({ message_id, created_at })),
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
  skipped?: "disabled" | "stale" | "empty" | "already_read";
}

const sourceText = (env: Env, message: BrainExtractMessage) =>
  message.sourceKind === "room" ? roomSourceText(env, message) : knowledgeSourceText(env, message);

const sourceTextHash = (source: SourceText) =>
  claimTextHash(`${source.label}\u0000${source.text}`);

function extractedClaimValue(claim: BrainExtractedClaim): string {
  return (
    claim.object && !claim.value.toLowerCase().includes(claim.object.toLowerCase())
      ? `${claim.value} (${claim.object})`
      : claim.value
  ).slice(0, 400);
}

export function extractedClaimFingerprint(workspaceId: string, claim: BrainExtractedClaim): Promise<string> {
  return claimFingerprint(workspaceId, claim.subject, claim.predicate, extractedClaimValue(claim));
}

/** What the model found in one source. The hash covers the label and the text that it read. */
export interface BrainSourceRead {
  textHash: string;
  claims: BrainExtractedClaim[];
  readToken?: string;
  alreadyRead?: boolean;
  /** True before the first batch when an older read of this version left claims. */
  previousClaims?: boolean;
  /** A multi-batch extraction retires old pending claims only after every batch succeeds. */
  deferRetire?: true;
  /** The final writer request reconciles the source against the complete set of extracted facts. */
  finalizeFingerprints?: string[];
}

/**
 * The slow half of a job: the model reads the source. It writes nothing. The answer is null when
 * there is nothing to read. Then the brain is off, the version is not current or the room is empty.
 */
export async function readBrainSource(
  env: Env,
  message: BrainExtractMessage,
): Promise<BrainSourceRead | null> {
  if (!(await companyBrainOnFor(env, message.workspaceId))) return null;
  const source = await sourceText(env, message);
  if (!source) return null;
  const textHash = await sourceTextHash(source);
  if (message.sourceKind === "room")
    return { textHash, claims: await extractSourceClaims(env, message.sourceKind, source.label, source.text) };
  const reads = new BrainSourceReads(env.AGENT_AUDIT);
  const { workspaceId, sourceKind, sourceId, version } = message;
  // This statement also verifies the migration before any paid extraction. It refuses already
  // read versions and concurrent deliveries; retries release the lease if reading/writing fails.
  const readToken = await reads.beginSourceRead(workspaceId, sourceKind, sourceId, version);
  if (!readToken) return { textHash, claims: [], alreadyRead: true };
  try {
    const previousClaims = await new BrainStore(env.AGENT_AUDIT).hasSourceClaims(sourceKind, sourceId, version);
    return { textHash, readToken, previousClaims, claims: await extractSourceClaims(env, sourceKind, source.label, source.text) };
  } catch (error) {
    await reads.releaseSourceRead(workspaceId, sourceKind, sourceId, version, readToken);
    throw error;
  }
}

/**
 * The write half of a job, inside the workspace's writer. It never asks the model to read. When
 * the text changed after `readBrainSource`, it fails, and the queue retries the job.
 */
export async function writeBrainClaims(
  env: Env,
  message: BrainExtractMessage,
  read: BrainSourceRead | null,
): Promise<BrainExtractionResult> {
  const empty = { pending: 0, unresolved: 0, known: 0 };
  // Checked again when the job runs: the workspace can be switched off while a job is queued.
  if (!(await companyBrainOnFor(env, message.workspaceId))) return { ...empty, skipped: "disabled" };
  if (read?.alreadyRead) return { ...empty, skipped: "already_read" };
  const store = new BrainStore(env.AGENT_AUDIT);
  const reads = new BrainSourceReads(env.AGENT_AUDIT);
  if (message.sourceKind !== "room" && read?.readToken &&
      !(await reads.ownsSourceRead(message.workspaceId, message.sourceKind, message.sourceId, message.version, read.readToken)))
    return { ...empty, skipped: "stale" };
  // The model call can outlast an edit, archive or a newer version.
  const source = await sourceText(env, message);
  if (!source) return { ...empty, skipped: message.sourceKind === "room" ? "empty" : "stale" };
  if (read?.textHash !== (await sourceTextHash(source)))
    throw new Error("Brain source changed while it was read; retry the job.");
  if (read.claims.length > BRAIN_MAX_CLAIMS_PER_WRITE)
    throw new Error("Brain extraction exceeds one writer request's claim budget.");
  if (read.finalizeFingerprints) {
    if (source.roomMessages)
      await reads.markRoomRead(message.workspaceId, message.sourceId, source.roomMessages, BRAIN_ROOM_LATE_MS);
    else if (message.sourceKind !== "room") {
      await store.retireSource(message.sourceKind, message.sourceId, message.version, read.finalizeFingerprints);
      await reads.markSourceRead(message.workspaceId, message.sourceKind, message.sourceId, message.version, read.readToken);
    }
    return empty;
  }
  // A pre-ledger read or a failed job that saved facts must not auto-accept corrected claims.
  const readBefore = message.sourceKind !== "room" && (read.previousClaims ??
    await store.hasSourceClaims(message.sourceKind, message.sourceId, message.version));
  if (message.sourceKind !== "room" && !read.deferRetire)
    await store.retireSource(message.sourceKind, message.sourceId, message.version);
  const result: BrainExtractionResult = { ...empty };
  /** New claims with a record; a trusted source accepts them after the fence below. */
  const matched: string[] = [];
  for (const claim of read.claims) {
    const value = extractedClaimValue(claim);
    const fingerprint = await extractedClaimFingerprint(message.workspaceId, claim);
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
  const autoAccepted = readBefore
    ? 0
    : await autoAcceptTrustedClaims(
        env,
        store,
        message.workspaceId,
        { kind: message.sourceKind, id: message.sourceId },
        matched,
      );
  if (autoAccepted) result.autoAccepted = autoAccepted;
  // Only the final successful batch consumes a source. Existing queued room jobs may already
  // have a read row, so only the scheduler uses the cursor to exclude them.
  if (!read.deferRetire) {
    if (source.roomMessages)
      await reads.markRoomRead(message.workspaceId, message.sourceId, source.roomMessages, BRAIN_ROOM_LATE_MS);
    else if (message.sourceKind !== "room")
      await reads.markSourceRead(message.workspaceId, message.sourceKind, message.sourceId, message.version, read.readToken);
  }
  return result;
}

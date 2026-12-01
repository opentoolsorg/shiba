/**
 * Queue and scheduler helpers for provider sync.
 *
 * `sync_inbound_events` remains the durable source of truth. Queue messages are
 * only lightweight wake-up hints: they carry ids and scope, never event payloads,
 * provider tokens, ciphertext, clientState, or message bodies. A duplicate,
 * missing, or out-of-order hint is harmless because the consumer re-reads the
 * oldest due rows from D1 under a workspace lease.
 */
import type { Env } from "./env.js";
import { enqueue, registerQueueHandler } from "./platform/queues.js";

export const SYNC_INBOUND_QUEUE_KIND = "sync-inbound-event" as const;
export const SYNC_INBOUND_QUEUE_VERSION = 1;
export const SYNC_QUEUE_MAX_EVENTS_PER_WORKSPACE = 100;
export const DEFAULT_SYNC_EVENTS_PER_WORKSPACE = 25;
export const DEFAULT_SYNC_WORKSPACE_LEASE_MS = 30_000;
export const DEFAULT_SYNC_EVENT_LEASE_MS = 60_000;
export const SYNC_BACKFILL_MAX_LINKS_PER_TICK = 25;
export const DEFAULT_SYNC_BACKFILL_LINKS_PER_TICK = 5;

export type SyncProvider = "slack" | "teams";
export type SyncLinkState = "syncing" | "history" | "catching-up" | "paused" | "error" | "unlinked";

export interface SyncInboundEventRefInput {
  provider: SyncProvider;
  tenantId: string | null;
  workspaceId: string | null;
  /** Optional at call sites because pre-connection events have no owning connection yet. */
  connectionId?: string | null;
  eventId: string;
  externalWorkspaceId: string;
}

export interface SyncInboundEventRef extends SyncInboundEventRefInput {
  kind: typeof SYNC_INBOUND_QUEUE_KIND;
  v: typeof SYNC_INBOUND_QUEUE_VERSION;
  /** Present in every serialized reference; null only for pre-connection events. */
  connectionId: string | null;
}

export type SyncInboundInlineFallback = (env: Env, ref: SyncInboundEventRef) => Promise<void>;

export interface SyncInboundEnqueueOptions {
  /**
   * Best-effort compatibility path for small deployments without the queue
   * binding. The event is already durable in D1 before this helper is called;
   * a fallback failure is therefore reported rather than thrown, and the normal
   * D1 retry scheduler remains the recovery owner.
   */
  inlineFallback?: SyncInboundInlineFallback;
}

export interface SyncInboundEnqueueResult {
  delivery: "queued" | "inline" | "deferred";
  queueConfigured: boolean;
  queueSendFailed: boolean;
  inlineFallbackAttempted: boolean;
  inlineFallbackSucceeded: boolean;
}

export interface SyncWorkspaceScope {
  tenantId: string;
  workspaceId: string;
  provider: SyncProvider;
  externalWorkspaceId: string;
}

export interface SyncWorkspaceIngestLease {
  leaseToken: string;
  leaseUntil: number;
}

export type SyncInboundEventProcessor = (env: Env, event: SyncInboundEventRef) => Promise<void>;

export interface SyncInboundBatchOptions {
  processors: Partial<Record<SyncProvider, SyncInboundEventProcessor>>;
  now?: () => number;
  /** Workspace serialization lease. Kept short and extended while work progresses. */
  leaseMs?: number;
  /** How long a `processing` event row may be stale before it is due again. */
  eventLeaseMs?: number;
  /** Fairness cap per workspace per consumer batch; always clamped to 1..100. */
  maxEventsPerWorkspace?: number;
}

export interface SyncWorkspaceIngestResult extends SyncWorkspaceScope {
  leaseAcquired: boolean;
  leaseLost: boolean;
  selectedEvents: number;
  succeededEvents: number;
  failedEvents: number;
  errorCount: number;
  outcome: "processed" | "no-due-events" | "lease-unavailable" | "lease-lost" | "processor-missing" | "query-failed";
}

export interface SyncInboundRefsResult {
  workspaceResults: SyncWorkspaceIngestResult[];
  invalidRefs: number;
  unscopedRefs: number;
  duplicateHints: number;
  unexpectedErrors: number;
}

export type SyncQueueMessageClassification =
  | { type: "sync"; ref: SyncInboundEventRef }
  | { type: "malformed-sync" }
  | { type: "foreign" };

export interface SyncQueueBatchLike {
  messages: Array<{
    body: unknown;
    ack(): void;
  }>;
}

export interface SyncInboundQueueBatchResult extends SyncInboundRefsResult {
  malformedSyncMessages: number;
  foreignMessages: number;
  ackedMessages: number;
}

export interface SyncBackfillCandidate {
  provider: SyncProvider;
  tenantId: string;
  workspaceId: string;
  connectionId: string;
  linkId: string;
  externalChannelId: string;
  state: SyncLinkState;
  historyComplete: boolean;
  retryAfterAt: number | null;
  updatedAt: number;
}

export interface PlannedSyncBackfillLink extends SyncBackfillCandidate {
  /** Live continuity repair is scheduled before older history import work. */
  priority: "live-recovery" | "history";
}

export interface SyncBackfillSelectionOptions {
  now?: number;
  maxLinks?: number;
  tenantId?: string;
  workspaceId?: string;
  provider?: SyncProvider;
}

export type SyncBackfillProcessor = (env: Env, item: PlannedSyncBackfillLink) => Promise<void>;

export interface SyncBackfillTickOptions extends Omit<SyncBackfillSelectionOptions, "now"> {
  now?: () => number;
  /**
   * Injected provider-specific one-step processor. Implementations should do a
   * bounded page/step and persist cursor/state before returning; this planner
   * deliberately owns no provider behavior.
   */
  processLink: SyncBackfillProcessor;
}

export interface SyncBackfillTickResult {
  selected: number;
  attempted: number;
  succeeded: number;
  failed: number;
  items: PlannedSyncBackfillLink[];
}

function boundedInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value as number)));
}

function requiredId(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 256) {
    throw new Error(`${name} must be a non-empty string of at most 256 characters.`);
  }
  return value;
}

function nullableId(value: unknown, name: string): string | null {
  if (value === null) return null;
  return requiredId(value, name);
}

function providerValue(value: unknown): SyncProvider {
  if (value === "slack" || value === "teams") return value;
  throw new Error("provider must be slack or teams.");
}

/** Validate and construct the exact no-payload queue reference shape. */
export function syncInboundEventRef(input: SyncInboundEventRefInput): SyncInboundEventRef {
  return {
    kind: SYNC_INBOUND_QUEUE_KIND,
    v: SYNC_INBOUND_QUEUE_VERSION,
    provider: providerValue(input.provider),
    tenantId: nullableId(input.tenantId, "tenantId"),
    workspaceId: nullableId(input.workspaceId, "workspaceId"),
    connectionId: nullableId(input.connectionId ?? null, "connectionId"),
    eventId: requiredId(input.eventId, "eventId"),
    externalWorkspaceId: requiredId(input.externalWorkspaceId, "externalWorkspaceId"),
  };
}

function validRefOrNull(value: unknown): SyncInboundEventRef | null {
  if (typeof value !== "object" || value === null) return null;
  const input = value as Record<string, unknown>;
  try {
    const ref = syncInboundEventRef({
      provider: input.provider as SyncProvider,
      tenantId: input.tenantId as string | null,
      workspaceId: input.workspaceId as string | null,
      connectionId: input.connectionId as string | null,
      eventId: input.eventId as string,
      externalWorkspaceId: input.externalWorkspaceId as string,
    });
    return input.kind === SYNC_INBOUND_QUEUE_KIND && input.v === SYNC_INBOUND_QUEUE_VERSION ? ref : null;
  } catch {
    return null;
  }
}

function queueConfigured(env: Pick<Env, "INGEST_QUEUE">): boolean {
  const binding = env.INGEST_QUEUE as unknown;
  return typeof binding === "object" && binding !== null &&
    typeof (binding as { send?: unknown }).send === "function";
}

/**
 * Enqueue a wake-up reference for one already-durable inbound event.
 *
 * Fallback semantics: when `INGEST_QUEUE` is absent or `send` fails, the
 * optional inline processor is invoked best-effort. Fallback exceptions are
 * swallowed into the returned disposition because D1 already owns the raw event
 * and the periodic retry lane must not turn a webhook acknowledgement into a
 * provider retry storm. The return value never contains provider error text.
 */
export async function enqueueSyncInboundEventDetailed(
  env: Env,
  input: SyncInboundEventRefInput,
  options: SyncInboundEnqueueOptions = {},
): Promise<SyncInboundEnqueueResult> {
  const ref = syncInboundEventRef(input);
  const configured = queueConfigured(env);
  if (configured) {
    try {
      await enqueue("INGEST_QUEUE", ref as unknown as Record<string, unknown>, env);
      return {
        delivery: "queued",
        queueConfigured: true,
        queueSendFailed: false,
        inlineFallbackAttempted: false,
        inlineFallbackSucceeded: false,
      };
    } catch {
      // Fall through to the compatibility path. The raw event remains durable.
    }
  }

  let attempted = false;
  let succeeded = false;
  if (options.inlineFallback) {
    attempted = true;
    try {
      await options.inlineFallback(env, ref);
      succeeded = true;
    } catch {
      succeeded = false;
    }
  }
  return {
    delivery: succeeded ? "inline" : "deferred",
    queueConfigured: configured,
    queueSendFailed: configured,
    inlineFallbackAttempted: attempted,
    inlineFallbackSucceeded: succeeded,
  };
}

/**
 * Compatibility enqueue helper used by provider ingress. The boolean means
 * "do not run the legacy inline path": true when the queue accepted the hint,
 * or when a caller-supplied inline fallback already handled it. Otherwise the
 * caller may use its legacy waitUntil/inline path; either way D1 remains the
 * recovery owner.
 */
export async function enqueueSyncInboundEvent(
  env: Env,
  input: SyncInboundEventRefInput,
  options: SyncInboundEnqueueOptions = {},
): Promise<boolean> {
  const result = await enqueueSyncInboundEventDetailed(env, input, options);
  return result.delivery === "queued" || result.delivery === "inline";
}

function unwrapPlatformQueueBody(body: unknown): unknown {
  if (typeof body !== "object" || body === null) return body;
  const wrapped = body as { kind?: unknown; v?: unknown; body?: unknown };
  return wrapped.kind === "INGEST_QUEUE" && wrapped.v === 1 ? wrapped.body : body;
}

/**
 * Classify a shared INGEST queue message. Foreign messages (for example
 * knowledge-ingest jobs) are deliberately not acknowledged by the sync batch
 * helper; malformed sync hints are acked because retrying them cannot help.
 */
export function classifySyncInboundQueueMessage(body: unknown): SyncQueueMessageClassification {
  const candidate = unwrapPlatformQueueBody(body);
  if (typeof candidate !== "object" || candidate === null) return { type: "foreign" };
  if ((candidate as { kind?: unknown }).kind !== SYNC_INBOUND_QUEUE_KIND) return { type: "foreign" };
  const ref = validRefOrNull(candidate);
  return ref ? { type: "sync", ref } : { type: "malformed-sync" };
}

export function parseSyncInboundQueueMessage(body: unknown): SyncInboundEventRef | null {
  const classified = classifySyncInboundQueueMessage(body);
  return classified.type === "sync" ? classified.ref : null;
}

function leaseMsOrDefault(value: number | undefined): number {
  return boundedInteger(value, DEFAULT_SYNC_WORKSPACE_LEASE_MS, 1_000, 120_000);
}

/** Atomically acquire or renew an expired per-workspace ingest lease. */
export async function acquireSyncWorkspaceIngestLease(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: SyncWorkspaceScope,
  options: { now?: number; leaseMs?: number } = {},
): Promise<SyncWorkspaceIngestLease | null> {
  const now = options.now ?? Date.now();
  const leaseMs = leaseMsOrDefault(options.leaseMs);
  const lease: SyncWorkspaceIngestLease = {
    leaseToken: `sqlease_${crypto.randomUUID()}`,
    leaseUntil: now + leaseMs,
  };
  const result = await env.AGENT_AUDIT.prepare(
    `INSERT INTO sync_workspace_ingest_leases
       (tenant_id,workspace_id,provider,external_workspace_id,lease_token,lease_until,updated_at)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(tenant_id,workspace_id,provider) DO UPDATE SET
       external_workspace_id=excluded.external_workspace_id,
       lease_token=excluded.lease_token,
       lease_until=excluded.lease_until,
       updated_at=excluded.updated_at
     WHERE sync_workspace_ingest_leases.lease_until <= ?`,
  ).bind(
    scope.tenantId,
    scope.workspaceId,
    scope.provider,
    scope.externalWorkspaceId,
    lease.leaseToken,
    lease.leaseUntil,
    now,
    now,
  ).run();
  return Number(result.meta?.changes ?? 0) === 1 ? lease : null;
}

/** Extend only while the same lease token is still the row owner. */
export async function extendSyncWorkspaceIngestLease(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: SyncWorkspaceScope,
  lease: SyncWorkspaceIngestLease,
  now = Date.now(),
): Promise<boolean> {
  const result = await env.AGENT_AUDIT.prepare(
    `UPDATE sync_workspace_ingest_leases SET lease_until=?, updated_at=?
     WHERE tenant_id=? AND workspace_id=? AND provider=? AND lease_token=?`,
  ).bind(lease.leaseUntil, now, scope.tenantId, scope.workspaceId, scope.provider, lease.leaseToken).run();
  return Number(result.meta?.changes ?? 0) === 1;
}

/** Release only the caller's own token. A lost or replaced lease is left alone. */
export async function releaseSyncWorkspaceIngestLease(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: SyncWorkspaceScope,
  leaseToken: string,
  now = Date.now(),
): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `UPDATE sync_workspace_ingest_leases SET lease_until=0, updated_at=?
     WHERE tenant_id=? AND workspace_id=? AND provider=? AND lease_token=?`,
  ).bind(now, scope.tenantId, scope.workspaceId, scope.provider, leaseToken).run();
}

function dueEventFromRow(row: Record<string, unknown>): SyncInboundEventRef | null {
  return validRefOrNull({
    kind: SYNC_INBOUND_QUEUE_KIND,
    v: SYNC_INBOUND_QUEUE_VERSION,
    provider: row.provider,
    tenantId: row.tenant_id,
    workspaceId: row.workspace_id,
    connectionId: row.connection_id,
    eventId: row.event_id,
    externalWorkspaceId: row.external_workspace_id,
  });
}

/**
 * Read the authoritative oldest-first due set for one leased workspace. Queue
 * message ordering is intentionally irrelevant here.
 */
export async function selectDueSyncInboundEvents(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: SyncWorkspaceScope,
  options: { now?: number; eventLeaseMs?: number; limit?: number } = {},
): Promise<SyncInboundEventRef[]> {
  const now = options.now ?? Date.now();
  const eventLeaseMs = boundedInteger(options.eventLeaseMs, DEFAULT_SYNC_EVENT_LEASE_MS, 1_000, 10 * 60_000);
  const limit = boundedInteger(options.limit, DEFAULT_SYNC_EVENTS_PER_WORKSPACE, 1, SYNC_QUEUE_MAX_EVENTS_PER_WORKSPACE);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT provider,external_workspace_id,event_id,connection_id,tenant_id,workspace_id
     FROM sync_inbound_events
     WHERE provider=? AND external_workspace_id=? AND tenant_id=? AND workspace_id=? AND attempts<8 AND
       (status IN ('received','failed') OR (status='processing' AND COALESCE(processing_at,0) <= ?))
     ORDER BY received_at ASC, event_id ASC
     LIMIT ?`,
  ).bind(scope.provider, scope.externalWorkspaceId, scope.tenantId, scope.workspaceId, now - eventLeaseMs, limit)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map(dueEventFromRow).filter((row): row is SyncInboundEventRef => row !== null);
}

function refKey(ref: SyncInboundEventRefInput): string {
  return `${ref.provider}\0${ref.externalWorkspaceId}\0${ref.eventId}`;
}

function groupKey(ref: SyncInboundEventRef): string {
  return `${ref.provider}\0${ref.tenantId}\0${ref.workspaceId}\0${ref.externalWorkspaceId}`;
}

async function processWorkspaceGroup(
  env: Env,
  scope: SyncWorkspaceScope,
  options: SyncInboundBatchOptions,
): Promise<SyncWorkspaceIngestResult> {
  const result: SyncWorkspaceIngestResult = {
    ...scope,
    leaseAcquired: false,
    leaseLost: false,
    selectedEvents: 0,
    succeededEvents: 0,
    failedEvents: 0,
    errorCount: 0,
    outcome: "no-due-events",
  };
  const processor = options.processors[scope.provider];
  if (!processor) {
    result.outcome = "processor-missing";
    result.errorCount = 1;
    return result;
  }

  const now = options.now ?? Date.now;
  const leaseMs = leaseMsOrDefault(options.leaseMs);
  const lease = await acquireSyncWorkspaceIngestLease(env, scope, { now: now(), leaseMs });
  if (!lease) {
    result.outcome = "lease-unavailable";
    return result;
  }
  result.leaseAcquired = true;
  let leaseUntil = lease.leaseUntil;

  try {
    const due = await selectDueSyncInboundEvents(env, scope, {
      now: now(),
      eventLeaseMs: options.eventLeaseMs,
      limit: options.maxEventsPerWorkspace,
    });
    result.selectedEvents = due.length;
    for (const event of due) {
      try {
        await processor(env, event);
        result.succeededEvents += 1;
      } catch {
        // Provider processors mark their own event failed/dead where possible. If
        // they crash before doing so, the per-event processing lease expires in D1.
        result.failedEvents += 1;
      }

      const at = now();
      const renewBefore = Math.max(1_000, Math.floor(leaseMs / 3));
      if (at + renewBefore >= leaseUntil) {
        lease.leaseUntil = at + leaseMs;
        if (!await extendSyncWorkspaceIngestLease(env, scope, lease, at)) {
          result.leaseLost = true;
          result.outcome = "lease-lost";
          break;
        }
        leaseUntil = lease.leaseUntil;
      }
    }
    if (!result.leaseLost) result.outcome = due.length > 0 ? "processed" : "no-due-events";
  } catch {
    result.errorCount += 1;
    result.outcome = "query-failed";
  } finally {
    await releaseSyncWorkspaceIngestLease(env, scope, lease.leaseToken, now()).catch(() => {});
  }
  return result;
}

/**
 * Process one set of queue hints, grouped by provider+workspace. Every group is
 * serialized by its D1 lease and capped independently, so a hot workspace cannot
 * consume an unbounded consumer invocation while other workspaces wait.
 */
export async function processSyncInboundEventRefs(
  env: Env,
  inputs: readonly SyncInboundEventRefInput[],
  options: SyncInboundBatchOptions,
): Promise<SyncInboundRefsResult> {
  const groups = new Map<string, SyncWorkspaceScope>();
  const uniqueHints = new Map<string, SyncInboundEventRef>();
  const aggregate: SyncInboundRefsResult = {
    workspaceResults: [],
    invalidRefs: 0,
    unscopedRefs: 0,
    duplicateHints: 0,
    unexpectedErrors: 0,
  };

  for (const input of inputs) {
    let ref: SyncInboundEventRef | null = null;
    try {
      ref = syncInboundEventRef(input);
    } catch {
      aggregate.invalidRefs += 1;
      continue;
    }
    const hint = refKey(ref);
    const existing = uniqueHints.get(hint);
    if (existing) {
      aggregate.duplicateHints += 1;
      // A scoped duplicate is strictly more useful than an unscoped pre-connection
      // hint, regardless of the order the queue delivered them in.
      if ((!existing.tenantId || !existing.workspaceId) && ref.tenantId && ref.workspaceId) uniqueHints.set(hint, ref);
      continue;
    }
    uniqueHints.set(hint, ref);
  }

  for (const ref of uniqueHints.values()) {
    if (!ref.tenantId || !ref.workspaceId) {
      // Unscoped rows can occur for events received before a connection exists.
      // They stay durable for the normal D1 retry path; there is no safe lease key.
      aggregate.unscopedRefs += 1;
      continue;
    }
    const key = groupKey(ref);
    if (!groups.has(key)) {
      groups.set(key, {
        tenantId: ref.tenantId,
        workspaceId: ref.workspaceId,
        provider: ref.provider,
        externalWorkspaceId: ref.externalWorkspaceId,
      });
    }
  }

  for (const scope of groups.values()) {
    try {
      aggregate.workspaceResults.push(await processWorkspaceGroup(env, scope, options));
    } catch {
      aggregate.unexpectedErrors += 1;
    }
  }
  return aggregate;
}

/**
 * Batch consumer helper. Valid and malformed sync hints are acked after the
 * bounded scheduling pass because the raw D1 rows own recovery. Foreign shared-
 * queue messages are neither acked nor retried here; their owning consumer must
 * handle them.
 */
export async function processSyncInboundQueueBatch(
  batch: SyncQueueBatchLike,
  env: Env,
  options: SyncInboundBatchOptions,
): Promise<SyncInboundQueueBatchResult> {
  const refs: SyncInboundEventRef[] = [];
  const ownedMessages: Array<{ ack(): void }> = [];
  let malformedSyncMessages = 0;
  let foreignMessages = 0;

  for (const message of batch.messages) {
    const classified = classifySyncInboundQueueMessage(message.body);
    if (classified.type === "sync") {
      refs.push(classified.ref);
      ownedMessages.push(message);
    } else if (classified.type === "malformed-sync") {
      malformedSyncMessages += 1;
      ownedMessages.push(message);
    } else {
      foreignMessages += 1;
    }
  }

  const processed = await processSyncInboundEventRefs(env, refs, options);
  let ackedMessages = 0;
  for (const message of ownedMessages) {
    try {
      message.ack();
      ackedMessages += 1;
    } catch {
      // Cloudflare treats acknowledgement as idempotent; fixture failures are not processing failures.
    }
  }
  return { ...processed, malformedSyncMessages, foreignMessages, ackedMessages };
}

export const SYNC_INGEST_QUEUE_NAMES = ["shiba-ingest", "shiba-ingest-dogfood"] as const;

/** Provider adapter for the production queue consumer; kept lazy to avoid ingress/module cycles. */
export async function processSyncInboundEventWithProvider(env: Env, event: SyncInboundEventRef): Promise<void> {
  if (event.provider === "slack") {
    const { processSlackInboundEvent } = await import("./slack-sync.js");
    await processSlackInboundEvent(env, "slack", event.externalWorkspaceId, event.eventId);
    return;
  }
  const { processTeamsInboundEvent } = await import("./teams-sync.js");
  await processTeamsInboundEvent(env, "teams", event.eventId);
}

/**
 * Register sync handling on the shared ingest queue. Registration is per
 * message because `platform/queues.ts` owns the public dispatcher; ordering and
 * fairness still come from the lease-aware batch helper above. Foreign messages
 * return immediately so the knowledge ingest handler can own them.
 */
export function registerSyncQueueConsumers(queueNames: readonly string[] = SYNC_INGEST_QUEUE_NAMES): void {
  const processors = {
    slack: processSyncInboundEventWithProvider,
    teams: processSyncInboundEventWithProvider,
  } satisfies Record<SyncProvider, SyncInboundEventProcessor>;
  for (const queueName of queueNames) {
    registerQueueHandler(queueName, async (message, env) => {
      const ref = parseSyncInboundQueueMessage(message.body);
      if (!ref) return;
      await processSyncInboundEventRefs(env, [ref], { processors });
    });
  }
}

function backfillPriority(state: SyncLinkState): "live-recovery" | "history" | null {
  if (state === "catching-up") return "live-recovery";
  if (state === "history") return "history";
  return null;
}

function maxBackfillLinks(value: number | undefined): number {
  return boundedInteger(value, DEFAULT_SYNC_BACKFILL_LINKS_PER_TICK, 1, SYNC_BACKFILL_MAX_LINKS_PER_TICK);
}

/**
 * Pure due-work planner. `catching-up` represents live continuity repair and is
 * ordered before `history`; least-recently-updated ordering is round-robin
 * because provider processors update cursor/state after each worked page.
 */
export function planSyncBackfillLinks(
  candidates: readonly SyncBackfillCandidate[],
  options: { now?: number; maxLinks?: number } = {},
): PlannedSyncBackfillLink[] {
  const now = options.now ?? Date.now();
  return candidates
    .map((candidate) => ({ ...candidate, priority: backfillPriority(candidate.state) }))
    .filter((candidate): candidate is PlannedSyncBackfillLink =>
      candidate.priority !== null && (candidate.retryAfterAt === null || candidate.retryAfterAt <= now)
    )
    .sort((left, right) => {
      const priority = (left.priority === "live-recovery" ? 0 : 1) - (right.priority === "live-recovery" ? 0 : 1);
      return priority || left.updatedAt - right.updatedAt || left.linkId.localeCompare(right.linkId);
    })
    .slice(0, maxBackfillLinks(options.maxLinks));
}

/** Select bounded due channel-link backfill work for one scheduler tick. */
export async function selectDueSyncBackfillLinks(
  env: Pick<Env, "AGENT_AUDIT">,
  options: SyncBackfillSelectionOptions = {},
): Promise<PlannedSyncBackfillLink[]> {
  const now = options.now ?? Date.now();
  const values: unknown[] = [now];
  const filters = [
    "l.active=1",
    "l.state IN ('catching-up','history')",
    "(l.retry_after_at IS NULL OR l.retry_after_at <= ?)",
  ];
  if (options.tenantId) {
    filters.push("l.tenant_id=?");
    values.push(options.tenantId);
  }
  if (options.workspaceId) {
    filters.push("l.workspace_id=?");
    values.push(options.workspaceId);
  }
  if (options.provider) {
    filters.push("l.provider=?");
    values.push(options.provider);
  }
  values.push(maxBackfillLinks(options.maxLinks));
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT l.provider,l.tenant_id,l.workspace_id,l.connection_id,l.link_id,l.external_channel_id,l.state,
       l.history_complete,l.retry_after_at,l.updated_at
     FROM sync_channel_links l
     WHERE ${filters.join(" AND ")}
     ORDER BY CASE WHEN l.state='catching-up' THEN 0 ELSE 1 END, l.updated_at ASC, l.link_id ASC
     LIMIT ?`,
  ).bind(...values).all<Record<string, unknown>>();
  const candidates = (rows.results ?? []).map((row): SyncBackfillCandidate => ({
    provider: row.provider === "teams" ? "teams" : "slack",
    tenantId: String(row.tenant_id),
    workspaceId: String(row.workspace_id),
    connectionId: String(row.connection_id),
    linkId: String(row.link_id),
    externalChannelId: String(row.external_channel_id),
    state: String(row.state) as SyncLinkState,
    historyComplete: Number(row.history_complete) === 1,
    retryAfterAt: row.retry_after_at === null || row.retry_after_at === undefined ? null : Number(row.retry_after_at),
    updatedAt: Number(row.updated_at),
  }));
  return planSyncBackfillLinks(candidates, { now, maxLinks: options.maxLinks });
}

/**
 * Run one bounded scheduler tick through the injected provider processor. The
 * helper catches per-link failures so one bad link does not deny the rest of the
 * round-robin tick; processors own durable error/cursor state for their links.
 */
export async function runSyncBackfillTick(env: Env, options: SyncBackfillTickOptions): Promise<SyncBackfillTickResult> {
  const items = await selectDueSyncBackfillLinks(env, {
    now: options.now?.() ?? Date.now(),
    maxLinks: options.maxLinks,
    tenantId: options.tenantId,
    workspaceId: options.workspaceId,
    provider: options.provider,
  });
  let succeeded = 0;
  let failed = 0;
  for (const item of items) {
    try {
      await options.processLink(env, item);
      succeeded += 1;
    } catch {
      failed += 1;
    }
  }
  return { selected: items.length, attempted: items.length, succeeded, failed, items };
}

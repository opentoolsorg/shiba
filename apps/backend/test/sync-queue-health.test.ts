import { slackSyncHealthSchema } from "@shiba/shared";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import {
  categorizeSyncLinkReason,
  computeSyncProviderHealth,
  SYNC_HEALTH_REMEDIATION,
} from "../src/sync-health.js";
import {
  acquireSyncWorkspaceIngestLease,
  enqueueSyncInboundEvent,
  enqueueSyncInboundEventDetailed,
  extendSyncWorkspaceIngestLease,
  planSyncBackfillLinks,
  processSyncInboundEventRefs,
  processSyncInboundQueueBatch,
  releaseSyncWorkspaceIngestLease,
  runSyncBackfillTick,
  selectDueSyncInboundEvents,
  syncInboundEventRef,
  type SyncBackfillCandidate,
  type SyncInboundEventProcessor,
  type SyncInboundEventRefInput,
  type SyncProvider,
  type SyncQueueBatchLike,
} from "../src/sync-queue.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

type Sqlite = ReturnType<typeof customAgentD1>["sqlite"];

const tenantId = "tenant_sync_test";
const workspaceId = "ws_sync_test";
const connectionId = "conn_sync_test";
const now = 1_700_000_000_000;
const hour = 60 * 60 * 1000;

function fixture() {
  const { database, sqlite } = customAgentD1();
  return { env: { AGENT_AUDIT: database } as Env, database, sqlite };
}

function ref(input: Partial<SyncInboundEventRefInput> & Pick<SyncInboundEventRefInput, "eventId">): SyncInboundEventRefInput {
  return {
    provider: "slack",
    tenantId,
    workspaceId,
    connectionId,
    externalWorkspaceId: "T_SYNC",
    ...input,
  };
}

function insertInboundEvent(sqlite: Sqlite, input: {
  eventId: string;
  status?: string;
  receivedAt?: number;
  attempts?: number;
  processingAt?: number | null;
  provider?: SyncProvider;
  tenant?: string | null;
  workspace?: string | null;
  externalWorkspaceId?: string;
  connection?: string | null;
  payload?: string;
}) {
  sqlite.prepare(
    `INSERT INTO sync_inbound_events
       (provider,external_workspace_id,event_id,connection_id,tenant_id,workspace_id,payload_json,status,attempts,processing_at,error,received_at,processed_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    input.provider ?? "slack",
    input.externalWorkspaceId ?? "T_SYNC",
    input.eventId,
    input.connection === undefined ? connectionId : input.connection,
    input.tenant === undefined ? tenantId : input.tenant,
    input.workspace === undefined ? workspaceId : input.workspace,
    input.payload ?? "{}",
    input.status ?? "received",
    input.attempts ?? 0,
    input.processingAt ?? null,
    null,
    input.receivedAt ?? now,
    null,
  );
}

function markingProcessor(calls: string[], failures: ReadonlySet<string> = new Set()): SyncInboundEventProcessor {
  return async (env, event) => {
    const key = `${event.externalWorkspaceId}:${event.eventId}`;
    calls.push(key);
    if (failures.has(event.eventId)) throw new Error("processor failed");
    await env.AGENT_AUDIT.prepare(
      "UPDATE sync_inbound_events SET status='processed',processed_at=? WHERE provider=? AND external_workspace_id=? AND event_id=?",
    ).bind(now, event.provider, event.externalWorkspaceId, event.eventId).run();
  };
}

function insertConnection(sqlite: Sqlite, input: { id?: string; provider?: SyncProvider; workspace?: string; externalWorkspaceId?: string; status?: string } = {}) {
  sqlite.prepare(
    `INSERT INTO sync_connections
       (connection_id,tenant_id,workspace_id,provider,external_workspace_id,installation_id,status,auto_link,connected_by_user_id,connected_at,updated_at,disconnected_at,last_error)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    input.id ?? connectionId,
    tenantId,
    input.workspace ?? workspaceId,
    input.provider ?? "slack",
    input.externalWorkspaceId ?? "T_SYNC",
    "installation-test",
    input.status ?? "connected",
    0,
    "owner@example.com",
    now - 10 * hour,
    now - 10 * hour,
    null,
    null,
  );
}

function insertChannelLink(sqlite: Sqlite, input: {
  linkId: string;
  state: string;
  updatedAt?: number;
  retryAfterAt?: number | null;
  lastError?: string | null;
  lastEventAt?: number | null;
  provider?: SyncProvider;
  active?: number;
}) {
  const updatedAt = input.updatedAt ?? now;
  sqlite.prepare(
    `INSERT INTO sync_channel_links
       (link_id,tenant_id,workspace_id,provider,connection_id,external_channel_id,external_channel_name,room_id,state,active,auto_linked,history_percent,history_complete,retry_after_at,last_event_at,last_error,created_by_user_id,created_at,updated_at,unlinked_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    input.linkId,
    tenantId,
    workspaceId,
    input.provider ?? "slack",
    connectionId,
    `C-${input.linkId}`,
    null,
    `room-${input.linkId}`,
    input.state,
    input.active ?? 1,
    0,
    input.state === "syncing" ? 100 : 20,
    input.state === "syncing" ? 1 : 0,
    input.retryAfterAt ?? null,
    input.lastEventAt ?? null,
    input.lastError ?? null,
    "owner@example.com",
    updatedAt,
    updatedAt,
    null,
  );
}

function insertMemberAccount(sqlite: Sqlite) {
  sqlite.prepare(
    `INSERT INTO sync_member_accounts
       (member_account_id,tenant_id,workspace_id,provider,connection_id,external_workspace_id,user_id,native_account_id,external_user_id,scopes_json,status,dm_opt_in,token_key_id,token_cipher,created_at,updated_at,revoked_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    "member-1", tenantId, workspaceId, "slack", connectionId, "T_SYNC", "ana@example.com", "native-ana", "UANA",
    '["chat:write"]', "active", 1, "key-secret", "token-cipher-secret", now - hour, now - hour, null,
  );
}

function insertDmLink(sqlite: Sqlite, input: {
  id: string;
  state: string;
  active?: number;
  retryAfterAt?: number | null;
  lastError?: string | null;
  lastEventAt?: number | null;
  updatedAt?: number;
}) {
  const updatedAt = input.updatedAt ?? now;
  sqlite.prepare(
    `INSERT INTO sync_dm_links
       (dm_link_id,tenant_id,workspace_id,provider,connection_id,member_account_id,user_id,external_conversation_id,external_conversation_name,room_id,state,active,history_percent,history_complete,retry_after_at,last_event_at,last_polled_at,last_error,created_at,updated_at,unlinked_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    input.id,
    tenantId,
    workspaceId,
    "slack",
    connectionId,
    "member-1",
    "ana@example.com",
    `D-${input.id}`,
    null,
    `dm-room-${input.id}`,
    input.state,
    input.active ?? 1,
    input.state === "syncing" ? 100 : 20,
    input.state === "syncing" ? 1 : 0,
    input.retryAfterAt ?? null,
    input.lastEventAt ?? null,
    null,
    input.lastError ?? null,
    updatedAt,
    updatedAt,
    null,
  );
}

function insertOutboundMessage(sqlite: Sqlite, status: string, suffix: string) {
  sqlite.prepare(
    `INSERT INTO sync_outbound_messages
       (outbound_id,tenant_id,workspace_id,provider,connection_id,link_id,room_id,message_id,member_account_id,external_channel_id,thread_root_message_id,body,status,external_message_id,error,created_at,updated_at,sent_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    `out-${suffix}`, tenantId, workspaceId, "slack", connectionId, "link-rate", "room-link-rate", `message-${suffix}`, "member-1", "C-link-rate",
    null, "outbound body", status, null, null, now - hour, now - hour, null,
  );
}

function insertOutboundOperation(sqlite: Sqlite, status: string, suffix: string) {
  sqlite.prepare(
    `INSERT INTO sync_outbound_operations
       (operation_id,tenant_id,workspace_id,provider,connection_id,link_id,dm_link_id,room_id,message_id,member_account_id,external_channel_id,external_message_id,kind,operation_key,payload_json,status,error,created_at,updated_at,sent_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    `op-${suffix}`, tenantId, workspaceId, "slack", connectionId, "link-rate", null, "room-link-rate", `message-${suffix}`, "member-1", "C-link-rate", null,
    "edit", `operation-${suffix}`, '{"downloadUrl":"url_private-secret"}', status, null, now - hour, now - hour, null,
  );
}

describe("sync inbound queue enqueue", () => {
  it("sends only a lightweight scoped reference through the platform queue wrapper", async () => {
    const { database } = fixture();
    const sent: unknown[] = [];
    const env = {
      AGENT_AUDIT: database,
      INGEST_QUEUE: { send: vi.fn(async (message: unknown) => { sent.push(message); }) },
    } as unknown as Env;
    const input = ref({ eventId: "EvQueue" });
    await expect(enqueueSyncInboundEvent(env, input)).resolves.toBe(true);
    expect(sent).toHaveLength(1);
    const message = sent[0] as { kind: string; v: number; body: Record<string, unknown> };
    expect(message).toMatchObject({ kind: "INGEST_QUEUE", v: 1 });
    expect(message.body).toMatchObject({
      kind: "sync-inbound-event",
      v: 1,
      provider: "slack",
      tenantId,
      workspaceId,
      connectionId,
      eventId: "EvQueue",
      externalWorkspaceId: "T_SYNC",
    });
    expect(message.body).not.toHaveProperty("payload");
    expect(message.body).not.toHaveProperty("payloadJson");
    expect(message.body).not.toHaveProperty("token");
    expect(message.body).not.toHaveProperty("clientState");
  });

  it("uses documented inline fallback when the queue is absent or send fails", async () => {
    const { env } = fixture();
    const inlineFallback = vi.fn(async () => {});
    const missing = await enqueueSyncInboundEventDetailed(env, ref({ eventId: "EvNoQueue" }), { inlineFallback });
    expect(missing).toMatchObject({
      delivery: "inline",
      queueConfigured: false,
      queueSendFailed: false,
      inlineFallbackAttempted: true,
      inlineFallbackSucceeded: true,
    });
    expect(inlineFallback).toHaveBeenCalledTimes(1);

    const failingEnv = {
      ...env,
      INGEST_QUEUE: { send: vi.fn(async () => { throw new Error("queue unavailable"); }) },
    } as unknown as Env;
    const failedSend = await enqueueSyncInboundEventDetailed(failingEnv, ref({ eventId: "EvFailedQueue" }), { inlineFallback });
    expect(failedSend).toMatchObject({ delivery: "inline", queueConfigured: true, queueSendFailed: true });

    const failingFallback = vi.fn(async () => { throw new Error("processor failed"); });
    const deferred = await enqueueSyncInboundEventDetailed(env, ref({ eventId: "EvDeferred" }), { inlineFallback: failingFallback });
    expect(deferred).toMatchObject({ delivery: "deferred", inlineFallbackAttempted: true, inlineFallbackSucceeded: false });
    await expect(enqueueSyncInboundEvent(env, ref({ eventId: "EvBoolean" }))).resolves.toBe(false);
  });
});

describe("sync inbound queue consumer", () => {
  it("processes D1 oldest-first, caps each workspace fairly, dedupes hints, and releases leases", async () => {
    const { env, sqlite } = fixture();
    for (const [eventId, receivedAt] of [["e1", 200], ["e2", 100], ["e3", 300], ["e4", 400]] as const) {
      insertInboundEvent(sqlite, { eventId, receivedAt, externalWorkspaceId: "T_A", workspace: "ws_a" });
    }
    insertInboundEvent(sqlite, { eventId: "b1", receivedAt: 150, externalWorkspaceId: "T_B", workspace: "ws_b" });

    const calls: string[] = [];
    const result = await processSyncInboundEventRefs(env, [
      ref({ eventId: "e4", workspaceId: "ws_a", externalWorkspaceId: "T_A" }),
      ref({ eventId: "e2", workspaceId: "ws_a", externalWorkspaceId: "T_A" }),
      ref({ eventId: "e4", workspaceId: "ws_a", externalWorkspaceId: "T_A" }),
      ref({ eventId: "b1", workspaceId: "ws_b", externalWorkspaceId: "T_B" }),
    ], {
      processors: { slack: markingProcessor(calls) },
      now: () => now,
      maxEventsPerWorkspace: 2,
    });

    expect(calls[0]).toBe("T_A:e2");
    expect(calls.slice(0, 2).some((key) => key === "T_A:e1" || key === "T_A:e3")).toBe(true);
    expect(calls[2]).toBe("T_B:b1");
    expect(result.duplicateHints).toBe(1);
    expect(result.workspaceResults).toHaveLength(2);
    expect(result.workspaceResults[0]).toMatchObject({ leaseAcquired: true, selectedEvents: 2, succeededEvents: 2 });
    expect(result.workspaceResults[1]).toMatchObject({ leaseAcquired: true, selectedEvents: 1, succeededEvents: 1 });
    expect(sqlite.prepare("SELECT status FROM sync_inbound_events WHERE event_id='e3'").get()?.status).toBe("received");
    expect(sqlite.prepare("SELECT status FROM sync_inbound_events WHERE event_id='e4'").get()?.status).toBe("received");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM sync_workspace_ingest_leases WHERE lease_until=0").get()?.count).toBe(2);
  });

  it("selects received, failed, and expired processing rows but not terminal, fresh, or exhausted rows", async () => {
    const { env, sqlite } = fixture();
    insertInboundEvent(sqlite, { eventId: "due-received", receivedAt: 100 });
    insertInboundEvent(sqlite, { eventId: "due-failed", status: "failed", receivedAt: 200, attempts: 1 });
    insertInboundEvent(sqlite, { eventId: "due-stale", status: "processing", receivedAt: 300, attempts: 2, processingAt: now - 61_000 });
    insertInboundEvent(sqlite, { eventId: "fresh-processing", status: "processing", receivedAt: 400, processingAt: now - 1_000 });
    insertInboundEvent(sqlite, { eventId: "processed", status: "processed", receivedAt: 500 });
    insertInboundEvent(sqlite, { eventId: "dead", status: "dead", receivedAt: 600 });
    insertInboundEvent(sqlite, { eventId: "exhausted", receivedAt: 700, attempts: 8 });

    const due = await selectDueSyncInboundEvents(env, {
      tenantId,
      workspaceId,
      provider: "slack",
      externalWorkspaceId: "T_SYNC",
    }, { now, limit: 10 });
    expect(due.map((event) => event.eventId)).toEqual(["due-received", "due-failed", "due-stale"]);
  });

  it("does not steal an active workspace lease but still processes another workspace", async () => {
    const { env, sqlite } = fixture();
    insertInboundEvent(sqlite, { eventId: "blocked", externalWorkspaceId: "T_A", workspace: "ws_a" });
    insertInboundEvent(sqlite, { eventId: "free", externalWorkspaceId: "T_B", workspace: "ws_b" });
    sqlite.prepare(
      `INSERT INTO sync_workspace_ingest_leases (tenant_id,workspace_id,provider,external_workspace_id,lease_token,lease_until,updated_at)
       VALUES (?,?,?,?,?,?,?)`,
    ).run(tenantId, "ws_a", "slack", "T_A", "other-owner", now + 60_000, now);

    const calls: string[] = [];
    const result = await processSyncInboundEventRefs(env, [
      ref({ eventId: "blocked", workspaceId: "ws_a", externalWorkspaceId: "T_A" }),
      ref({ eventId: "free", workspaceId: "ws_b", externalWorkspaceId: "T_B" }),
    ], { processors: { slack: markingProcessor(calls) }, now: () => now });

    expect(calls).toEqual(["T_B:free"]);
    expect(result.workspaceResults[0]).toMatchObject({ workspaceId: "ws_a", leaseAcquired: false, outcome: "lease-unavailable" });
    expect(result.workspaceResults[1]).toMatchObject({ workspaceId: "ws_b", leaseAcquired: true, outcome: "processed" });
  });

  it("extends and releases only the owned lease token", async () => {
    const { env, sqlite } = fixture();
    const scope = { tenantId, workspaceId, provider: "slack" as const, externalWorkspaceId: "T_SYNC" };
    const lease = await acquireSyncWorkspaceIngestLease(env, scope, { now, leaseMs: 5_000 });
    expect(lease).not.toBeNull();
    if (!lease) return;
    lease.leaseUntil = now + 9_000;
    await expect(extendSyncWorkspaceIngestLease(env, scope, lease, now + 1_000)).resolves.toBe(true);
    expect(sqlite.prepare("SELECT lease_until FROM sync_workspace_ingest_leases").get()?.lease_until).toBe(now + 9_000);
    await releaseSyncWorkspaceIngestLease(env, scope, "wrong-token", now + 2_000);
    expect(sqlite.prepare("SELECT lease_until FROM sync_workspace_ingest_leases").get()?.lease_until).toBe(now + 9_000);
    await releaseSyncWorkspaceIngestLease(env, scope, lease.leaseToken, now + 3_000);
    expect(sqlite.prepare("SELECT lease_until FROM sync_workspace_ingest_leases").get()?.lease_until).toBe(0);
  });

  it("acks owned sync hints, ignores foreign shared-queue messages, and keeps malformed hints harmless", async () => {
    const { env, sqlite } = fixture();
    insertInboundEvent(sqlite, { eventId: "EvBatch" });
    const validAck = vi.fn();
    const malformedAck = vi.fn();
    const foreignAck = vi.fn();
    const validRef = syncInboundEventRef(ref({ eventId: "EvBatch" }));
    const batch: SyncQueueBatchLike = {
      messages: [
        { body: { kind: "INGEST_QUEUE", v: 1, body: validRef }, ack: validAck },
        { body: { kind: "sync-inbound-event", v: 1 }, ack: malformedAck },
        { body: { kind: "INGEST_QUEUE", v: 1, body: { jobId: "knowledge-job" } }, ack: foreignAck },
      ],
    };
    const calls: string[] = [];
    const result = await processSyncInboundQueueBatch(batch, env, {
      processors: { slack: markingProcessor(calls) },
      now: () => now,
    });
    expect(calls).toEqual(["T_SYNC:EvBatch"]);
    expect(result).toMatchObject({ malformedSyncMessages: 1, foreignMessages: 1, ackedMessages: 2 });
    expect(validAck).toHaveBeenCalledTimes(1);
    expect(malformedAck).toHaveBeenCalledTimes(1);
    expect(foreignAck).not.toHaveBeenCalled();
    expect(sqlite.prepare("SELECT status FROM sync_inbound_events WHERE event_id='EvBatch'").get()?.status).toBe("processed");
  });
});

describe("sync backfill planner", () => {
  const candidate = (linkId: string, state: SyncBackfillCandidate["state"], updatedAt: number, retryAfterAt: number | null = null): SyncBackfillCandidate => ({
    provider: "slack",
    tenantId,
    workspaceId,
    connectionId,
    linkId,
    externalChannelId: `C-${linkId}`,
    state,
    historyComplete: false,
    retryAfterAt,
    updatedAt,
  });

  it("prioritizes live recovery before history, uses least-recent ordering, and excludes future retries", () => {
    const planned = planSyncBackfillLinks([
      candidate("history-oldest", "history", 10),
      candidate("live-newer", "catching-up", 300),
      candidate("live-older", "catching-up", 200),
      candidate("future-rate-limit", "catching-up", 5, now + hour),
      candidate("history-newer", "history", 100),
      candidate("errored", "error", 1),
    ], { now, maxLinks: 4 });
    expect(planned.map((item) => item.linkId)).toEqual(["live-older", "live-newer", "history-oldest", "history-newer"]);
    expect(planned[0]?.priority).toBe("live-recovery");
    expect(planned[2]?.priority).toBe("history");
  });

  it("selects a bounded round-robin tick and continues after one injected processor failure", async () => {
    const { env, sqlite } = fixture();
    insertConnection(sqlite);
    insertChannelLink(sqlite, { linkId: "history-old", state: "history", updatedAt: 50 });
    insertChannelLink(sqlite, { linkId: "live-new", state: "catching-up", updatedAt: 100 });
    insertChannelLink(sqlite, { linkId: "live-old", state: "catching-up", updatedAt: 300 });
    insertChannelLink(sqlite, { linkId: "future", state: "catching-up", updatedAt: 10, retryAfterAt: now + hour });
    insertChannelLink(sqlite, { linkId: "errored", state: "error", updatedAt: 20 });

    const calls: string[] = [];
    const result = await runSyncBackfillTick(env, {
      now: () => now,
      maxLinks: 3,
      processLink: async (_env, item) => {
        calls.push(item.linkId);
        if (item.linkId === "live-old") throw new Error("provider failed");
      },
    });
    expect(calls).toEqual(["live-new", "live-old", "history-old"]);
    expect(result).toMatchObject({ selected: 3, attempted: 3, succeeded: 2, failed: 1 });
  });
});

describe("sync provider health", () => {
  it("returns serializable exact counts, reason categories, remediation, and no secret material", async () => {
    const { env, sqlite } = fixture();
    insertConnection(sqlite);
    insertMemberAccount(sqlite);

    const inboundSpecs = [
      ["e-received-1", "received", now - hour],
      ["e-received-2", "received", now - 2 * hour],
      ["e-processing", "processing", now - 3 * hour],
      ["e-failed", "failed", now - 4 * hour],
      ["e-dead", "dead", now - 5 * hour],
      ["e-processed", "processed", now - 6 * hour],
      ["e-ignored", "ignored", now - 7 * hour],
      ["e-old-received", "received", now - 25 * hour],
    ] as const;
    for (const [eventId, status, receivedAt] of inboundSpecs) {
      insertInboundEvent(sqlite, { eventId, status, receivedAt, payload: '{"secret":"payload-secret"}' });
    }
    insertInboundEvent(sqlite, { eventId: "noise-teams", provider: "teams", externalWorkspaceId: "T_TEAM", receivedAt: now - hour });
    insertInboundEvent(sqlite, { eventId: "noise-workspace", workspace: "ws_other", externalWorkspaceId: "T_OTHER", receivedAt: now - hour });

    insertChannelLink(sqlite, { linkId: "link-rate", state: "catching-up", retryAfterAt: now + hour, lastError: "Slack rate limited.", lastEventAt: now - 2 * hour });
    insertChannelLink(sqlite, { linkId: "link-paused", state: "paused" });
    insertChannelLink(sqlite, { linkId: "link-error", state: "error", lastError: "Provider permission denied." });
    insertChannelLink(sqlite, { linkId: "link-sync", state: "syncing", lastEventAt: now - 30 * 60_000 });
    sqlite.prepare("UPDATE sync_channel_links SET graph_client_state_hash=? WHERE link_id=?").run("client-state-secret", "link-rate");

    insertDmLink(sqlite, { id: "dm-rate", state: "catching-up", retryAfterAt: now + 2 * hour, lastEventAt: now - 10 * 60_000 });
    insertDmLink(sqlite, { id: "dm-consent", state: "paused", lastError: "DM sync consent revoked." });
    insertDmLink(sqlite, { id: "dm-member", state: "error", lastError: "External account disconnected." });
    insertDmLink(sqlite, { id: "dm-unlinked", state: "unlinked", active: 0 });

    for (const status of ["pending", "sending", "unknown", "blocked", "failed", "sent"] as const) insertOutboundMessage(sqlite, status, `message-${status}`);
    for (const status of ["pending", "sending", "unknown", "blocked", "failed", "unsupported", "sent"] as const) insertOutboundOperation(sqlite, status, `operation-${status}`);

    const health = await computeSyncProviderHealth(env, { tenantId, workspaceId, provider: "slack", now });
    expect(health.eventVolume24h).toBe(7);
    expect(health.eventVolumeSinceStart).toBe(8);
    expect(health.events24h).toMatchObject({ received: 2, processing: 1, failed: 1, dead: 1, processed: 1, ignored: 1 });
    expect(health.eventsSinceStart).toMatchObject({ received: 3, processing: 1, failed: 1, dead: 1, processed: 1, ignored: 1 });
    expect(health.inboundPending).toBe(3);
    expect(health.inboundBacklog).toBe(5);
    expect(health.inboundDead).toBe(1);

    expect(health.outbound.messages).toMatchObject({ pending: 1, sending: 1, unknown: 1, blocked: 1, failed: 1, sent: 1 });
    expect(health.outbound.operations).toMatchObject({ pending: 1, sending: 1, unknown: 1, blocked: 1, failed: 1, unsupported: 1, sent: 1 });
    expect(health.outbound.total).toMatchObject({ pending: 2, sending: 2, unknown: 2, blocked: 2, failed: 2, unsupported: 1 });
    expect(health.outboundPending).toBe(2);
    expect(health.outboundSending).toBe(2);
    expect(health.outboundUnknown).toBe(2);
    expect(health.outboundBlocked).toBe(2);
    expect(health.outboundFailed).toBe(2);
    expect(health.operationPending).toBe(1);
    expect(health.operationUnsupported).toBe(1);

    expect(health.channelLinkStates).toMatchObject({ syncing: 1, catchingUp: 1, paused: 1, error: 1 });
    expect(health.dmLinkStates).toMatchObject({ catchingUp: 1, paused: 1, error: 1 });
    expect(health.dmLinksTotal).toBe(3);
    expect(health.dmLinksPaused).toBe(1);
    expect(health.rateLimitedLinks).toBe(1);
    expect(health.rateLimitedDmLinks).toBe(1);
    expect(health.rateLimited.map((link) => link.linkId).sort()).toEqual(["dm-rate", "link-rate"]);
    expect(health.rateLimited.find((link) => link.linkId === "dm-rate")?.retryAfterAt).toBe(now + 2 * hour);
    expect(health.pausedLinks).toBe(1);
    expect(health.errorLinks).toBe(1);
    expect(health.attentionReasonCounts).toMatchObject({
      "operator-paused": 1,
      "provider-error": 1,
      "consent-revoked": 1,
      "member-disconnected": 1,
    });
    expect(health.lastInboundEventAt).toBe(now - hour);
    expect(health.lastSyncedEventAt).toBe(now - 10 * 60_000);
    expect(health.lastEventAt).toBe(now - 10 * 60_000);

    for (const remediation of [
      SYNC_HEALTH_REMEDIATION.inboundBacklog,
      SYNC_HEALTH_REMEDIATION.inboundDead,
      SYNC_HEALTH_REMEDIATION.outboundUnknown,
      SYNC_HEALTH_REMEDIATION.outboundBlocked,
      SYNC_HEALTH_REMEDIATION.outboundFailed,
      SYNC_HEALTH_REMEDIATION.rateLimited,
      SYNC_HEALTH_REMEDIATION.connectionRepair,
      SYNC_HEALTH_REMEDIATION.consentRevoked,
      SYNC_HEALTH_REMEDIATION.memberDisconnected,
      SYNC_HEALTH_REMEDIATION.linkError,
      SYNC_HEALTH_REMEDIATION.unsupportedOperations,
    ]) {
      expect(health.remediation).toContain(remediation);
    }

    expect(slackSyncHealthSchema.parse(health)).toMatchObject({
      eventVolume24h: 7,
      inboundBacklog: 5,
      inboundDead: 1,
      outboundPending: 2,
      outboundUnknown: 2,
      outboundBlocked: 2,
      operationPending: 1,
      operationUnsupported: 1,
      rateLimitedLinks: 1,
      pausedLinks: 1,
      dmLinksTotal: 3,
      dmLinksPaused: 1,
      lastEventAt: now - 10 * 60_000,
    });
    const serialized = JSON.parse(JSON.stringify(health)) as typeof health;
    expect(serialized.eventsSinceStart).toEqual(health.eventsSinceStart);
    const exposed = JSON.stringify(health);
    for (const secret of ["payload-secret", "token-cipher-secret", "client-state-secret", "url_private-secret", "key-secret"]) {
      expect(exposed).not.toContain(secret);
    }
    expect(exposed).not.toContain("payload_json");
    expect(exposed).not.toContain("token_cipher");
  });

  it("categorizes paused and error reasons without exposing raw provider error text", () => {
    expect(categorizeSyncLinkReason("paused", null)).toBe("operator-paused");
    expect(categorizeSyncLinkReason("paused", "DM sync consent revoked.")).toBe("consent-revoked");
    expect(categorizeSyncLinkReason("paused", "Graph subscription removed; repair required.")).toBe("subscription-repair");
    expect(categorizeSyncLinkReason("error", "Slack rate limited.")).toBe("rate-limited");
    expect(categorizeSyncLinkReason("error", "Slack installation revoked.")).toBe("installation-revoked");
    expect(categorizeSyncLinkReason("error", "External account disconnected.")).toBe("member-disconnected");
    expect(categorizeSyncLinkReason("error", null)).toBe("provider-error");
  });
});

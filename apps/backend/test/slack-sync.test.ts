import { describe, expect, it } from "vitest";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { slackMrkdwnToCollaboration, handleSlackSyncEvents, processSlackInboundEvent } from "../src/slack-sync.js";
import { createChannelLink, connectWorkspaceSlackInstallation, recordInboundEvent } from "../src/sync-store.js";
import type { Env } from "../src/env.js";

const tenantId = "shiba";
const workspaceId = "ws_0123456789abcdef01234567";
const now = 1_700_000_000_000;
function envWithD1() {
  const { database, sqlite } = customAgentD1();
  sqlite.prepare("INSERT INTO team_workspaces (tenant_id,workspace_id,name,version,created_at) VALUES (?,?,?,?,?)").run(tenantId, workspaceId, "Team", 1, now);
  sqlite.prepare("INSERT INTO collaboration_rooms (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at,kind,is_private) VALUES (?,?,?,?,?,?,?,?,0)")
    .run("room1", tenantId, workspaceId, "General", "shared", "owner@example.com", now, "channel");
  return { env: { AGENT_AUDIT: database, SLACK_SIGNING_SECRET: "secret" } as Env, sqlite };
}
async function seedLink(env: Env) {
  await connectWorkspaceSlackInstallation(env, { tenantId, workspaceId, userId: "owner@example.com", installationId: "sin_test", teamId: "T123", now });
  const connection = await env.AGENT_AUDIT.prepare("SELECT connection_id FROM sync_connections").first<{ connection_id: string }>();
  return createChannelLink(env, { tenantId, workspaceId, connectionId: connection!.connection_id, channelId: "C123", channelName: "general", roomId: "room1", userId: "owner@example.com", history: false, now });
}
async function sign(secret: string, timestamp: string, body: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `v0=${Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`v0:${timestamp}:${body}`))), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
async function signed(body: string) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  return new Request("https://shiba.test/api/slack/sync/events", { method: "POST", body, headers: { "x-slack-request-timestamp": timestamp, "x-slack-signature": await sign("secret", timestamp, body) } });
}

describe("slack sync mrkdwn", () => {
  it("translates users, channels, links and entities without exposing Slack syntax", () => {
    const identities = new Map([["U1", { shibaUserId: "ana@example.com", displayName: "Ana" }], ["U2", { shibaUserId: null, displayName: "Bo" }]]);
    expect(slackMrkdwnToCollaboration("<@U1> and <@U2|Bo> use <#C1|general> &amp; <https://x.test|docs> <!channel>", identities))
      .toBe("@user:ana@example.com and @Bo use #general & docs (https://x.test) @channel");
  });
});

describe("slack sync events ingress", () => {
  it("rejects bad signatures before parsing or storing", async () => {
    const { env, sqlite } = envWithD1();
    const request = new Request("https://shiba.test/api/slack/sync/events", { method: "POST", body: "not json" });
    const response = await handleSlackSyncEvents(request, env, undefined, { process: async () => {} });
    expect(response?.status).toBe(401);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM sync_inbound_events").get()!.count).toBe(0);
  });
  it("stores a signed raw event idempotently before acknowledgement", async () => {
    const { env, sqlite } = envWithD1();
    const body = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "Ev1", event: { type: "message", channel: "C123", user: "U1", text: "hi", ts: "1700000000.0001" } });
    const request = await signed(body);
    const response = await handleSlackSyncEvents(request, env, undefined, { process: async () => {} });
    expect(response?.status).toBe(200);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM sync_inbound_events WHERE event_id='Ev1'").get()!.count).toBe(1);
    const duplicate = await handleSlackSyncEvents(await signed(body), env, undefined, { process: async () => {} });
    expect(duplicate?.status).toBe(200);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM sync_inbound_events WHERE event_id='Ev1'").get()!.count).toBe(1);
  });
});

describe("slack sync channel ingest", () => {
  it("maps a linked channel message into exactly one room message and dedupes replay", async () => {
    const { env, sqlite } = envWithD1();
    await seedLink(env);
    const payload = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "Ev2", event: { type: "message", channel: "C123", user: "U1", text: "hello <@U2>", ts: "1700000000.0002" } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "Ev2", connectionId: null, tenantId, workspaceId, payloadJson: payload, now });
    await processSlackInboundEvent(env, "slack", "T123", "Ev2");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages WHERE room_id='room1'").get()!.count).toBe(1);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM sync_message_map WHERE external_channel_id='C123'").get()!.count).toBe(1);
    sqlite.prepare("UPDATE sync_inbound_events SET status='received' WHERE event_id='Ev2'").run();
    await processSlackInboundEvent(env, "slack", "T123", "Ev2");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages WHERE room_id='room1'").get()!.count).toBe(1);
  });
  it("ignores unknown channels unless auto-link is enabled", async () => {
    const { env, sqlite } = envWithD1();
    await seedLink(env);
    const payload = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "Ev3", event: { type: "message", channel: "CUNKNOWN", user: "U1", text: "hello", ts: "1700000000.0003" } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "Ev3", connectionId: null, tenantId, workspaceId, payloadJson: payload, now });
    await processSlackInboundEvent(env, "slack", "T123", "Ev3");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages").get()!.count).toBe(0);
    expect(sqlite.prepare("SELECT status FROM sync_inbound_events WHERE event_id='Ev3'").get()!.status).toBe("ignored");
  });
});

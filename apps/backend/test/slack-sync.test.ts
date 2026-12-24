import { describe, expect, it, vi } from "vitest";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { slackMrkdwnToCollaboration, handleSlackSyncEvents, processSlackInboundEvent, processSlackOutbound, retrySlackSyncWork } from "../src/slack-sync.js";
import { createChannelLink, connectWorkspaceSlackInstallation, disconnectMemberAccount, recordInboundEvent, upsertSyncIdentity } from "../src/sync-store.js";
import { recordSlackInstallationRevocation } from "../src/slack-installations-store.js";
import { handleMultiInstallationSlackCallback } from "../src/slack-installations-routing.js";
import { insertHistoricalSlackMessage, slackHistoryPage } from "../src/slack-sync-backfill.js";
import type { Env } from "../src/env.js";
import { ensureSlackDmLink, type MemberAccountRow } from "../src/slack-sync-advanced.js";
import { openSlackSecret } from "../src/slack-installations-crypto.js";
import { completeSlackSyncMemberOAuth, findSlackSyncMemberOAuthState, slackMemberScopesFor, startSlackSyncMemberOAuth } from "../src/slack-sync-member-oauth.js";

const tenantId = "shiba";
const workspaceId = "ws_0123456789abcdef01234567";
const now = 1_700_000_000_000;
function envWithD1() {
  const { database, sqlite } = customAgentD1();
  sqlite.prepare("INSERT INTO team_workspaces (tenant_id,workspace_id,name,version,created_at) VALUES (?,?,?,?,?)").run(tenantId, workspaceId, "Team", 1, now);
  sqlite.prepare("INSERT INTO collaboration_rooms (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at,kind,is_private) VALUES (?,?,?,?,?,?,?,?,0)")
    .run("room1", tenantId, workspaceId, "General", "shared", "owner@example.com", now, "channel");
  sqlite.prepare(`INSERT INTO slack_installations (id,workspace_id,owner_id,owner_account_id,owner_member_json,app_id,team_id,bot_user_id,bot_id,installer_slack_user_id,scopes_json,generation,version,token_revision,state,digest,token_key_id,token_cipher,token_expires_at,activation_expires_at,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run("sin_test", workspaceId, "owner@example.com", "acct_owner", JSON.stringify({ workspaceId, userId: "owner@example.com", role: "owner", version: 1, joinedAt: 0, accountId: "acct_owner" }), "A123", "T123", "UBOT", "B123", "UOWNER", JSON.stringify(["chat:write", "channels:history", "channels:read"]), 1, 1, 1, "active", "digest", "key", "cipher", null, now + 100000, now);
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

  it("keeps what a person typed between < and >, and makes no mention from it", () => {
    const identities = new Map([["U1", { shibaUserId: "ana@example.com", displayName: "Ana" }]]);
    expect(slackMrkdwnToCollaboration("Array&lt;string&gt; in &lt;div&gt;, &lt;@U1&gt; &lt;!channel&gt; &amp;lt; <https://x.test/?a=1&amp;b=2|a &lt;b&gt;>", identities))
      .toBe("Array<string> in <div>, <@U1> <!channel> &lt; a <b> (https://x.test/?a=1&b=2)");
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
  it("mirrors only the connected Shiba bot output into the room as agent activity", async () => {
    const { env, sqlite } = envWithD1();
    await seedLink(env);
    const payload = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvShibaBot", event: { type: "message", subtype: "bot_message", channel: "C123", user: "UBOT", bot_id: "B123", text: "Approval requested\nBot: Designer\nTask: refresh empty state", ts: "1700000000.0007" } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvShibaBot", connectionId: null, tenantId, workspaceId, payloadJson: payload, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvShibaBot");
    const row = sqlite.prepare("SELECT sender_kind,body,sender_actor_id FROM collaboration_messages WHERE room_id='room1'").get()!;
    expect(row).toMatchObject({ sender_kind: "agent", sender_actor_id: expect.stringContaining("slack-bot:") });
    expect(row.body).toContain("Bot: Designer");
    const member = sqlite.prepare("SELECT display_name,actor_id,actor_kind FROM collaboration_memberships WHERE actor_id LIKE 'slack-bot:%'").get()!;
    expect(member).toMatchObject({ display_name: "Shiba", actor_kind: "agent" });
    expect(member.actor_id).toContain("slack-bot:");
    const foreign = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvForeignBot", event: { type: "message", subtype: "bot_message", channel: "C123", user: "UFOREIGN", bot_id: "B999", text: "foreign bot", ts: "1700000000.0008" } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvForeignBot", connectionId: null, tenantId, workspaceId, payloadJson: foreign, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvForeignBot");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages WHERE body='foreign bot'").get()!.count).toBe(0);
  });
  it("uses the same team-scoped author identity for live ingestion and history backfill", async () => {
    const { env, sqlite } = envWithD1();
    const link = await seedLink(env);
    const livePayload = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvIdentityLive", event: { type: "message", channel: "C123", user: "U1", text: "live", ts: "1700000003.0001" } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvIdentityLive", connectionId: null, tenantId, workspaceId, payloadJson: livePayload, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvIdentityLive");
    await upsertSyncIdentity(env, { tenantId, workspaceId, connectionId: link.connectionId, externalUserId: "U2", shibaUserId: "ana@example.com", displayName: "Ana", now });
    await insertHistoricalSlackMessage(env, tenantId, workspaceId, link.linkId, { ts: "1700000002.0001", user: "U1", text: "history <@U2>" });
    const rows = sqlite.prepare("SELECT sender_user_id,sender_actor_id,body FROM collaboration_messages ORDER BY created_at").all()!;
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.sender_user_id))).toEqual(new Set(["slack:T123:U1"]));
    expect(new Set(rows.map((row) => row.sender_actor_id)).size).toBe(1);
    expect(rows.map((row) => row.body).join("\n")).toContain("@user:ana@example.com");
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
  it("does not apply edits through a stale mapping after the channel moves rooms", async () => {
    const { env, sqlite } = envWithD1();
    await seedLink(env);
    const original = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvMoveOriginal", event: { type: "message", channel: "C123", user: "U1", text: "original", ts: "1700000000.0100" } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvMoveOriginal", connectionId: null, tenantId, workspaceId, payloadJson: original, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvMoveOriginal");
    sqlite.prepare("INSERT INTO collaboration_rooms (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at,kind,is_private) VALUES (?,?,?,?,?,?,?,?,0)")
      .run("room2", tenantId, workspaceId, "Moved", "shared", "owner@example.com", now, "channel");
    sqlite.prepare("UPDATE sync_channel_links SET room_id='room2'").run();
    const edit = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvMoveEdit", event: { type: "message", subtype: "message_changed", channel: "C123", message: { ts: "1700000000.0100", text: "edited secret" } } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvMoveEdit", connectionId: null, tenantId, workspaceId, payloadJson: edit, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvMoveEdit");
    expect(sqlite.prepare("SELECT body FROM collaboration_messages WHERE room_id='room1'").get()!.body).toBe("original");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages WHERE room_id='room2'").get()!.count).toBe(0);
    const reaction = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvMoveReaction", event: { type: "reaction_added", channel: "C123", user: "U1", reaction: "eyes", item: { type: "message", ts: "1700000000.0100" } } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvMoveReaction", connectionId: null, tenantId, workspaceId, payloadJson: reaction, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvMoveReaction");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_reactions").get()!.count).toBe(0);
  });
  it("keeps a Slack deletion when it names only deleted_ts or arrives before its message", async () => {
    const { env, sqlite } = envWithD1();
    await seedLink(env);
    const deliver = async (eventId: string, event: Record<string, unknown>) => {
      const payloadJson = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: eventId, event: { type: "message", channel: "C123", ...event } });
      await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId, connectionId: null, tenantId, workspaceId, payloadJson, now });
      await processSlackInboundEvent(env, "slack", "T123", eventId);
    };
    const bodies = () => sqlite.prepare("SELECT body FROM collaboration_messages WHERE room_id='room1' ORDER BY created_at").all().map((row) => row.body);

    await deliver("EvDelA", { user: "U1", text: "wrong number", ts: "1700000000.0200" });
    await deliver("EvDelB", { subtype: "message_deleted", hidden: true, ts: "1700000001.0200", deleted_ts: "1700000000.0200" });
    expect(bodies()).toEqual([""]);

    await deliver("EvLateA", { subtype: "message_deleted", ts: "1700000003.0300", deleted_ts: "1700000002.0300" });
    await deliver("EvLateB", { user: "U1", text: "posted by mistake", ts: "1700000002.0300" });
    await deliver("EvLateC", { user: "U1", text: "still here", ts: "1700000004.0400" });
    expect(bodies()).toEqual(["", "still here"]);

    // The room never had this root, so a reply must not hang from it unseen.
    await deliver("EvLateD", { user: "U1", text: "a late reply", ts: "1700000005.0500", thread_ts: "1700000002.0300" });
    expect(sqlite.prepare("SELECT thread_root_id FROM collaboration_messages WHERE body='a late reply'").get()!.thread_root_id).toBeNull();
  });
  it("keeps a linked channel message that carries a file, live and from history", async () => {
    const { env, sqlite } = envWithD1();
    const link = await seedLink(env);
    const files = [{ id: "F1", name: "plan.pdf" }];
    const payloadJson = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvFile", event: { type: "message", subtype: "file_share", channel: "C123", user: "U1", text: "the new plan", files, ts: "1700000005.0100" } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvFile", connectionId: null, tenantId, workspaceId, payloadJson, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvFile");
    await insertHistoricalSlackMessage(env, tenantId, workspaceId, link.linkId, { ts: "1700000001.0100", user: "U1", text: "the old plan", subtype: "file_share", files });
    const edited = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvFileEdit", event: { type: "message", subtype: "message_changed", channel: "C123", message: { user: "U1", text: "the final plan", files, ts: "1700000005.0100" }, ts: "1700000006.0100" } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvFileEdit", connectionId: null, tenantId, workspaceId, payloadJson: edited, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvFileEdit");
    expect(sqlite.prepare("SELECT body FROM collaboration_messages WHERE room_id='room1' ORDER BY created_at").all().map((row) => row.body)).toEqual([
      "the old plan\n[Slack files not available to Shiba: plan.pdf]",
      "the final plan\n[Slack files not available to Shiba: plan.pdf]",
    ]);
  });
  it("does not add a second message for a file that Shiba itself sent to Slack", async () => {
    const { env, sqlite } = envWithD1();
    const link = await seedLink(env);
    sqlite.prepare(`INSERT INTO sync_attachments (attachment_id,tenant_id,workspace_id,provider,connection_id,link_id,room_id,message_id,direction,external_file_id,file_name,mime,size_bytes,status,created_at,updated_at)
      VALUES ('att1',?,?,'slack',?,?,'room1','msg1','outbound','FSENT','plan.pdf','application/pdf',1,'mirrored',?,?)`).run(tenantId, workspaceId, link.connectionId, link.linkId, now, now);
    sqlite.prepare(`INSERT INTO sync_member_accounts (member_account_id,tenant_id,workspace_id,user_id,provider,connection_id,external_workspace_id,native_account_id,external_user_id,scopes_json,status,created_at,updated_at)
      VALUES ('sma1',?,?,'ana@example.com','slack',?,'T123','acct_ana','U1','[]','active',?,?)`).run(tenantId, workspaceId, link.connectionId, now, now);
    sqlite.prepare(`INSERT INTO sync_outbound_operations (operation_id,tenant_id,workspace_id,provider,connection_id,link_id,room_id,message_id,member_account_id,external_channel_id,kind,operation_key,payload_json,status,created_at,updated_at)
      VALUES ('sop1',?,?,'slack',?,?,'room1','msg2','sma1','C123','attachment','k1','{"fileName":"sending.pdf"}','sending',?,?)`).run(tenantId, workspaceId, link.connectionId, link.linkId, now, now);
    const uploads = [
      { user: "U1", files: [{ id: "FSENT", name: "plan.pdf" }] },
      { user: "U1", files: [{ id: "FNEW", name: "sending.pdf" }] },
      { user: "UBOT", bot_id: "B123", files: [{ id: "FBOT", name: "report.pdf" }] },
      { user: "U2", files: [{ id: "FOTHER", name: "sending.pdf" }] },
    ];
    for (const [index, upload] of uploads.entries()) {
      const eventId = `EvUpload${index}`, ts = `170000001${index}.0100`;
      const payloadJson = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: eventId, event: { type: "message", subtype: "file_share", channel: "C123", text: "", ts, ...upload } });
      await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId, connectionId: null, tenantId, workspaceId, payloadJson, now });
      await processSlackInboundEvent(env, "slack", "T123", eventId);
      if (!upload.bot_id) await insertHistoricalSlackMessage(env, tenantId, workspaceId, link.linkId, { subtype: "file_share", text: "", ts, ...upload });
    }
    expect(sqlite.prepare("SELECT sender_user_id,body FROM collaboration_messages").all()).toEqual([
      { sender_user_id: "slack:T123:U2", body: "[Slack files not available to Shiba: sending.pdf]" },
    ]);
  });
  it("applies updates after relinking the same channel into the same room", async () => {
    const { env, sqlite } = envWithD1();
    await seedLink(env);
    const original = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvRelinkOriginal", event: { type: "message", channel: "C123", user: "U1", text: "original", ts: "1700000000.0110" } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvRelinkOriginal", connectionId: null, tenantId, workspaceId, payloadJson: original, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvRelinkOriginal");
    sqlite.prepare("UPDATE sync_channel_links SET link_id='link2'").run();
    const edit = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvRelinkEdit", event: { type: "message", subtype: "message_changed", channel: "C123", message: { ts: "1700000000.0110", text: "edited" } } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvRelinkEdit", connectionId: null, tenantId, workspaceId, payloadJson: edit, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvRelinkEdit");
    expect(sqlite.prepare("SELECT body FROM collaboration_messages WHERE room_id='room1'").get()!.body).toBe("edited");
    const deletion = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvRelinkDelete", event: { type: "message", subtype: "message_deleted", channel: "C123", previous_message: { ts: "1700000000.0110" } } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvRelinkDelete", connectionId: null, tenantId, workspaceId, payloadJson: deletion, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvRelinkDelete");
    expect(sqlite.prepare("SELECT body FROM collaboration_messages WHERE room_id='room1'").get()!.body).toBe("");
  });
});


describe("slack member DM reauthorization", () => {
  it("resumes paused mirrors after explicit DM reauthorization", async () => {
    const { env, sqlite } = envWithD1();
    const oauthEnv = { ...env, SLACK_INSTALLATIONS_ENABLED: "true", SLACK_OAUTH_PKCE_ENABLED: "true", SLACK_OAUTH_QUERY_REDACTION_VERIFIED: "true", SLACK_INSTALLATION_KEYRING: JSON.stringify({ activeKeyId: "k1", keys: { k1: "0".repeat(64) } }), SLACK_OAUTH_APP_ID: "A123", SLACK_OAUTH_CLIENT_ID: "123.456", SLACK_OAUTH_REDIRECT_URI: "https://shiba.test/api/slack/installations/callback" } as Env;
    const member = { workspaceId, userId: "owner@example.com", accountId: "acct_owner", version: 1, role: "owner" as const, joinedAt: 0 };
    sqlite.prepare("INSERT INTO team_workspaces (tenant_id,workspace_id,name,version,created_at) VALUES (?,?,?,?,?)").run("self-hosted", workspaceId, "Team", 1, now);
    sqlite.prepare("INSERT INTO team_workspace_memberships (tenant_id,workspace_id,user_id,role,status,version,joined_at) VALUES (?,?,?,?,?,?,?)").run("self-hosted", workspaceId, member.userId, "owner", "active", 1, 0);
    sqlite.prepare('INSERT INTO "user" (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,?,?,?)').run("acct_owner", "Owner", member.userId, 1, now, now);
    sqlite.prepare("INSERT INTO shiba_auth_account_policy (account_id,email,kind) VALUES (?,?,?)").run("acct_owner", member.userId, "bootstrap");
    const link = await seedLink(oauthEnv);
    const connectionId = sqlite.prepare("SELECT connection_id FROM sync_connections").get()!.connection_id as string;
    sqlite.prepare("INSERT INTO sync_member_accounts (member_account_id,tenant_id,workspace_id,provider,connection_id,external_workspace_id,user_id,native_account_id,external_user_id,scopes_json,status,dm_opt_in,dm_consent_at,token_key_id,token_cipher,created_at,updated_at,revoked_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run("mem1", tenantId, workspaceId, "slack", connectionId, "T123", member.userId, member.accountId, "UOWNER", '["chat:write"]', "revoked", 1, now, "key", "cipher", now, now, now);
    sqlite.prepare("INSERT INTO collaboration_rooms (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at,kind,is_private) VALUES (?,?,?,?,?,?,?,?,1)")
      .run("dmroom", tenantId, workspaceId, "DM", "private", member.userId, now, "dm");
    sqlite.prepare("INSERT INTO sync_dm_links (dm_link_id,tenant_id,workspace_id,provider,connection_id,member_account_id,user_id,external_conversation_id,room_id,state,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run("dm1", tenantId, workspaceId, "slack", connectionId, "mem1", member.userId, "D123", "dmroom", "paused", 1, now, now);
    const started = await startSlackSyncMemberOAuth(oauthEnv, member, tenantId, connectionId, { requestId: "oauth1", consent: true, dmConsent: true });
    const state = new URL(started.authorizationUrl).searchParams.get("state")!;
    const pending = await findSlackSyncMemberOAuthState(oauthEnv, state);
    const scopes = slackMemberScopesFor({ dmConsent: true });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, app_id: "A123", team: { id: "T123" }, authed_user: { id: "UOWNER", access_token: "xoxp-new", scope: scopes.join(",") } })));
    try {
      await completeSlackSyncMemberOAuth(oauthEnv, member, pending!, "code");
    } finally { vi.unstubAllGlobals(); }
    const account = sqlite.prepare("SELECT * FROM sync_member_accounts WHERE member_account_id='mem1'").get()!;
    expect(account).toMatchObject({ status: "active", dm_opt_in: 1, revoked_at: null });
    const opened = await openSlackSecret(oauthEnv, { workspaceId, subject: "mem1", purpose: `member:${connectionId}:UOWNER` }, { keyId: String(account.token_key_id), cipher: String(account.token_cipher) });
    expect(JSON.parse(opened)).toMatchObject({ accessToken: "xoxp-new" });
    expect(sqlite.prepare("SELECT state,last_error FROM sync_dm_links WHERE dm_link_id='dm1'").get()!).toMatchObject({ state: "syncing", last_error: null });
  });
});

describe("slack sync authority and topology", () => {
  it("stores sync events from the single Slack Events ingress before coworker dispatch", async () => {
    const { env, sqlite } = envWithD1();
    env.SLACK_INSTALLATIONS_ENABLED = "true";
    env.SLACK_OAUTH_APP_ID = "A123";
    const body = JSON.stringify({ type: "event_callback", api_app_id: "A123", team_id: "T123", event_id: "EvIngress", event: { type: "message", channel: "C123", user: "U1", text: "hi", ts: "1700000001.0001" } });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const request = new Request("https://shiba.test/api/slack/events", { method: "POST", body, headers: { "x-slack-request-timestamp": timestamp, "x-slack-signature": await sign("secret", timestamp, body), "content-type": "application/json" } });
    const response = await handleMultiInstallationSlackCallback(request, env);
    expect(response?.status).toBe(200);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM sync_inbound_events WHERE event_id='EvIngress'").get()!.count).toBe(1);
  });
  it("ignores channel ingest when the owning Slack installation is blocked", async () => {
    const { env, sqlite } = envWithD1();
    await seedLink(env);
    sqlite.prepare("UPDATE slack_installations SET state='blocked'").run();
    const payload = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvBlocked", event: { type: "message", channel: "C123", user: "U1", text: "hi", ts: "1700000001.0002" } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvBlocked", connectionId: null, tenantId, workspaceId, payloadJson: payload, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvBlocked");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages").get()!.count).toBe(0);
    expect(sqlite.prepare("SELECT status FROM sync_inbound_events WHERE event_id='EvBlocked'").get()!.status).toBe("ignored");
  });
  it("does not auto-link private or ambiguous Slack channels", async () => {
    const { env, sqlite } = envWithD1();
    await seedLink(env);
    sqlite.prepare("UPDATE sync_connections SET auto_link=1").run();
    const payload = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvPrivate", event: { type: "message", channel: "G123", channel_type: "group", user: "U1", text: "secret", ts: "1700000001.0003" } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvPrivate", connectionId: null, tenantId, workspaceId, payloadJson: payload, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvPrivate");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM sync_channel_links").get()!.count).toBe(1);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages").get()!.count).toBe(0);
  });
});

describe("slack sync outbound identity and revocation", () => {
  async function seedMemberAndOutbound(env: Env, userId: string, externalUserId: string, outboundId: string, status = "pending") {
    const row = await env.AGENT_AUDIT.prepare("SELECT connection_id, link_id FROM sync_channel_links").first<{ connection_id: string; link_id: string }>();
    const memberId = `smem_${userId.replace(/[^a-z0-9]/gi, "")}`;
    await env.AGENT_AUDIT.prepare(`INSERT INTO sync_member_accounts (member_account_id,tenant_id,workspace_id,provider,connection_id,external_workspace_id,user_id,native_account_id,external_user_id,scopes_json,status,token_key_id,token_cipher,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(memberId, tenantId, workspaceId, "slack", row!.connection_id, "T123", userId, `acct_${memberId}`, externalUserId, '["chat:write"]', "active", "key", "cipher", now, now).run();
    await env.AGENT_AUDIT.prepare(`INSERT INTO sync_outbound_messages (outbound_id,tenant_id,workspace_id,provider,connection_id,link_id,room_id,message_id,member_account_id,external_channel_id,body,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(outboundId, tenantId, workspaceId, "slack", row!.connection_id, row!.link_id, "room1", `native_${outboundId}`, memberId, "C123", "reply", status, now, now).run();
    return memberId;
  }
  it("suppresses a webhook-first echo using the durable outbound id", async () => {
    const { env, sqlite } = envWithD1();
    await seedLink(env);
    const outboundId = "sout_0123456789abcdef01234567";
    await seedMemberAndOutbound(env, "ana@example.com", "UANA", outboundId, "sending");
    const payload = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvEcho", event: { type: "message", channel: "C123", user: "UANA", text: "reply", ts: "1700000002.0001", client_msg_id: outboundId, metadata: { event_type: "shiba_sync_outbound", event_payload: { outbound_id: outboundId } } } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvEcho", connectionId: null, tenantId, workspaceId, payloadJson: payload, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvEcho");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages").get()!.count).toBe(0);
    expect(sqlite.prepare("SELECT status FROM sync_outbound_messages WHERE outbound_id=?").get(outboundId)!.status).toBe("sent");
    const map = sqlite.prepare("SELECT direction,message_id FROM sync_message_map WHERE external_message_id='1700000002.0001'").get()!;
    expect(map.direction).toBe("outbound");
    expect(map.message_id).toBe(`native_${outboundId}`);
  });
  it("disconnects only the disconnecting member's outbound rows", async () => {
    const { env, sqlite } = envWithD1();
    await seedLink(env);
    await seedMemberAndOutbound(env, "ana@example.com", "UANA", "sout_111111111111111111111111");
    await seedMemberAndOutbound(env, "bo@example.com", "UBO", "sout_222222222222222222222222");
    await disconnectMemberAccount(env, tenantId, workspaceId, "ana@example.com", now + 1);
    expect(sqlite.prepare("SELECT status FROM sync_outbound_messages WHERE outbound_id='sout_111111111111111111111111'").get()!.status).toBe("blocked");
    expect(sqlite.prepare("SELECT status FROM sync_outbound_messages WHERE outbound_id='sout_222222222222222222222222'").get()!.status).toBe("pending");
  });

  it("reconciles a stale sending outbound as unknown instead of repeating it", async () => {
    const { env, sqlite } = envWithD1();
    await seedLink(env);
    const outboundId = "sout_444444444444444444444444";
    await seedMemberAndOutbound(env, "ana@example.com", "UANA", outboundId, "sending");
    sqlite.prepare("UPDATE sync_outbound_messages SET updated_at=? WHERE outbound_id=?").run(now - 120_000, outboundId);
    await retrySlackSyncWork(env);
    const row = sqlite.prepare("SELECT status,error FROM sync_outbound_messages WHERE outbound_id=?").get(outboundId)!;
    expect(row.status).toBe("unknown");
    expect(row.error).toContain("outcome uncertain");
  });
  it("blocks a queued outbound reply after the channel link is unlinked", async () => {
    const { env, sqlite } = envWithD1();
    await seedLink(env);
    const outboundId = "sout_555555555555555555555555";
    await seedMemberAndOutbound(env, "ana@example.com", "UANA", outboundId);
    sqlite.prepare("UPDATE sync_channel_links SET active=0,state='unlinked'").run();
    const fetchImpl = vi.fn(async () => Response.json({ ok: true })) as unknown as typeof fetch;
    await processSlackOutbound(env, outboundId, fetchImpl);
    expect(sqlite.prepare("SELECT status,error FROM sync_outbound_messages WHERE outbound_id=?").get(outboundId)).toMatchObject({ status: "blocked" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("bot revocation revokes workspace sync authority and clears member tokens", async () => {
    const { env, sqlite } = envWithD1();
    await seedLink(env);
    await seedMemberAndOutbound(env, "ana@example.com", "UANA", "sout_333333333333333333333333");
    await recordSlackInstallationRevocation(env, "A123", "T123", "EvRevoke", null);
    expect(sqlite.prepare("SELECT status FROM sync_connections").get()!.status).toBe("revoked");
    expect(sqlite.prepare("SELECT state FROM sync_channel_links").get()!.state).toBe("paused");
    expect(sqlite.prepare("SELECT status,token_cipher FROM sync_member_accounts").get()!).toMatchObject({ status: "revoked", token_cipher: null });
    expect(sqlite.prepare("SELECT status FROM sync_outbound_messages").get()!.status).toBe("blocked");
  });
});

describe("slack sync history pagination", () => {
  it("expands every thread reply page beside the newest-first channel page", async () => {
    const replyBodies: URLSearchParams[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/conversations.history")) {
        return Response.json({ ok: true, has_more: false, messages: [{ ts: "1700000001.0001", user: "U1", text: "root", reply_count: 2 }] });
      }
      if (url.endsWith("/conversations.replies")) {
        const body = new URLSearchParams(String(init?.body));
        replyBodies.push(body);
        if (!body.get("cursor")) {
          return Response.json({ ok: true, has_more: true, response_metadata: { next_cursor: "replies-2" }, messages: [
            { ts: "1700000001.0001", user: "U1", text: "root" },
            { ts: "1700000001.0002", user: "U2", text: "first", thread_ts: "1700000001.0001" },
          ] });
        }
        return Response.json({ ok: true, has_more: false, messages: [
          { ts: "1700000001.0003", user: "U3", text: "second", thread_ts: "1700000001.0001" },
        ] });
      }
      return Response.json({ ok: false, error: "unexpected" }, { status: 500 });
    }));
    try {
      const page = await slackHistoryPage("token", "C123", null);
      expect(page.messages.map((message) => message.ts)).toEqual(["1700000001.0001", "1700000001.0002", "1700000001.0003"]);
      expect(replyBodies).toHaveLength(2);
      expect(replyBodies[1]?.get("cursor")).toBe("replies-2");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("advanced Slack DM synchronization", () => {
  async function seedAdvancedMirror(env: Env, input: { connectionId: string; memberAccountId: string; userId: string; externalUserId: string }) {
    const account: MemberAccountRow = {
      member_account_id: input.memberAccountId, tenant_id: tenantId, workspace_id: workspaceId, provider: "slack", connection_id: input.connectionId,
      external_workspace_id: "T123", user_id: input.userId, external_user_id: input.externalUserId, scopes_json: "[]", status: "active",
      dm_opt_in: 1, token_key_id: null, token_cipher: null, dm_revoked_at: null, dm_poll_cursor: null,
    };
    return await ensureSlackDmLink(env, account, { id: "D123", is_im: true }, { now });
  }
  async function seedDmMember(env: Env, userId: string, externalUserId: string) {
    const connection = await env.AGENT_AUDIT.prepare("SELECT connection_id FROM sync_connections").first<{ connection_id: string }>();
    const memberId = `smem_${userId.replace(/[^a-z0-9]/gi, "")}`;
    await env.AGENT_AUDIT.prepare(`INSERT INTO sync_member_accounts (member_account_id,tenant_id,workspace_id,provider,connection_id,external_workspace_id,user_id,native_account_id,external_user_id,scopes_json,status,token_key_id,token_cipher,dm_opt_in,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(memberId, tenantId, workspaceId, "slack", connection!.connection_id, "T123", userId, `acct_${memberId}`, externalUserId, '["im:read","im:history","im:write","chat:write","files:read","files:write","reactions:read","reactions:write"]', "active", "key", "cipher", 1, now, now).run();
    return { connectionId: connection!.connection_id, memberId };
  }
  it("creates one private mirror per consenting member and never broadens room membership", async () => {
    const { env, sqlite } = envWithD1();
    await connectWorkspaceSlackInstallation(env, { tenantId, workspaceId, userId: "owner@example.com", installationId: "sin_test", teamId: "T123", now });
    const { connectionId } = await seedDmMember(env, "member@example.com", "UMEMBER");
    const first = await seedAdvancedMirror(env, { connectionId, memberAccountId: "smem_memberexamplecom", userId: "member@example.com", externalUserId: "UMEMBER" });
    const again = await seedAdvancedMirror(env, { connectionId, memberAccountId: "smem_memberexamplecom", userId: "member@example.com", externalUserId: "UMEMBER" });
    expect(again!.dmLinkId).toBe(first!.dmLinkId);
    expect(sqlite.prepare("SELECT is_private,kind FROM collaboration_rooms WHERE room_id=?").get(first!.roomId)).toMatchObject({ is_private: 1, kind: "dm" });
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_memberships WHERE room_id=?").get(first!.roomId)!.count).toBe(1);
    expect(sqlite.prepare("SELECT user_id FROM collaboration_memberships WHERE room_id=?").get(first!.roomId)!.user_id).toBe("member@example.com");
  });
  it("copies one live Slack DM event into separate per-member mirrors when both sides opt in", async () => {
    const { env, sqlite } = envWithD1();
    await connectWorkspaceSlackInstallation(env, { tenantId, workspaceId, userId: "owner@example.com", installationId: "sin_test", teamId: "T123", now });
    const a = await seedDmMember(env, "one@example.com", "UONE");
    const b = await seedDmMember(env, "two@example.com", "UTWO");
    for (const member of [a, b]) await seedAdvancedMirror(env, { connectionId: a.connectionId, memberAccountId: member.memberId, userId: member.memberId.includes("one") ? "one@example.com" : "two@example.com", externalUserId: member.memberId.includes("one") ? "UONE" : "UTWO" });
    const payload = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvDmBoth", event: { type: "message", channel: "D123", channel_type: "im", user: "UONE", text: "private hello", ts: "1700000009.0001" } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvDmBoth", connectionId: a.connectionId, tenantId, workspaceId, payloadJson: payload, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvDmBoth");
    expect(sqlite.prepare("SELECT COUNT(DISTINCT room_id) AS count FROM collaboration_messages WHERE body='private hello'").get()!.count).toBe(2);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM sync_message_map WHERE external_channel_id LIKE '%D123'").get()!.count).toBe(1 + 1);
  });
  it("does not copy live DM events into a mirror whose member grant was revoked", async () => {
    const { env, sqlite } = envWithD1();
    await connectWorkspaceSlackInstallation(env, { tenantId, workspaceId, userId: "owner@example.com", installationId: "sin_test", teamId: "T123", now });
    const active = await seedDmMember(env, "active@example.com", "UACTIVE");
    const revoked = await seedDmMember(env, "revoked@example.com", "UREVOKED");
    await seedAdvancedMirror(env, { connectionId: active.connectionId, memberAccountId: active.memberId, userId: "active@example.com", externalUserId: "UACTIVE" });
    await seedAdvancedMirror(env, { connectionId: revoked.connectionId, memberAccountId: revoked.memberId, userId: "revoked@example.com", externalUserId: "UREVOKED" });
    sqlite.prepare("UPDATE sync_member_accounts SET status='revoked', token_cipher=NULL, token_key_id=NULL WHERE member_account_id=?").run(revoked.memberId);
    const payload = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: "EvDmRevoked", event: { type: "message", channel: "D123", channel_type: "im", user: "UACTIVE", text: "after revocation", ts: "1700000010.0001" } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId: "EvDmRevoked", connectionId: active.connectionId, tenantId, workspaceId, payloadJson: payload, now });
    await processSlackInboundEvent(env, "slack", "T123", "EvDmRevoked");
    expect(sqlite.prepare("SELECT COUNT(DISTINCT room_id) AS count FROM collaboration_messages WHERE body='after revocation'").get()!.count).toBe(1);
    const copiedRoom = sqlite.prepare("SELECT room_id FROM collaboration_messages WHERE body='after revocation'").get()!.room_id;
    const revokedRoom = sqlite.prepare("SELECT room_id FROM sync_dm_links WHERE member_account_id=?").get(revoked.memberId)!.room_id;
    expect(copiedRoom).not.toBe(revokedRoom);
  });
});

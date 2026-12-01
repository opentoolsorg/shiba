import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { openSlackSecret, sealSlackSecret } from "../src/slack-installations-crypto.js";
import {
  TEAMS_ADVANCED_CAPABILITIES,
  assessTeamsAdvancedMemberScopes,
  createTeamsOutboundOperation,
  ensureTeamsDelegatedCredential,
  grantTeamsDmConsent,
  ingestTeamsDmMessage,
  pollTeamsDmMember,
  processTeamsOutboundOperation,
  revokeTeamsDmConsent,
  teamsDelegatedSecretScope,
  teamsOutboundOperationKey,
  type TeamsGraphDmMessage,
} from "../src/teams-sync-advanced.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const tenantId = "shiba";
const workspaceId = "ws_0123456789abcdef01234567";
const now = 1_700_000_000_000;
const userId = "ana@example.com";
const memberAccountId = "smem_advanced";
const keyring = JSON.stringify({ activeKeyId: "k1", keys: { k1: "ab".repeat(32) } });
const fullScopes = ["offline_access", "openid", "profile", "Chat.Read", "Chat.ReadWrite", "Files.Read", "Files.ReadWrite", "ChatMessage.Send"];

function memoryR2() {
  const objects = new Map<string, { bytes: Uint8Array; options?: unknown }>();
  const bucket = {
    async put(key: string, value: Uint8Array | ArrayBuffer, options?: unknown) {
      const bytes = value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(value);
      objects.set(key, { bytes, options });
      return { key, size: bytes.byteLength };
    },
    async get(key: string) {
      const object = objects.get(key);
      if (!object) return null;
      const copy = new Uint8Array(object.bytes);
      return { key, size: object.bytes.byteLength, arrayBuffer: async () => copy.buffer };
    },
  } as unknown as R2Bucket;
  return { bucket, objects };
}

async function seed(input: { consent?: boolean; expiresAt?: number | null; scopes?: string[] } = {}) {
  const { database, sqlite } = customAgentD1();
  const env = {
    AGENT_AUDIT: database,
    SLACK_INSTALLATION_KEYRING: keyring,
    TEAMS_APP_ID: "00000000-0000-0000-0000-000000000001",
    TEAMS_APP_PASSWORD: "app-secret",
    TEAMS_APP_TENANT_ID: "00000000-0000-0000-0000-000000000002",
    TEAMS_WORKSPACE_ID: workspaceId,
  } as Env;
  sqlite.prepare("INSERT INTO team_workspaces (tenant_id,workspace_id,name,version,created_at) VALUES (?,?,?,?,?)")
    .run(tenantId, workspaceId, "Team", 1, now);
  sqlite.prepare(`INSERT INTO sync_connections (connection_id,tenant_id,workspace_id,provider,external_workspace_id,installation_id,connected_by_user_id,auto_link,status,connected_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?, 'connected',?,?)`)
    .run("conn1", tenantId, workspaceId, "teams", "tenant1", "teams:install", "owner@example.com", 0, now, now);
  const payload = {
    accessToken: "delegated-access-token",
    refreshToken: "delegated-refresh-token",
    expiresAt: input.expiresAt === undefined ? now + 3_600_000 : input.expiresAt,
    obtainedAt: now - 60_000,
    scope: (input.scopes ?? fullScopes).join(" "),
  };
  const sealed = await sealSlackSecret(env, {
    workspaceId,
    subject: memberAccountId,
    purpose: "teams-member:conn1:u-self",
  }, JSON.stringify(payload));
  sqlite.prepare(`INSERT INTO sync_member_accounts
    (member_account_id,tenant_id,workspace_id,provider,connection_id,external_workspace_id,user_id,native_account_id,external_user_id,scopes_json,status,dm_opt_in,token_key_id,token_cipher,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(
      memberAccountId,
      tenantId,
      workspaceId,
      "teams",
      "conn1",
      "tenant1",
      userId,
      "acct Ana",
      "u-self",
      JSON.stringify(input.scopes ?? fullScopes),
      "active",
      0,
      sealed.keyId,
      sealed.cipher,
      now,
      now,
    );
  if (input.consent) await grantTeamsDmConsent(env, { tenantId, workspaceId, userId, now });
  const r2 = memoryR2();
  return { env, sqlite, r2, sealed };
}

const chat = { id: "chat1", chatType: "oneOnOne", topic: null };
const members = {
  value: [
    { userId: "u-self", displayName: "Ana", tenantId: "tenant1" },
    { userId: "u-ext", displayName: "External Erin", tenantId: "tenant1" },
  ],
};
const baseMessage: TeamsGraphDmMessage = {
  id: "m1",
  chatId: "chat1",
  messageType: "message",
  createdDateTime: "2023-11-14T22:13:20.000Z",
  lastModifiedDateTime: "2023-11-14T22:13:20.000Z",
  body: { contentType: "html", content: "<p>hello private</p>" },
  from: { user: { id: "u-ext", displayName: "External Erin", tenantId: "tenant1" } },
  reactions: [{ user: { id: "u-ext", displayName: "External Erin", tenantId: "tenant1" }, reactionType: "👍" }],
};

function pollFetch(message: TeamsGraphDmMessage = baseMessage, extra?: (url: string, init?: RequestInit) => Response | null) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const parsed = new URL(url);
    const path = `${parsed.pathname}${parsed.search}`;
    const custom = extra?.(url, init);
    if (custom) return custom;
    if (path.startsWith("/v1.0/me/chats") && !path.includes("/messages") && !path.includes("/members")) return Response.json({ value: [chat] });
    if (path === "/v1.0/chats/chat1/members") return Response.json(members);
    if (path.startsWith("/v1.0/me/chats/chat1/messages")) return Response.json({ value: [message] });
    return Response.json({ error: { code: "unexpected", message: "unexpected" } }, { status: 404 });
  }) as unknown as typeof fetch;
}

function allText(sqlite: ReturnType<typeof customAgentD1>["sqlite"], table: string): string {
  const rows = sqlite.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
  return JSON.stringify(rows);
}

describe("Teams advanced scope assessment", () => {
  it("identifies missing delegated DM scopes and complete capabilities", () => {
    const missing = assessTeamsAdvancedMemberScopes(["openid", "ChannelMessage.Send"]);
    expect(missing.reauthorizationRequired).toBe(true);
    expect(missing.missingScopes).toEqual(expect.arrayContaining(["offline_access", "Chat.Read", "Chat.ReadWrite"]));
    expect(missing.canReadChats).toBe(false);
    const complete = assessTeamsAdvancedMemberScopes(fullScopes);
    expect(complete.reauthorizationRequired).toBe(false);
    expect(complete.canMirrorFileAttachments).toBe(true);
    expect(complete.canUploadAttachments).toBe(true);
  });

  it("states unsupported and conditional Graph capabilities honestly", () => {
    expect(TEAMS_ADVANCED_CAPABILITIES.delegatedChatMessageDelta.status).toBe("unsupported");
    expect(TEAMS_ADVANCED_CAPABILITIES.delegatedChatMessageDelta.reason).toContain("application permissions");
    expect(TEAMS_ADVANCED_CAPABILITIES.deletedMessageDetectionByPolling.status).toBe("partial");
    expect(TEAMS_ADVANCED_CAPABILITIES.outboundAttachment.status).toBe("conditional");
    expect(TEAMS_ADVANCED_CAPABILITIES.outboundAttachment.limitations.join(" ")).toContain("must first exist");
  });
});

describe("Teams advanced delegated credential helper", () => {
  it("refreshes a near-expiry delegated token, reseals it, and preserves purpose binding", async () => {
    const { env, sqlite, sealed } = await seed({ expiresAt: now + 60_000 });
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain("login.microsoftonline.com");
      const body = new URLSearchParams(String(init?.body));
      expect(body.get("grant_type")).toBe("refresh_token");
      expect(body.get("refresh_token")).toBe("delegated-refresh-token");
      return Response.json({ access_token: "new-access-token", refresh_token: "new-refresh-token", expires_in: 3600, scope: fullScopes.join(" ") });
    }) as unknown as typeof fetch;
    try {
      const result = await ensureTeamsDelegatedCredential(env, {
        memberAccountId,
        tenantId,
        workspaceId,
        connectionId: "conn1",
        externalUserId: "u-self",
        tokenKeyId: sealed.keyId,
        tokenCipher: sealed.cipher,
      }, { fetchImpl, now: () => now });
      expect(result.status).toBe("refreshed");
      if ("accessToken" in result) expect(result.accessToken).toBe("new-access-token");
      const row = sqlite.prepare("SELECT token_key_id,token_cipher FROM sync_member_accounts WHERE member_account_id=?").get(memberAccountId)!;
      expect(row.token_cipher).not.toBe(sealed.cipher);
      expect(String(row.token_cipher)).not.toContain("new-access-token");
      const plaintext = await openSlackSecret(env, {
        workspaceId,
        subject: memberAccountId,
        purpose: "teams-member:conn1:u-self",
      }, { keyId: String(row.token_key_id), cipher: String(row.token_cipher) });
      expect(plaintext).toContain("new-access-token");
      await expect(openSlackSecret(env, {
        workspaceId,
        subject: "smem_other",
        purpose: "teams-member:conn1:u-self",
      }, { keyId: String(row.token_key_id), cipher: String(row.token_cipher) })).rejects.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Teams advanced DM polling privacy and idempotency", () => {
  it("does not discover or mirror chats before explicit member DM consent", async () => {
    const { env, sqlite, r2 } = await seed({ consent: false });
    const fetchImpl = pollFetch();
    const result = await pollTeamsDmMember(env, { tenantId, workspaceId, memberAccountId }, { fetchImpl, now: () => now, r2: r2.bucket });
    expect(result.status).toBe("blocked");
    expect(result.errors.join(" ")).toContain("consent");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_rooms").get()!.count).toBe(0);
  });

  it("creates a private room visible only to the consenting member plus external placeholders and dedupes ingest", async () => {
    const { env, sqlite, r2 } = await seed({ consent: true });
    const result = await pollTeamsDmMember(env, { tenantId, workspaceId, memberAccountId }, { fetchImpl: pollFetch(), now: () => now, r2: r2.bucket });
    expect(result.status).toBe("completed");
    expect(result.linksCreated).toBe(1);
    expect(result.messagesCreated).toBe(1);
    const room = sqlite.prepare("SELECT * FROM collaboration_rooms").get()!;
    expect(room).toMatchObject({ kind: "dm", visibility: "private", is_private: 1 });
    const memberships = sqlite.prepare("SELECT user_id,actor_id,role FROM collaboration_memberships ORDER BY role").all()!;
    expect(memberships.some((row) => row.user_id === userId && row.role === "owner")).toBe(true);
    expect(memberships.some((row) => row.user_id === "teams:tenant1:u-ext" && String(row.actor_id).startsWith("teamsdm:"))).toBe(true);
    expect(memberships.some((row) => row.user_id === "outsider@example.com")).toBe(false);
    expect(memberships.every((row) => row.user_id === userId || String(row.user_id).startsWith("teams:"))).toBe(true);
    expect(sqlite.prepare("SELECT body FROM collaboration_messages").get()!.body).toBe("hello private");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_reactions").get()!.count).toBe(1);
    const link = sqlite.prepare("SELECT dm_link_id,external_conversation_id FROM sync_dm_links").get()!;
    const repeat = await ingestTeamsDmMessage(env, String(link.dm_link_id), baseMessage, { now: () => now + 1 });
    expect(repeat.status).toBe("duplicate");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages").get()!.count).toBe(1);
    const edited = { ...baseMessage, lastEditedDateTime: "2023-11-14T22:14:20.000Z", lastModifiedDateTime: "2023-11-14T22:14:20.000Z", body: { contentType: "html", content: "<p>edited</p>" }, reactions: [] };
    expect((await ingestTeamsDmMessage(env, String(link.dm_link_id), edited, { now: () => now + 2 })).status).toBe("updated");
    expect(sqlite.prepare("SELECT body FROM collaboration_messages").get()!.body).toBe("edited");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_reactions").get()!.count).toBe(0);
    const deleted = { ...baseMessage, deletedDateTime: "2023-11-14T22:15:20.000Z" };
    expect((await ingestTeamsDmMessage(env, String(link.dm_link_id), deleted, { now: () => now + 3 })).status).toBe("deleted");
    expect(sqlite.prepare("SELECT body FROM collaboration_messages").get()!.body).toBe("");
    expect(sqlite.prepare("SELECT deleted_at FROM sync_message_map").get()!.deleted_at).not.toBeNull();
  });
});

describe("Teams advanced attachment mirroring", () => {
  it("mirrors bounded bytes through Graph while never persisting content or credential-bearing download URLs", async () => {
    const { env, sqlite, r2 } = await seed({ consent: true });
    const shareUrl = "https://contoso.sharepoint.com/:i:/g/personal/user/share-token-123";
    const downloadUrl = "https://download.example.invalid/file?sig=supersecret";
    const message: TeamsGraphDmMessage = {
      ...baseMessage,
      attachments: [{ id: "file1", contentType: "reference", contentUrl: shareUrl, name: "scan.png" }],
    };
    const requested: Array<{ url: string; authorization: string | null }> = [];
    const fetchImpl = pollFetch(message, (url, init) => {
      if (url.includes("/v1.0/shares/")) {
        requested.push({ url, authorization: new Headers(init?.headers).get("authorization") });
        return new Response(null, { status: 302, headers: { location: downloadUrl } });
      }
      return null;
    });
    const wrapped = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === downloadUrl) {
        requested.push({ url, authorization: new Headers(init?.headers).get("authorization") });
        return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/png", "content-length": "3" } });
      }
      return fetchImpl(input, init);
    }) as unknown as typeof fetch;
    const result = await pollTeamsDmMember(env, { tenantId, workspaceId, memberAccountId }, { fetchImpl: wrapped, now: () => now, r2: r2.bucket });
    expect(result.status).toBe("completed");
    expect(result.attachmentsMirrored).toBe(1);
    const row = sqlite.prepare("SELECT * FROM sync_attachments").get()!;
    expect(row).toMatchObject({ status: "mirrored", file_name: "scan.png", mime: "image/png", size_bytes: 3 });
    expect(row.r2_key).toMatch(/^teams-sync\//);
    expect(r2.objects.size).toBe(1);
    expect(requested.some((entry) => entry.url === downloadUrl)).toBe(true);
    expect(requested.find((entry) => entry.url === downloadUrl)?.authorization).toBeNull();
    for (const table of ["sync_attachments", "sync_dm_links", "sync_message_map", "collaboration_messages", "sync_outbound_operations"]) {
      expect(allText(sqlite, table)).not.toContain("supersecret");
      expect(allText(sqlite, table)).not.toContain("share-token-123");
      expect(allText(sqlite, table)).not.toContain("download.example.invalid");
    }
  });
});

describe("Teams advanced revocation fencing and outbound operations", () => {
  async function seedLinkedOperation(kind: "edit" | "reaction_add" = "edit") {
    const seeded = await seed({ consent: true });
    await pollTeamsDmMember(seeded.env, { tenantId, workspaceId, memberAccountId }, { fetchImpl: pollFetch(), now: () => now, r2: seeded.r2.bucket });
    const link = seeded.sqlite.prepare("SELECT * FROM sync_dm_links").get()!;
    const message = seeded.sqlite.prepare("SELECT * FROM sync_message_map").get()!;
    const payload = kind === "edit" ? { body: "corrected" } : { reactionType: "👍" };
    const operationKey = await teamsOutboundOperationKey(kind, String(link.dm_link_id), String(message.message_id), payload);
    const operation = await createTeamsOutboundOperation(seeded.env, {
      tenantId,
      workspaceId,
      connectionId: "conn1",
      dmLinkId: String(link.dm_link_id),
      roomId: String(link.room_id),
      messageId: String(message.message_id),
      memberAccountId,
      externalConversationId: "chat1",
      externalMessageId: "m1",
      kind,
      operationKey,
      payload,
      now,
    });
    return { ...seeded, link, message, operation };
  }

  it("executes an officially supported edit exactly once and preserves idempotency", async () => {
    const { env, sqlite, operation, r2 } = await seedLinkedOperation("edit");
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    const first = await processTeamsOutboundOperation(env, operation.operationId, { fetchImpl, now: () => now, r2: r2.bucket });
    expect(first.status).toBe("sent");
    expect(seen[0]).toBe("https://graph.microsoft.com/v1.0/chats/chat1/messages/m1");
    const second = await processTeamsOutboundOperation(env, operation.operationId, { fetchImpl, now: () => now, r2: r2.bucket });
    expect(second.status).toBe("already_processed");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const duplicate = await createTeamsOutboundOperation(env, {
      tenantId,
      workspaceId,
      connectionId: "conn1",
      dmLinkId: String(sqlite.prepare("SELECT dm_link_id FROM sync_dm_links").get()!.dm_link_id),
      roomId: String(sqlite.prepare("SELECT room_id FROM sync_dm_links").get()!.room_id),
      messageId: String(sqlite.prepare("SELECT message_id FROM sync_message_map").get()!.message_id),
      memberAccountId,
      externalConversationId: "chat1",
      externalMessageId: "m1",
      kind: "edit",
      operationKey: await teamsOutboundOperationKey("edit", String(sqlite.prepare("SELECT dm_link_id FROM sync_dm_links").get()!.dm_link_id), String(sqlite.prepare("SELECT message_id FROM sync_message_map").get()!.message_id), { body: "corrected" }),
      payload: { body: "corrected" },
      now,
    });
    expect(duplicate.created).toBe(false);
  });

  it("suppresses an exact Teams DM outbound echo without duplicating the native message", async () => {
    const { env, sqlite, link } = await seedLinkedOperation("edit");
    sqlite.prepare("INSERT INTO collaboration_messages (tenant_id,workspace_id,room_id,message_id,sender_user_id,sender_actor_id,sender_kind,body,created_at) VALUES (?,?,?,?,?,?, 'human','native',?)")
      .run(tenantId, workspaceId, String(link.room_id), "native-dm-out", userId, `human:${userId}`, now);
    sqlite.prepare(`INSERT INTO sync_outbound_messages (outbound_id,tenant_id,workspace_id,provider,connection_id,link_id,room_id,message_id,member_account_id,external_channel_id,body,status,external_message_id,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run("sout_dm_echo", tenantId, workspaceId, "teams", "conn1", String(link.dm_link_id), String(link.room_id), "native-dm-out", memberAccountId, "chat1", "native body", "sent", "m-out-echo", now, now);
    const before = sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages WHERE room_id=?").get(String(link.room_id))!.count;
    const result = await ingestTeamsDmMessage(env, String(link.dm_link_id), { ...baseMessage, id: "m-out-echo", body: { contentType: "html", content: "<p>native body</p>" }, from: { user: { id: "u-self", displayName: "Ana", tenantId: "tenant1" } } }, { now: () => now });
    expect(result.status).toBe("duplicate");
    expect(result.messageId).toBe("native-dm-out");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages WHERE room_id=?").get(String(link.room_id))!.count).toBe(before);
    expect(sqlite.prepare("SELECT direction,external_channel_id FROM sync_message_map WHERE external_message_id='m-out-echo'").get()!).toMatchObject({ direction: "outbound", external_channel_id: `dm:${memberAccountId}:chat1` });
  });

  it("pauses links and blocks pending mutations when DM consent is revoked", async () => {
    const { env, sqlite, operation, r2 } = await seedLinkedOperation("reaction_add");
    expect(await revokeTeamsDmConsent(env, { tenantId, workspaceId, userId, now: now + 1 })).toBe(true);
    expect(sqlite.prepare("SELECT state FROM sync_dm_links").get()!.state).toBe("paused");
    expect(sqlite.prepare("SELECT status,error FROM sync_outbound_operations WHERE operation_id=?").get(operation.operationId)!).toMatchObject({ status: "blocked" });
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const processed = await processTeamsOutboundOperation(env, operation.operationId, { fetchImpl, now: () => now + 2, r2: r2.bucket });
    expect(processed.status).toBe("already_processed");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect((await ingestTeamsDmMessage(env, String(sqlite.prepare("SELECT dm_link_id FROM sync_dm_links").get()!.dm_link_id), { ...baseMessage, id: "m2" }, { now: () => now + 3 })).status).toBe("blocked");
  });

  it("marks URL-bearing or otherwise unsupported attachment operations unsupported without calling Graph", async () => {
    const { env, sqlite, link, message } = await seedLinkedOperation("edit");
    sqlite.prepare(`INSERT INTO sync_outbound_operations
      (operation_id,tenant_id,workspace_id,provider,connection_id,dm_link_id,room_id,message_id,member_account_id,external_channel_id,external_message_id,kind,operation_key,payload_json,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'pending',?,?)`)
      .run(
        "sop_unsupported",
        tenantId,
        workspaceId,
        "teams",
        "conn1",
        String(link.dm_link_id),
        String(link.room_id),
        String(message.message_id),
        memberAccountId,
        "chat1",
        null,
        "attachment",
        "unsupported-url-operation",
        JSON.stringify({ fileName: "x.png", mime: "image/png", sizeBytes: 3, source: { type: "remoteUrl", contentUrl: "https://attacker.example/file?sig=secret" } }),
        now,
        now,
      );
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const result = await processTeamsOutboundOperation(env, "sop_unsupported", { fetchImpl, now: () => now });
    expect(result.status).toBe("unsupported");
    expect(result.reason).toMatch(/URLs|tokens|ciphertext|client state/i);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(sqlite.prepare("SELECT status FROM sync_outbound_operations WHERE operation_id='sop_unsupported'").get()!.status).toBe("unsupported");
    expect(allText(sqlite, "sync_outbound_operations")).not.toContain("delegated-access-token");
  });

  it("executes a channel edit through the Teams channel Graph endpoint without requiring DM consent", async () => {
    const { env, sqlite, r2 } = await seed({ scopes: [...fullScopes, "ChannelMessage.ReadWrite"] });
    sqlite.prepare(`INSERT INTO sync_channel_links (link_id,tenant_id,workspace_id,provider,connection_id,external_channel_id,room_id,state,active,created_by_user_id,created_at,updated_at,external_team_id)
      VALUES (?,?,?,?,?,?,?, 'syncing',1,?,?,?,?)`)
      .run("chanlink1", tenantId, workspaceId, "teams", "conn1", "channel1", "room1", userId, now, now, "team1");
    const operation = await createTeamsOutboundOperation(env, {
      tenantId,
      workspaceId,
      connectionId: "conn1",
      linkId: "chanlink1",
      roomId: "room1",
      messageId: "native-channel-edit",
      memberAccountId,
      externalConversationId: "channel1",
      externalMessageId: "mchan",
      kind: "edit",
      operationKey: "teams-channel-edit-test",
      payload: { body: "corrected channel" },
      now,
    });
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    const processed = await processTeamsOutboundOperation(env, operation.operationId, { fetchImpl, now: () => now, r2: r2.bucket });
    expect(processed.status).toBe("sent");
    expect(seen).toEqual(["https://graph.microsoft.com/v1.0/teams/team1/channels/channel1/messages/mchan"]);
    expect(sqlite.prepare("SELECT status FROM sync_outbound_operations WHERE operation_id=?").get(operation.operationId)!.status).toBe("sent");
  });

  it("does not execute a channel operation after the link moves to another room", async () => {
    const { env, sqlite, r2 } = await seed({ scopes: [...fullScopes, "ChannelMessage.ReadWrite"] });
    sqlite.prepare(`INSERT INTO sync_channel_links (link_id,tenant_id,workspace_id,provider,connection_id,external_channel_id,room_id,state,active,created_by_user_id,created_at,updated_at,external_team_id)
      VALUES (?,?,?,?,?,?,?, 'syncing',1,?,?,?,?)`)
      .run("chanlink1", tenantId, workspaceId, "teams", "conn1", "channel1", "room1", userId, now, now, "team1");
    const operation = await createTeamsOutboundOperation(env, {
      tenantId,
      workspaceId,
      connectionId: "conn1",
      linkId: "chanlink1",
      roomId: "room1",
      messageId: "native-channel-edit",
      memberAccountId,
      externalConversationId: "channel1",
      externalMessageId: "mchan",
      kind: "edit",
      operationKey: "teams-channel-edit-moved-room",
      payload: { body: "must not send" },
      now,
    });
    sqlite.prepare("UPDATE sync_channel_links SET room_id='room2' WHERE link_id='chanlink1'").run();
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 })) as unknown as typeof fetch;
    const processed = await processTeamsOutboundOperation(env, operation.operationId, { fetchImpl, now: () => now, r2: r2.bucket });
    expect(processed.status).toBe("deferred");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

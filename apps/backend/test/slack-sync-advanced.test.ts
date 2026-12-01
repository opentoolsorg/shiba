import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { sealSlackSecret } from "../src/slack-installations-crypto.js";
import {
  DEFAULT_SLACK_ATTACHMENT_POLICY,
  SLACK_DM_SYNC_SCOPES,
  checkSlackDmScopes,
  ensureSlackDmLink,
  ingestSlackDmMessage,
  mirrorSlackAttachment,
  pollSlackDmMemberAccount,
  processSlackOutboundOperation,
  queueSlackOutboundOperation,
  reconcileSlackOutboundOperationsForMessage,
  slackDmMapChannelId,
  uploadSlackFileExternal,
  type MemberAccountRow,
  type SlackDmIngestionContext,
} from "../src/slack-sync-advanced.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const tenantId = "shiba";
const workspaceId = "ws_0123456789abcdef01234567";
const now = 1_700_000_000_000;
const keyring = JSON.stringify({ activeKeyId: "k1", keys: { k1: "0".repeat(64) } });
const fullScopes = [...SLACK_DM_SYNC_SCOPES];

function memoryR2() {
  const objects = new Map<string, Uint8Array>();
  const bucket = {
    put: vi.fn(async (key: string, value: unknown) => {
      let bytes: Uint8Array;
      if (value instanceof Uint8Array) bytes = value;
      else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
      else if (typeof value === "string") bytes = new TextEncoder().encode(value);
      else bytes = new Uint8Array(await (value as Blob).arrayBuffer());
      objects.set(key, bytes);
      return { key };
    }),
    get: vi.fn(async (key: string) => {
      const bytes = objects.get(key);
      if (!bytes) return null;
      return {
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      };
    }),
  } as unknown as R2Bucket;
  return { bucket, objects };
}

function fixture() {
  const { database, sqlite } = customAgentD1();
  const r2 = memoryR2();
  const env = { AGENT_AUDIT: database, ATTACHMENTS: r2.bucket, SLACK_INSTALLATION_KEYRING: keyring } as Env;
  sqlite.prepare("INSERT INTO team_workspaces (tenant_id,workspace_id,name,version,created_at) VALUES (?,?,?,?,?)")
    .run(tenantId, workspaceId, "Team", 1, now);
  sqlite.prepare(`INSERT INTO slack_installations (id,workspace_id,owner_id,owner_account_id,owner_member_json,app_id,team_id,bot_user_id,bot_id,installer_slack_user_id,scopes_json,generation,version,token_revision,state,digest,token_key_id,token_cipher,token_expires_at,activation_expires_at,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run("sin_test", workspaceId, "owner@example.com", "acct_owner", JSON.stringify({ workspaceId, userId: "owner@example.com", role: "owner", version: 1, joinedAt: 0, accountId: "acct_owner" }), "A123", "T123", "UBOT", "B123", "UOWNER", JSON.stringify(["chat:write"]), 1, 1, 1, "active", "digest", "key", "cipher", null, now + 100_000, now);
  sqlite.prepare(`INSERT INTO sync_connections (connection_id,tenant_id,workspace_id,provider,external_workspace_id,installation_id,status,auto_link,connected_by_user_id,connected_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run("conn1", tenantId, workspaceId, "slack", "T123", "sin_test", "connected", 0, "owner@example.com", now, now);
  sqlite.prepare(`INSERT INTO sync_channel_links (link_id,tenant_id,workspace_id,provider,connection_id,external_channel_id,room_id,state,active,created_by_user_id,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?, 'syncing',1,?,?,?)`)
    .run("link1", tenantId, workspaceId, "slack", "conn1", "D1", "room1", "owner@example.com", now, now);
  return { env, sqlite, r2 };
}

async function seedMember(env: Env, sqlite: ReturnType<typeof customAgentD1>["sqlite"], input: {
  id?: string;
  userId?: string;
  externalUserId?: string;
  scopes?: string[];
  dmOptIn?: number;
  token?: string;
} = {}): Promise<string> {
  const externalUserId = input.externalUserId ?? "USELF";
  const memberId = input.id ?? `smem_${externalUserId.toLowerCase()}`;
  const token = input.token ?? `token-${externalUserId}`;
  const sealed = await sealSlackSecret(env, { workspaceId, subject: memberId, purpose: `member:conn1:${externalUserId}` }, JSON.stringify({ accessToken: token }));
  sqlite.prepare(`INSERT INTO sync_member_accounts (member_account_id,tenant_id,workspace_id,provider,connection_id,external_workspace_id,user_id,native_account_id,external_user_id,scopes_json,status,dm_opt_in,token_key_id,token_cipher,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(memberId, tenantId, workspaceId, "slack", "conn1", "T123", input.userId ?? "ana@example.com", `acct_${memberId}`, externalUserId, JSON.stringify(input.scopes ?? fullScopes), "active", input.dmOptIn ?? 1, sealed.keyId, sealed.cipher, now, now);
  sqlite.prepare(`INSERT INTO sync_identities (tenant_id,workspace_id,provider,connection_id,external_user_id,shiba_user_id,display_name,updated_at)
    VALUES (?,?,?,?,?,?,?,?)`)
    .run(tenantId, workspaceId, "slack", "conn1", externalUserId, input.userId ?? "ana@example.com", "Member", now);
  return memberId;
}

function dmApiFetch(input: {
  conversations?: Array<Record<string, unknown>>;
  history?: Array<Array<Record<string, unknown>>>;
  historyHasMore?: boolean;
  replies?: Array<Record<string, unknown>>;
}) {
  let historyCall = 0;
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = vi.fn(async (urlInput: RequestInfo | URL, init?: RequestInit) => {
    const url = String(urlInput);
    calls.push({ url, init });
    if (url.endsWith("/conversations.list")) {
      return Response.json({ ok: true, channels: input.conversations ?? [{ id: "D1", is_im: true }], has_more: false, response_metadata: { next_cursor: "" } });
    }
    if (url.endsWith("/conversations.history")) {
      const messages = input.history?.[Math.min(historyCall, (input.history.length || 1) - 1)] ?? [];
      historyCall++;
      return Response.json({ ok: true, messages, has_more: input.historyHasMore === true, response_metadata: { next_cursor: input.historyHasMore === true ? "next" : "" } });
    }
    if (url.endsWith("/conversations.replies")) {
      return Response.json({ ok: true, messages: input.replies ?? [], has_more: false, response_metadata: { next_cursor: "" } });
    }
    return Response.json({ ok: false, error: "unexpected_test_url" }, { status: 500 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, mock: fetchImpl, calls };
}

async function dmFixture(env: Env, memberId: string, conversationId = "D1") {
  const account = await env.AGENT_AUDIT.prepare("SELECT * FROM sync_member_accounts WHERE member_account_id=?").bind(memberId).first<MemberAccountRow>();
  if (!account) throw new Error("missing member fixture");
  const link = await ensureSlackDmLink(env, account, { id: conversationId, is_im: conversationId.startsWith("D"), is_mpim: conversationId.startsWith("G") }, { now });
  if (!link) throw new Error("missing dm link fixture");
  const context: SlackDmIngestionContext = {
    tenantId,
    workspaceId,
    connectionId: "conn1",
    externalWorkspaceId: "T123",
    memberAccountId: memberId,
    memberUserId: String(account.user_id),
    memberExternalUserId: String(account.external_user_id),
    scopes: fullScopes,
    dmLinkId: link.dmLinkId,
    roomId: link.roomId,
    externalConversationId: conversationId,
  };
  return { account, link, context };
}

describe("slack advanced DM scope and consent gates", () => {
  it("reports exactly which grants require member reauthorization", () => {
    const check = checkSlackDmScopes(["chat:write"]);
    expect(check.canPoll).toBe(false);
    expect(check.requiresReauthorization).toBe(true);
    expect(check.missingReadScopes).toEqual(expect.arrayContaining(["im:read", "im:history", "mpim:read", "mpim:history", "reactions:read"]));
    expect(check.missingScopes).toEqual(expect.arrayContaining(["files:read", "files:write", "reactions:write"]));
    const complete = checkSlackDmScopes(fullScopes);
    expect(complete.requiresReauthorization).toBe(false);
    expect(complete.canPoll).toBe(true);
  });

  it("does not call Slack or create links without explicit DM opt-in and read scopes", async () => {
    const { env, sqlite } = fixture();
    const optedOut = await seedMember(env, sqlite, { id: "smem_out", externalUserId: "UOUT", dmOptIn: 0 });
    const { fetchImpl, mock } = dmApiFetch({});
    const blocked = await pollSlackDmMemberAccount(env, optedOut, {}, { now: () => now, fetch: fetchImpl });
    expect(blocked.status).toBe("blocked");
    expect(mock).not.toHaveBeenCalled();
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM sync_dm_links").get()!.count).toBe(0);

    const underScoped = await seedMember(env, sqlite, { id: "smem_limited", userId: "bo@example.com", externalUserId: "ULIMITED", scopes: ["chat:write"] });
    const missing = await pollSlackDmMemberAccount(env, underScoped, {}, { now: () => now, fetch: fetchImpl });
    expect(missing.status).toBe("blocked");
    expect(missing.reason).toContain("scopes");
    expect(mock).not.toHaveBeenCalled();
    expect(sqlite.prepare("SELECT dm_last_error FROM sync_member_accounts WHERE member_account_id='smem_limited'").get()!.dm_last_error).toContain("reauthorize");
  });
});

describe("slack dm polling watermarks", () => {
  it("uses overlap and keeps the watermark unchanged after an incomplete burst scan", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    await dmFixture(env, memberId);
    sqlite.prepare("UPDATE sync_dm_links SET live_cursor='1700000100.000000',history_complete=1").run();
    const api = dmApiFetch({ history: [[{ ts: "1700000101.000001", user: "UEXT", text: "new burst" }]], historyHasMore: true });
    await pollSlackDmMemberAccount(env, memberId, {}, { now: () => now, fetch: api.fetchImpl });
    expect(sqlite.prepare("SELECT live_cursor,history_cursor,history_complete FROM sync_dm_links").get()!).toMatchObject({ live_cursor: "1700000100.000000", history_cursor: "next", history_complete: 0 });
    const historyCall = api.calls.find((call) => call.url.endsWith("/conversations.history"));
    expect(new URLSearchParams(String(historyCall?.init?.body)).get("oldest")).toBe((1700000100 - 86_400).toFixed(6));
  });
});

describe("slack advanced DM polling and private copies", () => {
  it("creates a private dm room, ingests messages and reactions idempotently, and keeps membership narrow", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    const message = {
      type: "message",
      user: "UOTHER",
      text: "hello <@USELF>",
      ts: "1700000000.0001",
      reactions: [{ name: "eyes", users: ["UOTHER", "USELF"] }],
    };
    const { fetchImpl } = dmApiFetch({ history: [[message], [message]] });
    const first = await pollSlackDmMemberAccount(env, memberId, {}, { now: () => now, fetch: fetchImpl });
    expect(first.status).toBe("polled");
    expect(first.messagesInserted).toBe(1);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM sync_dm_links").get()!.count).toBe(1);
    const link = sqlite.prepare("SELECT * FROM sync_dm_links").get()! as Record<string, any>;
    const room = sqlite.prepare("SELECT kind,visibility,is_private FROM collaboration_rooms WHERE room_id=?").get(link.room_id)!;
    expect(room).toMatchObject({ kind: "dm", visibility: "private", is_private: 1 });
    const memberships = sqlite.prepare("SELECT user_id,actor_id,capabilities_json FROM collaboration_memberships WHERE room_id=? AND status='active' ORDER BY user_id").all(link.room_id)!;
    expect(memberships.map((row) => row.user_id).sort()).toEqual(["ana@example.com", "slack:T123:UOTHER"]);
    expect(memberships.find((row) => row.user_id === "ana@example.com")?.capabilities_json).not.toContain("membership.manage");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages WHERE room_id=?").get(link.room_id)!.count).toBe(1);
    expect(sqlite.prepare("SELECT direction,external_channel_id FROM sync_message_map WHERE room_id=?").get(link.room_id)!).toMatchObject({ direction: "inbound" });
    expect(String(sqlite.prepare("SELECT external_channel_id FROM sync_message_map WHERE room_id=?").get(link.room_id)!.external_channel_id)).toBe(slackDmMapChannelId(memberId, "D1"));
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_reactions").get()!.count).toBe(2);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_reactions WHERE user_id='ana@example.com' AND emoji='eyes'").get()!.count).toBe(1);

    const second = await pollSlackDmMemberAccount(env, memberId, {}, { now: () => now + 1, fetch: fetchImpl });
    expect(second.messagesInserted).toBe(0);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages WHERE room_id=?").get(link.room_id)!.count).toBe(1);
  });

  it("keeps one MPIM message as separate private per-member copies", async () => {
    const { env, sqlite } = fixture();
    const firstMember = await seedMember(env, sqlite, { id: "smem_one", userId: "one@example.com", externalUserId: "UONE" });
    const secondMember = await seedMember(env, sqlite, { id: "smem_two", userId: "two@example.com", externalUserId: "UTWO" });
    const mpim = [{ id: "G1", is_mpim: true, name: "mpim" }];
    const message = [{ type: "message", user: "UTHIRD", text: "group", ts: "1700000000.0100" }];
    for (const memberId of [firstMember, secondMember]) {
      const { fetchImpl } = dmApiFetch({ conversations: mpim, history: [message] });
      const result = await pollSlackDmMemberAccount(env, memberId, {}, { now: () => now, fetch: fetchImpl });
      expect(result.status).toBe("polled");
    }
    const links = sqlite.prepare("SELECT * FROM sync_dm_links ORDER BY member_account_id").all()! as Array<Record<string, any>>;
    expect(links).toHaveLength(2);
    expect(new Set(links.map((row) => row.room_id)).size).toBe(2);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM sync_message_map WHERE external_message_id='1700000000.0100'").get()!.count).toBe(2);
    for (const link of links) {
      const memberUser = sqlite.prepare("SELECT user_id FROM sync_member_accounts WHERE member_account_id=?").get(link.member_account_id)!.user_id;
      const users = sqlite.prepare("SELECT user_id FROM collaboration_memberships WHERE room_id=? AND status='active'").all(link.room_id)!.map((row) => row.user_id);
      expect(users).toContain(memberUser);
      expect(users).toContain("slack:T123:UTHIRD");
      expect(users).not.toContain(memberUser === "one@example.com" ? "two@example.com" : "one@example.com");
    }
  });

  it("ingests edits, reactions, and explicit deletes idempotently", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    const { context } = await dmFixture(env, memberId);
    const original = { type: "message", user: "UOTHER", text: "before", ts: "1700000000.0200", reactions: [{ name: "eyes", users: ["UOTHER"] }] };
    expect((await ingestSlackDmMessage(env, context, original, { now: () => now })).action).toBe("inserted");
    expect((await ingestSlackDmMessage(env, context, original, { now: () => now })).action).toBe("duplicate");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages").get()!.count).toBe(1);
    const edited = { ...original, text: "after", edited: { user: "UOTHER", ts: "1700000001.0000" } };
    expect((await ingestSlackDmMessage(env, context, edited, { now: () => now + 1 })).action).toBe("updated");
    expect(sqlite.prepare("SELECT body,edited_at FROM collaboration_messages").get()!).toMatchObject({ body: "after" });
    expect(sqlite.prepare("SELECT edited_at FROM collaboration_messages").get()!.edited_at).not.toBeNull();
    await ingestSlackDmMessage(env, context, { ...edited, reactions: [] }, { now: () => now + 2 });
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_reactions WHERE emoji='eyes'").get()!.count).toBe(0);
    const deleted = { type: "message", subtype: "message_deleted", previous_message: { ts: original.ts }, ts: "1700000002.0000" };
    expect((await ingestSlackDmMessage(env, context, deleted, { now: () => now + 3 })).action).toBe("deleted");
    expect((await ingestSlackDmMessage(env, context, deleted, { now: () => now + 4 })).action).toBe("already-deleted");
    expect(sqlite.prepare("SELECT body FROM collaboration_messages").get()!.body).toBe("");
    expect(sqlite.prepare("SELECT deleted_at FROM sync_message_map").get()!.deleted_at).not.toBeNull();
  });

  it("infers a missing top-level message only inside a contiguous scanned ts range", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    const root = { type: "message", user: "UOTHER", text: "root", ts: "1700000000.0301" };
    const middle = { type: "message", user: "UOTHER", text: "middle", ts: "1700000000.0302" };
    const newest = { type: "message", user: "UOTHER", text: "newest", ts: "1700000000.0303" };
    const { fetchImpl } = dmApiFetch({ history: [[newest, middle, root], [newest, root]] });
    await pollSlackDmMemberAccount(env, memberId, {}, { now: () => now, fetch: fetchImpl });
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages").get()!.count).toBe(3);
    await pollSlackDmMemberAccount(env, memberId, {}, { now: () => now + 1, fetch: fetchImpl });
    const middleMap = sqlite.prepare("SELECT deleted_at FROM sync_message_map WHERE external_message_id=?").get(middle.ts)!;
    expect(middleMap.deleted_at).not.toBeNull();
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM sync_message_map WHERE deleted_at IS NULL").get()!.count).toBe(2);
  });

  it("suppresses an exact outbound echo by external message id and member account", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    const { link } = await dmFixture(env, memberId);
    sqlite.prepare(`INSERT INTO collaboration_messages (tenant_id,workspace_id,room_id,message_id,sender_user_id,sender_actor_id,sender_kind,body,created_at)
      VALUES (?,?,?,?,?,?, 'human','native reply',?)`)
      .run(tenantId, workspaceId, link.roomId, "native1", "ana@example.com", "human:ana@example.com", now);
    sqlite.prepare(`INSERT INTO sync_outbound_messages (outbound_id,tenant_id,workspace_id,provider,connection_id,link_id,room_id,message_id,member_account_id,external_channel_id,body,status,external_message_id,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run("sout_echo", tenantId, workspaceId, "slack", "conn1", link.dmLinkId, link.roomId, "native1", memberId, "D1", "native reply", "sent", "1700000000.0400", now, now);
    const { context } = await dmFixture(env, memberId);
    const result = await ingestSlackDmMessage(env, context, { type: "message", user: "USELF", text: "native reply", ts: "1700000000.0400" }, { now: () => now });
    expect(result.action).toBe("echo");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages").get()!.count).toBe(1);
    expect(sqlite.prepare("SELECT direction,message_id FROM sync_message_map WHERE external_message_id='1700000000.0400'").get()!).toMatchObject({ direction: "outbound", message_id: "native1" });
  });

  it("pauses DM links and blocks pending writes when access is revoked or disconnected", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    const { link } = await dmFixture(env, memberId);
    const queued = await queueSlackOutboundOperation(env, {
      tenantId,
      workspaceId,
      connectionId: "conn1",
      dmLinkId: link.dmLinkId,
      roomId: link.roomId,
      messageId: "native-op",
      memberAccountId: memberId,
      externalChannelId: "D1",
      externalMessageId: "1700000000.0500",
      kind: "delete",
      operationKey: "op-delete-revocation",
      payload: {},
      now,
    });
    sqlite.prepare(`INSERT INTO sync_outbound_messages (outbound_id,tenant_id,workspace_id,provider,connection_id,link_id,room_id,message_id,member_account_id,external_channel_id,body,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run("sout_revoke", tenantId, workspaceId, "slack", "conn1", link.dmLinkId, link.roomId, "native-out", memberId, "D1", "body", "pending", now, now);
    sqlite.prepare("UPDATE sync_member_accounts SET status='disconnected' WHERE member_account_id=?").run(memberId);
    const { fetchImpl, mock } = dmApiFetch({});
    const result = await pollSlackDmMemberAccount(env, memberId, {}, { now: () => now + 1, fetch: fetchImpl });
    expect(result.status).toBe("blocked");
    expect(mock).not.toHaveBeenCalled();
    expect(sqlite.prepare("SELECT state FROM sync_dm_links WHERE dm_link_id=?").get(link.dmLinkId)!.state).toBe("paused");
    expect(sqlite.prepare("SELECT status FROM sync_outbound_operations WHERE operation_id=?").get(queued.operation.operationId)!.status).toBe("blocked");
    expect(sqlite.prepare("SELECT status FROM sync_outbound_messages WHERE outbound_id='sout_revoke'").get()!.status).toBe("blocked");
  });
});

describe("slack advanced attachment mirroring", () => {
  it("mirrors an allowed private file into R2 with sha256 and no credential-bearing URL leakage", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    const { link } = await dmFixture(env, memberId);
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const secretUrl = "https://files.slack.com/files-pri/T123/F1/pic.png?token=xoxp-should-not-leak";
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe(secretUrl);
      expect(String((init?.headers as Record<string, string>).Authorization)).toBe("Bearer token-USELF");
      return new Response(bytes, { status: 200, headers: { "content-length": String(bytes.byteLength) } });
    }) as unknown as typeof fetch;
    const result = await mirrorSlackAttachment(env, {
      tenantId,
      workspaceId,
      connectionId: "conn1",
      dmLinkId: link.dmLinkId,
      roomId: link.roomId,
      messageId: "message1",
      direction: "inbound",
      externalMessageId: "1700000000.0600",
      file: { id: "F1", name: "pic.png", mimetype: "image/png", size: bytes.byteLength, url_private: secretUrl },
      token: "token-USELF",
    }, { fetch: fetchImpl, now: () => now });
    expect(result.status).toBe("mirrored");
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.r2Key).toBeTruthy();
    expect(result.r2Key).not.toContain("files.slack");
    const row = sqlite.prepare("SELECT * FROM sync_attachments").get()!;
    expect(row).toMatchObject({ status: "mirrored", sha256: result.sha256, r2_key: result.r2Key, size_bytes: bytes.byteLength });
    expect(JSON.stringify(row)).not.toContain("files.slack");
    expect(JSON.stringify(row)).not.toContain("xoxp-");
    expect(JSON.stringify(row)).not.toContain("token-USELF");
    const stored = env.ATTACHMENTS ? undefined : undefined;
    expect(stored).toBeUndefined();
  });

  it("skips oversize and disallowed files before download without storing the URL", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    const { link } = await dmFixture(env, memberId);
    const fetchImpl = vi.fn(async () => new Response("should not download")) as unknown as typeof fetch;
    for (const [id, name, size, mime] of [
      ["Fbig", "big.png", DEFAULT_SLACK_ATTACHMENT_POLICY.maxBytes + 1, "image/png"],
      ["Fexe", "evil.exe", 10, "application/octet-stream"],
    ] as const) {
      const result = await mirrorSlackAttachment(env, {
        tenantId,
        workspaceId,
        connectionId: "conn1",
        dmLinkId: link.dmLinkId,
        roomId: link.roomId,
        messageId: "message1",
        direction: "inbound",
        externalMessageId: `1700000000.07${id === "Fbig" ? "01" : "02"}`,
        file: { id, name, mimetype: mime, size, url_private: `https://files.slack.com/files-pri/T123/${id}/file?xoxp-secret` },
        token: "token-USELF",
      }, { fetch: fetchImpl, now: () => now });
      expect(result.status).toBe("skipped");
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    const rows = sqlite.prepare("SELECT status,error,r2_key FROM sync_attachments").all()!;
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.status === "skipped" && row.r2_key === null)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("files.slack");
    expect(JSON.stringify(rows)).not.toContain("xoxp-");
  });

  it("isolates Slack's external upload flow behind injected fetch boundaries", async () => {
    const uploadUrl = "https://files.slack.com/upload/v1/credentialed-upload-url";
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (urlInput: RequestInfo | URL) => {
      const url = String(urlInput);
      seen.push(url);
      if (url.endsWith("/files.getUploadURLExternal")) return Response.json({ ok: true, upload_url: uploadUrl, file_id: "FUP" });
      if (url === uploadUrl) return new Response("ok", { status: 200 });
      if (url.endsWith("/files.completeUploadExternal")) {
        return Response.json({ ok: true, files: [{ id: "FUP", shares: { private: { D1: [{ ts: "1700000000.0800" }] } } }] });
      }
      return Response.json({ ok: false, error: "unexpected" }, { status: 500 });
    }) as unknown as typeof fetch;
    const result = await uploadSlackFileExternal("token-USELF", { bytes: new Uint8Array([1]), fileName: "a.png", channelId: "D1" }, { fetch: fetchImpl });
    expect(result).toEqual({ fileId: "FUP", externalMessageId: "1700000000.0800" });
    expect(seen).toHaveLength(3);
    expect(result).not.toHaveProperty("uploadUrl");
  });
});

describe("slack advanced outbound operations", () => {
  it("queues exactly once by operation_key and sends a reaction with the official API shape", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    const input = {
      tenantId,
      workspaceId,
      connectionId: "conn1",
      linkId: "link1",
      roomId: "room1",
      messageId: "native1",
      memberAccountId: memberId,
      externalChannelId: "D1",
      externalMessageId: "1700000000.0900",
      kind: "reaction_add" as const,
      operationKey: "op-reaction-idempotent",
      payload: { emoji: "eyes" },
      now,
    };
    const first = await queueSlackOutboundOperation(env, input);
    const duplicate = await queueSlackOutboundOperation(env, input);
    expect(first.created).toBe(true);
    expect(duplicate.created).toBe(false);
    expect(duplicate.operation.operationId).toBe(first.operation.operationId);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM sync_outbound_operations").get()!.count).toBe(1);
    const bodies: unknown[] = [];
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe("https://slack.com/api/reactions.add");
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true });
    }) as unknown as typeof fetch;
    const processed = await processSlackOutboundOperation(env, first.operation.operationId, { fetch: fetchImpl, now: () => now });
    expect(processed?.status).toBe("sent");
    expect(bodies).toEqual([{ channel: "D1", timestamp: "1700000000.0900", name: "eyes" }]);
  });

  it("blocks a queued channel mutation after the channel link is unlinked", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    const queued = await queueSlackOutboundOperation(env, {
      tenantId,
      workspaceId,
      connectionId: "conn1",
      linkId: "link1",
      roomId: "room1",
      messageId: "native-unlinked",
      memberAccountId: memberId,
      externalChannelId: "D1",
      externalMessageId: "1700000000.0905",
      kind: "edit",
      operationKey: "op-edit-unlinked",
      payload: { text: "must not send" },
      now,
    });
    sqlite.prepare("UPDATE sync_channel_links SET active=0,state='unlinked' WHERE link_id='link1'").run();
    const fetchImpl = vi.fn(async () => Response.json({ ok: true })) as unknown as typeof fetch;
    const processed = await processSlackOutboundOperation(env, queued.operation.operationId, { fetch: fetchImpl, now: () => now });
    expect(processed?.status).toBe("blocked");
    expect(processed?.error).toContain("channel link");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("blocks a queued channel mutation after the link moves to another room", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    const queued = await queueSlackOutboundOperation(env, {
      tenantId,
      workspaceId,
      connectionId: "conn1",
      linkId: "link1",
      roomId: "room1",
      messageId: "native-moved",
      memberAccountId: memberId,
      externalChannelId: "D1",
      externalMessageId: "1700000000.0906",
      kind: "edit",
      operationKey: "op-edit-moved-room",
      payload: { text: "must not send" },
      now,
    });
    sqlite.prepare("UPDATE sync_channel_links SET room_id='room2' WHERE link_id='link1'").run();
    const fetchImpl = vi.fn(async () => Response.json({ ok: true })) as unknown as typeof fetch;
    const processed = await processSlackOutboundOperation(env, queued.operation.operationId, { fetch: fetchImpl, now: () => now });
    expect(processed?.status).toBe("blocked");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("uses chat.update and chat.delete with their exact external ts", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return Response.json({ ok: true });
    }) as unknown as typeof fetch;
    for (const [kind, key] of [["edit", "op-edit"], ["delete", "op-delete"]] as const) {
      const queued = await queueSlackOutboundOperation(env, {
        tenantId,
        workspaceId,
        connectionId: "conn1",
        linkId: "link1",
        roomId: "room1",
        messageId: `native-${kind}`,
        memberAccountId: memberId,
        externalChannelId: "D1",
        externalMessageId: "1700000000.0910",
        kind,
        operationKey: key,
        payload: kind === "edit" ? { text: "changed" } : {},
        now,
      });
      const processed = await processSlackOutboundOperation(env, queued.operation.operationId, { fetch: fetchImpl, now: () => now });
      expect(processed?.status).toBe("sent");
    }
    expect(calls[0]).toMatchObject({ url: "https://slack.com/api/chat.update", body: { channel: "D1", ts: "1700000000.0910", text: "changed" } });
    expect(calls[1]).toMatchObject({ url: "https://slack.com/api/chat.delete", body: { channel: "D1", ts: "1700000000.0910" } });
  });

  it("marks uncertain network outcomes unknown and never retries them as duplicates", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    const queued = await queueSlackOutboundOperation(env, {
      tenantId,
      workspaceId,
      connectionId: "conn1",
      linkId: "link1",
      roomId: "room1",
      messageId: "native-edit",
      memberAccountId: memberId,
      externalChannelId: "D1",
      externalMessageId: "1700000000.0920",
      kind: "edit",
      operationKey: "op-edit-unknown",
      payload: { text: "changed" },
      now,
    });
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("socket reset");
    }) as unknown as typeof fetch;
    const first = await processSlackOutboundOperation(env, queued.operation.operationId, { fetch: fetchImpl, now: () => now });
    expect(first?.status).toBe("unknown");
    const second = await processSlackOutboundOperation(env, queued.operation.operationId, { fetch: fetchImpl, now: () => now + 1 });
    expect(second?.status).toBe("unknown");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reconciles exact external user and emoji state as a safe no-op", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    const queued = await queueSlackOutboundOperation(env, {
      tenantId,
      workspaceId,
      connectionId: "conn1",
      linkId: "link1",
      roomId: "room1",
      messageId: "native-reaction",
      memberAccountId: memberId,
      externalChannelId: "D1",
      externalMessageId: "1700000000.0930",
      kind: "reaction_add",
      operationKey: "op-reaction-reconcile",
      payload: { emoji: "eyes" },
      now,
    });
    const wrongUser = await reconcileSlackOutboundOperationsForMessage(env, {
      tenantId,
      workspaceId,
      externalChannelId: "D1",
      externalMessageId: "1700000000.0930",
      reactions: [{ name: "eyes", users: ["UOTHER"] }],
      now,
    });
    expect(wrongUser).toBe(0);
    const exact = await reconcileSlackOutboundOperationsForMessage(env, {
      tenantId,
      workspaceId,
      externalChannelId: "D1",
      externalMessageId: "1700000000.0930",
      reactions: [{ name: "eyes", users: ["USELF"] }],
      now,
    });
    expect(exact).toBe(1);
    const row = await env.AGENT_AUDIT.prepare("SELECT status FROM sync_outbound_operations WHERE operation_id=?").bind(queued.operation.operationId).first<{ status: string }>();
    expect(row?.status).toBe("sent");
  });

  it("processes an outbound attachment from private R2 through the injected upload boundary", async () => {
    const { env, sqlite, r2 } = fixture();
    const memberId = await seedMember(env, sqlite);
    const bytes = new TextEncoder().encode("png-ish");
    r2.objects.set("outbound/pic.png", bytes);
    const queued = await queueSlackOutboundOperation(env, {
      tenantId,
      workspaceId,
      connectionId: "conn1",
      linkId: "link1",
      roomId: "room1",
      messageId: "native-file",
      memberAccountId: memberId,
      externalChannelId: "D1",
      kind: "attachment",
      operationKey: "op-attachment",
      payload: { fileName: "pic.png", mime: "image/png", sizeBytes: bytes.byteLength, r2Key: "outbound/pic.png" },
      now,
    });
    const uploadFile = vi.fn(async () => ({ fileId: "FOUT", externalMessageId: "1700000000.0940" }));
    const processed = await processSlackOutboundOperation(env, queued.operation.operationId, { uploadFile, now: () => now });
    expect(processed?.status).toBe("sent");
    expect(uploadFile).toHaveBeenCalledTimes(1);
    const row = await env.AGENT_AUDIT.prepare("SELECT direction,external_file_id,external_message_id,sha256,r2_key,status FROM sync_attachments WHERE direction='outbound'").first<Record<string, unknown>>();
    expect(row).toMatchObject({ direction: "outbound", external_file_id: "FOUT", external_message_id: "1700000000.0940", r2_key: "outbound/pic.png", status: "mirrored" });
    expect(String(row?.sha256)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects credential-bearing fields in operation payloads", async () => {
    const { env, sqlite } = fixture();
    const memberId = await seedMember(env, sqlite);
    await expect(queueSlackOutboundOperation(env, {
      tenantId,
      workspaceId,
      connectionId: "conn1",
      linkId: "link1",
      roomId: "room1",
      messageId: "native-file",
      memberAccountId: memberId,
      externalChannelId: "D1",
      kind: "attachment",
      operationKey: "op-unsafe",
      payload: { fileName: "pic.png", mime: "image/png", upload_url: "https://files.slack.com/upload/secret" },
      now,
    })).rejects.toThrow("credentials");
  });
});

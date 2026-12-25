import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SlackSyncState } from "@shiba/shared";
import { COLLAB_TENANT_ID, listCollaborationMessagePage } from "../src/collaboration-store.js";
import { listRoomsByKind } from "../src/collaboration-v2-store.js";
import type { Env } from "../src/env.js";
import { copyNext, runSlackImport } from "../src/slack-import/history.js";
import { COPY_START, endSlackImport, getSlackImport, startSlackImport, type SlackImportParams } from "../src/slack-import/store.js";
import { sealSlackSecret } from "../src/slack-installations-crypto.js";
import { getSlackInstallation, installationPurpose, installationSnapshot, type SlackInstallationEnv } from "../src/slack-installations-store.js";
import { handleSlackSync } from "../src/slack-sync-routes.js";
import { insertHistoricalSlackMessage, type SlackHistoryMessage } from "../src/slack-sync-backfill.js";
import { processSlackInboundEvent, processSlackOutbound } from "../src/slack-sync.js";
import { connectWorkspaceSlackInstallation, createChannelLink, recordInboundEvent, unlinkChannel } from "../src/sync-store.js";
import { createTeamWorkspace } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const OWNER = "owner@example.test";
const ACCOUNT = "acct_owner";
const NOW = 1_700_000_100_000;
const auth = vi.hoisted(() => ({ role: "owner", workspaceId: "" }));

vi.mock("../src/org-request-auth.js", () => ({
  resolveOrgForApiRequest: async () => ({ orgId: `team:${auth.workspaceId}`, principal: null, workspace: { workspaceId: auth.workspaceId } }),
}));
vi.mock("../src/workspace-native-authority.js", async (original) => ({
  ...(await original<typeof import("../src/workspace-native-authority.js")>()),
  resolveWorkspaceNativeMember: async () => ({ workspaceId: auth.workspaceId, userId: "owner@example.test", accountId: "acct_owner", version: 1, role: auth.role, joinedAt: 0 }),
}));

/** A Slack workspace with one channel. Pages hold two messages, newest first, as in Slack. */
class FakeSlack {
  messages: SlackHistoryMessage[] = [];
  replies: Record<string, SlackHistoryMessage[]> = {};
  names: Record<string, string> = { U1: "Ana", U2: "Bo" };
  refusal: string | null = null;
  rateLimits = 0;
  calls: string[] = [];

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input)), method = url.pathname.replace("/api/", "");
    const params = init?.body ? new URLSearchParams(String(init.body)) : url.searchParams;
    this.calls.push(method);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer xoxb-fixture-only");
    if (method === "users.info") {
      const user = params.get("user")!, name = this.names[user];
      return Response.json(name ? { ok: true, user: { id: user, profile: { display_name: name } } } : { ok: false, error: "user_not_found" });
    }
    if (this.refusal) return Response.json({ ok: false, error: this.refusal });
    if (this.rateLimits > 0) {
      this.rateLimits -= 1;
      return Response.json({ ok: false, error: "ratelimited" }, { status: 429, headers: { "retry-after": "7" } });
    }
    const found = method === "conversations.replies" ? this.replies[params.get("ts")!] : this.messages;
    if (!found) return Response.json({ ok: false, error: "thread_not_found" });
    const start = Number(params.get("cursor") ?? 0), more = start + 2 < found.length;
    return Response.json({ ok: true, messages: found.slice(start, start + 2), has_more: more, ...(more ? { response_metadata: { next_cursor: String(start + 2) } } : {}) });
  };
}

async function fixture() {
  const { database, sqlite } = customAgentD1();
  sqlite.prepare(`INSERT INTO "user"(id,email,emailVerified,name,createdAt,updatedAt) VALUES(?,?,1,'Owner',1,1)`).run(ACCOUNT, OWNER);
  sqlite.prepare("INSERT INTO shiba_auth_account_policy(account_id,email,kind,invitation_id,workspace_id) VALUES(?,?,'invited','fixture-invite','fixture-workspace')").run(ACCOUNT, OWNER);
  const workflow = { create: vi.fn(async (_options: { id: string; params: SlackImportParams }) => ({})) };
  const env = {
    AGENT_AUDIT: database, SLACK_IMPORT_WORKFLOW: workflow,
    SLACK_INSTALLATIONS_ENABLED: "true", SLACK_OAUTH_APP_ID: "A123", SLACK_OAUTH_CLIENT_ID: "123.456", SLACK_OAUTH_REDIRECT_URI: "https://shiba.test/api/slack/installations/callback",
    SLACK_OAUTH_PKCE_ENABLED: "true", SLACK_OAUTH_QUERY_REDACTION_VERIFIED: "true", SLACK_SIGNING_SECRET: "fixture-only",
    SLACK_INSTALLATION_KEYRING: JSON.stringify({ activeKeyId: "v1", keys: { v1: "11".repeat(32) } }),
  } as unknown as Env;
  const { workspaceId } = await createTeamWorkspace(env, OWNER, { name: "Team" }, NOW);
  auth.workspaceId = workspaceId;
  sqlite.prepare("INSERT INTO collaboration_rooms (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at,kind,is_private) VALUES ('room1',?,?,'General','shared',?,?,'channel',0)")
    .run(COLLAB_TENANT_ID, workspaceId, OWNER, NOW);
  sqlite.prepare(`INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,created_at)
    VALUES (?,?,'room1',?,'Owner',?,'human','owner','active','["room.read"]',?)`).run(COLLAB_TENANT_ID, workspaceId, OWNER, `human:${OWNER}`, NOW);
  const member = JSON.stringify({ workspaceId, userId: OWNER, role: "owner", version: 1, joinedAt: 0, accountId: ACCOUNT });
  sqlite.prepare(`INSERT INTO slack_installations (id,workspace_id,owner_id,owner_account_id,owner_member_json,app_id,team_id,bot_user_id,bot_id,installer_slack_user_id,scopes_json,generation,version,token_revision,state,digest,token_key_id,token_cipher,token_expires_at,activation_expires_at,created_at)
    VALUES ('sin_test',?,?,?,?,'A123','T123','UBOT','B123','UOWNER','["chat:write","channels:history","users:read"]',1,1,1,'active','digest','v1','pending',NULL,?,?)`).run(workspaceId, OWNER, ACCOUNT, member, NOW, NOW);
  const slackEnv = env as unknown as SlackInstallationEnv, snapshot = installationSnapshot((await getSlackInstallation(slackEnv, "sin_test"))!);
  const sealed = await sealSlackSecret(slackEnv, { workspaceId, subject: "sin_test", purpose: installationPurpose(snapshot) }, JSON.stringify({ accessToken: "xoxb-fixture-only" }));
  sqlite.prepare("UPDATE slack_installations SET token_key_id=?, token_cipher=?").run(sealed.keyId, sealed.cipher);
  const connection = await connectWorkspaceSlackInstallation(env, { tenantId: COLLAB_TENANT_ID, workspaceId, userId: OWNER, installationId: "sin_test", teamId: "T123", now: NOW });

  const link = () => createChannelLink(env, { tenantId: COLLAB_TENANT_ID, workspaceId, connectionId: connection.connectionId, channelId: "C1", channelName: null, roomId: "room1", userId: OWNER, now: NOW });
  const start = async () => {
    await startSlackImport(env, { tenantId: COLLAB_TENANT_ID, workspaceId, roomId: "room1", slackTeamId: "T123", slackChannelId: "C1", userId: OWNER, now: NOW });
    return workflow.create.mock.lastCall![0].params;
  };
  const scope = { tenantId: COLLAB_TENANT_ID, workspaceId, userId: OWNER };
  const room = async () => (await listCollaborationMessagePage(env, scope, "room1", { limit: 50 })).messages;
  const summary = async () => (await listRoomsByKind(env, scope, "channel")).find((item) => item.roomId === "room1");
  const backfill = async (linkId: string, ...messages: SlackHistoryMessage[]) => {
    for (const message of messages) await insertHistoricalSlackMessage(env, COLLAB_TENANT_ID, workspaceId, linkId, message);
  };
  /** One event as Slack sends it to a linked channel. */
  const event = async (eventId: string, message: Record<string, unknown>) => {
    const payloadJson = JSON.stringify({ type: "event_callback", team_id: "T123", event_id: eventId, event: { type: "message", channel: "C1", ...message } });
    await recordInboundEvent(env, { provider: "slack", externalWorkspaceId: "T123", eventId, connectionId: connection.connectionId, tenantId: COLLAB_TENANT_ID, workspaceId, payloadJson, now: NOW });
    await processSlackInboundEvent(env, "slack", "T123", eventId);
  };
  const call = async (path: string, body?: unknown) => {
    const response = await handleSlackSync(new Request(`https://shiba.test/api/slack/sync${path}`, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", origin: "https://shiba.test", "X-Shiba-Workspace": workspaceId },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }), env);
    return { status: response!.status, value: await response!.json() as SlackSyncState & { error?: string } };
  };
  return { env, sqlite, workspaceId, connectionId: connection.connectionId, workflow, link, start, room, summary, backfill, event, call };
}

const step = { do: async (_name: string, ...rest: unknown[]) => (rest.at(-1) as () => Promise<unknown>)() } as unknown as Parameters<typeof runSlackImport>[2];
let slack: FakeSlack;
beforeEach(() => {
  auth.role = "owner";
  slack = new FakeSlack();
  const shared = { ts: "1700000002.6001", user: "U1", text: "also for the channel", thread_ts: "1700000002.0001", subtype: "thread_broadcast" };
  slack.messages = [
    { ts: "1700000003.0001", user: "U2", text: "newest" },
    shared,
    { ts: "1700000002.0001", user: "U1", text: "question for <@U2>", reply_count: 2 },
    { ts: "1700000001.0002", bot_id: "B9", user: "UBOT", text: "a bot" },
    { ts: "1700000001.0001", user: "U3", text: "oldest" },
  ];
  slack.replies["1700000002.0001"] = [{ ts: "1700000002.5001", user: "U2", text: "answer", thread_ts: "1700000002.0001" }, shared];
  vi.stubGlobal("fetch", slack.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("copying a Slack channel once", () => {
  it("copies every page with the Slack author, time and thread, and adds nothing on a second copy", async () => {
    const f = await fixture();
    const key = await f.start();
    await runSlackImport(f.env, key, step);

    const messages = await f.room();
    expect(messages.map(({ body, senderName, createdAt, mirroredFrom }) => ({ body, senderName, createdAt, mirroredFrom }))).toEqual([
      { body: "oldest", senderName: "Slack user U3", createdAt: 1_700_000_001_000, mirroredFrom: "slack" },
      { body: "question for @Bo", senderName: "Ana", createdAt: 1_700_000_002_000, mirroredFrom: "slack" },
      { body: "answer", senderName: "Bo", createdAt: 1_700_000_002_500, mirroredFrom: "slack" },
      { body: "also for the channel", senderName: "Ana", createdAt: 1_700_000_002_600, mirroredFrom: "slack" },
      { body: "newest", senderName: "Bo", createdAt: 1_700_000_003_000, mirroredFrom: "slack" },
    ]);
    const question = messages[1]!.messageId;
    expect(messages.map((message) => message.threadRootId)).toEqual([undefined, undefined, question, question, undefined]);
    expect(await getSlackImport(f.env, key)).toMatchObject({ status: "completed", importedCount: 5, error: null });
    // The Slack authors are not members, and old messages are not unread.
    expect(await f.summary()).toMatchObject({ memberCount: 1, unreadCount: 0 });

    const again = await f.start();
    await runSlackImport(f.env, again, step);
    expect(await f.room()).toHaveLength(5);
    expect(await getSlackImport(f.env, again)).toMatchObject({ status: "completed", importedCount: 0 });
  });

  it("waits as long as Slack asks, then reads the same page", async () => {
    const f = await fixture();
    const key = await f.start(), waits: number[] = [];
    slack.rateLimits = 2;
    expect(await copyNext(f.env, key, COPY_START, async (ms) => { waits.push(ms); })).toEqual({ threads: [], cursor: "2", repliesCursor: null });
    expect(waits).toEqual([7_000, 7_000]);
    expect(await f.room()).toHaveLength(2);
  });

  it("stops with a clear reason when Slack does not show the channel", async () => {
    const f = await fixture();
    const key = await f.start();
    slack.refusal = "not_in_channel";
    await runSlackImport(f.env, key, step);
    expect(await getSlackImport(f.env, key)).toMatchObject({ status: "failed", error: expect.stringContaining("invite the Shiba app") });
    expect(slack.calls).toEqual(["conversations.history"]);
  });

  it("marks the copy as failed when Slack keeps failing", async () => {
    const f = await fixture();
    const key = await f.start();
    slack.refusal = "internal_error";
    await runSlackImport(f.env, key, step);
    expect(await getSlackImport(f.env, key)).toMatchObject({ status: "failed", error: expect.stringContaining("Slack did not answer") });
  });

  it("fails when the workspace disconnected Slack", async () => {
    const f = await fixture();
    const key = await f.start();
    f.sqlite.prepare("UPDATE sync_connections SET status='disconnected'").run();
    await runSlackImport(f.env, key, step);
    expect(await getSlackImport(f.env, key)).toMatchObject({ status: "failed", error: expect.stringContaining("no longer connected") });
    expect(slack.calls).toEqual([]);
  });

  it("writes nothing after the person stops it, also while Slack answers", async () => {
    const f = await fixture();
    const key = await f.start();
    slack.rateLimits = 1;
    expect(await copyNext(f.env, key, COPY_START, async () => { await endSlackImport(f.env, key, "cancelled"); })).toBeNull();
    expect(await f.room()).toEqual([]);
    expect(await getSlackImport(f.env, key)).toMatchObject({ status: "cancelled", importedCount: 0 });
  });

  it("goes on in a new workflow instance, and copies a thread and a channel of any length", async () => {
    const f = await fixture();
    const second = (n: number) => String(1_700_000_000 + n);
    slack.messages = Array.from({ length: 101 }, (_, n) => ({ ts: `${second(900 - n)}.000100`, user: "U1", text: `message ${n}`, ...(n === 0 ? { reply_count: 25 } : {}) }));
    slack.replies = { [slack.messages[0]!.ts]: Array.from({ length: 25 }, (_, n) => ({ ts: `${second(901 + n)}.000100`, user: "U2", text: `reply ${n}`, thread_ts: slack.messages[0]!.ts })) };
    const key = await f.start();
    await runSlackImport(f.env, key, step);
    expect(await getSlackImport(f.env, key)).toMatchObject({ status: "running" });
    expect(f.workflow.create).toHaveBeenCalledTimes(2);
    const next = f.workflow.create.mock.lastCall![0];
    expect(next.id).toBe(`slack-import-${key.jobId}-2`);

    // The step that starts the next instance can run two times.
    f.workflow.create.mockRejectedValueOnce(new Error("(instance.already_exists) Provided id already exists"));
    await runSlackImport(f.env, key, step);
    expect(await getSlackImport(f.env, key)).toMatchObject({ status: "running" });

    await runSlackImport(f.env, next.params, step);
    expect(await getSlackImport(f.env, key)).toMatchObject({ status: "completed", importedCount: 126 });
  });

  it("copies the rest when somebody deletes a thread meanwhile", async () => {
    const f = await fixture();
    slack.replies = {};
    const key = await f.start();
    await runSlackImport(f.env, key, step);
    expect(await getSlackImport(f.env, key)).toMatchObject({ status: "completed", importedCount: 4 });
  });

  it("copies the message of an app when a person replied to it, also for replies after a later link", async () => {
    const f = await fixture();
    const deploy = { ts: "1700000001.000100", bot_id: "B9", bot_profile: { name: "Deploys" }, text: "", attachments: [{ fallback: "Build 7 failed" }], reply_count: 2 };
    const quiet = { ts: "1700000002.000100", bot_id: "B9", username: "Alerts", text: "disk is full", reply_count: 1 };
    slack.messages = [quiet, deploy];
    slack.replies = {
      [deploy.ts]: [deploy, { ts: "1700000003.000100", user: "U1", text: "I look at it", thread_ts: deploy.ts }],
      [quiet.ts]: [quiet, { ts: "1700000004.000100", bot_id: "B9", text: "still full", thread_ts: quiet.ts }],
    };
    const key = await f.start();
    await runSlackImport(f.env, key, step);

    const [root, ...replies] = await f.room();
    expect(root).toMatchObject({ body: "Build 7 failed", senderName: "Deploys (app)" });
    expect(replies).toMatchObject([{ body: "I look at it", senderName: "Ana", threadRootId: root!.messageId }]);
    expect(await getSlackImport(f.env, key)).toMatchObject({ status: "completed", importedCount: 2 });
    // The name of an app is not a person that Slack knows.
    expect(slack.calls.filter((method) => method === "users.info")).toHaveLength(1);

    const link = await f.link();
    await f.event("EvReply", { ts: "1700000005.000100", user: "U2", text: "fixed", thread_ts: deploy.ts });
    await f.backfill(link.linkId, { ts: "1700000006.000100", user: "U1", text: "thanks", thread_ts: deploy.ts });
    expect((await f.room()).slice(2)).toMatchObject([{ body: "fixed", threadRootId: root!.messageId }, { body: "thanks", threadRootId: root!.messageId }]);
  });

  it("keeps the order of messages that Slack got in the same millisecond", async () => {
    const f = await fixture();
    slack.messages = Array.from({ length: 8 }, (_, n) => ({ ts: `1700000001.00000${8 - n}`, user: "U1", text: String(8 - n) }));
    await runSlackImport(f.env, await f.start(), step);
    expect((await f.room()).map((message) => message.body).join("")).toBe("12345678");
  });

  it("does not show an old Slack message as the latest activity of the employee in the room", async () => {
    const f = await fixture();
    f.sqlite.prepare(`INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,created_at)
      VALUES (?,?,'room1','agent:1','Fixer','agent:1','agent','agent','active','["room.read"]',?)`).run(COLLAB_TENANT_ID, f.workspaceId, NOW);
    f.sqlite.prepare(`INSERT INTO collaboration_messages (tenant_id,workspace_id,room_id,message_id,sender_user_id,sender_actor_id,sender_kind,body,created_at)
      VALUES (?,?,'room1','m1','agent:1','agent:1','agent','Your report is ready',?)`).run(COLLAB_TENANT_ID, f.workspaceId, NOW);
    const activity = () => f.sqlite.prepare("SELECT last_message_id,preview,last_speaker_actor_id,last_at FROM bot_room_activity").all();
    const before = activity();
    await runSlackImport(f.env, await f.start(), step);
    expect(before).toMatchObject([{ preview: "Your report is ready" }]);
    expect(activity()).toEqual(before);
  });

  it("asks for a new connection when the person who installed the app left", async () => {
    const f = await fixture();
    const key = await f.start();
    f.sqlite.prepare("UPDATE slack_installations SET state='revoked'").run();
    await runSlackImport(f.env, key, step);
    expect(await getSlackImport(f.env, key)).toMatchObject({ status: "failed", error: expect.stringContaining("Connect Slack again") });
  });

  it("does not add a message that channel sync already put in the room", async () => {
    const f = await fixture();
    const link = await f.link();
    await f.backfill(link.linkId, slack.messages[2]!);
    await unlinkChannel(f.env, COLLAB_TENANT_ID, f.workspaceId, link.linkId, NOW);
    const key = await f.start();
    await runSlackImport(f.env, key, step);

    const messages = await f.room();
    expect(messages.map((message) => message.body)).toEqual(["oldest", "question for @Slack user U2", "answer", "also for the channel", "newest"]);
    expect(messages[2]!.threadRootId).toBe(messages[1]!.messageId);
    expect(await getSlackImport(f.env, key)).toMatchObject({ importedCount: 4 });
  });

  it("gives its messages to a channel link that comes later, with the changes from Slack", async () => {
    const f = await fixture();
    await runSlackImport(f.env, await f.start(), step);
    const link = await f.link();
    await f.event("EvDeleted", { subtype: "message_deleted", deleted_ts: slack.messages[0]!.ts });
    await f.event("EvLate", { ts: slack.messages[2]!.ts, user: "U1", text: "question for <@U2>" });
    await f.backfill(link.linkId, { ...slack.messages[4]!, text: "oldest, corrected" });

    const messages = await f.room();
    expect(messages.map((message) => message.body)).toEqual(["oldest, corrected", "question for @Bo", "answer", "also for the channel", ""]);
    expect(messages.at(-1)!.deletedAt).toEqual(expect.any(Number));
  });

  it("keeps a new reply in its thread after Slack deleted the copied first message", async () => {
    const f = await fixture();
    await runSlackImport(f.env, await f.start(), step);
    await f.link();
    const root = slack.messages[2]!.ts, question = (await f.room())[1]!.messageId;
    await f.event("EvDeleted", { subtype: "message_deleted", deleted_ts: root });
    await f.event("EvReply", { ts: "1700000009.000100", user: "U2", text: "late answer", thread_ts: root });
    expect((await f.room()).at(-1)).toMatchObject({ body: "late answer", threadRootId: question });
  });

  it("sends a reply to the copied thread in Slack, also before the link has read the history", async () => {
    const f = await fixture();
    await runSlackImport(f.env, await f.start(), step);
    const link = await f.link(), question = (await f.room())[1]!.messageId;
    f.sqlite.prepare(`INSERT INTO sync_member_accounts (member_account_id,tenant_id,workspace_id,provider,connection_id,external_workspace_id,user_id,native_account_id,external_user_id,scopes_json,status,created_at,updated_at)
      VALUES ('smem_1',?,?,'slack',?,'T123',?,?,'UOWNER','["chat:write"]','active',?,?)`).run(COLLAB_TENANT_ID, f.workspaceId, f.connectionId, OWNER, ACCOUNT, NOW, NOW);
    const sealed = await sealSlackSecret(f.env as unknown as SlackInstallationEnv, { workspaceId: f.workspaceId, subject: "smem_1", purpose: `member:${f.connectionId}:UOWNER` }, JSON.stringify({ accessToken: "xoxp-fixture-only" }));
    f.sqlite.prepare("UPDATE sync_member_accounts SET token_key_id=?, token_cipher=?").run(sealed.keyId, sealed.cipher);
    f.sqlite.prepare(`INSERT INTO sync_outbound_messages (outbound_id,tenant_id,workspace_id,provider,connection_id,link_id,room_id,message_id,member_account_id,external_channel_id,thread_root_message_id,body,status,created_at,updated_at)
      VALUES ('sout_1',?,?,'slack',?,?,'room1','m_reply','smem_1','C1',?,'from Shiba','pending',?,?)`).run(COLLAB_TENANT_ID, f.workspaceId, f.connectionId, link.linkId, question, NOW, NOW);
    const post = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ ok: true, ts: "1700000010.000100", channel: "C1" }));
    await processSlackOutbound(f.env, "sout_1", post);
    expect(JSON.parse(String(post.mock.lastCall![1]!.body))).toMatchObject({ channel: "C1", text: "from Shiba", thread_ts: slack.messages[2]!.ts });
  });

  it("ends when somebody links the channel to the room", async () => {
    const f = await fixture();
    const key = await f.start();
    await f.link();
    await runSlackImport(f.env, key, step);
    expect(await getSlackImport(f.env, key)).toMatchObject({ status: "failed", error: expect.stringContaining("now linked") });
    expect(await f.room()).toEqual([]);
  });
});

describe("Slack import routes", () => {
  it("starts one copy at a time, lists it and stops it", async () => {
    const f = await fixture();
    expect((await f.call("/imports", { roomId: "room1", channelId: "C1" })).status).toBe(201);
    expect(f.workflow.create).toHaveBeenCalledTimes(1);
    expect(await f.call("/imports", { roomId: "room1", channelId: "C1" })).toMatchObject({ status: 409, value: { error: "slack_import_running" } });

    const [job] = (await f.call("")).value.imports!;
    expect(job).toEqual({ jobId: expect.stringMatching(/^sij_/), roomId: "room1", slackChannelId: "C1", status: "running", importedCount: 0, error: null, createdAt: expect.any(Number) });
    expect((await f.call(`/imports/${job!.jobId}/cancel`, {})).status).toBe(200);
    expect((await f.call("")).value.imports![0]!.status).toBe("cancelled");
    expect(await f.call(`/imports/${job!.jobId}/cancel`, {})).toMatchObject({ status: 409, value: { error: "slack_import_not_running" } });
  });

  it("lists every running copy and the last five that ended, without the rows of the older version", async () => {
    const f = await fixture();
    const row = f.sqlite.prepare(`INSERT INTO slack_import_jobs (job_id,tenant_id,workspace_id,room_id,slack_team_id,slack_channel_id,requested_by_user_id,status,cursor_ts,created_at,updated_at)
      VALUES (?,?,?,'room1','T123','C1',?,?,?,?,?)`);
    const add = (id: string, status: string, at: number, cursor: string | null = null) => row.run(id, COLLAB_TENANT_ID, f.workspaceId, OWNER, status, cursor, at, at);
    for (let n = 1; n <= 7; n += 1) { add(`ended${n}`, "completed", n); add(`running${n}`, "running", n); }
    add("sample", "completed", 99, "1700000000.000200");
    expect((await f.call("")).value.imports!.map((job) => job.jobId)).toEqual([
      ...[7, 6, 5, 4, 3, 2, 1].map((n) => `running${n}`), ...[7, 6, 5, 4, 3].map((n) => `ended${n}`),
    ]);
  });

  it("starts a copy although an unfinished one of the older version is there", async () => {
    const f = await fixture();
    f.sqlite.prepare(`INSERT INTO slack_import_jobs (job_id,tenant_id,workspace_id,room_id,slack_team_id,slack_channel_id,requested_by_user_id,status,cursor_ts,created_at,updated_at)
      VALUES ('old',?,?,'room1','T123','C1',?,'running','1700000000.000200',1,1)`).run(COLLAB_TENANT_ID, f.workspaceId, OWNER);
    expect((await f.call("/imports", { roomId: "room1", channelId: "C1" })).status).toBe(201);
  });

  it("is only for owners and admins, for a channel and for a room that they are in", async () => {
    const f = await fixture();
    expect(await f.call("/imports", { roomId: "room_other", channelId: "C1" })).toMatchObject({ status: 404, value: { error: "slack_sync_room_unavailable" } });
    expect(await f.call("/imports", { roomId: "room1", channelId: "D0PRIVATE" })).toMatchObject({ status: 400, value: { error: "slack_sync_request_invalid" } });
    await f.start();
    auth.role = "member";
    expect(await f.call("/imports", { roomId: "room1", channelId: "C1" })).toMatchObject({ status: 403, value: { error: "slack_sync_manage_required" } });
    expect((await f.call("")).value.imports).toEqual([]);
  });

  it("refuses a channel that is linked to the same room", async () => {
    const f = await fixture();
    await f.link();
    expect(await f.call("/imports", { roomId: "room1", channelId: "C1" })).toMatchObject({ status: 409, value: { error: "slack_import_channel_linked" } });
  });

  it("does not leave a waiting copy when the workflow cannot start", async () => {
    const f = await fixture();
    f.workflow.create.mockRejectedValueOnce(new Error("down"));
    expect((await f.call("/imports", { roomId: "room1", channelId: "C1" })).status).toBe(503);
    expect((await f.call("")).value.imports).toMatchObject([{ status: "failed" }]);
    delete (f.env as { SLACK_IMPORT_WORKFLOW?: unknown }).SLACK_IMPORT_WORKFLOW;
    expect(await f.call("/imports", { roomId: "room1", channelId: "C1" })).toMatchObject({ status: 503, value: { error: "slack_import_unavailable" } });
  });
});

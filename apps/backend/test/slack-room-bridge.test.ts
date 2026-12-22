import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleCollaboration } from "../src/collaboration-routes.js";
import { addCollaborationMember, filterSlackAudienceAuthorizedRooms, isCollaborationSlackRoomAudienceAuthorized } from "../src/collaboration-store.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import type { Env } from "../src/env.js";
import worker from "../src/index.js";
import { clearSeenSlackEvents, handleSlackEvents } from "../src/slack-events.js";
import { handleSlackRoomEvent } from "../src/slack-room-bridge.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { countD1Trips } from "./fixtures/d1-trips.js";

const authState = vi.hoisted(() => ({ userId: "owner@example.test", authorized: true }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  getUserId: vi.fn(() => null),
  isAccessConfigured: vi.fn(() => false),
  isAuthenticated: vi.fn(() => true),
  isAutomationWebhookPath: vi.fn(() => false),
  isLoopbackRequest: vi.fn(() => false),
  isMcpPath: vi.fn(() => false),
  isOAuthPath: vi.fn(() => false),
  resolveRequestIdentity: async () => ({ authorized: authState.authorized, userId: authState.userId }), isAuthorizedRequest: vi.fn(async () => authState.authorized),
  resolveUserId: vi.fn(async () => authState.userId),
  SIGNATURE_AUTHENTICATED: ["/api/slack/events", "/api/slack/command"],
}));
vi.mock("@cloudflare/sandbox", () => ({
  Sandbox: class {},
  ContainerProxy: class {},
  proxyToSandbox: vi.fn().mockResolvedValue(null),
  getSandbox: vi.fn(),
}));
vi.mock("agents/routing", () => ({
  getAgentByName: vi.fn(),
  routeAgentRequest: vi.fn().mockResolvedValue(null),
}));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));
vi.mock("../src/agents/orchestrator.js", () => ({ WorkOrchestrator: class {} }));

const SIGNING_SECRET = "local-signed-event-test-secret";

function fixture() {
  const { database, sqlite } = customAgentD1();
  const env = {
    AGENT_AUDIT: database,
    SLACK_SIGNING_SECRET: SIGNING_SECRET,
    SLACK_CANVAS_OWNERS: JSON.stringify([{
      teamId: "T123", channelId: "C123", ownerId: "owner@example.test",
      viewerIds: ["member@example.test", "author@example.test", "approver@example.test"],
    }]),
  } as unknown as Env;
  const send = (
    path: string,
    method = "GET",
    body?: unknown,
    deps?: Parameters<typeof handleCollaboration>[2],
  ) => handleCollaboration(
    new Request(`https://worker.test/api/collaboration${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(method === "GET" ? {} : { origin: "https://worker.test" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    env,
    deps,
  );
  return { env, sqlite, send };
}

async function json<T>(response: Response | null): Promise<T> {
  if (!response) throw new Error("route not handled");
  return (await response.json()) as T;
}

async function signedSlackRequest(body: unknown, secret = SIGNING_SECRET): Promise<Request> {
  const rawBody = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`v0:${timestamp}:${rawBody}`),
  );
  const hex = Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return new Request("https://worker.test/api/slack/events", {
    method: "POST",
    headers: {
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": `v0=${hex}`,
      "content-type": "application/json",
    },
    body: rawBody,
  });
}

async function dispatchSignedEvent(f: ReturnType<typeof fixture>, body: unknown) {
  const pending: Promise<unknown>[] = [];
  const response = await handleSlackEvents(
    await signedSlackRequest(body),
    f.env,
    { waitUntil: (promise: Promise<unknown>) => pending.push(promise) } as unknown as ExecutionContext,
    { onEvent: (event, env) => handleSlackRoomEvent(event, env) },
  );
  await Promise.all(pending);
  return response;
}

function event(
  eventId: string,
  overrides: Record<string, unknown> = {},
  envelope: Record<string, unknown> = {},
) {
  return {
    type: "event_callback",
    event_id: eventId,
    team_id: "T123",
    event: {
      type: "app_mention",
      user: "U123",
      channel: "C123",
      ts: "1710000000.000100",
      text: "<@B123> review this thread",
      ...overrides,
    },
    ...envelope,
  };
}

beforeEach(() => {
  authState.userId = "owner@example.test";
  authState.authorized = true;
  clearSeenSlackEvents();
});

describe("signed Slack continuity through persistent collaboration rooms", () => {
  it("does not let a second room owner discover or link another owner's observed private Slack source", async () => {
    const f = fixture();
    await dispatchSignedEvent(f, event("EvPrivateSource"));
    authState.userId = "other-owner@example.test";
    const { room } = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Other owner's room" }),
    );
    const detail = await json<{ slackSources: unknown[] }>(await f.send(`/rooms/${room.roomId}`));
    expect(detail.slackSources).toEqual([]);
    expect((await f.send(`/rooms/${room.roomId}/slack-links`, "POST", {
      teamId: "T123", channelId: "C123", threadTs: "1710000000.000100",
    }))?.status).toBe(409);
    await dispatchSignedEvent(f, event("EvPrivateReply", {
      type: "message", thread_ts: "1710000000.000100", ts: "1710000001.000200", text: "Private source content",
    }));
    expect(f.sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages").get()?.count).toBe(0);
  });

  it("requires an exact configured Slack owner and a permitted room audience before linking", async () => {
    const f = fixture();
    const { room } = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Audience fence" }),
    );
    await dispatchSignedEvent(f, event("EvAudienceRoot"));
    const policy = f.env.SLACK_CANVAS_OWNERS;
    for (const invalid of [undefined, "[]", "not json", JSON.stringify([
      { teamId: "T999", channelId: "C123", ownerId: "owner@example.test" },
    ]), JSON.stringify([
      { teamId: "T123", channelId: "C999", ownerId: "owner@example.test" },
    ])]) {
      f.env.SLACK_CANVAS_OWNERS = invalid;
      expect((await json<{ slackSources: unknown[] }>(await f.send(`/rooms/${room.roomId}`))).slackSources).toEqual([]);
      expect((await f.send(`/rooms/${room.roomId}/slack-links`, "POST", {
        teamId: "T123", channelId: "C123", threadTs: "1710000000.000100",
      }))?.status).toBe(409);
    }
    f.env.SLACK_CANVAS_OWNERS = policy;
    expect((await f.send(`/rooms/${room.roomId}/members`, "POST", { userId: "ungranted@example.test" }))?.status).toBe(201);
    expect((await json<{ slackSources: unknown[] }>(await f.send(`/rooms/${room.roomId}`))).slackSources).toEqual([]);
    expect((await f.send(`/rooms/${room.roomId}/slack-links`, "POST", {
      teamId: "T123", channelId: "C123", threadTs: "1710000000.000100",
    }))?.status).toBe(409);
  });

  it("shares two signed human replies only with the permitted room and keeps the retained audience after revocation", async () => {
    const f = fixture();
    const { room } = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Two Slack humans" }),
    );
    await f.send(`/rooms/${room.roomId}/members`, "POST", { userId: "member@example.test" });
    await dispatchSignedEvent(f, event("EvTwoHumansRoot"));
    const { link } = await json<{ link: { linkId: string } }>(await f.send(`/rooms/${room.roomId}/slack-links`, "POST", {
      teamId: "T123", channelId: "C123", threadTs: "1710000000.000100",
    }));
    const replies = [event("EvHumanOne", {
      type: "message", user: "U123", thread_ts: "1710000000.000100", ts: "1710000001.000200", text: "First human context",
    }), event("EvHumanTwo", {
      type: "message", user: "U456", thread_ts: "1710000000.000100", ts: "1710000002.000300", text: "Second human context",
    })];
    for (const reply of replies) await dispatchSignedEvent(f, reply);
    clearSeenSlackEvents();
    await dispatchSignedEvent(f, replies[1]);
    authState.userId = "member@example.test";
    const detail = await json<{ messages: Array<{ body: string; sourceSlackUserId: string }> }>(await f.send(`/rooms/${room.roomId}`));
    expect(detail.messages.map(({ body, sourceSlackUserId }) => ({ body, sourceSlackUserId }))).toEqual([
      { body: "First human context", sourceSlackUserId: "U123" },
      { body: "Second human context", sourceSlackUserId: "U456" },
    ]);
    const scope = { tenantId: "self-hosted", workspaceId: "default", userId: "owner@example.test" };
    expect(await isCollaborationSlackRoomAudienceAuthorized(f.env, scope, room.roomId)).toBe(true);
    expect(await isCollaborationSlackRoomAudienceAuthorized(f.env, scope, room.roomId, "ungranted@example.test")).toBe(false);
    authState.userId = "owner@example.test";
    await f.send(`/rooms/${room.roomId}/slack-links/${link.linkId}`, "DELETE");
    expect(await isCollaborationSlackRoomAudienceAuthorized(f.env, scope, room.roomId, "ungranted@example.test")).toBe(false);
    f.env.SLACK_CANVAS_OWNERS = "[]";
    expect(await isCollaborationSlackRoomAudienceAuthorized(f.env, scope, room.roomId)).toBe(false);
    await dispatchSignedEvent(f, event("EvAfterPolicyRevocation", {
      type: "message", thread_ts: "1710000000.000100", ts: "1710000003.000400", text: "Must not enter the room",
    }));
    expect(f.sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages").get()?.count).toBe(2);
  });

  it("lists rooms in two D1 trips and hides a room whose Slack audience is no longer allowed", async () => {
    const f = fixture();
    const titles = async () => (await json<{ rooms: Array<{ title: string }> }>(await f.send("/rooms"))).rooms.map((room) => room.title).sort();
    const { room } = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "Linked" }));
    await f.send("/rooms", "POST", { title: "Plain" });
    await dispatchSignedEvent(f, event("EvListRoot"));
    expect((await f.send(`/rooms/${room.roomId}/slack-links`, "POST", { teamId: "T123", channelId: "C123", threadTs: "1710000000.000100" }))?.status).toBe(201);
    const trips = countD1Trips(f.env);
    expect(await titles()).toEqual(["Linked", "Plain"]);
    expect(trips()).toBe(2);
    f.env.SLACK_CANVAS_OWNERS = "[]";
    expect(await titles()).toEqual(["Plain"]);
    const outsider = { tenantId: "self-hosted", workspaceId: `ws_${"a".repeat(24)}`, userId: "eve@example.test" };
    expect(await filterSlackAudienceAuthorizedRooms(f.env, outsider, [room])).toEqual([]);
  });

  it("checks room access in one D1 trip before and after a read, and refuses a revoked Slack audience", async () => {
    const f = fixture();
    const { room } = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "Linked" }));
    const trips = countD1Trips(f.env);
    expect((await f.send(`/rooms/${room.roomId}/messages`))?.status).toBe(200);
    expect(trips()).toBe(3);
    await dispatchSignedEvent(f, event("EvAccessRoot"));
    expect((await f.send(`/rooms/${room.roomId}/slack-links`, "POST", { teamId: "T123", channelId: "C123", threadTs: "1710000000.000100" }))?.status).toBe(201);
    expect((await f.send(`/rooms/${room.roomId}`))?.status).toBe(200);
    f.env.SLACK_CANVAS_OWNERS = "[]";
    expect((await f.send(`/rooms/${room.roomId}`))?.status).toBe(403);
    expect((await f.send(`/rooms/${room.roomId}/messages`))?.status).toBe(403);
    expect((await f.send(`/rooms/room_${"0".repeat(24)}/messages`))?.status).toBe(404);
  });

  it("fences both serial orders of a racing Slack link and room-reader addition inside SQL", async () => {
    const f = fixture();
    const scope = { tenantId: "self-hosted", workspaceId: "default", userId: "owner@example.test" };
    const { room } = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "Link wins the race" }));
    await dispatchSignedEvent(f, event("EvRaceLinkRoot"));
    // Simulate an invite handler that completed its preflight before another
    // request linked the Slack thread. The mutation must reject the stale grant.
    expect(await isCollaborationSlackRoomAudienceAuthorized(f.env, scope, room.roomId, "ungranted@example.test")).toBe(true);
    const { link } = await json<{ link: { linkId: string } }>(await f.send(`/rooms/${room.roomId}/slack-links`, "POST", {
      teamId: "T123", channelId: "C123", threadTs: "1710000000.000100",
    }));
    const reader = {
      userId: "ungranted@example.test", displayName: "Unpermitted reader",
      actorId: "human:ungranted@example.test", kind: "human" as const, createdAt: Date.now(),
    };
    expect(await addCollaborationMember(f.env, scope, room.roomId, reader)).toBe(false);
    expect(await addCollaborationMember(f.env, scope, room.roomId, {
      ...reader, actorId: "agent:unpermitted-owner", kind: "agent", profileVersion: 1,
    })).toBe(false);
    await f.send(`/rooms/${room.roomId}/slack-links/${link.linkId}`, "DELETE");
    expect(await addCollaborationMember(f.env, scope, room.roomId, reader)).toBe(false);

    const other = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "Invite wins the race" }));
    await dispatchSignedEvent(f, event("EvRaceInviteRoot", { ts: "1710000010.001000" }));
    // The link's observed source was valid before the competing invite committed.
    expect((await json<{ slackSources: unknown[] }>(await f.send(`/rooms/${other.room.roomId}`))).slackSources.length).toBeGreaterThan(0);
    expect(await addCollaborationMember(f.env, scope, other.room.roomId, reader)).toBe(true);
    expect((await f.send(`/rooms/${other.room.roomId}/slack-links`, "POST", {
      teamId: "T123", channelId: "C123", threadTs: "1710000010.001000",
    }))?.status).toBe(409);
  });

  it("rechecks the Slack origin policy after installation verification before any outbound post", async () => {
    const f = fixture();
    const { room } = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "Revoked origin" }));
    await dispatchSignedEvent(f, event("EvPolicyOutboxRoot"));
    const { link } = await json<{ link: { linkId: string } }>(await f.send(`/rooms/${room.roomId}/slack-links`, "POST", {
      teamId: "T123", channelId: "C123", threadTs: "1710000000.000100",
    }));
    const { message } = await json<{ message: { messageId: string } }>(await f.send(`/rooms/${room.roomId}/messages`, "POST", { body: "Frozen authorized reply" }));
    f.env.SLACK_BOT_TOKEN = "xoxb-test-mock-only";
    f.env.SLACK_APPROVALS_CHANNEL = "C123";
    f.env.SLACK_ROOM_OUTBOX_ENABLED = "true";
    f.env.DASHBOARD_APPROVERS = "owner@example.test";
    const { intent } = await json<{ intent: { intentId: string } }>(await f.send(
      `/rooms/${room.roomId}/messages/${message.messageId}/slack-delivery`, "POST", { linkId: link.linkId },
    ));
    const postMessage = vi.fn(async () => ({ channel: "C123", ts: "must-not-post" }));
    await f.send(`/rooms/${room.roomId}/slack-delivery/${intent.intentId}/approve`, "POST", {}, {
      slackOutbox: {
        verifyInstallation: async () => {
          f.env.SLACK_CANVAS_OWNERS = "[]";
          return { teamId: "T123", userId: "W123", botId: "B123" };
        },
        postMessage,
      },
    });
    expect(postMessage).not.toHaveBeenCalled();
    expect(f.sqlite.prepare("SELECT status,delivery_status FROM collaboration_slack_delivery_intents").get())
      .toEqual({ status: "blocked", delivery_status: "blocked" });
  });

  it("runs the production Worker signed-event callback and durable seenDelivery fence", async () => {
    const f = fixture();
    const durableKeys = new Set<string>();
    const durableRequests: string[] = [];
    const stub = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname;
        durableRequests.push(path);
        if (path === "/internal/dedupe") {
          const payload = await request.json() as { key: string };
          const seen = durableKeys.has(payload.key);
          durableKeys.add(payload.key);
          return Response.json({ seen });
        }
        if (path === "/internal/slack") return Response.json({ accepted: true });
        return new Response("not found", { status: 404 });
      },
    };
    f.env.Automations = {
      idFromName: vi.fn(() => "automations-default"),
      get: vi.fn(() => stub),
    } as unknown as DurableObjectNamespace;
    const body = event("EvWorkerDurable01");
    const dispatch = async () => {
      const scheduled: Promise<unknown>[] = [];
      const response = await worker.fetch(
        await signedSlackRequest(body),
        f.env,
        { waitUntil: (promise: Promise<unknown>) => scheduled.push(promise) } as unknown as ExecutionContext,
      );
      await Promise.all(scheduled);
      return response;
    };

    expect((await dispatch()).status).toBe(200);
    expect(f.sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_slack_observations").get()?.count).toBe(1);
    expect(durableRequests).toEqual(["/internal/dedupe", "/internal/slack"]);

    clearSeenSlackEvents(); // simulate another Worker isolate handling Slack's replay
    expect((await dispatch()).status).toBe(200);
    expect(f.sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_slack_observations").get()?.count).toBe(1);
    expect(durableRequests).toEqual(["/internal/dedupe", "/internal/slack", "/internal/dedupe"]);
  });

  it("maps an observed thread, mirrors replies once, and records an authorized delivery intent without posting", async () => {
    const f = fixture();
    const room = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Incident room" }),
    );
    const roomId = room.room.roomId;

    const mention = event("EvRoot0001");
    expect((await dispatchSignedEvent(f, mention))?.status).toBe(200);
    const detail = await json<{
      messages: unknown[];
      slackSources: Array<{ teamId: string; channelId: string; threadTs: string }>;
    }>(await f.send(`/rooms/${roomId}`));
    expect(detail.messages).toEqual([]); // Unlinked text is not copied into Shiba.
    expect(detail.slackSources).toContainEqual({
      teamId: "T123",
      channelId: "C123",
      threadTs: "1710000000.000100",
      lastSeenAt: expect.any(Number),
      lastUserId: "U123",
    });

    authState.userId = "outsider@example.test";
    expect((await f.send(`/rooms/${roomId}/slack-links`, "POST", {
      teamId: "T123",
      channelId: "C123",
      threadTs: "1710000000.000100",
    }))?.status).toBe(404);
    authState.userId = "owner@example.test";
    const link = await json<{ link: { linkId: string; status: string } }>(
      await f.send(`/rooms/${roomId}/slack-links`, "POST", {
        teamId: "T123",
        channelId: "C123",
        threadTs: "1710000000.000100",
      }),
    );
    expect(link.link.status).toBe("active");

    const reply = event(
      "EvReply0002",
      {
        type: "message",
        ts: "1710000001.000200",
        thread_ts: "1710000000.000100",
        user: "U456",
        text: "The alert began after the deploy.",
      },
    );
    expect((await dispatchSignedEvent(f, reply))?.status).toBe(200);
    clearSeenSlackEvents(); // Simulate another isolate receiving Slack's replay.
    await dispatchSignedEvent(f, reply);

    const messageDetail = await json<{
      messages: Array<{
        senderUserId: string;
        senderActorId: string;
        body: string;
        sourceSlackEventId?: string;
        sourceSlackTeamId?: string;
        sourceSlackChannelId?: string;
        sourceSlackThreadTs?: string;
        sourceSlackUserId?: string;
      }>;
    }>(await f.send(`/rooms/${roomId}`));
    expect(messageDetail.messages).toHaveLength(1);
    expect(messageDetail.messages[0]).toMatchObject({
      senderUserId: "slack:T123:U456",
      senderActorId: `slack:${link.link.linkId}:U456`,
      body: "The alert began after the deploy.",
      sourceSlackEventId: "EvReply0002",
      sourceSlackTeamId: "T123",
      sourceSlackChannelId: "C123",
      sourceSlackThreadTs: "1710000000.000100",
      sourceSlackUserId: "U456",
    });
    expect((await f.send(
      `/rooms/${roomId}/messages/slack_evt_T123_EvReply0002/slack-delivery`,
      "POST",
      { linkId: link.link.linkId },
    ))?.status).toBe(409);

    await dispatchSignedEvent(f, event("EvUnlinked0003", {
      type: "message",
      ts: "1710000002.000300",
      thread_ts: "1710000000.000100",
      channel: "C999",
      text: "A mismatched channel cannot write to the mapped room.",
    }));
    await dispatchSignedEvent(f, event("EvWrongTeam0004", {
      type: "message",
      ts: "1710000003.000400",
      thread_ts: "1710000000.000100",
      text: "A different workspace cannot write to the mapped room.",
    }, { team_id: "T999" }));

    authState.userId = "outsider@example.test";
    expect((await f.send(`/rooms/${roomId}`))?.status).toBe(404);
    authState.userId = "owner@example.test";
    const messagesAfterMismatch = await json<{ messages: Array<{ sourceSlackEventId?: string }> }>(
      await f.send(`/rooms/${roomId}`),
    );
    expect(messagesAfterMismatch.messages).toHaveLength(1);

    const webMessage = await json<{ message: { messageId: string } }>(
      await f.send(`/rooms/${roomId}/messages`, "POST", { body: "I will investigate the deployment." }),
    );
    expect((await f.send(
      `/rooms/${roomId}/messages/${webMessage.message.messageId}/slack-delivery`,
      "POST",
      { linkId: link.link.linkId },
    ))?.status).toBe(409);
    f.env.SLACK_APPROVALS_CHANNEL = "C123";
    f.env.SLACK_BOT_TOKEN = "xoxb-test-mock-only";
    const deliveryAdapter = vi.fn(async () => {});
    const intent = await f.send(
      `/rooms/${roomId}/messages/${webMessage.message.messageId}/slack-delivery`,
      "POST",
      { linkId: link.link.linkId },
      { onSlackDeliveryIntent: deliveryAdapter },
    );
    expect(intent?.status).toBe(202);
    const firstIntent = await json<{ intent: { intentId: string } }>(intent);
    expect(firstIntent).toMatchObject({ sent: false, intent: { status: "pending", channelId: "C123" } });
    expect(deliveryAdapter).toHaveBeenCalledTimes(1);
    expect(
      f.sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_slack_delivery_intents").get()?.count,
    ).toBe(1);

    // Complete the signed inbound -> explicit owner mapping -> web-authored
    // intent -> dashboard approval -> mocked receipt path without contacting
    // Slack or enabling delivery outside this isolated fixture.
    f.env.SLACK_ROOM_OUTBOX_ENABLED = "true";
    f.env.DASHBOARD_APPROVERS = "owner@example.test";
    const approvedMessage = await json<{ message: { messageId: string } }>(
      await f.send(`/rooms/${roomId}/messages`, "POST", { body: "Approved continuity reply." }),
    );
    const approvedIntent = await json<{ intent: { intentId: string } }>(
      await f.send(
        `/rooms/${roomId}/messages/${approvedMessage.message.messageId}/slack-delivery`,
        "POST",
        { linkId: link.link.linkId },
      ),
    );
    const verifyInstallation = vi.fn(async () => ({ teamId: "T123", userId: "W123", botId: "B123" }));
    const postMessage = vi.fn(async (_token: string, input: {
      channel: string; threadTs: string; text: string; clientMsgId: string;
    }) => {
      expect(input).toMatchObject({
        channel: "C123",
        threadTs: "1710000000.000100",
        text: "Approved continuity reply.",
      });
      return { channel: "C123", ts: "1710000008.000800" };
    });
    const approval = await f.send(
      `/rooms/${roomId}/slack-delivery/${approvedIntent.intent.intentId}/approve`,
      "POST",
      {},
      { slackOutbox: { verifyInstallation, postMessage } },
    );
    expect(approval?.status).toBe(200);
    expect(await approval?.json()).toMatchObject({ delivery: { status: "sent", ts: "1710000008.000800" } });
    expect(verifyInstallation).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(f.sqlite.prepare("SELECT delivery_status,approved_by_user_id,receipt_ts FROM collaboration_slack_delivery_intents WHERE intent_id=?").get(approvedIntent.intent.intentId))
      .toEqual({ delivery_status: "sent", approved_by_user_id: "owner@example.test", receipt_ts: "1710000008.000800" });

    expect((await f.send(
      `/rooms/${roomId}/slack-links/${link.link.linkId}`,
      "DELETE",
    ))?.status).toBe(200);
    await dispatchSignedEvent(f, event("EvAfterRevoke0005", {
      type: "message",
      ts: "1710000004.000500",
      thread_ts: "1710000000.000100",
      text: "A revoked link cannot accept new messages.",
    }));
    const messagesAfterRevoke = await json<{ messages: Array<{ sourceSlackEventId?: string }> }>(
      await f.send(`/rooms/${roomId}`),
    );
    expect(messagesAfterRevoke.messages.filter((message) => message.sourceSlackEventId)).toHaveLength(1);
    expect(
      f.sqlite.prepare("SELECT status,delivery_status FROM collaboration_slack_delivery_intents WHERE intent_id=?").get(firstIntent.intent.intentId),
    ).toEqual({ status: "blocked", delivery_status: "blocked" });
  });

  it("does not accept tampered signed payloads or owner links to unseen thread IDs", async () => {
    const f = fixture();
    const room = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "No forged sources" }),
    );
    const tampered = await signedSlackRequest(event("EvTamper0001"));
    const raw = await tampered.text();
    const invalid = new Request(tampered.url, {
      method: "POST",
      headers: tampered.headers,
      body: raw.replace("review this thread", "forged replacement"),
    });
    expect((await handleSlackEvents(
      invalid,
      f.env,
      { waitUntil: () => {} } as unknown as ExecutionContext,
      { onEvent: (body, env) => handleSlackRoomEvent(body, env) },
    ))?.status).toBe(401);
    expect((await f.send(`/rooms/${room.room.roomId}/slack-links`, "POST", {
      teamId: "T123",
      channelId: "C123",
      threadTs: "1710000000.000100",
    }))?.status).toBe(409);
  });

  it("sends only after configured dashboard approval, verifies the workspace token binding, and records a deduplicated receipt", async () => {
    const f = fixture();
    const room = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Approved outbound" }),
    );
    const roomId = room.room.roomId;
    await dispatchSignedEvent(f, event("EvOutboxRoot01"));
    const link = await json<{ link: { linkId: string } }>(await f.send(
      `/rooms/${roomId}/slack-links`, "POST", {
        teamId: "T123", channelId: "C123", threadTs: "1710000000.000100",
      },
    ));
    const message = await json<{ message: { messageId: string } }>(await f.send(
      `/rooms/${roomId}/messages`, "POST", { body: "The reviewed outcome is ready." },
    ));
    f.env.SLACK_BOT_TOKEN = "xoxb-test-mock-only";
    f.env.SLACK_APPROVALS_CHANNEL = "C123";
    const intentResponse = await f.send(
      `/rooms/${roomId}/messages/${message.message.messageId}/slack-delivery`, "POST", { linkId: link.link.linkId },
    );
    const intent = await json<{ intent: { intentId: string; content: string; deliveryStatus: string } }>(intentResponse);
    expect(intent.intent).toMatchObject({ content: "The reviewed outcome is ready.", deliveryStatus: "awaiting_approval" });

    const approvePath = `/rooms/${roomId}/slack-delivery/${intent.intent.intentId}/approve`;
    authState.userId = "owner@example.test";
    f.env.DASHBOARD_APPROVERS = "owner@example.test";
    expect((await f.send(approvePath, "POST", {}))?.status).toBe(409); // explicit outbox flag is off by default
    expect(f.sqlite.prepare("SELECT delivery_status FROM collaboration_slack_delivery_intents").get())
      .toEqual({ delivery_status: "awaiting_approval" });

    f.env.SLACK_ROOM_OUTBOX_ENABLED = "true";
    f.env.DASHBOARD_APPROVERS = "";
    expect((await f.send(approvePath, "POST", {}))?.status).toBe(403);
    f.env.DASHBOARD_APPROVERS = "owner@example.test";
    const verifyInstallation = vi.fn(async () => ({ teamId: "T123", userId: "W123", botId: "B123" }));
    const postMessage = vi.fn(async (_token: string, input: { channel: string; text: string; threadTs: string; clientMsgId: string }) => {
      expect(input).toMatchObject({ channel: "C123", threadTs: "1710000000.000100", text: "The reviewed outcome is ready." });
      expect(input.clientMsgId).toMatch(/^[0-9a-f-]{36}$/);
      return { channel: "C123", ts: "1710000009.000900" };
    });
    const response = await f.send(approvePath, "POST", {}, { slackOutbox: { verifyInstallation, postMessage } });
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({ delivery: { status: "sent", ts: "1710000009.000900" } });
    expect(verifyInstallation).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(f.sqlite.prepare("SELECT delivery_status,approved_by_user_id,receipt_ts FROM collaboration_slack_delivery_intents").get())
      .toEqual({ delivery_status: "sent", approved_by_user_id: "owner@example.test", receipt_ts: "1710000009.000900" });

    const replay = await f.send(approvePath, "POST", {}, { slackOutbox: { verifyInstallation, postMessage } });
    expect(replay?.status).toBe(202);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect((await f.send(`/rooms/${roomId}/slack-links/${link.link.linkId}`, "DELETE"))?.status).toBe(200);
    expect(f.sqlite.prepare("SELECT status,delivery_status,receipt_ts FROM collaboration_slack_delivery_intents").get())
      .toEqual({ status: "pending", delivery_status: "sent", receipt_ts: "1710000009.000900" });
  });

  it("blocks workspace mismatch and revocation before send, and preserves ambiguous outcomes without retry", async () => {
    const create = async (suffix: string) => {
      authState.userId = "owner@example.test";
      const f = fixture();
      const room = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: `Outbox ${suffix}` }));
      const roomId = room.room.roomId;
      await dispatchSignedEvent(f, event(`EvRoot${suffix}001`));
      const link = await json<{ link: { linkId: string } }>(await f.send(
        `/rooms/${roomId}/slack-links`, "POST", { teamId: "T123", channelId: "C123", threadTs: "1710000000.000100" },
      ));
      const message = await json<{ message: { messageId: string } }>(await f.send(
        `/rooms/${roomId}/messages`, "POST", { body: `Body ${suffix}` },
      ));
      f.env.SLACK_BOT_TOKEN = "xoxb-test-mock-only";
      f.env.SLACK_APPROVALS_CHANNEL = "C123";
      const intent = await json<{ intent: { intentId: string } }>(await f.send(
        `/rooms/${roomId}/messages/${message.message.messageId}/slack-delivery`, "POST", { linkId: link.link.linkId },
      ));
      f.env.SLACK_BOT_TOKEN = "xoxb-test-mock-only";
      f.env.SLACK_APPROVALS_CHANNEL = "C123";
      f.env.SLACK_ROOM_OUTBOX_ENABLED = "true";
      f.env.DASHBOARD_APPROVERS = "owner@example.test";
      return { f, roomId, linkId: link.link.linkId, intentId: intent.intent.intentId };
    };

    const mismatch = await create("Mismatch");
    const mismatchPost = vi.fn(async () => ({ channel: "C123", ts: "x" }));
    const mismatchResponse = await mismatch.f.send(
      `/rooms/${mismatch.roomId}/slack-delivery/${mismatch.intentId}/approve`, "POST", {},
      { slackOutbox: { verifyInstallation: async () => ({ teamId: "T999", userId: "W999", botId: "B999" }), postMessage: mismatchPost } },
    );
    expect(mismatchResponse?.status).toBe(202);
    expect(await mismatchResponse?.json()).toMatchObject({ delivery: { status: "blocked" } });
    expect(mismatchPost).not.toHaveBeenCalled();

    const revoked = await create("Revoked");
    const revokedPost = vi.fn(async () => ({ channel: "C123", ts: "x" }));
    const revokedResponse = await revoked.f.send(
      `/rooms/${revoked.roomId}/slack-delivery/${revoked.intentId}/approve`, "POST", {},
      { slackOutbox: {
        verifyInstallation: async () => {
          await revoked.f.send(`/rooms/${revoked.roomId}/slack-links/${revoked.linkId}`, "DELETE");
          return { teamId: "T123", userId: "W123", botId: "B123" };
        },
        postMessage: revokedPost,
      } },
    );
    expect(revokedResponse?.status).toBe(202);
    expect(await revokedResponse?.json()).toMatchObject({ delivery: { status: "blocked" } });
    expect(revokedPost).not.toHaveBeenCalled();

    const unknown = await create("Unknown");
    const ambiguousPost = vi.fn(async () => { throw new Error("socket closed after request write"); });
    const unknownPath = `/rooms/${unknown.roomId}/slack-delivery/${unknown.intentId}/approve`;
    const unknownDeps = { slackOutbox: { verifyInstallation: async () => ({ teamId: "T123", userId: "W123", botId: "B123" }), postMessage: ambiguousPost } };
    const unknownResponse = await unknown.f.send(unknownPath, "POST", {}, unknownDeps);
    expect(unknownResponse?.status).toBe(202);
    expect(await unknownResponse?.json()).toMatchObject({ delivery: { status: "unknown" } });
    const replay = await unknown.f.send(unknownPath, "POST", {}, unknownDeps);
    expect(await replay?.json()).toMatchObject({ delivery: { status: "not_ready" } });
    expect(ambiguousPost).toHaveBeenCalledTimes(1);
    expect(unknown.f.sqlite.prepare("SELECT delivery_status FROM collaboration_slack_delivery_intents").get())
      .toEqual({ delivery_status: "unknown" });
    await unknown.f.send(`/rooms/${unknown.roomId}/slack-links/${unknown.linkId}`, "DELETE");
    expect(unknown.f.sqlite.prepare("SELECT status,delivery_status FROM collaboration_slack_delivery_intents").get())
      .toEqual({ status: "pending", delivery_status: "unknown" });
  });

  it("cancels a pending author's intent when their room membership is removed", async () => {
    const f = fixture();
    const room = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "Removed author" }));
    const roomId = room.room.roomId;
    await dispatchSignedEvent(f, event("EvRemovedAuthorRoot01"));
    const link = await json<{ link: { linkId: string } }>(await f.send(
      `/rooms/${roomId}/slack-links`, "POST", { teamId: "T123", channelId: "C123", threadTs: "1710000000.000100" },
    ));
    expect((await f.send(`/rooms/${roomId}/members`, "POST", { userId: "author@example.test" }))?.status).toBe(201);
    authState.userId = "author@example.test";
    const message = await json<{ message: { messageId: string } }>(await f.send(
      `/rooms/${roomId}/messages`, "POST", { body: "Author's pending update." },
    ));
    f.env.SLACK_BOT_TOKEN = "xoxb-test-mock-only";
    f.env.SLACK_APPROVALS_CHANNEL = "C123";
    const intent = await json<{ intent: { intentId: string } }>(await f.send(
      `/rooms/${roomId}/messages/${message.message.messageId}/slack-delivery`, "POST", { linkId: link.link.linkId },
    ));

    authState.userId = "owner@example.test";
    f.env.SLACK_ROOM_OUTBOX_ENABLED = "true";
    f.env.DASHBOARD_APPROVERS = "owner@example.test";
    expect((await f.send(`/rooms/${roomId}/members/${encodeURIComponent("human:author@example.test")}`, "DELETE"))?.status).toBe(200);
    expect(f.sqlite.prepare("SELECT status,delivery_status FROM collaboration_slack_delivery_intents").get())
      .toEqual({ status: "blocked", delivery_status: "blocked" });
    const postMessage = vi.fn(async () => ({ channel: "C123", ts: "should-not-send" }));
    const response = await f.send(
      `/rooms/${roomId}/slack-delivery/${intent.intent.intentId}/approve`, "POST", {},
      { slackOutbox: { verifyInstallation: async () => ({ teamId: "T123", userId: "W123", botId: "B123" }), postMessage } },
    );
    expect(response?.status).toBe(409);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("keeps an owner's Slack intent when their agent participant is removed", async () => {
    authState.userId = "owner@example.test";
    const f = fixture();
    const room = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "Agent removal" }));
    const roomId = room.room.roomId;
    await dispatchSignedEvent(f, event("EvAgentRemovalRoot01"));
    const link = await json<{ link: { linkId: string } }>(await f.send(
      `/rooms/${roomId}/slack-links`, "POST", { teamId: "T123", channelId: "C123", threadTs: "1710000000.000100" },
    ));
    const profile = await createCustomAgent(f.env, "self-hosted", "reviewer", {
      name: "Reviewer",
      instructions: "Review work.",
      harness: "opencode",
      defaultRepoUrl: "https://github.com/example/repo",
    });
    const agent = await json<{ member: { actorId: string } }>(await f.send(`/rooms/${roomId}/agents`, "POST", { profileId: profile.id, profileVersion: profile.version }));
    f.env.SLACK_BOT_TOKEN = "xoxb-test-mock-only";
    f.env.SLACK_APPROVALS_CHANNEL = "C123";
    const message = await json<{ message: { messageId: string } }>(await f.send(
      `/rooms/${roomId}/messages`, "POST", { body: "Owner's reviewed update." },
    ));
    const intent = await json<{ intent: { intentId: string } }>(await f.send(
      `/rooms/${roomId}/messages/${message.message.messageId}/slack-delivery`, "POST", { linkId: link.link.linkId },
    ));

    expect((await f.send(`/rooms/${roomId}/members/${encodeURIComponent(agent.member.actorId)}`, "DELETE"))?.status).toBe(200);
    expect(f.sqlite.prepare("SELECT status,delivery_status FROM collaboration_slack_delivery_intents WHERE intent_id=?").get(intent.intent.intentId))
      .toEqual({ status: "pending", delivery_status: "awaiting_approval" });
  });

  it("reports unknown and prevents retry when Slack receipt persistence is rejected", async () => {
    const f = fixture();
    const room = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "Receipt persistence" }));
    const roomId = room.room.roomId;
    await dispatchSignedEvent(f, event("EvReceiptPersistence01"));
    const link = await json<{ link: { linkId: string } }>(await f.send(
      `/rooms/${roomId}/slack-links`, "POST", { teamId: "T123", channelId: "C123", threadTs: "1710000000.000100" },
    ));
    const message = await json<{ message: { messageId: string } }>(await f.send(
      `/rooms/${roomId}/messages`, "POST", { body: "Receipt must be durable before we say sent." },
    ));
    f.env.SLACK_BOT_TOKEN = "xoxb-test-mock-only";
    f.env.SLACK_APPROVALS_CHANNEL = "C123";
    f.env.SLACK_ROOM_OUTBOX_ENABLED = "true";
    f.env.DASHBOARD_APPROVERS = "owner@example.test";
    const intent = await json<{ intent: { intentId: string } }>(await f.send(
      `/rooms/${roomId}/messages/${message.message.messageId}/slack-delivery`, "POST", { linkId: link.link.linkId },
    ));
    f.sqlite.exec(`CREATE TRIGGER ignore_slack_sent_receipt BEFORE UPDATE OF delivery_status ON collaboration_slack_delivery_intents
      WHEN NEW.delivery_status='sent' BEGIN SELECT RAISE(IGNORE); END`);
    const postMessage = vi.fn(async () => ({ channel: "C123", ts: "1710000022.002200" }));
    const approvePath = `/rooms/${roomId}/slack-delivery/${intent.intent.intentId}/approve`;
    const response = await f.send(approvePath, "POST", {}, {
      slackOutbox: { verifyInstallation: async () => ({ teamId: "T123", userId: "W123", botId: "B123" }), postMessage },
    });
    expect(await response?.json()).toMatchObject({ delivery: { status: "unknown" } });
    expect(f.sqlite.prepare("SELECT delivery_status,receipt_ts FROM collaboration_slack_delivery_intents").get())
      .toEqual({ delivery_status: "unknown", receipt_ts: null });
    const replay = await f.send(approvePath, "POST", {}, {
      slackOutbox: { verifyInstallation: async () => ({ teamId: "T123", userId: "W123", botId: "B123" }), postMessage },
    });
    expect(await replay?.json()).toMatchObject({ delivery: { status: "not_ready" } });
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it("blocks a removed approver after delayed auth.test and preserves an in-flight receipt across link revocation", async () => {
    const create = async (suffix: string) => {
      authState.userId = "owner@example.test";
      const f = fixture();
      const room = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: `Membership ${suffix}` }));
      const roomId = room.room.roomId;
      await dispatchSignedEvent(f, event(`EvRoot${suffix}002`));
      const link = await json<{ link: { linkId: string } }>(await f.send(
        `/rooms/${roomId}/slack-links`, "POST", { teamId: "T123", channelId: "C123", threadTs: "1710000000.000100" },
      ));
      const message = await json<{ message: { messageId: string } }>(await f.send(
        `/rooms/${roomId}/messages`, "POST", { body: `Body ${suffix}` },
      ));
      f.env.SLACK_BOT_TOKEN = "xoxb-test-mock-only";
      f.env.SLACK_APPROVALS_CHANNEL = "C123";
      f.env.SLACK_ROOM_OUTBOX_ENABLED = "true";
      return { f, roomId, linkId: link.link.linkId, messageId: message.message.messageId };
    };

    const removedApprover = await create("ApproverRemoved");
    expect((await removedApprover.f.send(`/rooms/${removedApprover.roomId}/members`, "POST", { userId: "approver@example.test" }))?.status).toBe(201);
    authState.userId = "owner@example.test";
    const pendingApproverIntent = await json<{ intent: { intentId: string } }>(await removedApprover.f.send(
      `/rooms/${removedApprover.roomId}/messages/${removedApprover.messageId}/slack-delivery`, "POST", { linkId: removedApprover.linkId },
    ));
    authState.userId = "approver@example.test";
    removedApprover.f.env.DASHBOARD_APPROVERS = "approver@example.test";
    const blockedPost = vi.fn(async () => ({ channel: "C123", ts: "should-not-send" }));
    const approvalPath = `/rooms/${removedApprover.roomId}/slack-delivery/${pendingApproverIntent.intent.intentId}/approve`;
    const blockedResponse = await removedApprover.f.send(approvalPath, "POST", {}, {
      slackOutbox: {
        verifyInstallation: async () => {
          authState.userId = "owner@example.test";
          await removedApprover.f.send(`/rooms/${removedApprover.roomId}/members/${encodeURIComponent("human:approver@example.test")}`, "DELETE");
          authState.userId = "approver@example.test";
          return { teamId: "T123", userId: "W123", botId: "B123" };
        },
        postMessage: blockedPost,
      },
    });
    expect(await blockedResponse?.json()).toMatchObject({ delivery: { status: "blocked" } });
    expect(blockedPost).not.toHaveBeenCalled();

    const removedAuthor = await create("AuthorRemoved");
    expect((await removedAuthor.f.send(`/rooms/${removedAuthor.roomId}/members`, "POST", { userId: "author@example.test" }))?.status).toBe(201);
    authState.userId = "author@example.test";
    const authorMessage = await json<{ message: { messageId: string } }>(await removedAuthor.f.send(
      `/rooms/${removedAuthor.roomId}/messages`, "POST", { body: "This author is removed during verification." },
    ));
    const pendingAuthorIntent = await json<{ intent: { intentId: string } }>(await removedAuthor.f.send(
      `/rooms/${removedAuthor.roomId}/messages/${authorMessage.message.messageId}/slack-delivery`, "POST", { linkId: removedAuthor.linkId },
    ));
    authState.userId = "owner@example.test";
    removedAuthor.f.env.DASHBOARD_APPROVERS = "owner@example.test";
    const blockedAuthorPost = vi.fn(async () => ({ channel: "C123", ts: "should-not-send" }));
    const authorApprovalPath = `/rooms/${removedAuthor.roomId}/slack-delivery/${pendingAuthorIntent.intent.intentId}/approve`;
    const blockedAuthorResponse = await removedAuthor.f.send(authorApprovalPath, "POST", {}, {
      slackOutbox: {
        verifyInstallation: async () => {
          await removedAuthor.f.send(`/rooms/${removedAuthor.roomId}/members/${encodeURIComponent("human:author@example.test")}`, "DELETE");
          return { teamId: "T123", userId: "W123", botId: "B123" };
        },
        postMessage: blockedAuthorPost,
      },
    });
    expect(await blockedAuthorResponse?.json()).toMatchObject({ delivery: { status: "blocked" } });
    expect(blockedAuthorPost).not.toHaveBeenCalled();

    const revokedDuringPost = await create("RevokedInFlight");
    revokedDuringPost.f.env.DASHBOARD_APPROVERS = "owner@example.test";
    authState.userId = "owner@example.test";
    const inFlightIntentResponse = await revokedDuringPost.f.send(
      `/rooms/${revokedDuringPost.roomId}/messages/${revokedDuringPost.messageId}/slack-delivery`, "POST", { linkId: revokedDuringPost.linkId },
    );
    const inFlightIntent = await json<{ intent: { intentId: string } }>(inFlightIntentResponse);
    const approveInFlightPath = `/rooms/${revokedDuringPost.roomId}/slack-delivery/${inFlightIntent.intent.intentId}/approve`;
    const receiptPost = vi.fn(async () => {
      await revokedDuringPost.f.send(`/rooms/${revokedDuringPost.roomId}/slack-links/${revokedDuringPost.linkId}`, "DELETE");
      return { channel: "C123", ts: "1710000011.001100" };
    });
    const delivered = await revokedDuringPost.f.send(approveInFlightPath, "POST", {}, {
      slackOutbox: { verifyInstallation: async () => ({ teamId: "T123", userId: "W123", botId: "B123" }), postMessage: receiptPost },
    });
    expect(await delivered?.json()).toMatchObject({ delivery: { status: "sent", ts: "1710000011.001100" } });
    expect(revokedDuringPost.f.sqlite.prepare("SELECT status,delivery_status,receipt_ts FROM collaboration_slack_delivery_intents").get())
      .toEqual({ status: "pending", delivery_status: "sent", receipt_ts: "1710000011.001100" });
    expect(receiptPost).toHaveBeenCalledTimes(1);
  });
});

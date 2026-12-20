import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { brainCompanyCardBlock, brainThreadContextBlock } from "../src/brain/brain-context.js";
import { BrainReader } from "../src/brain/brain-read.js";
import { tickBrainRooms } from "../src/brain/brain-rooms.js";
import { handleBrain } from "../src/brain/brain-routes.js";
import {
  addCollaborationMember,
  type CollaborationScope,
  createCollaborationMessage,
  createCollaborationRoom,
  humanActorId,
} from "../src/collaboration-store.js";
import type { Env } from "../src/env.js";
import { meetingKey } from "../src/meeting-capture.js";
import {
  acceptTeamWorkspaceInvitation,
  createTeamWorkspace,
  createTeamWorkspaceInvitation,
} from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const state = vi.hoisted(() => ({ userId: "ada@example.test" }));
vi.mock("../src/request-auth.js", async (original) => ({
  ...(await original<typeof import("../src/request-auth.js")>()),
  resolveRequestIdentity: async () => ({ authorized: true, userId: state.userId }),
  isAuthorizedRequest: async () => true,
  resolveUserId: async () => state.userId,
}));

const ADA = "ada@example.test";
const BEN = "ben@example.test";
const EVE = "eve@example.test";
const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const database of databases.splice(0)) database.close();
  state.userId = ADA;
});

async function fixture() {
  const { database, sqlite } = customAgentD1();
  databases.push(sqlite);
  const objects = new Map<string, Uint8Array>();
  const replies: Array<Array<Record<string, unknown>>> = [];
  const bucket = {
    async get(key: string) {
      const bytes = objects.get(key);
      return bytes
        ? {
            arrayBuffer: async () => bytes.buffer,
            text: async () => new TextDecoder().decode(bytes),
          }
        : null;
    },
    async put(key: string, value: string | Uint8Array) {
      objects.set(key, typeof value === "string" ? new TextEncoder().encode(value) : value);
    },
  };
  const env = {
    AGENT_AUDIT: database,
    SHIBA_COMPANY_BRAIN: "1",
    ORCHESTRATOR_MODEL: "@cf/test/model",
    FILES: bucket,
    ATTACHMENTS: bucket,
    AI: {
      run: vi.fn(async (_model: string, input: { text?: string[] }) =>
        input.text
          ? { data: input.text.map(() => [0.1, 0.2]) }
          : { response: JSON.stringify({ claims: replies.shift() ?? [] }) },
      ),
    },
    MEMORY_VECTORS: {
      upsert: vi.fn(async () => {}),
      query: vi.fn(async () => ({ matches: [] })),
      deleteByIds: vi.fn(async () => {}),
    },
  } as unknown as Env;
  const workspace = await createTeamWorkspace(env, ADA, { name: "Acme Agency" }, 1);
  const invite = await createTeamWorkspaceInvitation(
    env,
    workspace.workspaceId,
    ADA,
    { email: BEN, role: "member" },
    2,
  );
  await acceptTeamWorkspaceInvitation(env, BEN, invite.token, 3);
  const workspaceId = workspace.workspaceId;
  const call = async (path: string, method = "GET", body?: unknown, user = ADA) => {
    state.userId = user;
    const response = await handleBrain(
      new Request(`https://shiba.test${path}`, {
        method,
        headers: {
          Origin: "https://shiba.test",
          "Content-Type": "application/json",
          "X-Shiba-Workspace": workspaceId,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
    return { status: response!.status, body: (await response!.json()) as Record<string, any> };
  };
  return { env, sqlite, workspaceId, call, replies, objects };
}

describe("company brain routes", () => {
  it("is off unless the flag is set", async () => {
    const f = await fixture();
    const response = await handleBrain(new Request("https://shiba.test/api/brain/entities"), {
      ...f.env,
      SHIBA_COMPANY_BRAIN: "0",
    } as Env);
    expect(response!.status).toBe(404);
  });

  it("lets a member state a fact, read the record and its page, and blocks cross-site writes", async () => {
    const f = await fixture();
    const saved = await f.call(
      "/api/brain/corrections",
      "POST",
      {
        action: "state_fact",
        fact: {
          subject: "Ada Lovelace",
          subjectKind: "person",
          predicate: "role",
          value: "Head of engineering",
        },
      },
      BEN,
    );
    expect(saved).toMatchObject({ status: 200, body: { ok: true, status: "current" } });
    const list = await f.call("/api/brain/entities");
    expect(list.body.entities).toEqual([
      expect.objectContaining({ name: "Ada Lovelace", kind: "person" }),
    ]);
    const id = list.body.entities[0].id as string;
    const page = await f.call(`/api/brain/entities/${id}/page`);
    expect(page.body.markdown).toContain("**Role:** Head of engineering");
    expect((await f.call(`/api/brain/entities/${id}`, "GET", undefined, EVE)).status).toBe(404);
    state.userId = BEN;
    const crossSite = await handleBrain(
      new Request("https://shiba.test/api/brain/corrections", {
        method: "POST",
        headers: { Origin: "https://evil.test", "X-Shiba-Workspace": f.workspaceId },
        body: "{}",
      }),
      f.env,
    );
    expect(crossSite!.status).toBe(403);
  });

  it("accepts and dismisses pending facts, and refuses to dismiss a confirmed one", async () => {
    const f = await fixture();
    f.replies.push([
      { subject: "Falcon", subjectKind: "project", predicate: "status", value: "On track" },
      { subject: "Falcon", subjectKind: "project", predicate: "deadline", value: "March 12" },
    ]);
    // A meeting summary kept in the brain becomes a note, which extraction reads.
    await f.env.ATTACHMENTS.put(
      meetingKey("mtg_" + "a".repeat(32), "status.json"),
      JSON.stringify({
        ownerId: ADA,
        title: "Falcon sync",
        status: "draft_ready",
        summary: { overview: "x" },
      }),
    );
    await f.env.ATTACHMENTS.put(
      meetingKey("mtg_" + "a".repeat(32), "summary-draft.md"),
      "# Falcon sync\n\nFalcon is on track for March 12.",
    );
    const kept = await f.call(`/api/brain/meetings/mtg_${"a".repeat(32)}/keep`, "POST", {
      scope: "workspace",
    });
    expect(kept).toMatchObject({ status: 201, body: { ok: true, scope: "workspace" } });
    expect(
      (await f.call(`/api/brain/meetings/mtg_${"a".repeat(32)}/keep`, "POST", {}, BEN)).status,
    ).toBe(404);
    const open = await f.call("/api/brain/open-items", "GET", undefined, BEN);
    expect(open.body.pending.map((claim: { predicate: string }) => claim.predicate).sort()).toEqual(
      ["deadline", "status"],
    );
    const [status, deadline] = ["status", "deadline"].map((predicate) =>
      open.body.pending.find((claim: { predicate: string }) => claim.predicate === predicate),
    );
    expect(
      (
        await f.call(
          "/api/brain/corrections",
          "POST",
          { action: "accept_claim", claimId: status.id },
          BEN,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await f.call(
          "/api/brain/corrections",
          "POST",
          { action: "dismiss_claim", claimId: deadline.id },
          BEN,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await f.call(
          "/api/brain/corrections",
          "POST",
          { action: "dismiss_claim", claimId: status.id },
          BEN,
        )
      ).status,
    ).toBe(409);
    const search = await f.call("/api/brain/search?q=track", "GET", undefined, BEN);
    expect(search.body.results).toEqual([
      expect.objectContaining({ entity: expect.objectContaining({ name: "Falcon" }) }),
    ]);
    expect((await f.call("/api/brain/search?q=march", "GET", undefined, BEN)).body.results).toEqual(
      [],
    );
    // The company card lists the record and the workspace name, with no fact text.
    const card = await brainCompanyCardBlock(f.env, `team:${f.workspaceId}`);
    expect(card).toContain("Acme Agency");
    expect(card).toContain("Falcon");
    expect(card).not.toContain("On track");
  });

  it("reads synced room messages on the schedule, and only room members see those facts", async () => {
    const f = await fixture();
    const scope: CollaborationScope = {
      tenantId: "self-hosted",
      workspaceId: f.workspaceId,
      userId: ADA,
    };
    const roomId = `room_${"b".repeat(24)}`;
    await createCollaborationRoom(f.env, scope, {
      roomId,
      title: "#clients",
      visibility: "private",
      createdAt: 1,
    });
    await addCollaborationMember(f.env, scope, roomId, {
      userId: ADA,
      actorId: humanActorId(ADA),
      displayName: ADA,
      kind: "human",
      createdAt: 2,
    });
    const now = Date.now();
    await createCollaborationMessage(f.env, scope, {
      ...scope,
      roomId,
      messageId: "m1",
      senderUserId: ADA,
      senderActorId: humanActorId(ADA),
      senderKind: "human",
      body: "Globex renewed; Priya Shah owns the account now.",
      profileVersion: null,
      createdAt: now - 5 * 60_000,
    });
    // Slack sync stores each Slack author as a room membership with a display name.
    f.sqlite
      .prepare(`INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
      VALUES ('self-hosted',?,?,'slack:T1:U9','Priya Shah','slack:link1:U9','human','member','active','["room.read"]',NULL,3)`)
      .run(f.workspaceId, roomId);
    f.sqlite
      .prepare(`INSERT INTO collaboration_messages (tenant_id,workspace_id,room_id,message_id,sender_user_id,sender_actor_id,sender_kind,body,created_at)
      VALUES ('self-hosted',?,?,'m2','slack:T1:U9','slack:link1:U9','human','Globex wants weekly reports.',?)`)
      .run(f.workspaceId, roomId, now - 4 * 60_000);
    f.sqlite
      .prepare(`INSERT INTO sync_connections (connection_id,tenant_id,workspace_id,provider,external_workspace_id,status,connected_by_user_id,connected_at,updated_at)
      VALUES ('conn1','self-hosted',?,'slack','T1','connected',?,1,1)`)
      .run(f.workspaceId, ADA);
    f.sqlite
      .prepare(`INSERT INTO sync_channel_links (link_id,tenant_id,workspace_id,provider,connection_id,external_channel_id,room_id,state,created_by_user_id,created_at,updated_at)
      VALUES ('link1','self-hosted',?,'slack','conn1','C1',?,'syncing',?,1,1)`)
      .run(f.workspaceId, roomId, ADA);
    f.replies.push([
      {
        subject: "Globex",
        subjectKind: "customer",
        predicate: "owns",
        value: "Account owner",
        object: "Priya Shah",
        objectKind: "person",
      },
    ]);
    expect(await tickBrainRooms(f.env, now)).toBe(1);
    expect(await tickBrainRooms(f.env, now)).toBe(0);
    // The model sees each author by the name the room shows, not a raw user id.
    const prompts = vi
      .mocked(f.env.AI.run)
      .mock.calls.map(([, input]) => JSON.stringify(input))
      .filter((text) => text.includes("Globex renewed"));
    expect(prompts.at(-1)).toContain("Priya Shah: Globex wants weekly reports.");
    const adaOpen = await new BrainReader(f.env, ADA, f.workspaceId).openItems();
    expect(adaOpen.pending).toEqual([
      expect.objectContaining({ subject: "Globex", sourceName: "#clients" }),
    ]);
    expect((await new BrainReader(f.env, BEN, f.workspaceId).openItems()).pending).toEqual([]);
    expect(
      (
        await f.call("/api/brain/corrections", "POST", {
          action: "accept_claim",
          claimId: adaOpen.pending[0]!.id,
        })
      ).status,
    ).toBe(200);
    const block = await brainThreadContextBlock(f.env, "slack:T1:C1:1700000000.000100");
    expect(block).toContain("Globex");
    expect(block).not.toContain("Account owner");
  });
});

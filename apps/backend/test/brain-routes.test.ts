import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acceptBrainClaim,
  autoAcceptBrainClaim,
  reconcileBrainGroup,
  stateBrainFact,
} from "../src/brain/brain-confirm.js";
import { BrainAccess } from "../src/brain/brain-access.js";
import { brainCompanyCardBlock, brainThreadContextBlock } from "../src/brain/brain-context.js";
import { resolveEntity } from "../src/brain/brain-entities.js";
import { BrainReader } from "../src/brain/brain-read.js";
import { tickBrainRooms } from "../src/brain/brain-rooms.js";
import { setCompanyBrainEnabled } from "../src/brain/brain-ingest.js";
import { handleBrain } from "../src/brain/brain-routes.js";
import { BrainStore } from "../src/brain/brain-store.js";
import { BRAIN_LOOKUP_DESCRIPTION, runBrainTool } from "../src/brain/brain-tool.js";
import {
  BrainWriter,
  type BrainWriteOp,
  runBrainExtractionWrite,
  runBrainRemember,
} from "../src/brain/brain-writer.js";
import {
  addCollaborationMember,
  type CollaborationScope,
  createCollaborationMessage,
  createCollaborationRoom,
  humanActorId,
} from "../src/collaboration-store.js";
import type { Env } from "../src/env.js";
import { insertFileRecord } from "../src/files/files-store.js";
import { meetingKey } from "../src/meeting-capture.js";
import { archiveNote, createNote, updateNoteMarkdown } from "../src/notes/notes-store.js";
import {
  acceptTeamWorkspaceInvitation,
  createTeamWorkspace,
  createTeamWorkspaceInvitation,
} from "../src/team-workspaces-store.js";
import { brainWriterBinding } from "./fixtures/brain-writer-binding.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const state = vi.hoisted(() => ({
  userId: "ada@example.test",
  /** The API credential a bearer request resolves to, if any. */
  principal: null as null | { principal: string; orgId: string; scopes: string[] },
}));
vi.mock("../src/v1-auth.js", async (original) => ({
  ...(await original<typeof import("../src/v1-auth.js")>()),
  authorizeV1Request: async () => state.principal,
}));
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
  state.principal = null;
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
      run: vi.fn(async (_model: string, input: { input?: string[] }) =>
        input.input
          ? { data: input.input.map(() => ({ embedding: [0.1, 0.2] })) }
          : { response: JSON.stringify({ claims: replies.shift() ?? [] }) },
      ),
    },
    CONTEXT_VECTORS: {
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
  // The brain runs only for a workspace that turned it on; these tests cover a workspace that did.
  await setCompanyBrainEnabled(env, workspaceId, true, ADA);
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

type Fixture = Awaited<ReturnType<typeof fixture>>;

/** A synced Slack room whose backfill is done, with Ada as a member. */
async function syncedRoom(f: Fixture) {
  const scope: CollaborationScope = {
    tenantId: "self-hosted",
    workspaceId: f.workspaceId,
    userId: ADA,
  };
  const roomId = `room_${"c".repeat(24)}`;
  await createCollaborationRoom(f.env, scope, {
    roomId,
    title: "#ops",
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
  f.sqlite
    .prepare(`INSERT INTO sync_connections (connection_id,tenant_id,workspace_id,provider,external_workspace_id,status,connected_by_user_id,connected_at,updated_at)
    VALUES ('conn1','self-hosted',?,'slack','T1','connected',?,1,1)`)
    .run(f.workspaceId, ADA);
  f.sqlite
    .prepare(`INSERT INTO sync_channel_links (link_id,tenant_id,workspace_id,provider,connection_id,external_channel_id,room_id,state,created_by_user_id,created_at,updated_at)
    VALUES ('link1','self-hosted',?,'slack','conn1','C1',?,'syncing',?,1,1)`)
    .run(f.workspaceId, roomId, ADA);
  const post =
    f.sqlite.prepare(`INSERT INTO collaboration_messages (tenant_id,workspace_id,room_id,message_id,sender_user_id,sender_actor_id,sender_kind,body,created_at)
    VALUES ('self-hosted',?,?,?,?,?,'human',?,?)`);
  const say = (messageId: string, body: string, createdAt: number) =>
    post.run(f.workspaceId, roomId, messageId, ADA, humanActorId(ADA), body, createdAt);
  /** Every message text the extraction model was shown. */
  const prompts = () =>
    vi
      .mocked(f.env.AI.run)
      .mock.calls.map(([, input]) => JSON.stringify(input))
      .filter((text) => text.includes("messages"));
  return { roomId, say, prompts };
}

/** The same database behind a count of its calls. A read of SQL that matches `fails` throws. */
function watchedD1(env: Env, fails?: RegExp) {
  const seen = { calls: 0 };
  const wrap = (statement: D1PreparedStatement, sql: string): D1PreparedStatement =>
    new Proxy(statement, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (key === "bind") return (...args: unknown[]) => wrap(target.bind(...args), sql);
        if (key !== "first" && key !== "all" && key !== "run") return value;
        return async () => {
          seen.calls += 1;
          if (fails?.test(sql)) throw new Error("D1 is not available");
          return value();
        };
      },
    });
  const real = env.AGENT_AUDIT;
  const database = {
    prepare: (sql: string) => wrap(real.prepare(sql), sql),
    batch: (statements: D1PreparedStatement[]) => {
      seen.calls += 1;
      return real.batch(statements);
    },
  };
  return { env: { ...env, AGENT_AUDIT: database } as unknown as Env, seen };
}

/** Saves one workspace fact from a file, a note, a room or a person, already accepted unless `confirmed` is false. */
async function factFrom(
  f: Fixture,
  sourceKind: "file" | "note" | "room" | "person",
  sourceId: string,
  fact: { value: string; scope?: "personal" | "workspace"; author?: string; confirmed?: boolean },
) {
  const store = new BrainStore(f.env.AGENT_AUDIT);
  const [falcon] = await store.entitiesByName(f.workspaceId, "Falcon");
  const confirmed = fact.confirmed ?? true;
  const id = await store.insertClaim({
    workspaceId: f.workspaceId,
    entityId: falcon?.id ?? (await store.createEntity(f.workspaceId, "project", "Falcon")),
    subject: "Falcon",
    predicate: "note",
    value: fact.value,
    objectEntityId: null,
    sourceKind,
    sourceId,
    sourceVersion: 1,
    sourceScope: fact.scope ?? "workspace",
    sourceCreatedBy: fact.author ?? ADA,
    statedAt: 1,
    invalidAt: null,
    status: confirmed ? "current" : "pending",
    supersedes: null,
    fingerprint: `fp-${fact.value}`,
    textHash: `th-${fact.value}`,
    confirmedBy: confirmed ? ADA : null,
    confirmedAt: confirmed ? 1 : null,
  });
  return (await store.claim(f.workspaceId, id))!;
}

const savedFile = (f: Fixture, name: string, scope: "personal" | "workspace", workspaceId = f.workspaceId) =>
  insertFileRecord(f.env, {
    workspaceId, scope, name, mime: "text/plain", size: 1, r2Key: name, sha256: "a".repeat(64), createdBy: ADA,
  });

/** Two pending status claims for one project, from two people, an hour apart. */
async function twoPendingStatuses(f: Fixture) {
  const store = new BrainStore(f.env.AGENT_AUDIT);
  const entity = await store.createEntity(f.workspaceId, "project", "Falcon");
  const pending = async (value: string, sourceId: string, statedAt: number) =>
    store.insertClaim({
      workspaceId: f.workspaceId,
      entityId: entity,
      subject: "Falcon",
      predicate: "status",
      value,
      objectEntityId: null,
      sourceKind: "person",
      sourceId,
      sourceVersion: 1,
      sourceScope: "workspace",
      sourceCreatedBy: sourceId,
      statedAt,
      invalidAt: null,
      status: "pending",
      supersedes: null,
      fingerprint: `fp-${value}`,
      textHash: `th-${value}`,
      confirmedBy: null,
      confirmedAt: null,
    });
  const DAY_MS = 24 * 60 * 60 * 1000;
  const a = await pending("On track", ADA, 10 * DAY_MS);
  const b = await pending("Blocked", BEN, 10 * DAY_MS + 60 * 60 * 1000);
  const status = (id: string) =>
    (f.sqlite.prepare("SELECT status FROM brain_claims WHERE id=?").get(id) as { status: string })
      .status;
  return { store, entity, a, b, status };
}

describe("company brain routes", () => {
  it("refuses an API key beside a dashboard session, so a meeting cannot be kept in the key's workspace", async () => {
    const f = await fixture();
    const meetingId = `mtg_${"b".repeat(32)}`;
    await f.env.ATTACHMENTS.put(
      meetingKey(meetingId, "status.json"),
      JSON.stringify({ ownerId: EVE, title: "Board", status: "draft_ready", summary: { overview: "x" } }),
    );
    await f.env.ATTACHMENTS.put(meetingKey(meetingId, "summary-draft.md"), "# Board\n\nSecret plan.");
    // Eve owns the meeting and is signed in, but is not in the key's workspace.
    state.userId = EVE;
    state.principal = { principal: ADA, orgId: `team:${f.workspaceId}`, scopes: ["api:read"] };
    const send = (path: string, body: unknown) =>
      handleBrain(
        new Request(`https://shiba.test${path}`, {
          method: "POST",
          headers: {
            Origin: "https://shiba.test",
            "Content-Type": "application/json",
            Authorization: "Bearer shb_test",
          },
          body: JSON.stringify(body),
        }),
        f.env,
      );
    expect((await send(`/api/brain/meetings/${meetingId}/keep`, { scope: "workspace" }))!.status).toBe(
      403,
    );
    expect(
      (await send("/api/brain/corrections", {
        action: "state_fact",
        fact: { subject: "Falcon", subjectKind: "project", predicate: "status", value: "Paused" },
      }))!.status,
    ).toBe(403);
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM notes").get()).toEqual({ n: 0 });
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM brain_claims").get()).toEqual({ n: 0 });
  });

  it("never lets one person's private fact retire a fact the whole workspace reads", async () => {
    const f = await fixture();
    const store = new BrainStore(f.env.AGENT_AUDIT);
    const entity = await store.createEntity(f.workspaceId, "project", "Falcon");
    const DAY_MS = 24 * 60 * 60 * 1000;
    const fact = (value: string, author: string, scope: "personal" | "workspace", statedAt: number) =>
      store.insertClaim({
        workspaceId: f.workspaceId,
        entityId: entity,
        subject: "Falcon",
        predicate: "status",
        value,
        objectEntityId: null,
        sourceKind: "person",
        sourceId: author,
        sourceVersion: 1,
        sourceScope: scope,
        sourceCreatedBy: author,
        statedAt,
        invalidAt: null,
        status: "pending",
        supersedes: null,
        fingerprint: `fp-${value}`,
        textHash: `th-${value}`,
        confirmedBy: null,
        confirmedAt: null,
      });
    const shared = await fact("On track", BEN, "workspace", 10 * DAY_MS);
    const mine = await fact("Blocked", ADA, "personal", 12 * DAY_MS);
    await acceptBrainClaim(f.env, store, f.workspaceId, shared, BEN);
    await acceptBrainClaim(f.env, store, f.workspaceId, mine, ADA);
    const status = (id: string) =>
      (f.sqlite.prepare("SELECT status FROM brain_claims WHERE id=?").get(id) as { status: string })
        .status;
    // Ben cannot read Ada's note, so his answer stays as it was.
    expect([status(shared), status(mine)]).toEqual(["current", "current"]);
    const view = async (user: string) =>
      Object.fromEntries(
        ((await new BrainReader(f.env, user, f.workspaceId).detail(entity, true))?.claims ?? []).map(
          (claim) => [claim.value, claim.status],
        ),
      );
    expect(await view(BEN)).toEqual({ "On track": "current" });
    // Ada sees both, so her view puts the newer value first and the older one in history.
    expect(await view(ADA)).toEqual({ Blocked: "current", "On track": "history" });
    // Search follows the same view: only Ben still finds the older value.
    const found = async (user: string) =>
      (await new BrainReader(f.env, user, f.workspaceId).search("track", undefined, 8)).map((hit) => hit.claim.value);
    expect(await found(BEN)).toEqual(["On track"]);
    expect(await found(ADA)).toEqual([]);
  });

  it("makes a name a person's name when they teach one that a private fact already gave", async () => {
    const f = await fixture();
    const store = new BrainStore(f.env.AGENT_AUDIT);
    const add = statedFacts(f);
    const falcon = await store.createEntity(f.workspaceId, "project", "Falcon");
    const other = await store.createEntity(f.workspaceId, "project", "Kite");
    const at = Date.now() - 1000;
    for (const [id, entity, subject] of [["c_f", falcon, "Falcon"], ["c_k", other, "Kite"]] as const)
      add(id, { entity, subject, author: BEN, scope: "workspace", status: "current", at });
    await store.addAlias(f.workspaceId, { kind: "name", value: "project hawk" }, falcon, { claimId: "c_private" });
    const found = async () =>
      (await new BrainReader(f.env, BEN, f.workspaceId).resolveName("Project Hawk")).map((row) => row.id);
    const teach = (entityId: string) =>
      f.call("/api/brain/corrections", "POST", { action: "add_alias", entityId, alias: "Project Hawk" });
    // The name stays with its first record, so teaching it for another one changes nothing.
    await teach(other);
    expect(await found()).toEqual([]);
    await teach(falcon);
    expect(await found()).toEqual([falcon]);
  });

  it("refuses a merge that would move facts the person merging cannot read", async () => {
    const f = await fixture();
    const store = new BrainStore(f.env.AGENT_AUDIT);
    const from = await store.createEntity(f.workspaceId, "project", "Falcon");
    const into = await store.createEntity(f.workspaceId, "project", "Project Falcon");
    const now = Date.now();
    const claim = f.sqlite.prepare(
      `INSERT INTO brain_claims (id,workspace_id,entity_id,subject,predicate,value,source_kind,source_id,source_version,source_scope,source_created_by,stated_at,status,fingerprint,text_hash,confirmed_by,confirmed_at,created_at)
       VALUES (?,?,?,?,'note',?,'person',?,1,?,?,?,'current',?,?,?,?,?)`,
    );
    claim.run("c_shared", f.workspaceId, from, "Falcon", "Kickoff done", BEN, "workspace", BEN, now, "fp-a", "th-a", BEN, now, now);
    claim.run("c_private", f.workspaceId, from, "Falcon", "Budget at risk", ADA, "personal", ADA, now, "fp-b", "th-b", ADA, now, now);
    claim.run("c_into", f.workspaceId, into, "Project Falcon", "Owner is Ben", BEN, "workspace", BEN, now, "fp-c", "th-c", BEN, now, now);
    const merge = (user: string) =>
      f.call("/api/brain/corrections", "POST", { action: "merge", entityId: from, intoEntityId: into }, user);
    expect((await merge(BEN)).status).toBe(403);
    expect(f.sqlite.prepare("SELECT entity_id FROM brain_claims WHERE id='c_private'").get()).toEqual({
      entity_id: from,
    });
    // Ada can read every fact on the record, so she may merge it.
    expect((await merge(ADA)).status).toBe(200);
  });

  it("shows a teammate only the names a readable fact uses for a record", async () => {
    const f = await fixture();
    const now = Date.now();
    // The record's stored name and one alias came from Ada's personal note.
    f.sqlite
      .prepare(
        `INSERT INTO brain_entities (id,workspace_id,kind,name,name_key,status,created_at,updated_at) VALUES ('bent_hawk',?,'person','Codename Hawk','codename hawk','active',?,?)`,
      )
      .run(f.workspaceId, now, now);
    for (const value of ["codename hawk", "ada lovelace"])
      f.sqlite
        .prepare(
          "INSERT INTO brain_aliases (workspace_id,alias_kind,value,entity_id,created_at) VALUES (?,'name',?,'bent_hawk',?)",
        )
        .run(f.workspaceId, value, now);
    const claim = f.sqlite.prepare(
      `INSERT INTO brain_claims (id,workspace_id,entity_id,subject,predicate,value,source_kind,source_id,source_version,source_scope,source_created_by,stated_at,status,fingerprint,text_hash,confirmed_by,confirmed_at,created_at)
       VALUES (?,?,'bent_hawk',?,'role',?,'person',?,1,?,?,?,'current',?,?,?,?,?)`,
    );
    claim.run("bclm_private", f.workspaceId, "Codename Hawk", "Spy", ADA, "personal", ADA, now - 2000, "fp-1", "th-1", ADA, now, now);
    claim.run("bclm_shared", f.workspaceId, "Ada Lovelace", "Engineer", ADA, "workspace", ADA, now - 1000, "fp-2", "th-2", ADA, now, now);
    const ben = new BrainReader(f.env, BEN, f.workspaceId);
    expect((await ben.listEntities()).map((entity) => entity.name)).toEqual(["Ada Lovelace"]);
    const detail = await ben.detail("bent_hawk");
    expect(detail?.entity.name).toBe("Ada Lovelace");
    expect(detail?.aliases).toEqual([{ kind: "name", value: "ada lovelace" }]);
    expect(await ben.lookup("Codename Hawk")).toEqual({ found: false, matches: [] });
    expect((await ben.lookup("Ada Lovelace")).found).toBe(true);
    const card = await brainCompanyCardBlock(f.env, `team:${f.workspaceId}`);
    expect(card).toContain("Ada Lovelace");
    expect(card).not.toContain("Hawk");
    // Ada wrote the private note, so she sees the name it gave.
    const ada = new BrainReader(f.env, ADA, f.workspaceId);
    expect((await ada.detail("bent_hawk"))?.entity.name).toBe("Codename Hawk");
    expect((await ada.lookup("Codename Hawk")).found).toBe(true);
  });

  it("is off unless the flag is set", async () => {
    const f = await fixture();
    const response = await handleBrain(new Request("https://shiba.test/api/brain/entities"), {
      ...f.env,
      SHIBA_COMPANY_BRAIN: "0",
    } as Env);
    expect(response!.status).toBe(404);
  });

  it("stays off for a workspace until an owner turns it on, and only owners and admins switch it", async () => {
    const f = await fixture();
    await setCompanyBrainEnabled(f.env, f.workspaceId, false, ADA);
    const room = await syncedRoom(f);
    const now = Date.now();
    room.say("m1", "Falcon ships on Friday.", now - 5 * 60_000);
    // Off: routes answer 404 with what to do next, and no room or context is read.
    expect(await f.call("/api/brain/entities")).toEqual({
      status: 404,
      body: {
        error:
          "The company brain is off for this workspace. A workspace owner or admin can turn it on in workspace settings.",
        code: "brain_off_workspace",
      },
    });
    const fact = { subject: "Falcon", subjectKind: "project", predicate: "status", value: "Paused" };
    expect((await f.call("/api/brain/corrections", "POST", { action: "state_fact", fact })).status).toBe(404);
    expect(await tickBrainRooms(f.env, now)).toBe(0);
    expect(await brainThreadContextBlock(f.env, "slack:T1:C1:1700000000.000100")).toBe("");
    expect(await brainCompanyCardBlock(f.env, `team:${f.workspaceId}`)).toBe("");
    // A member reads the switch but cannot change it; a cross-site write is refused.
    expect(await f.call("/api/brain/settings", "GET", undefined, BEN)).toEqual({
      status: 200,
      body: { enabled: false, canEdit: false },
    });
    expect((await f.call("/api/brain/settings", "PUT", { enabled: true }, BEN)).status).toBe(403);
    const crossSite = await handleBrain(
      new Request("https://shiba.test/api/brain/settings", {
        method: "PUT",
        headers: { Origin: "https://evil.test", "Content-Type": "application/json", "X-Shiba-Workspace": f.workspaceId },
        body: JSON.stringify({ enabled: true }),
      }),
      f.env,
    );
    expect(crossSite!.status).toBe(403);
    expect((await f.call("/api/brain/settings", "PUT", { enabled: "yes" })).status).toBe(400);
    expect(await f.call("/api/brain/settings")).toEqual({ status: 200, body: { enabled: false, canEdit: true } });
    // The owner turns it on: routes and the room schedule work.
    expect(await f.call("/api/brain/settings", "PUT", { enabled: true })).toEqual({
      status: 200,
      body: { enabled: true, canEdit: true },
    });
    expect((await f.call("/api/brain/corrections", "POST", { action: "state_fact", fact })).status).toBe(200);
    expect(await tickBrainRooms(f.env, now)).toBe(1);
    // The personal workspace's own dashboard user may switch it too.
    const personal = await handleBrain(new Request("https://shiba.test/api/brain/settings"), f.env);
    expect(await personal!.json()).toEqual({ enabled: false, canEdit: true });
    // With the deployment flag off the settings route is gone too, so the dashboard hides the card.
    const flagOff = await handleBrain(new Request("https://shiba.test/api/brain/settings"), {
      ...f.env,
      SHIBA_COMPANY_BRAIN: "0",
    } as Env);
    expect(flagOff!.status).toBe(404);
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

  it("keeps a personal fact private even after a workspace fact by the same author was read", async () => {
    const f = await fixture();
    const fact = (value: string, scope: "personal" | "workspace") => ({
      action: "state_fact",
      fact: { subject: "Falcon", subjectKind: "project", predicate: "note", value, scope },
    });
    await f.call("/api/brain/corrections", "POST", fact("Shared note", "workspace"));
    await f.call("/api/brain/corrections", "POST", fact("Private note", "personal"));
    const list = await f.call("/api/brain/entities", "GET", undefined, BEN);
    const id = list.body.entities[0].id as string;
    const seen = await f.call(`/api/brain/entities/${id}`, "GET", undefined, BEN);
    expect(seen.body.claims.map((claim: { value: string }) => claim.value)).toEqual([
      "Shared note",
    ]);
  });

  it("applies only the first of two opposing merges and reconciles the merged values", async () => {
    const f = await fixture();
    const state = (subject: string, value: string) =>
      f.call("/api/brain/corrections", "POST", {
        action: "state_fact",
        fact: { subject, subjectKind: "project", predicate: "status", value },
      });
    await state("Falcon", "On track");
    await state("Project Falcon", "Blocked");
    const ids = Object.fromEntries(
      (
        (await f.call("/api/brain/entities")).body.entities as Array<{ id: string; name: string }>
      ).map((entity) => [entity.name, entity.id]),
    );
    const store = new BrainStore(f.env.AGENT_AUDIT);
    expect(await store.mergeEntities(f.workspaceId, ids.Falcon!, ids["Project Falcon"]!)).toBe(
      true,
    );
    // The opposing merge is stale now and moves nothing.
    expect(await store.mergeEntities(f.workspaceId, ids["Project Falcon"]!, ids.Falcon!)).toBe(
      false,
    );
    expect(
      (
        await f.call("/api/brain/corrections", "POST", {
          action: "merge",
          entityId: ids["Project Falcon"],
          intoEntityId: ids.Falcon,
        })
      ).status,
    ).toBe(400);
    await reconcileBrainGroup(store, f.workspaceId, ids["Project Falcon"]!, "status");
    const statuses = f.sqlite
      .prepare("SELECT value, status FROM brain_claims WHERE predicate='status' ORDER BY value")
      .all();
    // Both were stated by one person within seconds, so the newer one wins.
    expect(statuses).toEqual([
      { value: "Blocked", status: "current" },
      { value: "On track", status: "history" },
    ]);
  });

  it("leaves a failed extraction window unread so the next visit retries it", async () => {
    const f = await fixture();
    const room = await syncedRoom(f);
    const now = Date.now();
    room.say("m1", "Falcon is paused.", now - 5 * 60_000);
    vi.mocked(f.env.AI.run).mockRejectedValueOnce(new Error("AI unavailable"));
    expect(await tickBrainRooms(f.env, now)).toBe(0);
    expect(f.sqlite.prepare("SELECT COUNT(*) AS total FROM brain_room_reads").get()).toEqual({ total: 0 });
    expect(await tickBrainRooms(f.env, now)).toBe(1);
    expect(await tickBrainRooms(f.env, now)).toBe(0);
  });

  it("queues a room window once while its job waits, and again only after the job had its time", async () => {
    const f = await fixture();
    const room = await syncedRoom(f);
    const now = Date.now();
    const minute = 60_000;
    room.say("m1", "Falcon is paused.", now - 5 * minute);
    const jobs: Array<{ messageIds: string[] }> = [];
    let queueDown = true;
    f.env.INGEST_QUEUE = {
      send: async (job: { body: (typeof jobs)[number] }) => {
        if (queueDown) throw new Error("queue down");
        jobs.push(job.body);
      },
    } as unknown as Env["INGEST_QUEUE"];
    expect(await tickBrainRooms(f.env, now)).toBe(0);
    queueDown = false;
    // A job that was never sent holds nothing back.
    expect(await tickBrainRooms(f.env, now)).toBe(1);
    room.say("m2", "Globex renewed.", now + minute);
    for (const later of [5, 10, 55]) expect(await tickBrainRooms(f.env, now + later * minute)).toBe(0);
    // The job failed each time, so its messages are still unread.
    expect(await tickBrainRooms(f.env, now + 61 * minute)).toBe(1);
    expect(jobs.map((job) => job.messageIds)).toEqual([["m1"], ["m1", "m2"]]);
    // A job that ends well frees the room at once.
    await runBrainExtractionWrite(f.env, jobs[1] as never);
    room.say("m3", "Falcon is live.", now + 2 * minute);
    expect(await tickBrainRooms(f.env, now + 66 * minute)).toBe(1);
    expect(jobs.at(-1)?.messageIds).toEqual(["m3"]);
  });

  it("reads a room message that arrives late with an older time", async () => {
    const f = await fixture();
    const room = await syncedRoom(f);
    const now = Date.now();
    room.say("m1", "Falcon ships on Friday.", now - 5 * 60_000);
    expect(await tickBrainRooms(f.env, now)).toBe(1);
    // A Slack retry stores the message with its own, older time, after the newer one was read.
    room.say("m0", "Globex renewed for two years.", now - 30 * 60_000);
    expect(await tickBrainRooms(f.env, now)).toBe(1);
    expect(room.prompts().some((text) => text.includes("Globex renewed"))).toBe(true);
    expect(await tickBrainRooms(f.env, now)).toBe(0);
  });

  it("reads every message when more than one window shares one stored time", async () => {
    const f = await fixture();
    const room = await syncedRoom(f);
    const now = Date.now();
    const at = now - 5 * 60_000;
    for (let index = 0; index < 205; index += 1)
      room.say(`m${String(index).padStart(3, "0")}`, `note ${index} done`, at);
    expect(await tickBrainRooms(f.env, now)).toBe(1);
    expect(await tickBrainRooms(f.env, now)).toBe(1);
    expect(await tickBrainRooms(f.env, now)).toBe(0);
    const text = room.prompts().join("\n");
    for (let index = 0; index < 205; index += 1) expect(text).toContain(`note ${index} done`);
  });

  it("reads every part of one very long room line, past the fourth part", async () => {
    const f = await fixture();
    const room = await syncedRoom(f);
    const now = Date.now();
    room.say(
      "m1",
      `${"Falcon status words ".repeat(6000)}TAILMARK Falcon is paused.`,
      now - 5 * 60_000,
    );
    expect(await tickBrainRooms(f.env, now)).toBe(1);
    const prompts = room.prompts();
    expect(prompts.length).toBeGreaterThan(4);
    expect(prompts.some((text) => text.includes("TAILMARK Falcon is paused."))).toBe(true);
  });

  it("reads a room message longer than the budget in parts, to its last line", async () => {
    const f = await fixture();
    const room = await syncedRoom(f);
    const now = Date.now();
    room.say(
      "m1",
      `${"Falcon status line. ".repeat(1500)}\nFINAL: Falcon is paused.`,
      now - 5 * 60_000,
    );
    room.say("m2", "Globex wants weekly reports.", now - 4 * 60_000);
    expect(await tickBrainRooms(f.env, now)).toBe(1);
    const first = room.prompts();
    expect(first.length).toBeGreaterThan(1);
    expect(first.some((text) => text.includes("FINAL: Falcon is paused."))).toBe(true);
    // The short message after it gets its own window, so it is read too.
    expect(await tickBrainRooms(f.env, now)).toBe(1);
    expect(room.prompts().some((text) => text.includes("Globex wants weekly reports."))).toBe(true);
  });

  it("ends two acceptances at the same time in the state either order gives", async () => {
    const f = await fixture();
    const g = await twoPendingStatuses(f);
    const commit = g.store.commitGroup.bind(g.store);
    let raced = false;
    g.store.commitGroup = async (...args) => {
      if (!raced) {
        raced = true;
        // B is accepted after A read the group and before A writes.
        await acceptBrainClaim(f.env, g.store, f.workspaceId, g.b, BEN);
      }
      return commit(...args);
    };
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.a, ADA);
    // Two values from two people an hour apart disagree; neither may stay current alone.
    expect([g.status(g.a), g.status(g.b)]).toEqual(["conflict", "conflict"]);
  });

  it("changes nothing when the fact being accepted is dismissed at the same time", async () => {
    const f = await fixture();
    const g = await twoPendingStatuses(f);
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.a, ADA);
    f.sqlite.prepare("UPDATE brain_claims SET source_id=? WHERE id=?").run(ADA, g.b);
    expect(g.status(g.a)).toBe("current");
    const commit = g.store.commitGroup.bind(g.store);
    let raced = false;
    g.store.commitGroup = async (...args) => {
      if (!raced) {
        raced = true;
        await g.store.dismissClaim(f.workspaceId, g.b, BEN);
      }
      return commit(...args);
    };
    await expect(acceptBrainClaim(f.env, g.store, f.workspaceId, g.b, ADA)).rejects.toMatchObject({
      status: 409,
    });
    // The newer value never landed, so the older one is still current.
    expect([g.status(g.a), g.status(g.b)]).toEqual(["current", "rejected"]);
  });

  it("moves nothing when the same merge runs again after the first one", async () => {
    const f = await fixture();
    const store = new BrainStore(f.env.AGENT_AUDIT);
    const from = await store.createEntity(f.workspaceId, "project", "Falcon");
    const into = await store.createEntity(f.workspaceId, "project", "Project Falcon");
    expect(await store.mergeEntities(f.workspaceId, from, into)).toBe(true);
    // A row that reached the merged record after the first merge, e.g. from a request that
    // resolved it just before.
    f.sqlite
      .prepare(`INSERT INTO brain_claims (id,workspace_id,entity_id,subject,predicate,value,source_kind,source_id,source_version,source_scope,source_created_by,stated_at,status,fingerprint,text_hash,created_at)
        VALUES ('late',?,?,'Falcon','note','Late note','person',?,1,'workspace',?,1,'pending','fp-late','th-late',1)`)
      .run(f.workspaceId, from, ADA, ADA);
    const before = f.sqlite.prepare("SELECT updated_at FROM brain_entities WHERE id=?").get(into);
    expect(await store.mergeEntities(f.workspaceId, from, into)).toBe(false);
    expect(f.sqlite.prepare("SELECT entity_id FROM brain_claims WHERE id='late'").get()).toEqual({
      entity_id: from,
    });
    expect(f.sqlite.prepare("SELECT updated_at FROM brain_entities WHERE id=?").get(into)).toEqual(
      before,
    );
  });

  it("keeps both facts dismissed when two people dismiss the two sides of a conflict at once", async () => {
    const f = await fixture();
    const g = await twoPendingStatuses(f);
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.a, ADA);
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.b, BEN);
    expect([g.status(g.a), g.status(g.b)]).toEqual(["conflict", "conflict"]);
    await g.store.dismissClaim(f.workspaceId, g.a, ADA);
    const commit = g.store.commitGroup.bind(g.store);
    let raced = false;
    g.store.commitGroup = async (...args) => {
      if (!raced) {
        raced = true;
        // The other side is dismissed after this recompute read B as the one live value.
        await g.store.dismissClaim(f.workspaceId, g.b, BEN);
      }
      return commit(...args);
    };
    await reconcileBrainGroup(g.store, f.workspaceId, g.entity, "status");
    expect([g.status(g.a), g.status(g.b)]).toEqual(["rejected", "rejected"]);
  });

  it("settles an accepted fact on the record a merge moved it to while the accept was on its way", async () => {
    const f = await fixture();
    const g = await twoPendingStatuses(f);
    // A is the survivor record's current value; B, two days newer, waits on the old record.
    const into = await g.store.createEntity(f.workspaceId, "project", "Project Falcon");
    f.sqlite
      .prepare("UPDATE brain_claims SET entity_id=?, stated_at=stated_at - ? WHERE id=?")
      .run(into, 2 * 24 * 60 * 60 * 1000, g.a);
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.a, ADA);
    expect(g.status(g.a)).toBe("current");
    const token = g.store.groupToken.bind(g.store);
    let raced = false;
    g.store.groupToken = async (...args) => {
      if (!raced) {
        raced = true;
        // The merge lands after the accept read B's record and before it reads the group.
        expect(await g.store.mergeEntities(f.workspaceId, g.entity, into)).toBe(true);
      }
      return token(...args);
    };
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.b, BEN);
    expect([g.status(g.a), g.status(g.b)]).toEqual(["history", "current"]);
  });

  it("keeps a fact dismissed when a merge moves it while the dismissal is on its way", async () => {
    const f = await fixture();
    const g = await twoPendingStatuses(f);
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.a, ADA);
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.b, BEN);
    await g.store.dismissClaim(f.workspaceId, g.a, ADA);
    // The dismissal of B reads B on the old record before the merge moves it.
    const stale = await g.store.claim(f.workspaceId, g.b);
    const into = await g.store.createEntity(f.workspaceId, "project", "Project Falcon");
    expect(await g.store.mergeEntities(f.workspaceId, g.entity, into)).toBe(true);
    const read = g.store.claim.bind(g.store);
    const commit = g.store.commitGroup.bind(g.store);
    let raced = false;
    g.store.commitGroup = async (...args) => {
      if (!raced) {
        raced = true;
        // The new record's recompute read B as its one live value; now B is dismissed.
        g.store.claim = async () => {
          g.store.claim = read;
          return stale;
        };
        expect(await g.store.dismissClaim(f.workspaceId, g.b, BEN)).toEqual([g.entity, into]);
      }
      return commit(...args);
    };
    await reconcileBrainGroup(g.store, f.workspaceId, into, "status");
    expect(g.status(g.b)).toBe("rejected");
  });

  it("changes nothing when an edit reaches a fact that became history", async () => {
    const f = await fixture();
    const g = await twoPendingStatuses(f);
    f.sqlite.prepare("UPDATE brain_claims SET source_id=? WHERE id=?").run(ADA, g.b);
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.a, ADA);
    const commit = BrainStore.prototype.commitGroup;
    const spy = vi
      .spyOn(BrainStore.prototype, "commitGroup")
      .mockImplementationOnce(async function (this: BrainStore, ...args) {
        // A newer value from the same person is accepted while the edit is on its way.
        await acceptBrainClaim(f.env, g.store, f.workspaceId, g.b, ADA);
        return commit.apply(this, args);
      });
    const value = (id: string) =>
      (f.sqlite.prepare("SELECT value FROM brain_claims WHERE id=?").get(id) as { value: string })
        .value;
    const edited = await f.call("/api/brain/corrections", "POST", {
      action: "edit_claim",
      claimId: g.a,
      value: "On hold",
    });
    spy.mockRestore();
    expect(edited.status).toBe(409);
    expect([value(g.a), g.status(g.a)]).toEqual(["On track", "history"]);
    expect(g.status(g.b)).toBe("current");
  });

  it("links an edited relationship to a named record even when it had no link before", async () => {
    const f = await fixture();
    const state = (subject: string, kind: string, predicate: string, value: string) =>
      f.call("/api/brain/corrections", "POST", {
        action: "state_fact",
        fact: { subject, subjectKind: kind, predicate, value },
      });
    await state("Carol King", "person", "role", "Designer");
    await state("Ada Lovelace", "person", "reports_to", "Someone new");
    const claim = f.sqlite
      .prepare("SELECT id, object_entity_id FROM brain_claims WHERE predicate='reports_to'")
      .get() as { id: string; object_entity_id: string | null };
    expect(claim.object_entity_id).toBeNull();
    const edited = await f.call("/api/brain/corrections", "POST", {
      action: "edit_claim",
      claimId: claim.id,
      value: "Carol King",
    });
    expect(edited.status).toBe(200);
    const carol = f.sqlite
      .prepare("SELECT id FROM brain_entities WHERE name='Carol King'")
      .get() as { id: string };
    expect(
      f.sqlite.prepare("SELECT object_entity_id FROM brain_claims WHERE id=?").get(claim.id),
    ).toEqual({ object_entity_id: carol.id });
  });

  it("puts a fact found during a merge on the surviving record", async () => {
    const f = await fixture();
    const store = new BrainStore(f.env.AGENT_AUDIT);
    const from = await store.createEntity(f.workspaceId, "project", "Falcon");
    const into = await store.createEntity(f.workspaceId, "project", "Project Falcon");
    const owner = await store.createEntity(f.workspaceId, "person", "Ada");
    const ownerInto = await store.createEntity(f.workspaceId, "person", "Ada Lovelace");
    expect(await store.mergeEntities(f.workspaceId, from, into)).toBe(true);
    expect(await store.mergeEntities(f.workspaceId, owner, ownerInto)).toBe(true);
    // Extraction resolved both names before the merges and inserts afterwards.
    const id = await store.insertClaim({
      workspaceId: f.workspaceId,
      entityId: from,
      subject: "Falcon",
      predicate: "owns",
      value: "Owner (Ada)",
      objectEntityId: owner,
      sourceKind: "person",
      sourceId: ADA,
      sourceVersion: 1,
      sourceScope: "workspace",
      sourceCreatedBy: ADA,
      statedAt: 1,
      invalidAt: null,
      status: "pending",
      supersedes: null,
      fingerprint: "fp-late-owner",
      textHash: "th-late-owner",
      confirmedBy: null,
      confirmedAt: null,
    });
    expect(
      f.sqlite.prepare("SELECT entity_id, object_entity_id FROM brain_claims WHERE id=?").get(id),
    ).toEqual({ entity_id: into, object_entity_id: ownerInto });
  });

  it("makes the other value current when one side of a conflict is dismissed", async () => {
    const f = await fixture();
    const store = new BrainStore(f.env.AGENT_AUDIT);
    const entity = await store.createEntity(f.workspaceId, "project", "Falcon");
    const insert = (id: string, value: string, sourceId: string) =>
      f.sqlite
        .prepare(
          `INSERT INTO brain_claims (id,workspace_id,entity_id,subject,predicate,value,source_kind,source_id,source_version,source_scope,source_created_by,stated_at,status,fingerprint,text_hash,confirmed_by,confirmed_at,created_at)
           VALUES (?,?,?,'Falcon','status',?,'person',?,1,'workspace',?,?,'conflict',?,?,?,?,?)`,
        )
        .run(
          id,
          f.workspaceId,
          entity,
          value,
          sourceId,
          sourceId,
          1000,
          `fp-${id}`,
          `th-${id}`,
          ADA,
          1,
          1,
        );
    insert("c1", "On track", ADA);
    insert("c2", "Blocked", BEN);
    const dismissed = await f.call("/api/brain/corrections", "POST", {
      action: "dismiss_claim",
      claimId: "c2",
    });
    expect(dismissed.status).toBe(200);
    expect(f.sqlite.prepare("SELECT status FROM brain_claims WHERE id='c1'").get()).toEqual({
      status: "current",
    });
  });

  it("points an edited relationship at the record its new value names", async () => {
    const f = await fixture();
    const fact = (subject: string, value: string, object?: string) =>
      f.call("/api/brain/corrections", "POST", {
        action: "state_fact",
        fact: {
          subject,
          subjectKind: "person",
          predicate: object ? "reports_to" : "role",
          value,
          ...(object ? { object, objectKind: "person" } : {}),
        },
      });
    await fact("Carol King", "Designer");
    const saved = await fact("Ada Lovelace", "Bob Stone", "Bob Stone");
    const carol = f.sqlite
      .prepare("SELECT id FROM brain_entities WHERE name='Carol King'")
      .get() as {
      id: string;
    };
    await f.call("/api/brain/corrections", "POST", {
      action: "edit_claim",
      claimId: saved.body.claimId,
      value: "Carol King",
    });
    expect(
      f.sqlite
        .prepare("SELECT value, object_entity_id FROM brain_claims WHERE id=?")
        .get(saved.body.claimId),
    ).toEqual({ value: "Carol King", object_entity_id: carol.id });
  });
  it("refuses a dismissal that arrives after the fact was accepted, and keeps what the accept added", async () => {
    const f = await fixture();
    const g = await twoPendingStatuses(f);
    f.sqlite
      .prepare(
        "INSERT INTO brain_claim_aliases (workspace_id,claim_id,alias_kind,value,created_at) VALUES (?,?,'email','falcon@example.test',1)",
      )
      .run(f.workspaceId, g.a);
    const dismiss = BrainStore.prototype.dismissClaim;
    const spy = vi
      .spyOn(BrainStore.prototype, "dismissClaim")
      .mockImplementationOnce(async function (this: BrainStore, ...args) {
        // Ada accepts the fact after Ben's page read it as pending.
        await acceptBrainClaim(f.env, g.store, f.workspaceId, g.a, ADA);
        return dismiss.apply(this, args);
      });
    const dismissed = await f.call(
      "/api/brain/corrections",
      "POST",
      { action: "dismiss_claim", claimId: g.a },
      BEN,
    );
    spy.mockRestore();
    expect(dismissed.status).toBe(409);
    expect(g.status(g.a)).toBe("current");
    expect(f.sqlite.prepare("SELECT entity_id, claim_id FROM brain_aliases WHERE alias_kind='email'").all()).toEqual([
      { entity_id: g.entity, claim_id: g.a },
    ]);
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM brain_dismissals").get()).toEqual({ n: 0 });
  });

  it("removes the aliases a dismissed side of a disagreement brought", async () => {
    const f = await fixture();
    const g = await twoPendingStatuses(f);
    f.sqlite
      .prepare(
        "INSERT INTO brain_claim_aliases (workspace_id,claim_id,alias_kind,value,created_at) VALUES (?,?,'email','falcon@example.test',1)",
      )
      .run(f.workspaceId, g.b);
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.a, ADA);
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.b, BEN);
    expect(g.status(g.b)).toBe("conflict");
    const dismissed = await f.call("/api/brain/corrections", "POST", { action: "dismiss_claim", claimId: g.b });
    expect(dismissed.status).toBe(200);
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM brain_aliases WHERE alias_kind='email'").get()).toEqual({ n: 0 });
  });

  it("never lets two people's edits of one fact overwrite each other", async () => {
    const f = await fixture();
    const g = await twoPendingStatuses(f);
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.a, ADA);
    const value = () =>
      (f.sqlite.prepare("SELECT value FROM brain_claims WHERE id=?").get(g.a) as { value: string }).value;
    const edit = (to: string, user: string, expectedValue?: string) =>
      f.call(
        "/api/brain/corrections",
        "POST",
        { action: "edit_claim", claimId: g.a, value: to, ...(expectedValue ? { expectedValue } : {}) },
        user,
      );
    // Ben edits while Ada's edit, read from the same value, is on its way.
    const commit = BrainStore.prototype.commitGroup;
    const spy = vi
      .spyOn(BrainStore.prototype, "commitGroup")
      .mockImplementationOnce(async function (this: BrainStore, ...args) {
        expect((await edit("Paused", BEN)).status).toBe(200);
        return commit.apply(this, args);
      });
    const ada = await edit("On hold", ADA);
    spy.mockRestore();
    expect(ada.status).toBe(409);
    expect(value()).toBe("Paused");
    // A page that still shows the old value cannot overwrite the newer one either.
    expect((await edit("On hold", ADA, "On track")).status).toBe(409);
    expect(value()).toBe("Paused");
    // The log keeps the value each correction replaced.
    const logged = f.sqlite
      .prepare("SELECT payload_json FROM brain_corrections WHERE action='edit_claim'")
      .all() as Array<{ payload_json: string }>;
    expect(logged.map((row) => JSON.parse(row.payload_json).previousValue)).toEqual(["On track"]);
  });

  it("finds a record by an email only for people who can read the fact that gave it", async () => {
    const f = await fixture();
    const now = Date.now();
    const store = new BrainStore(f.env.AGENT_AUDIT);
    const entity = await store.createEntity(f.workspaceId, "person", "Bob Stone");
    const claim = f.sqlite.prepare(
      `INSERT INTO brain_claims (id,workspace_id,entity_id,subject,predicate,value,source_kind,source_id,source_version,source_scope,source_created_by,stated_at,status,fingerprint,text_hash,confirmed_by,confirmed_at,created_at)
       VALUES (?,?,?,'Bob Stone',?,?,'person',?,1,?,?,?,'current',?,?,?,?,?)`,
    );
    claim.run("c_private", f.workspaceId, entity, "note", "Home email noted", ADA, "personal", ADA, now, "fp-a", "th-a", ADA, now, now);
    claim.run("c_shared", f.workspaceId, entity, "role", "Designer", ADA, "workspace", ADA, now, "fp-b", "th-b", ADA, now, now);
    f.sqlite
      .prepare(
        "INSERT INTO brain_aliases (workspace_id,alias_kind,value,entity_id,created_at,claim_id) VALUES (?,'email','bob.home@example.test',?,?,'c_private')",
      )
      .run(f.workspaceId, entity, now);
    const lookup = (user: string) => new BrainReader(f.env, user, f.workspaceId).lookup("bob.home@example.test");
    expect(await lookup(BEN)).toEqual({ found: false, matches: [] });
    expect((await lookup(ADA)).found).toBe(true);
  });

  it("puts two files that give one email before anyone reviews them on one record", async () => {
    const f = await fixture();
    const store = new BrainStore(f.env.AGENT_AUDIT);
    const first = await resolveEntity(f.env, store, f.workspaceId, "Priya Shah", "person", ["priya@example.test"]);
    await store.insertClaim({
      workspaceId: f.workspaceId,
      entityId: first.entityId,
      subject: "Priya Shah",
      predicate: "role",
      value: "Designer",
      objectEntityId: null,
      sourceKind: "file",
      sourceId: "file_a",
      sourceVersion: 1,
      sourceScope: "workspace",
      sourceCreatedBy: ADA,
      statedAt: 1,
      invalidAt: null,
      status: "pending",
      supersedes: null,
      fingerprint: "fp-priya",
      textHash: "th-priya",
      confirmedBy: null,
      confirmedAt: null,
      pendingAliases: first.aliases,
    });
    const second = await resolveEntity(f.env, store, f.workspaceId, "P. Shah", "person", ["priya@example.test"]);
    expect(second.entityId).toBe(first.entityId);
    // Matching binds nothing: the email joins the index only when a person accepts a fact.
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM brain_aliases WHERE alias_kind='email'").get()).toEqual({ n: 0 });
  });

  it("names the records of an ambiguous name only by names the person can see", async () => {
    const f = await fixture();
    const now = Date.now();
    const store = new BrainStore(f.env.AGENT_AUDIT);
    // One record's stored name came from Ada's personal note.
    const hidden = await store.createEntity(f.workspaceId, "person", "Ada Nightingale");
    const open = await store.createEntity(f.workspaceId, "person", "Ada Two");
    const claim = f.sqlite.prepare(
      `INSERT INTO brain_claims (id,workspace_id,entity_id,subject,predicate,value,source_kind,source_id,source_version,source_scope,source_created_by,stated_at,status,fingerprint,text_hash,confirmed_by,confirmed_at,created_at)
       VALUES (?,?,?,?,'note',?,'person',?,1,?,?,?,'current',?,?,?,?,?)`,
    );
    claim.run("c_1", f.workspaceId, hidden, "Ada Nightingale", "Secret", ADA, "personal", ADA, now, "fp-1", "th-1", ADA, now, now);
    claim.run("c_2", f.workspaceId, hidden, "Ada One", "Kickoff", ADA, "workspace", ADA, now, "fp-2", "th-2", ADA, now, now);
    claim.run("c_3", f.workspaceId, open, "Ada Two", "Planning", ADA, "workspace", ADA, now, "fp-3", "th-3", ADA, now, now);
    const stated = await f.call(
      "/api/brain/corrections",
      "POST",
      { action: "state_fact", fact: { subject: "Ada", subjectKind: "person", predicate: "role", value: "Lead" } },
      BEN,
    );
    expect(stated.status).toBe(409);
    expect(JSON.stringify(stated.body)).not.toContain("Nightingale");
    expect(stated.body.candidates.map((candidate: { name: string }) => candidate.name).sort()).toEqual([
      "Ada One",
      "Ada Two",
    ]);
  });

  it("gives a reader the value their own sources give when the newer fact became private", async () => {
    const f = await fixture();
    const g = await twoPendingStatuses(f);
    f.sqlite.prepare("UPDATE brain_claims SET stated_at=stated_at - ? WHERE id=?").run(30 * 24 * 60 * 60 * 1000, g.a);
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.a, ADA);
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.b, BEN);
    expect([g.status(g.a), g.status(g.b)]).toEqual(["history", "current"]);
    // Ben makes his statement private after it was accepted; Ada can no longer read it.
    f.sqlite.prepare("UPDATE brain_claims SET source_scope='personal' WHERE id=?").run(g.b);
    const detail = await new BrainReader(f.env, ADA, f.workspaceId).detail(g.entity);
    expect(detail?.claims.map((claim) => [claim.value, claim.status])).toEqual([["On track", "current"]]);
  });

  it("asks readers to re-check old facts, only ones they can see, and Still true clears it", async () => {
    const f = await fixture();
    const store = new BrainStore(f.env.AGENT_AUDIT);
    const falcon = await store.createEntity(f.workspaceId, "project", "Falcon");
    const hawk = await store.createEntity(f.workspaceId, "project", "Hawk");
    const DAY_MS = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const fact = f.sqlite.prepare(
      `INSERT INTO brain_claims (id,workspace_id,entity_id,subject,predicate,value,source_kind,source_id,source_version,source_scope,source_created_by,stated_at,status,fingerprint,text_hash,confirmed_by,confirmed_at,created_at)
       VALUES (?,?,?,?,?,?,'person',?,1,?,?,?,?,?,?,?,?,?)`,
    );
    const add = (id: string, entity: string, subject: string, predicate: string, author: string, scope: string, status: string, checked: number) =>
      fact.run(id, f.workspaceId, entity, subject, predicate, `${id} value`, author, scope, author, checked, status, `fp-${id}`, `th-${id}`, author, checked, checked);
    add("c_shared", falcon, "Falcon", "status", BEN, "workspace", "current", now - 100 * DAY_MS);
    add("c_note", falcon, "Falcon", "note", BEN, "workspace", "current", now - 400 * DAY_MS);
    add("c_old", falcon, "Falcon", "deadline", BEN, "workspace", "history", now - 200 * DAY_MS);
    add("c_private", hawk, "Hawk", "deadline", ADA, "personal", "current", now - 120 * DAY_MS);
    const dueIds = async (user: string) =>
      (await f.call("/api/brain/open-items", "GET", undefined, user)).body.dueForCheck.map(
        (claim: { id: string }) => claim.id,
      );
    // Ben cannot read Ada's personal fact, so it is not on his list. Oldest check first for Ada.
    expect(await dueIds(BEN)).toEqual(["c_shared"]);
    expect(await dueIds(ADA)).toEqual(["c_private", "c_shared"]);
    // The tool output flags the old status, never the note, and tells the agent to say so.
    const looked = (await runBrainTool(f.env, BEN, f.workspaceId, "brain_lookup", { name: "Falcon" })) as {
      entity: { claims: Array<{ id: string; dueForCheck: boolean; checkedAt: number }> };
      page: string;
    };
    expect(Object.fromEntries(looked.entity.claims.map((claim) => [claim.id, claim.dueForCheck]))).toEqual({
      c_shared: true,
      c_note: false,
    });
    expect(looked.page).toContain("due for a check, last checked");
    expect(BRAIN_LOOKUP_DESCRIPTION).toContain("may be out of date");
    const verify = (claimId: string, user: string) =>
      f.call("/api/brain/corrections", "POST", { action: "verify_claim", claimId }, user);
    expect((await verify("c_private", BEN)).status).toBe(404);
    expect((await verify("c_old", BEN)).status).toBe(409);
    expect((await verify("c_shared", BEN)).status).toBe(200);
    expect(
      f.sqlite.prepare("SELECT status, value, verified_at >= ? AS fresh FROM brain_claims WHERE id='c_shared'").get(now),
    ).toEqual({ status: "current", value: "c_shared value", fresh: 1 });
    expect(await dueIds(BEN)).toEqual([]);
    const after = (await f.call(`/api/brain/entities/${falcon}`, "GET", undefined, BEN)).body.claims.find(
      (claim: { id: string }) => claim.id === "c_shared",
    );
    expect(after).toMatchObject({ dueForCheck: false, checkedAt: expect.any(Number) });
    expect(after.checkedAt).toBeGreaterThanOrEqual(now);
    expect(
      f.sqlite.prepare("SELECT COUNT(*) AS n FROM brain_corrections WHERE action='verify_claim'").get(),
    ).toEqual({ n: 1 });
  });

  /** Inserts stated facts straight into the table: `author` can read them, others only with workspace scope. */
  function statedFacts(f: Fixture) {
    const insert = f.sqlite.prepare(
      `INSERT INTO brain_claims (id,workspace_id,entity_id,subject,predicate,value,source_kind,source_id,source_version,source_scope,source_created_by,stated_at,status,fingerprint,text_hash,confirmed_by,confirmed_at,created_at)
       VALUES (?,?,?,?,?,?,'person',?,1,?,?,?,?,?,?,?,?,?)`,
    );
    return (
      id: string,
      fact: { entity: string | null; subject: string; author: string; scope: string; status: string; at: number },
    ) => {
      const confirmed = ["current", "history", "conflict"].includes(fact.status);
      insert.run(
        id, f.workspaceId, fact.entity, fact.subject, "status", `${id} value`, fact.author, fact.scope, fact.author,
        fact.at, fact.status, `fp-${id}`, `th-${id}`, confirmed ? fact.author : null, confirmed ? fact.at : null, fact.at,
      );
    };
  }

  it("asks about an older owner, and the answer ends that fact or keeps both", async () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const f = await fixture();
    const store = new BrainStore(f.env.AGENT_AUDIT);
    const billing = await store.createEntity(f.workspaceId, "project", "Billing");
    const insert = f.sqlite.prepare(
      `INSERT INTO brain_claims (id,workspace_id,entity_id,subject,predicate,value,object_entity_id,source_kind,source_id,source_version,source_scope,source_created_by,stated_at,status,fingerprint,text_hash,confirmed_by,confirmed_at,verified_at,created_at)
       VALUES (?,?,?,?,'owns','Billing',?,'person',?,1,?,?,?,'current',?,?,?,?,?,?)`,
    );
    const now = Date.now();
    const own = async (id: string, person: string, at: number, accepted: number, scope = "workspace", author = ADA) => {
      const entity = await store.createEntity(f.workspaceId, "person", person);
      insert.run(id, f.workspaceId, entity, person, billing, author, scope, author, at, `fp-${id}`, `th-${id}`, author, accepted, accepted, at);
    };
    // The older fact was accepted last. That is not an answer to the question.
    await own("c_mei", "Mei Chen", now - 10 * DAY_MS, now - 1000);
    await own("c_omar", "Omar Haddad", now - DAY_MS, now - 2000);
    // A newer owner that only Ada can read must not end a fact the workspace reads.
    await own("c_secret", "Sana Iqbal", now, now - 3000, "personal");
    const asked = async (user: string) =>
      (await f.call("/api/brain/open-items", "GET", undefined, user)).body.handovers.map(
        (item: { objectName: string; older: { id: string }; newer: { id: string; entityName: string } }) =>
          [item.objectName, item.older.id, item.newer.id, item.newer.entityName],
      );
    const question = ["Billing", "c_mei", "c_omar", "Omar Haddad"];
    expect(await asked(BEN)).toEqual([question]);
    expect(await asked(ADA)).toEqual([question]);
    const answer = (body: unknown, user = ADA) => f.call("/api/brain/corrections", "POST", body, user);
    const end = (claimId: string, newerClaimId: string) => ({ action: "end_ownership", claimId, newerClaimId });
    expect((await answer(end("c_mei", "c_secret"))).status).toBe(409);
    expect((await answer(end("c_mei", "c_secret"), BEN)).status).toBe(404);
    expect((await answer(end("c_omar", "c_mei"))).status).toBe(409);

    expect((await answer({ action: "verify_claim", claimId: "c_mei" }, BEN)).status).toBe(200);
    expect(await asked(BEN)).toEqual([]);

    expect((await answer(end("c_mei", "c_omar"), BEN)).status).toBe(200);
    expect(f.sqlite.prepare("SELECT status, invalid_at FROM brain_claims WHERE id='c_mei'").get()).toEqual({
      status: "history",
      invalid_at: now - DAY_MS,
    });
    expect((await answer(end("c_mei", "c_omar"), BEN)).status).toBe(409);
    expect(
      f.sqlite.prepare("SELECT COUNT(*) AS n FROM brain_corrections WHERE action='end_ownership'").get(),
    ).toEqual({ n: 1 });
  });

  /** Saves and accepts "person owns thing" facts through the store. Each name is one record. */
  function ownerships(f: Fixture) {
    const store = new BrainStore(f.env.AGENT_AUDIT);
    const records = new Map<string, string>();
    const record = async (kind: "person" | "project", name: string) => {
      const id = records.get(name) ?? (await store.createEntity(f.workspaceId, kind, name));
      records.set(name, id);
      return id;
    };
    const own = async (person: string, thing: string, statedAt: number, scope: "personal" | "workspace" = "workspace") => {
      const id = await store.insertClaim({
        workspaceId: f.workspaceId, entityId: await record("person", person), subject: person, predicate: "owns",
        value: thing, objectEntityId: await record("project", thing), sourceKind: "person", sourceId: ADA,
        sourceVersion: 1, sourceScope: scope, sourceCreatedBy: ADA, statedAt, invalidAt: null, status: "pending",
        supersedes: null, fingerprint: `fp-${person}-${thing}-${statedAt}`, textHash: `th-${person}-${thing}`,
        confirmedBy: null, confirmedAt: null,
      });
      await acceptBrainClaim(f.env, store, f.workspaceId, id, ADA);
      return id;
    };
    return { store, records, own };
  }

  it("keeps only the displayed pair and retires duplicate older evidence together", async () => {
    const f = await fixture();
    const { own, store } = ownerships(f);
    const first = await own("Mei Chen", "Billing", 10);
    const duplicate = await own("Mei Chen", "Billing", 15);
    const omar = await own("Omar Haddad", "Billing", 20);
    const answer = (action: string, claimId: string, newerClaimId: string) =>
      f.call("/api/brain/corrections", "POST", { action, claimId, newerClaimId });
    expect((await f.call("/api/brain/open-items")).body.handovers.map((item: any) => item.older.id)).toEqual([duplicate]);
    expect((await answer("keep_ownership", duplicate, omar)).status).toBe(200);
    expect((await f.call("/api/brain/open-items")).body.handovers).toEqual([]);
    const sana = await own("Sana Iqbal", "Billing", 30);
    expect((await answer("keep_ownership", duplicate, omar)).status).toBe(409);
    expect((await f.call("/api/brain/open-items")).body.handovers.map((item: any) => item.newer.id)).toContain(sana);
    expect((await answer("end_ownership", duplicate, sana)).status).toBe(200);
    for (const id of [first, duplicate]) expect((await store.claim(f.workspaceId, id))?.status).toBe("history");
  });

  it.each(["keep_ownership", "end_ownership"])("takes %s for each pair that the page shows", async (action) => {
    const f = await fixture();
    const { own } = ownerships(f);
    const [mei, omar, kim] = [await own("Mei", "Billing", 10), await own("Omar", "Billing", 20), await own("Kim", "Billing", 15)];
    // Mei was checked after Omar was accepted, and before Kim was. So the page asks about Mei and Kim.
    const set = f.sqlite.prepare("UPDATE brain_claims SET confirmed_at=?, verified_at=? WHERE id=?");
    set.run(100, 300, mei);
    set.run(200, 200, omar);
    set.run(400, 400, kim);
    const asked = async () =>
      (await f.call("/api/brain/open-items")).body.handovers.map((item: any) => [item.older.id, item.newer.id]);
    expect(await asked()).toContainEqual([mei, kim]);
    const body = { action, claimId: mei, newerClaimId: kim };
    expect((await f.call("/api/brain/corrections", "POST", body)).status).toBe(200);
    expect(await asked()).not.toContainEqual([mei, kim]);
  });

  it("never ends an ownership with a fact of the same owner, or for a fact the person cannot see", async () => {
    const f = await fixture();
    const { store, records, own } = ownerships(f);
    const first = await own("Mei Chen", "Billing", 10);
    const again = await own("Mei Chen", "Billing", 20);
    const end = (claimId: string, newerClaimId: string, user = ADA) =>
      f.call("/api/brain/corrections", "POST", { action: "end_ownership", claimId, newerClaimId }, user);
    expect((await f.call("/api/brain/open-items")).body.handovers).toEqual([]);
    expect((await end(first, again)).status).toBe(409);
    // Ada's private fact answers Ben the same as a fact that does not exist.
    const secret = await own("Sana Iqbal", "Billing", 40, "personal");
    expect(await end(first, secret, BEN)).toEqual(await end(first, "bclm_unknown", BEN));

    // A merge after the check makes both facts name one owner, so the write changes nothing.
    const omar = await own("Omar Haddad", "Billing", 30);
    const [older, newer] = [(await store.claim(f.workspaceId, first))!, (await store.claim(f.workspaceId, omar))!];
    await store.mergeEntities(f.workspaceId, records.get("Omar Haddad")!, records.get("Mei Chen")!);
    const correction = { action: "end_ownership" as const, claimId: first, newerClaimId: omar };
    expect(await store.answerOwnership(f.workspaceId, ADA, older, newer, correction, [first], "pair")).toBe(false);
    expect((await store.claim(f.workspaceId, first))?.status).toBe("current");
  });

  it("asks about a readable owner behind a page of owners the reader cannot see", async () => {
    const f = await fixture();
    const { own } = ownerships(f);
    const billing = [await own("Omar Haddad", "Billing", 20), await own("Mei Chen", "Billing", 10)];
    // 99 private facts come first, so the two facts about Billing are on two pages.
    await own("Third owner", "Secret 0", 98, "personal");
    for (let index = 0; index < 49; index += 1)
      for (const [person, at] of [["New owner", 100], ["Old owner", 99]] as const)
        await own(person, `Secret ${index}`, at, "personal");
    const watched = watchedD1(f.env);
    const { handovers } = await new BrainReader(watched.env, BEN, f.workspaceId).openItems();
    expect(handovers.map((item) => [item.newer.id, item.older.id])).toEqual([billing]);
    expect(watched.seen.calls).toBeLessThan(50);
  });

  it("finds a readable fact behind more than a page of better matches the reader cannot see", async () => {
    const f = await fixture();
    const store = new BrainStore(f.env.AGENT_AUDIT);
    for (let index = 0; index < 120; index += 1)
      await stateBrainFact(f.env, store, f.workspaceId, ADA, {
        subject: "Falcon", subjectKind: "project", predicate: "note", value: `falcon ${index}`, scope: "personal",
      });
    await stateBrainFact(f.env, store, f.workspaceId, ADA, {
      subject: "Falcon", subjectKind: "project", predicate: "note", scope: "workspace",
      value: "The office move is planned for the second week of June, and the whole team helps with the boxes",
    });
    const found = await new BrainReader(f.env, BEN, f.workspaceId).search("falcon", undefined, 5);
    expect(found.map((hit) => hit.claim.value)).toEqual([expect.stringContaining("office move")]);
  });

  it("shows a reader their open items behind more than a page of facts they cannot see", async () => {
    const f = await fixture();
    const add = statedFacts(f);
    const store = new BrainStore(f.env.AGENT_AUDIT);
    const shared = await store.createEntity(f.workspaceId, "project", "Falcon");
    const hidden = await store.createEntity(f.workspaceId, "project", "Hawk");
    const old = Date.now() - 200 * 24 * 60 * 60 * 1000;
    add("c_due", { entity: shared, subject: "Falcon", author: BEN, scope: "workspace", status: "current", at: old });
    add("c_open", { entity: shared, subject: "Falcon", author: BEN, scope: "workspace", status: "pending", at: old });
    for (let index = 0; index < 520; index += 1) {
      add(`h_due${index}`, { entity: hidden, subject: "Hawk", author: ADA, scope: "personal", status: "current", at: old - 1000 - index });
      add(`h_open${index}`, { entity: hidden, subject: "Hawk", author: ADA, scope: "personal", status: "pending", at: old + 1000 + index });
    }
    const { body } = await f.call("/api/brain/open-items", "GET", undefined, BEN);
    expect(body.pending.map((claim: { id: string }) => claim.id)).toEqual(["c_open"]);
    expect(body.dueForCheck.map((claim: { id: string }) => claim.id)).toEqual(["c_due"]);
  });

  it("shows a live fact behind more than a page of newer old values", async () => {
    const f = await fixture();
    const add = statedFacts(f);
    const falcon = await new BrainStore(f.env.AGENT_AUDIT).createEntity(f.workspaceId, "project", "Falcon");
    const hawk = await new BrainStore(f.env.AGENT_AUDIT).createEntity(f.workspaceId, "project", "Hawk");
    const at = Date.now() - 1_000_000;
    add("c_live", { entity: falcon, subject: "Falcon", author: BEN, scope: "workspace", status: "current", at });
    // Old values of another record's status that point at this one, so they share no group with the live fact.
    for (let index = 0; index < 520; index += 1)
      add(`c_old${index}`, { entity: hawk, subject: "Hawk", author: BEN, scope: "workspace", status: "history", at: at + 1000 + index });
    f.sqlite.prepare("UPDATE brain_claims SET object_entity_id=?, predicate='note' WHERE entity_id=?").run(falcon, hawk);
    const detail = await new BrainReader(f.env, ADA, f.workspaceId).detail(falcon);
    expect(detail?.claims.map((claim) => claim.id)).toEqual(["c_live"]);
  });

  it("keeps a name from a private fact private after its reader links it to a shared record", async () => {
    const f = await fixture();
    const add = statedFacts(f);
    const priya = await new BrainStore(f.env.AGENT_AUDIT).createEntity(f.workspaceId, "person", "Priya");
    const at = Date.now() - 1000;
    add("c_shared", { entity: priya, subject: "Priya", author: BEN, scope: "workspace", status: "current", at });
    add("c_name", { entity: null, subject: "Priya Raman", author: ADA, scope: "personal", status: "unresolved", at });
    add("c_mail", { entity: null, subject: "priya@private.test", author: ADA, scope: "personal", status: "unresolved", at });
    for (const claimId of ["c_name", "c_mail"])
      expect((await f.call("/api/brain/corrections", "POST", { action: "resolve_claim", claimId, entityId: priya })).status).toBe(200);
    const found = async (user: string, name: string) =>
      (await new BrainReader(f.env, user, f.workspaceId).resolveName(name)).map((row) => row.id);
    for (const name of ["Priya Raman", "priya@private.test"]) {
      expect(await found(ADA, name)).toEqual([priya]);
      expect(await found(BEN, name)).toEqual([]);
    }
    const seen = await new BrainReader(f.env, BEN, f.workspaceId).detail(priya);
    expect(seen?.aliases.map((alias) => alias.value)).toEqual(["priya"]);
  });

  it("refuses Still true when an edit made the fact history between the read and the write", async () => {
    const f = await fixture();
    const g = await twoPendingStatuses(f);
    await acceptBrainClaim(f.env, g.store, f.workspaceId, g.a, ADA);
    // Accepting sets the last check to the confirm time.
    expect(
      f.sqlite.prepare("SELECT verified_at = confirmed_at AS same FROM brain_claims WHERE id=?").get(g.a),
    ).toEqual({ same: 1 });
    f.sqlite.prepare("UPDATE brain_claims SET status='history' WHERE id=?").run(g.a);
    expect(await g.store.verifyClaim(f.workspaceId, g.a)).toBe(false);
  });

  it("answers 503, not off, when the brain setting cannot be read", async () => {
    const f = await fixture();
    const prepare = f.env.AGENT_AUDIT.prepare.bind(f.env.AGENT_AUDIT);
    const spy = vi.spyOn(f.env.AGENT_AUDIT, "prepare").mockImplementation((sql: string) => {
      if (sql.includes("FROM brain_workspace_settings")) throw new Error("database is down");
      return prepare(sql);
    });
    const read = await f.call("/api/brain/settings");
    spy.mockRestore();
    expect(read.status).toBe(503);
  });
  it("finds a record's readable name past many facts the reader cannot see, and never by a pending one", async () => {
    const f = await fixture();
    const now = Date.now();
    f.sqlite
      .prepare(
        `INSERT INTO brain_entities (id,workspace_id,kind,name,name_key,status,created_at,updated_at) VALUES ('bent_hawk',?,'person','Codename Hawk','codename hawk','active',?,?)`,
      )
      .run(f.workspaceId, now, now);
    const claim = f.sqlite.prepare(
      `INSERT INTO brain_claims (id,workspace_id,entity_id,subject,predicate,value,source_kind,source_id,source_version,source_scope,source_created_by,stated_at,status,fingerprint,text_hash,confirmed_by,confirmed_at,created_at)
       VALUES (?,?,'bent_hawk',?,'note',?,'person',?,1,?,?,?,?,?,?,?,?,?)`,
    );
    // 250 private facts, each from its own source, older than the one shared fact.
    Array.from({ length: 250 }, (_, index) =>
      claim.run(`c_p${index}`, f.workspaceId, "Codename Hawk", `Secret ${index}`, `${ADA}#${index}`, "personal", ADA, now - 100_000 + index, "history", `fp-p${index}`, `th-p${index}`, ADA, now, now),
    );
    claim.run("c_shared", f.workspaceId, "Ada Lovelace", "Engineer", BEN, "workspace", BEN, now - 1000, "current", "fp-s", "th-s", BEN, now, now);
    // A newer readable fact still waiting for review does not rename the record.
    claim.run("c_pending", f.workspaceId, "Ada L. (draft)", "Maybe a lead", BEN, "workspace", BEN, now, "pending", "fp-d", "th-d", null, null, now);
    const ben = new BrainReader(f.env, BEN, f.workspaceId);
    expect((await ben.detail("bent_hawk"))?.entity.name).toBe("Ada Lovelace");
    // No name alias holds "Ada Lovelace"; the readable fact's subject is enough to find it.
    expect((await ben.lookup("Ada Lovelace")).found).toBe(true);
    expect(await ben.lookup("Codename Hawk")).toEqual({ found: false, matches: [] });
  });

  it("finds the readable records of a name past more than 10 records the reader cannot see", async () => {
    const f = await fixture();
    const now = Date.now();
    const entity = f.sqlite.prepare(
      `INSERT INTO brain_entities (id,workspace_id,kind,name,name_key,status,created_at,updated_at) VALUES (?,?,'person',?,?,'active',?,?)`,
    );
    const claim = f.sqlite.prepare(
      `INSERT INTO brain_claims (id,workspace_id,entity_id,subject,predicate,value,source_kind,source_id,source_version,source_scope,source_created_by,stated_at,status,fingerprint,text_hash,confirmed_by,confirmed_at,created_at)
       VALUES (?,?,?,'Ada Lovelace','note','Fact','person',?,1,?,?,?,'current',?,?,?,?,?)`,
    );
    // 11 records named only by Ada's private facts sort before the two that Ben can read.
    const hidden = Array.from({ length: 11 }, (_, index) => `bent_a${String(index).padStart(2, "0")}`);
    for (const id of [...hidden, "bent_z1", "bent_z2"]) {
      const shared = id.startsWith("bent_z");
      entity.run(id, f.workspaceId, `Codename ${id}`, `codename ${id}`, now, now);
      claim.run(`c_${id}`, f.workspaceId, id, shared ? BEN : `${ADA}#${id}`, shared ? "workspace" : "personal", shared ? BEN : ADA, now, `fp-${id}`, `th-${id}`, ADA, now, now);
    }
    const ben = await new BrainReader(f.env, BEN, f.workspaceId).lookup("Ada Lovelace");
    expect(ben.found).toBe(false);
    expect(ben.found ? [] : ben.matches.map((match) => match.entityId)).toEqual(["bent_z1", "bent_z2"]);
    // The limit of 10 counts only records the reader can see.
    const ada = await new BrainReader(f.env, ADA, f.workspaceId).lookup("Ada Lovelace");
    expect(ada.found ? 1 : ada.matches.length).toBe(10);
  });

  it("finds a record's readable name and facts past more than 2000 private sources", async () => {
    const f = await fixture();
    const now = Date.now();
    f.sqlite
      .prepare(
        `INSERT INTO brain_entities (id,workspace_id,kind,name,name_key,status,created_at,updated_at) VALUES ('bent_kite',?,'person','Codename Kite','codename kite','active',?,?)`,
      )
      .run(f.workspaceId, now, now);
    const claim = f.sqlite.prepare(
      `INSERT INTO brain_claims (id,workspace_id,entity_id,subject,predicate,value,source_kind,source_id,source_version,source_scope,source_created_by,stated_at,status,fingerprint,text_hash,confirmed_by,confirmed_at,created_at)
       VALUES (?,?,'bent_kite',?,'note',?,'person',?,1,?,?,?,'current',?,?,?,?,?)`,
    );
    claim.run("c_shared", f.workspaceId, "Ada Lovelace", "Engineer", BEN, "workspace", BEN, now - 100_000, "fp-s", "th-s", BEN, now, now);
    // 2100 private facts, each from its own source, all newer than the one shared fact.
    for (let index = 0; index < 2100; index += 1) {
      claim.run(`c_p${index}`, f.workspaceId, "Codename Kite", `Secret ${index}`, `${ADA}#${index}`, "personal", ADA, now - 50_000 + index, `fp-p${index}`, `th-p${index}`, ADA, now, now);
    }
    const ben = new BrainReader(f.env, BEN, f.workspaceId);
    const detail = await ben.detail("bent_kite");
    expect(detail?.entity.name).toBe("Ada Lovelace");
    expect(detail?.claims.map((fact) => fact.value)).toEqual(["Engineer"]);
    expect((await ben.lookup("Ada Lovelace")).found).toBe(true);
    expect(await ben.lookup("Codename Kite")).toEqual({ found: false, matches: [] });
  });

  it("lets everyone who can see a record use a name a person gave it", async () => {
    const f = await fixture();
    const saved = await f.call("/api/brain/corrections", "POST", {
      action: "state_fact",
      fact: { subject: "Falcon", subjectKind: "project", predicate: "status", value: "On track" },
    });
    expect(saved.status).toBe(200);
    const entity = (f.sqlite.prepare("SELECT entity_id FROM brain_claims WHERE id=?").get(saved.body.claimId) as {
      entity_id: string;
    }).entity_id;
    const added = await f.call(
      "/api/brain/corrections",
      "POST",
      { action: "add_alias", entityId: entity, alias: "Project Hawk" },
      BEN,
    );
    expect(added.status).toBe(200);
    expect((await new BrainReader(f.env, BEN, f.workspaceId).lookup("Project Hawk")).found).toBe(true);
    expect((await new BrainReader(f.env, ADA, f.workspaceId).detail(entity))?.aliases).toContainEqual({
      kind: "name",
      value: "project hawk",
    });
  });

  it("lets only owners and admins trust a shared source they can open, and accepts its facts at once", async () => {
    const f = await fixture();
    const room = await syncedRoom(f);
    const trust = (kind: string, id: string, trusted: boolean, user = ADA) =>
      f.call("/api/brain/settings/trusted", "PUT", { kind, id, trusted }, user);
    // Members read the list, but cannot change it and get no picker.
    expect(await f.call("/api/brain/settings/trusted", "GET", undefined, BEN)).toEqual({
      status: 200,
      body: { sources: [], candidates: [], canEdit: false },
    });
    expect((await trust("room", room.roomId, true, BEN)).status).toBe(403);
    expect((await f.call("/api/brain/settings/trusted")).body.candidates).toContainEqual({
      kind: "room",
      id: room.roomId,
      name: "#ops",
    });
    // A private channel, a personal file and a room the admin cannot open are never trusted.
    f.sqlite.prepare("UPDATE collaboration_rooms SET is_private=1 WHERE room_id=?").run(room.roomId);
    expect((await trust("room", room.roomId, true)).status).toBe(404);
    f.sqlite.prepare("UPDATE collaboration_rooms SET is_private=0 WHERE room_id=?").run(room.roomId);
    const personal = await insertFileRecord(f.env, {
      workspaceId: f.workspaceId,
      scope: "personal",
      name: "mine.md",
      mime: "text/markdown",
      size: 1,
      r2Key: "mine.md",
      sha256: "a".repeat(64),
      createdBy: ADA,
    });
    expect((await trust("file", personal.id, true)).status).toBe(404);
    const bensRoom = `room_${"d".repeat(24)}`;
    await createCollaborationRoom(
      f.env,
      { tenantId: "self-hosted", workspaceId: f.workspaceId, userId: BEN },
      { roomId: bensRoom, title: "#ben", visibility: "private", createdAt: 1 },
    );
    expect((await trust("room", bensRoom, true)).status).toBe(404);
    const trusted = await trust("room", room.roomId, true);
    expect(trusted.status).toBe(200);
    expect(trusted.body.sources).toEqual([
      expect.objectContaining({ kind: "room", id: room.roomId, name: "#ops", addedBy: ADA }),
    ]);
    expect(trusted.body.candidates).not.toContainEqual(expect.objectContaining({ id: room.roomId }));
    // An API key never reaches the list.
    state.principal = { principal: ADA, orgId: `team:${f.workspaceId}`, scopes: ["api:read"] };
    const keyed = await handleBrain(
      new Request("https://shiba.test/api/brain/settings/trusted", {
        headers: { Authorization: "Bearer shb_test" },
      }),
      f.env,
    );
    expect(keyed?.status).toBe(403);
    state.principal = null;
    // A new fact from the trusted room is accepted at once and marked; access stays the room's.
    const now = Date.now();
    room.say("m1", "Falcon is blocked.", now - 5 * 60_000);
    f.replies.push([{ subject: "Falcon", subjectKind: "project", predicate: "status", value: "Blocked" }]);
    expect(await tickBrainRooms(f.env, now)).toBe(1);
    const claim = f.sqlite
      .prepare("SELECT id, entity_id, status, confirmed_by FROM brain_claims")
      .get() as { id: string; entity_id: string; status: string; confirmed_by: string };
    expect(claim).toMatchObject({ status: "current", confirmed_by: `auto:${ADA}` });
    const detail = await new BrainReader(f.env, ADA, f.workspaceId).detail(claim.entity_id);
    expect(detail?.claims).toEqual([
      expect.objectContaining({ id: claim.id, autoAccepted: true, sourceName: "#ops" }),
    ]);
    expect(await new BrainReader(f.env, BEN, f.workspaceId).detail(claim.entity_id)).toBeNull();
    // Ben is not in the room, so the trusted list shows him no row for it.
    expect((await f.call("/api/brain/settings/trusted", "GET", undefined, BEN)).body.sources).toEqual([]);
    // Removing the room stops future auto-accepts; the accepted fact stays.
    expect((await trust("room", room.roomId, false)).body.sources).toEqual([]);
    room.say("m2", "Falcon is on track again.", now - 4 * 60_000);
    f.replies.push([{ subject: "Falcon", subjectKind: "project", predicate: "status", value: "On track" }]);
    expect(await tickBrainRooms(f.env, now)).toBe(1);
    expect(
      f.sqlite.prepare("SELECT value, status FROM brain_claims ORDER BY created_at, value").all(),
    ).toEqual([
      { value: "Blocked", status: "current" },
      { value: "On track", status: "pending" },
    ]);
  });

  it("undoes an automatic accept: the fact waits for review and the older value is current again", async () => {
    const f = await fixture();
    const store = new BrainStore(f.env.AGENT_AUDIT);
    const entity = await store.createEntity(f.workspaceId, "project", "Falcon");
    const DAY_MS = 24 * 60 * 60 * 1000;
    const insert = (value: string, sourceId: string, statedAt: number) =>
      store.insertClaim({
        workspaceId: f.workspaceId,
        entityId: entity,
        subject: "Falcon",
        predicate: "status",
        value,
        objectEntityId: null,
        sourceKind: "person",
        sourceId,
        sourceVersion: 1,
        sourceScope: "workspace",
        sourceCreatedBy: sourceId,
        statedAt,
        invalidAt: null,
        status: "pending",
        supersedes: null,
        fingerprint: `fp-${value}`,
        textHash: `th-${value}`,
        confirmedBy: null,
        confirmedAt: null,
      });
    const row = (id: string) =>
      f.sqlite
        .prepare("SELECT status, invalid_at, confirmed_by FROM brain_claims WHERE id=?")
        .get(id);
    const byHand = await insert("Planning", ADA, 8 * DAY_MS);
    await acceptBrainClaim(f.env, store, f.workspaceId, byHand, ADA);
    // A trusted source never moves a fact a person accepted into history: a person decides.
    const later = await insert("Cancelled", BEN, 9 * DAY_MS);
    expect(await autoAcceptBrainClaim(f.env, store, f.workspaceId, later, ADA)).toBeNull();
    expect(row(later)).toEqual({ status: "pending", invalid_at: null, confirmed_by: null });
    expect(row(byHand)).toEqual({ status: "current", invalid_at: null, confirmed_by: ADA });
    // Ada dismisses both, so the rest of the test starts from facts accepted automatically.
    f.sqlite.prepare("UPDATE brain_claims SET status='rejected' WHERE id IN (?, ?)").run(byHand, later);
    const older = await insert("On track", ADA, 10 * DAY_MS);
    expect(await autoAcceptBrainClaim(f.env, store, f.workspaceId, older, ADA)).toMatchObject({ status: "current" });
    const newer = await insert("Blocked", BEN, 12 * DAY_MS);
    expect(await autoAcceptBrainClaim(f.env, store, f.workspaceId, newer, ADA)).toMatchObject({
      status: "current",
      confirmed_by: `auto:${ADA}`,
    });
    expect(row(older)).toEqual({ status: "history", invalid_at: 12 * DAY_MS, confirmed_by: `auto:${ADA}` });
    const undo = (claimId: string) =>
      f.call("/api/brain/corrections", "POST", { action: "undo_auto_accept", claimId }, BEN);
    // A fact a person accepted is not undone this way.
    expect((await undo(byHand)).status).toBe(409);
    expect(await undo(newer)).toEqual({ status: 200, body: { ok: true } });
    expect(row(newer)).toEqual({ status: "pending", invalid_at: null, confirmed_by: null });
    expect(row(older)).toEqual({ status: "current", invalid_at: null, confirmed_by: `auto:${ADA}` });
    expect((await undo(newer)).status).toBe(409);
    expect(
      f.sqlite.prepare("SELECT COUNT(*) AS n FROM brain_corrections WHERE action='undo_auto_accept'").get(),
    ).toEqual({ n: 1 });
  });
});

describe("access of a page of brain facts", () => {
  it("decides each fact by the rule of its own source", async () => {
    const f = await fixture();
    const other = await createTeamWorkspace(f.env, ADA, { name: "Other" }, 4);
    const { roomId } = await syncedRoom(f);
    const note = (title: string, scope: "personal" | "workspace") =>
      createNote(f.env, { workspaceId: f.workspaceId, scope, title, markdown: title, createdBy: ADA });
    const archived = await note("Archived", "workspace");
    await archiveNote(f.env, archived.id);
    const edited = await note("Edited", "workspace");
    await updateNoteMarkdown(f.env, edited.id, { markdown: "New text", expectedVersion: 1 });
    const facts = [
      await factFrom(f, "file", (await savedFile(f, "shared.txt", "workspace")).id, { value: "shared file" }),
      await factFrom(f, "file", (await savedFile(f, "mine.txt", "personal")).id, { value: "personal file", scope: "personal" }),
      await factFrom(f, "file", "file_deleted", { value: "deleted file" }),
      await factFrom(f, "file", (await savedFile(f, "other.txt", "workspace", other.workspaceId)).id, { value: "file of another workspace" }),
      await factFrom(f, "note", (await note("Shared", "workspace")).id, { value: "shared note" }),
      await factFrom(f, "note", (await note("Mine", "personal")).id, { value: "personal note", scope: "personal" }),
      await factFrom(f, "note", archived.id, { value: "archived note" }),
      await factFrom(f, "note", edited.id, { value: "accepted before an edit" }),
      await factFrom(f, "note", edited.id, { value: "not accepted before an edit", confirmed: false }),
      await factFrom(f, "room", roomId, { value: "private room" }),
      await factFrom(f, "person", BEN, { value: "stated to all", author: BEN }),
      await factFrom(f, "person", BEN, { value: "stated to Ben only", author: BEN, scope: "personal" }),
    ];
    const seenBy = async (user: string) => {
      const page = (await new BrainAccess(f.env, user).filter(facts)).map((claim) => claim.value);
      // One fact alone gets the same answer as in a page.
      const alone = await Promise.all(facts.map((claim) => new BrainAccess(f.env, user).canSee(claim)));
      expect(page).toEqual(facts.filter((_, index) => alone[index]).map((claim) => claim.value));
      return page;
    };
    const everyone = ["shared file", "shared note", "accepted before an edit", "stated to all"];
    expect(new Set(await seenBy(ADA))).toEqual(
      new Set([...everyone, "personal file", "personal note", "private room"]),
    );
    expect(new Set(await seenBy(BEN))).toEqual(new Set([...everyone, "stated to Ben only"]));
    // Eve is not a member of the workspace.
    expect(await seenBy(EVE)).toEqual([]);
  });

  it("hides the facts of files when the files cannot be read, and only those", async () => {
    const f = await fixture();
    const { id: noteId } = await createNote(f.env, {
      workspaceId: f.workspaceId, scope: "workspace", title: "Plan", markdown: "Plan", createdBy: ADA,
    });
    const facts = [
      await factFrom(f, "file", (await savedFile(f, "a.txt", "workspace")).id, { value: "file a" }),
      await factFrom(f, "file", (await savedFile(f, "b.txt", "workspace")).id, { value: "file b" }),
      await factFrom(f, "note", noteId, { value: "note" }),
    ];
    const access = new BrainAccess(watchedD1(f.env, /FROM files/).env, ADA);
    expect((await access.filter(facts)).map((claim) => claim.value)).toEqual(["note"]);
    expect(await access.source(facts[0]!)).toEqual({ visible: false, name: null });
  });

  it("does not read the database once for each hidden source of a page", async () => {
    const f = await fixture();
    for (let index = 0; index < 120; index += 1)
      await factFrom(f, "file", (await savedFile(f, `${index}.txt`, "personal")).id, { value: `falcon ${index}`, scope: "personal" });
    await factFrom(f, "file", (await savedFile(f, "shared.txt", "workspace")).id, {
      value: "The office move is planned for the second week of June, and the whole team helps with the boxes",
    });
    const watched = watchedD1(f.env);
    const found = await new BrainReader(watched.env, BEN, f.workspaceId).search("falcon", undefined, 5);
    expect(found.map((hit) => hit.claim.sourceName)).toEqual(["shared.txt"]);
    expect(watched.seen.calls).toBeLessThan(50);
  });
});

describe("one brain writer per workspace", () => {
  it("runs two writes to one workspace one after the other, and never holds up another workspace", async () => {
    const f = await fixture();
    const g = await twoPendingStatuses(f);
    const other = (await createTeamWorkspace(f.env, ADA, { name: "Other" }, 4)).workspaceId;
    await setCompanyBrainEnabled(f.env, other, true, ADA);
    const events: string[] = [];
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    class GatedWriter extends BrainWriter {
      protected override async write(workspaceId: string, op: BrainWriteOp) {
        const name =
          op.kind === "correction" && "claimId" in op.correction ? op.correction.claimId : op.kind;
        events.push(`start ${name}`);
        if (name === g.a) await gate;
        const response = await super.write(workspaceId, op);
        events.push(`end ${name}`);
        return response;
      }
    }
    const { calls } = brainWriterBinding(f.env, (ctx, env) => new GatedWriter(ctx, env));
    const first = f.call("/api/brain/corrections", "POST", { action: "accept_claim", claimId: g.a });
    await vi.waitFor(() => expect(events).toEqual([`start ${g.a}`]));
    const second = f.call("/api/brain/corrections", "POST", { action: "accept_claim", claimId: g.b });
    // The second write has reached the object; it waits there for the first.
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    const remembered = await runBrainRemember(f.env, ADA, other, {
      subject: "Kite",
      subjectKind: "project",
      predicate: "status",
      value: "Paused",
    });
    expect(remembered).toMatchObject({ ok: true, saved: { value: "Paused", status: "current" } });
    // Another workspace's write ran to the end while the first write still waited.
    expect(events).toEqual([`start ${g.a}`, "start remember", "end remember"]);
    open();
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect(events.slice(3)).toEqual([`end ${g.a}`, `start ${g.b}`, `end ${g.b}`]);
    expect([g.status(g.a), g.status(g.b)]).toEqual(["conflict", "conflict"]);
  });

  it("lets the next write start when one write holds the queue past its slot", async () => {
    const f = await fixture();
    const g = await twoPendingStatuses(f);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    class StuckWriter extends BrainWriter {
      protected override slotMs = 20;
      protected override async write(workspaceId: string, op: BrainWriteOp) {
        // The first write hangs, as a stuck embedding call would.
        if (op.kind === "correction" && "claimId" in op.correction && op.correction.claimId === g.a)
          await gate;
        return super.write(workspaceId, op);
      }
    }
    brainWriterBinding(f.env, (ctx, env) => new StuckWriter(ctx, env));
    const first = f.call("/api/brain/corrections", "POST", { action: "accept_claim", claimId: g.a });
    const second = await f.call("/api/brain/corrections", "POST", { action: "accept_claim", claimId: g.b });
    expect(second.status).toBe(200);
    expect(g.status(g.b)).toBe("current");
    open();
    expect((await first).status).toBe(200);
    // The group lock still settles the two writes into the state either order gives.
    expect([g.status(g.a), g.status(g.b)]).toEqual(["conflict", "conflict"]);
  });

  it("gives each waiting write its own full slot", async () => {
    vi.useFakeTimers();
    try {
      let running = 0;
      let most = 0;
      class SlowWriter extends BrainWriter {
        protected override slotMs = 60;
        protected override async write() {
          running += 1;
          most = Math.max(most, running);
          await new Promise((resolve) => setTimeout(resolve, 45));
          running -= 1;
          return Response.json({ ok: true });
        }
      }
      const writer = new SlowWriter({} as DurableObjectState, {} as Env);
      const writes = [1, 2, 3].map(() =>
        writer.fetch(new Request("https://brain/write", { method: "POST", body: JSON.stringify({ workspaceId: "ws_1", op: {} }) })),
      );
      await vi.advanceTimersByTimeAsync(200);
      expect((await Promise.all(writes)).map((response) => response.status)).toEqual([200, 200, 200]);
      expect(most).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers what the inline path answers, and runs inline without the binding", async () => {
    const answers = async (withWriter: boolean) => {
      const f = await fixture();
      const writer = withWriter ? brainWriterBinding(f.env) : null;
      const g = await twoPendingStatuses(f);
      const send = (body: unknown) => f.call("/api/brain/corrections", "POST", body);
      const stated = await send({
        action: "state_fact",
        fact: { subject: "Kite", subjectKind: "project", predicate: "status", value: "Paused" },
      });
      const replies = [
        { ...stated, body: { ...stated.body, claimId: typeof stated.body.claimId } },
        await send({ action: "accept_claim", claimId: g.a }),
        await send({ action: "accept_claim", claimId: g.a }),
        await send({ action: "dismiss_claim", claimId: g.a }),
        await send({ action: "verify_claim", claimId: "missing" }),
      ];
      expect(writer?.objects.size ?? 0).toBe(withWriter ? 1 : 0);
      return { replies, statuses: [g.status(g.a), g.status(g.b)] };
    };
    const inline = await answers(false);
    expect(inline.replies.map((reply) => reply.status)).toEqual([200, 200, 409, 409, 404]);
    expect(await answers(true)).toEqual(inline);
  });
});

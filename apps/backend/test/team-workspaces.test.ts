import { beforeEach, describe, expect, it, vi } from "vitest";
import { TEAM_WORKSPACE_INVITATION_TTL_MS, type TeamStartStatus } from "@shiba/shared";
import type { Env } from "../src/env.js";
import { createCollaborationRoom, addCollaborationMember, getCollaborationRoom, removeCollaborationMember, humanActorId } from "../src/collaboration-store.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { setOrgModelKey } from "../src/org-model-keys-store.js";
import { markEmployeeAnswered } from "../src/team-start.js";
import { handleTeamWorkspaces } from "../src/team-workspaces-routes.js";
import {
  acceptTeamWorkspaceInvitation, changeTeamWorkspaceMember, createTeamWorkspace,
  createTeamWorkspaceInvitation, getTeamWorkspace, getTeamWorkspaceMembership,
  isTeamWorkspaceMember, listTeamWorkspaces, renameTeamWorkspace, revokeTeamWorkspaceInvitation,
} from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { countD1Trips } from "./fixtures/d1-trips.js";

const auth = vi.hoisted(() => ({ userId: "alice@example.test", authorized: true }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => auth.authorized),
  resolveUserId: vi.fn(async () => auth.userId),
}));
const alice = "alice@example.test", bob = "bob@example.test", eve = "eve@example.test";
async function fixture() {
  const { database, sqlite } = customAgentD1();
  const env = { AGENT_AUDIT: database } as unknown as Env;
  const workspace = await createTeamWorkspace(env, alice, { name: "Product" }, 100);
  return { env, sqlite, workspace, workspaceId: workspace.workspaceId };
}
async function join(env: Env, workspaceId: string, email = bob, role = "member") {
  const invite = await createTeamWorkspaceInvitation(env, workspaceId, alice, { email, role }, 200);
  return acceptTeamWorkspaceInvitation(env, email, invite.token, 300);
}
function request(path = "", method = "GET", body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`https://worker.test/api/workspaces${path}`, {
    method, headers: { origin: "https://worker.test", "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
beforeEach(() => { auth.userId = alice; auth.authorized = true; });

describe("explicit team workspace grants", () => {
  it("returns verified member display names only through the active workspace directory", async () => {
    const f = await fixture();
    await join(f.env, f.workspaceId);
    const foreign = await createTeamWorkspace(f.env, eve, { name: "Other team" });
    const account = (id: string, email: string, name: string, verified = 1) => {
      f.sqlite.prepare(`INSERT INTO "user" (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,?,1,1)`).run(id, name, email, verified);
      f.sqlite.prepare(`INSERT INTO shiba_auth_account_policy (account_id,email,kind,invitation_id,workspace_id) VALUES (?,?,'invited',?,?)`).run(id, email.toLowerCase(), `invite-${id}`, foreign.workspaceId);
    };
    account("alice", alice, "Unverified name", 0);
    account("bob", bob, "  Sam Chen  ");
    account("eve", eve, "Other workspace name");
    const get = () => handleTeamWorkspaces(request(`/${f.workspaceId}`), f.env);
    const readDirectory = async () => {
      const response = await get();
      expect(response?.status).toBe(200);
      return await response?.json() as { workspace: typeof f.workspace };
    };
    const { workspace } = await readDirectory();
    expect(workspace.members).toMatchObject([{ userId: alice }, { userId: bob, displayName: "Sam Chen" }]);
    expect(workspace.members[0]).not.toHaveProperty("displayName");
    expect(JSON.stringify(workspace)).not.toContain("Other workspace name");
    const collection = await handleTeamWorkspaces(request(), f.env);
    expect(collection?.status).toBe(200);
    expect(JSON.stringify(await collection?.json())).not.toContain("displayName");
    auth.userId = bob;
    const asMember = await readDirectory();
    expect(asMember.workspace.members.find((member) => member.userId === bob)?.displayName).toBe("Sam Chen");
    auth.userId = eve;
    const denied = await get();
    expect(denied?.status).toBe(404);
    expect(await denied?.json()).toEqual({ error: "Workspace not found." });
    auth.userId = alice;
    account("duplicate", "Bob@example.test", "Conflicting name");
    const ambiguous = await readDirectory();
    expect(ambiguous.workspace.members[1]).not.toHaveProperty("displayName");
    await changeTeamWorkspaceMember(f.env, f.workspaceId, alice, bob, { expectedVersion: 1, remove: true });
    const removed = await readDirectory();
    expect(removed.workspace.members.map((member) => member.userId)).toEqual([alice]);
  });

  it("creates a separate owner scope without importing legacy rooms or private memory", async () => {
    const f = await fixture();
    expect(f.workspace).toMatchObject({ name: "Product", version: 1, members: [{ userId: alice, role: "owner", version: 1 }] });
    expect(f.workspaceId).toMatch(/^ws_[a-f0-9]{24}$/);
    expect(await listTeamWorkspaces(f.env, bob)).toEqual([]);
    expect(await isTeamWorkspaceMember(f.env, "default", alice)).toBe(false);
    expect(await getTeamWorkspace(f.env, f.workspaceId, eve)).toBeNull();
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM collaboration_memory").get()).toEqual({ n: 0 });
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM collaboration_rooms").get()).toEqual({ n: 0 });
  });
  it("stores only a hash and never reveals tokens or invitation recipients to ordinary members", async () => {
    const f = await fixture();
    const invite = await createTeamWorkspaceInvitation(f.env, f.workspaceId, alice, { email: " Bob@Example.Test ", role: "member" }, 200);
    const raw = f.sqlite.prepare("SELECT * FROM team_workspace_invitations").get();
    expect(invite.token).toMatch(/^[a-f0-9]{64}$/);
    expect(raw?.token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(raw)).not.toContain(invite.token);
    expect(invite.invitation.expiresAt).toBe(200 + TEAM_WORKSPACE_INVITATION_TTL_MS);
    await acceptTeamWorkspaceInvitation(f.env, bob, invite.token, 300);
    await createTeamWorkspaceInvitation(f.env, f.workspaceId, alice, { email: eve, role: "member" }, 400);
    const memberView = await getTeamWorkspace(f.env, f.workspaceId, bob, 500);
    expect(memberView?.invitations).toBeUndefined();
    const trips = countD1Trips(f.env);
    expect((await getTeamWorkspace(f.env, f.workspaceId, alice, 500))?.invitations).toHaveLength(2);
    expect(trips()).toBe(1);
    expect(await getTeamWorkspace(f.env, f.workspaceId, eve, 500)).toBeNull();
    expect(JSON.stringify(memberView)).not.toContain(eve);
    expect(JSON.stringify(await getTeamWorkspace(f.env, f.workspaceId, alice, 500))).not.toContain(invite.token);
  });
  it("requires exact authenticated recipient, rejects expiry and token replay, and consumes once concurrently", async () => {
    const f = await fixture();
    const invite = await createTeamWorkspaceInvitation(f.env, f.workspaceId, alice, { email: bob, role: "member" }, 200);
    await expect(acceptTeamWorkspaceInvitation(f.env, eve, invite.token, 300)).rejects.toMatchObject({ status: 404 });
    expect(await getTeamWorkspaceMembership(f.env, f.workspaceId, eve)).toBeNull();
    const outcomes = await Promise.allSettled([acceptTeamWorkspaceInvitation(f.env, bob, invite.token, 300), acceptTeamWorkspaceInvitation(f.env, bob, invite.token, 300)]);
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM team_workspace_memberships WHERE user_id=?").get(bob)?.n).toBe(1);
    await expect(acceptTeamWorkspaceInvitation(f.env, bob, invite.token, 301)).rejects.toMatchObject({ status: 404 });
    const expired = await createTeamWorkspaceInvitation(f.env, f.workspaceId, alice, { email: eve, role: "member" }, 200);
    await expect(acceptTeamWorkspaceInvitation(f.env, eve, expired.token, 200 + TEAM_WORKSPACE_INVITATION_TTL_MS)).rejects.toMatchObject({ status: 404 });
  });
  it("rolls membership back when invitation consumption fails, then safely retries", async () => {
    const f = await fixture();
    const invite = await createTeamWorkspaceInvitation(f.env, f.workspaceId, alice, { email: bob, role: "member" }, 200);
    f.sqlite.exec("CREATE TRIGGER fail_invite_accept BEFORE UPDATE OF status ON team_workspace_invitations WHEN NEW.status='accepted' BEGIN SELECT RAISE(ABORT,'injected failure'); END");
    await expect(acceptTeamWorkspaceInvitation(f.env, bob, invite.token, 300)).rejects.toThrow("injected failure");
    expect(await getTeamWorkspaceMembership(f.env, f.workspaceId, bob)).toBeNull();
    expect(f.sqlite.prepare("SELECT status FROM team_workspace_invitations").get()?.status).toBe("pending");
    f.sqlite.exec("DROP TRIGGER fail_invite_accept");
    expect((await acceptTeamWorkspaceInvitation(f.env, bob, invite.token, 301)).membership.role).toBe("member");
  });
  it("serializes revoke versus acceptance without leaving a consumed invite without its membership", async () => {
    const f = await fixture();
    const invite = await createTeamWorkspaceInvitation(f.env, f.workspaceId, alice, { email: bob, role: "member" }, 200);
    await Promise.allSettled([revokeTeamWorkspaceInvitation(f.env, f.workspaceId, alice, invite.invitation.invitationId, 300), acceptTeamWorkspaceInvitation(f.env, bob, invite.token, 300)]);
    const status = f.sqlite.prepare("SELECT status FROM team_workspace_invitations").get()?.status;
    const membership = await getTeamWorkspaceMembership(f.env, f.workspaceId, bob);
    expect(status === "accepted").toBe(membership !== null);
    expect(["accepted", "revoked"]).toContain(status);
  });
  it("invalidates outstanding invitations when issuer is revoked or their grant version changes", async () => {
    const f = await fixture();
    await join(f.env, f.workspaceId, bob, "admin");
    const invite = await createTeamWorkspaceInvitation(f.env, f.workspaceId, bob, { email: eve, role: "member" }, 400);
    await changeTeamWorkspaceMember(f.env, f.workspaceId, alice, bob, { role: "member", expectedVersion: 1 }, 500);
    expect((await getTeamWorkspace(f.env, f.workspaceId, alice, 600))?.invitations?.find((i) => i.invitationId === invite.invitation.invitationId)?.status).toBe("invalidated");
    await expect(acceptTeamWorkspaceInvitation(f.env, eve, invite.token, 600)).rejects.toMatchObject({ status: 404 });
    await changeTeamWorkspaceMember(f.env, f.workspaceId, alice, bob, { role: "admin", expectedVersion: 2 }, 700);
    await expect(acceptTeamWorkspaceInvitation(f.env, eve, invite.token, 800)).rejects.toMatchObject({ status: 404 });
    const second = await createTeamWorkspaceInvitation(f.env, f.workspaceId, bob, { email: eve, role: "member" }, 900);
    await changeTeamWorkspaceMember(f.env, f.workspaceId, alice, bob, { remove: true, expectedVersion: 3 }, 1000);
    await expect(acceptTeamWorkspaceInvitation(f.env, eve, second.token, 1100)).rejects.toMatchObject({ status: 404 });
  });
  it("never uses an invitation to overwrite an existing active grant, and rechecks capacity at acceptance", async () => {
    const f = await fixture();
    await join(f.env, f.workspaceId);
    const escalation = await createTeamWorkspaceInvitation(f.env, f.workspaceId, alice, { email: bob, role: "owner" }, 400);
    await expect(acceptTeamWorkspaceInvitation(f.env, bob, escalation.token, 500)).rejects.toMatchObject({ status: 404 });
    expect((await getTeamWorkspaceMembership(f.env, f.workspaceId, bob))?.role).toBe("member");
    const pending = await createTeamWorkspaceInvitation(f.env, f.workspaceId, alice, { email: eve, role: "member" }, 400);
    for (let n = 2; n < 100; n++) f.sqlite.prepare("INSERT INTO team_workspace_memberships(tenant_id,workspace_id,user_id,role,status,version,joined_at) VALUES ('self-hosted',?,?,'member','active',1,500)").run(f.workspaceId, `m${n}@example.test`);
    await expect(acceptTeamWorkspaceInvitation(f.env, eve, pending.token, 600)).rejects.toMatchObject({ status: 404 });
    expect(await getTeamWorkspaceMembership(f.env, f.workspaceId, eve)).toBeNull();
    expect(f.sqlite.prepare("SELECT status FROM team_workspace_invitations WHERE email=?").get(eve)?.status).toBe("pending");
  });
  it("limits admin authority, keeps other workspaces private, and enforces rename CAS", async () => {
    const f = await fixture();
    await join(f.env, f.workspaceId, bob, "admin");
    await expect(createTeamWorkspaceInvitation(f.env, f.workspaceId, bob, { email: eve, role: "owner" })).rejects.toMatchObject({ status: 409 });
    await expect(changeTeamWorkspaceMember(f.env, f.workspaceId, bob, bob, { role: "owner", expectedVersion: 1 })).rejects.toMatchObject({ status: 409 });
    const other = await createTeamWorkspace(f.env, eve, { name: "Private other team" });
    expect(await getTeamWorkspace(f.env, other.workspaceId, bob)).toBeNull();
    await expect(createTeamWorkspaceInvitation(f.env, other.workspaceId, bob, { email: alice, role: "member" })).rejects.toMatchObject({ status: 409 });
    await renameTeamWorkspace(f.env, f.workspaceId, bob, { name: "Renamed", expectedVersion: 1 });
    await expect(renameTeamWorkspace(f.env, f.workspaceId, alice, { name: "Stale", expectedVersion: 1 })).rejects.toMatchObject({ status: 409 });
    expect((await getTeamWorkspace(f.env, f.workspaceId, alice))?.name).toBe("Renamed");
  });
  it("preserves a last owner even with concurrent self-removal and demotion", async () => {
    const f = await fixture();
    await expect(changeTeamWorkspaceMember(f.env, f.workspaceId, alice, alice, { remove: true, expectedVersion: 1 })).rejects.toMatchObject({ status: 409 });
    await join(f.env, f.workspaceId, bob, "owner");
    const outcomes = await Promise.allSettled([
      changeTeamWorkspaceMember(f.env, f.workspaceId, alice, alice, { remove: true, expectedVersion: 1 }),
      changeTeamWorkspaceMember(f.env, f.workspaceId, bob, bob, { role: "member", expectedVersion: 1 }),
    ]);
    expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM team_workspace_memberships WHERE status='active' AND role='owner'").get()?.n).toBe(1);
  });
  it("revokes owned employees, all affected room grants, root handoffs and pending Slack actions atomically, preserving private scopes", async () => {
    const f = await fixture();
    await join(f.env, f.workspaceId);
    const scope = { tenantId: "self-hosted", workspaceId: f.workspaceId, userId: alice };
    await createCollaborationRoom(f.env, scope, { roomId: "team_room", title: "Team", visibility: "shared", createdAt: 400 });
    await addCollaborationMember(f.env, scope, "team_room", { userId: bob, actorId: humanActorId(bob), kind: "human", displayName: "Bob", createdAt: 500 });
    // Employee owner is bob, regardless of occupational role or room ownership.
    f.sqlite.prepare("INSERT INTO collaboration_memberships(tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at) VALUES ('self-hosted',?,'team_room',?,'Engineer','agent:bob','agent','agent','active','[]',1,500)").run(f.workspaceId, bob);
    await createCollaborationRoom(f.env, { ...scope, workspaceId: "default", userId: bob }, { roomId: "private_room", title: "Private", visibility: "private", createdAt: 400 });
    f.sqlite.prepare("INSERT INTO collaboration_handoffs(handoff_id,tenant_id,workspace_id,room_id,task_id,sender_user_id,sender_actor_id,recipient_user_id,recipient_actor_id,root_handoff_id,depth,ancestor_handoff_ids_json,remaining_budget,granted_capabilities_json,status,created_at) VALUES ('handoff','self-hosted',?,'team_room','task',?,?,?,'agent:bob','handoff',0,'[]',2,'[]','active',600)").run(f.workspaceId, alice, humanActorId(alice), bob);
    f.sqlite.prepare("INSERT INTO collaboration_slack_delivery_intents(intent_id,tenant_id,workspace_id,room_id,link_id,message_id,created_by_user_id,channel_id,thread_ts,status,created_at) VALUES ('intent','self-hosted',?,'team_room','link','msg',?,'channel','123','pending',600)").run(f.workspaceId, bob);
    await changeTeamWorkspaceMember(f.env, f.workspaceId, alice, bob, { remove: true, expectedVersion: 1 }, 700);
    expect(await getTeamWorkspaceMembership(f.env, f.workspaceId, bob)).toBeNull();
    expect(f.sqlite.prepare("SELECT status FROM collaboration_memberships WHERE workspace_id=? AND user_id=?").all(f.workspaceId, bob)).toEqual([{ status: "removed" }, { status: "removed" }]);
    expect(f.sqlite.prepare("SELECT status FROM collaboration_handoffs").get()?.status).toBe("cancelled");
    expect(f.sqlite.prepare("SELECT delivery_status FROM collaboration_slack_delivery_intents").get()?.delivery_status).toBe("blocked");
    expect(await getCollaborationRoom(f.env, { ...scope, userId: bob }, "team_room")).toBeNull();
    expect(await getCollaborationRoom(f.env, { ...scope, workspaceId: "default", userId: bob }, "private_room")).not.toBeNull();
    await join(f.env, f.workspaceId);
    expect(await getCollaborationRoom(f.env, { ...scope, userId: bob }, "team_room")).toBeNull();
  });
  it("bounds workspaces and invitation history inside atomic writes", async () => {
    const f = await fixture();
    for (let n = 1; n < 50; n++) await createTeamWorkspace(f.env, alice, { name: `Team ${n}` });
    await expect(createTeamWorkspace(f.env, alice, { name: "Overflow" })).rejects.toMatchObject({ status: 409 });
    expect((await listTeamWorkspaces(f.env, alice))).toHaveLength(50);
    for (let n = 0; n < 100; n++) await createTeamWorkspaceInvitation(f.env, f.workspaceId, alice, { email: `member${n}@example.test`, role: "member" });
    await expect(createTeamWorkspaceInvitation(f.env, f.workspaceId, alice, { email: eve, role: "member" })).rejects.toMatchObject({ status: 409 });
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM team_workspace_invitations").get()?.n).toBe(100);
  });
  it("rolls workspace revocation back if a room revocation fails", async () => {
    const f = await fixture();
    await join(f.env, f.workspaceId);
    const scope = { tenantId: "self-hosted", workspaceId: f.workspaceId, userId: alice };
    await createCollaborationRoom(f.env, scope, { roomId: "room_atomic", title: "Atomic", visibility: "shared", createdAt: 400 });
    await addCollaborationMember(f.env, scope, "room_atomic", { userId: bob, actorId: humanActorId(bob), kind: "human", displayName: "Bob", createdAt: 500 });
    f.sqlite.exec("CREATE TRIGGER fail_room_revoke BEFORE UPDATE OF status ON collaboration_memberships WHEN NEW.status='removed' BEGIN SELECT RAISE(ABORT,'injected cascade failure'); END");
    await expect(changeTeamWorkspaceMember(f.env, f.workspaceId, alice, bob, { remove: true, expectedVersion: 1 })).rejects.toThrow("injected cascade failure");
    expect((await getTeamWorkspaceMembership(f.env, f.workspaceId, bob))?.version).toBe(1);
    expect(await getCollaborationRoom(f.env, { ...scope, userId: bob }, "room_atomic")).not.toBeNull();
  });
});

describe("workspace human-session routes", () => {
  it("returns no-store DTOs, denies cross-workspace reads and has no anonymous invitation lookup", async () => {
    const f = await fixture();
    const response = await handleTeamWorkspaces(request(`/${f.workspaceId}`), f.env);
    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    auth.userId = eve;
    expect((await handleTeamWorkspaces(request(`/${f.workspaceId}`), f.env))?.status).toBe(404);
    expect((await handleTeamWorkspaces(request("/invitations/arbitrary"), f.env))?.status).toBe(404);
    auth.authorized = false;
    expect((await handleTeamWorkspaces(request(), f.env))?.status).toBe(401);
    expect(await handleTeamWorkspaces(new Request("https://worker.test/api/other"), f.env)).toBeNull();
  });
  it("requires same-origin JSON bounded bodies and rejects bearer automation identities and extra grant fields", async () => {
    const f = await fixture();
    expect((await handleTeamWorkspaces(request("", "POST", { name: "X" }, { origin: "https://evil.test" }), f.env))?.status).toBe(403);
    expect((await handleTeamWorkspaces(request("", "POST", { name: "X" }, { "content-type": "text/plain" }), f.env))?.status).toBe(415);
    expect((await handleTeamWorkspaces(request("", "POST", { name: "X" }, { authorization: "Bearer human-looking-token" }), f.env))?.status).toBe(401);
    expect((await handleTeamWorkspaces(request("", "POST", { name: "X", userId: eve }), f.env))?.status).toBe(400);
    expect((await handleTeamWorkspaces(request("", "POST", { name: "x".repeat(5000) }), f.env))?.status).toBe(413);
    auth.userId = "automation:agent";
    expect((await handleTeamWorkspaces(request(), f.env))?.status).toBe(403);
  });
  it("ends the live connections of a removed person in every room and the workspace stream", async () => {
    const f = await fixture();
    await join(f.env, f.workspaceId);
    const scope = { tenantId: "self-hosted", workspaceId: f.workspaceId, userId: alice };
    const [shared, left, foreign] = ["a", "b", "c"].map((letter) => `room_${letter.repeat(24)}`) as [string, string, string];
    for (const roomId of [shared, left, foreign]) {
      await createCollaborationRoom(f.env, scope, { roomId, title: "Room", visibility: "private", createdAt: 400 });
      if (roomId !== foreign) await addCollaborationMember(f.env, scope, roomId, { userId: bob, actorId: humanActorId(bob), displayName: "Bob", kind: "human", createdAt: 401 });
    }
    await removeCollaborationMember(f.env, scope, left, humanActorId(bob), 402);
    const rechecked: string[] = [];
    f.env.ConversationRoom = { getByName: () => ({ notifyCollaborationChange: async (identity: { roomId: string }) => { rechecked.push(identity.roomId); throw new Error("Room unavailable"); } }) } as unknown as Env["ConversationRoom"];
    f.env.WorkspaceEvents = { getByName: (name: string) => ({ fetch: async (input: Request) => { rechecked.push(`${name}${new URL(input.url).pathname}`); return new Response(); } }) } as unknown as Env["WorkspaceEvents"];
    const remove = (expectedVersion: number) => handleTeamWorkspaces(request(`/${f.workspaceId}/members/${encodeURIComponent(bob)}`, "DELETE", { expectedVersion }), f.env);
    expect((await remove(9))?.status).toBe(409);
    expect(rechecked).toEqual([]);
    expect((await remove(1))?.status).toBe(200);
    expect(rechecked.sort()).toEqual([shared, `${f.workspaceId}/internal/recheck`].sort());
  });
  it("reads the first steps of a workspace from its records", async () => {
    const f = await fixture();
    const start = async () => {
      const response = await handleTeamWorkspaces(request(`/${f.workspaceId}/start`), f.env);
      return response?.status === 200 ? (await response.json() as { start: TeamStartStatus }).start : response?.status;
    };
    const empty = { aiReady: false, firstResult: false, appConnected: false, hasEmployee: false, employeeAnswered: false, invited: false, managers: [alice], business: null, guidance: { instructions: false, voice: false }, starterEmployees: {} };
    expect(await start()).toEqual(empty);

    const org = `team:${f.workspaceId}`;
    await setOrgModelKey({ ...f.env, MODEL_CREDENTIAL_KEY: "ab".repeat(32) } as Env, org, "openai", "sk-company-key");
    await createCustomAgent(f.env, org, "helper", { name: "Helper", instructions: "Help." });
    await createTeamWorkspaceInvitation(f.env, f.workspaceId, alice, { email: bob, role: "member" });
    // This count can be of a message that failed.
    f.sqlite.prepare("INSERT INTO workspace_ai_daily_usage(org_id,day,replies) VALUES(?,?,1)").run(org, "2027-01-04");
    f.sqlite.prepare("INSERT INTO slack_installations VALUES('s1',?,'o','o','{}','a','t','b','b','i','[]',1,1,1,'active','d',NULL,NULL,NULL,1,1,NULL)").run(f.workspaceId);
    f.sqlite.prepare("INSERT INTO agent_jobs(id,org_id,created_by,kind,title,status,created_at,updated_at) VALUES('j1',?,?,'call_followup','Call','ready',1,1)").run(org, bob);
    // Bob's job is private to Bob, so it does not count as a result for Alice.
    expect(await start()).toEqual({ ...empty, aiReady: true, appConnected: true, hasEmployee: true, employeeAnswered: false, invited: true });
    await markEmployeeAnswered(f.env, org);
    await markEmployeeAnswered(f.env, org);
    expect(await start()).toMatchObject({ employeeAnswered: true });
    // Before the mark there was only the count, so a team from that time keeps its step.
    f.sqlite.prepare("DELETE FROM workspace_ai_daily_usage").run();
    f.sqlite.prepare("INSERT INTO workspace_ai_daily_usage(org_id,day,replies) VALUES(?,?,1)").run(org, "2026-12-22");
    expect(await start()).toMatchObject({ employeeAnswered: true });
    f.sqlite.prepare("UPDATE agent_jobs SET created_by=?").run(alice);
    // One call each for access, for the facts, and for the table that can be missing. None waits for another.
    const trips = countD1Trips(f.env);
    expect(await start()).toMatchObject({ firstResult: true });
    expect(trips()).toBe(3);
    auth.userId = eve;
    expect(await start()).toBe(404);
    f.sqlite.exec("DROP TABLE workspace_ai_daily_usage");
    expect(await start()).toBe(404);
    auth.userId = alice;
    expect(await start()).toBe(500);
  });
  it("creates and accepts with exact authenticated email, and says when no email went out", async () => {
    const f = await fixture();
    const create = await handleTeamWorkspaces(request(`/${f.workspaceId}/invitations`, "POST", { email: bob, role: "member" }), f.env);
    expect(create?.status).toBe(201);
    const created = await create!.json() as { token: string; emailed: boolean };
    expect(created.emailed).toBe(false);
    const invite = { token: created.token };
    auth.userId = eve;
    expect((await handleTeamWorkspaces(request("/invitations/accept", "POST", invite), f.env))?.status).toBe(404);
    auth.userId = bob;
    expect((await handleTeamWorkspaces(request("/invitations/accept", "POST", invite), f.env))?.status).toBe(200);
    expect((await handleTeamWorkspaces(request("/invitations/accept", "POST", invite), f.env))?.status).toBe(404);
    expect((await handleTeamWorkspaces(request(`/${f.workspaceId}/members/${encodeURIComponent(bob)}`, "DELETE", { expectedVersion: 1 }), f.env))?.status).toBe(200);
    expect((await handleTeamWorkspaces(request(`/${f.workspaceId}`), f.env))?.status).toBe(404);
  });
});

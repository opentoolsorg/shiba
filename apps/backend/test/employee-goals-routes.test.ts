import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runInputHash, type EmployeeGoalCreateInput, type EmployeeGoalDetail, type EmployeeGoalPlan } from "@shiba/shared";
import type { Env } from "../src/env.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { handleEmployeeGoals } from "../src/employee-goals-routes.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const auth = vi.hoisted(() => ({ userId: "alice@example.test", authorized: true }));
const runQueue = vi.hoisted(() => ({ queue: vi.fn() }));
const routing = vi.hoisted(() => ({ getAgentByName: vi.fn() }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => auth.authorized),
  resolveUserId: vi.fn(async () => auth.userId),
  resolveRequestIdentity: vi.fn(async () => ({ userId: auth.userId, authorized: auth.authorized })),
}));
vi.mock("../src/runs-routes.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/runs-routes.js")>(),
  queueCollaborationRun: runQueue.queue,
}));
vi.mock("agents/routing", () => ({ getAgentByName: routing.getAgentByName }));

const alice = "alice@example.test";
const bob = "bob@example.test";
const requestUrl = (input: string | Request) => typeof input === "string" ? input : input.url;

function plan(summary = "Research the brief"): EmployeeGoalPlan {
  return { summary, executionLaneKind: "artifact-workspace", tasks: [], requiredResources: [], questions: [] };
}
const repositoryTarget = { repoUrl: "https://github.com/acme/app", baseBranch: "main" } as const;
function repositoryPlan(summary = "Fix the approved issue", overrides: Partial<EmployeeGoalPlan> = {}): EmployeeGoalPlan {
  return { summary, executionLaneKind: "repository", repository: { ...repositoryTarget }, tasks: [], requiredResources: [], questions: [], ...overrides };
}
function repositoryInput(leadEmployeeId: string, overrides: Partial<EmployeeGoalCreateInput> = {}): EmployeeGoalCreateInput {
  return input(leadEmployeeId, {
    outcome: "Fix the approved repository issue.",
    deliverableContract: { kind: "workspace-files", requiredPaths: ["reports/fix.md"] },
    successCriteria: [{ id: "verified", description: "Relevant checks ran and the diff is reviewable.", verification: "deterministic" }],
    plan: repositoryPlan(),
    ...overrides,
  });
}
function input(leadEmployeeId: string, overrides: Partial<EmployeeGoalCreateInput> = {}): EmployeeGoalCreateInput {
  return {
    leadEmployeeId,
    leadEmployeeVersion: 1,
    outcome: "Produce a sourced research brief.",
    materials: [],
    deliverableContract: { kind: "workspace-files", requiredPaths: ["research/report.md", "research/sources.json"] },
    successCriteria: [{ id: "sources", description: "Claims have sources.", verification: "deterministic" }],
    executionLimits: {},
    plan: plan(),
    ...overrides,
  };
}
async function fixture() {
  const { database, sqlite } = customAgentD1();
  const env = { AGENT_AUDIT: database, AI_GATEWAY_TOKEN: "configured", INTERNAL_SIGNING_KEY: "fixture-team-goal-signing-key-32chars" } as unknown as Env;
  const employee = await createCustomAgent(env, "self-hosted", "researcher", {
    name: "Researcher", instructions: "Research carefully.", roleTemplateId: "research",
  });
  const engineer = await createCustomAgent(env, "self-hosted", "engineer", {
    name: "Engineer", instructions: "Make focused repository changes.", roleTemplateId: "engineering",
  });
  return { env, sqlite, employee, engineer };
}
function request(path = "", method = "GET", body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`https://worker.test/api/employee-goals${path}`, {
    method,
    headers: { origin: "https://worker.test", "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function json<T>(response: Response): Promise<T> {
  return await response.json() as T;
}
function must(response: Response | null): Response {
  if (!response) throw new Error("Expected an employee goal route response.");
  return response;
}
beforeEach(() => {
  auth.userId = alice;
  auth.authorized = true;
  runQueue.queue.mockReset();
  runQueue.queue.mockImplementation(async () => Response.json({ ok: true, approvalId: "approval-1" }));
  routing.getAgentByName.mockReset();
  routing.getAgentByName.mockRejectedValue(new Error("no orchestrator in this test"));
});

describe("employee goal routes", () => {
  it("creates, reads, lists, version-updates, and cancels a personal goal without execution effects", async () => {
    const f = await fixture();
    const createdResponse = await handleEmployeeGoals(request("", "POST", input(f.employee.id)), f.env);
    expect(createdResponse?.status).toBe(201);
    const created = await json<EmployeeGoalDetail & { ok: boolean }>(must(createdResponse));
    expect(created.ok).toBe(true);
    expect(created.goal.state).toBe("planning");
    expect(created.goal.ownerUserId).toBe(alice);
    expect(created.currentPlan.version).toBe(1);
    expect(created.readiness.state).toBe("ready");
    expect(createdResponse?.headers.get("cache-control")).toBe("no-store");

    const listResponse = await handleEmployeeGoals(request("", "GET"), f.env);
    expect(listResponse?.status).toBe(200);
    const list = await json<{ goals: { goal: { goalId: string }; readiness: { state: string } }[] }>(must(listResponse));
    expect(list.goals).toEqual([expect.objectContaining({ goal: expect.objectContaining({ goalId: created.goal.goalId }) })]);

    const updatedResponse = await handleEmployeeGoals(request(`/${created.goal.goalId}/plan`, "POST", {
      expectedRevision: created.goal.revision,
      plan: plan("Revise before any execution exists"),
    }), f.env);
    expect(updatedResponse?.status).toBe(200);
    const updated = await json<EmployeeGoalDetail>(must(updatedResponse));
    expect(updated.goal.currentPlanVersion).toBe(2);
    expect(updated.planVersions.map((version) => version.version)).toEqual([1, 2]);

    const staleResponse = await handleEmployeeGoals(request(`/${created.goal.goalId}/plan`, "POST", {
      expectedRevision: created.goal.revision,
      plan: plan("Stale"),
    }), f.env);
    expect(staleResponse?.status).toBe(409);

    const cancelledResponse = await handleEmployeeGoals(request(`/${created.goal.goalId}/cancel`, "POST", {
      expectedRevision: updated.goal.revision,
      reason: "Owner stopped planning.",
    }), f.env);
    expect(cancelledResponse?.status).toBe(200);
    expect((await json<EmployeeGoalDetail>(must(cancelledResponse))).goal.state).toBe("cancelled");
  });

  it("does not treat a role template as a substitute for exact resource grants", async () => {
    const f = await fixture();
    const requiredPlan = { ...plan(), requiredResources: [{ capabilityId: "repo", resourceId: "github.com/acme/app" }] };
    const response = await handleEmployeeGoals(request("", "POST", input(f.employee.id, { plan: requiredPlan })), f.env);
    expect(response?.status).toBe(201);
    const created = await json<EmployeeGoalDetail>(must(response));
    expect(created.readiness.state).toBe("blocked");
    expect(created.readiness.reasons).toEqual([expect.objectContaining({ code: "required_resource_missing", capabilityId: "repo" })]);
  });

  it("rejects bearer automation, cross-site mutation, non-JSON mutation, oversized source references, and forged versions", async () => {
    const f = await fixture();
    expect((await handleEmployeeGoals(request("", "POST", input(f.employee.id), { authorization: "Bearer token" }), f.env))?.status).toBe(401);
    expect((await handleEmployeeGoals(request("", "POST", input(f.employee.id), { origin: "https://evil.test" }), f.env))?.status).toBe(403);
    expect((await handleEmployeeGoals(new Request("https://worker.test/api/employee-goals", {
      method: "POST", headers: { origin: "https://worker.test", "content-type": "text/plain" }, body: "{}",
    }), f.env))?.status).toBe(415);
    const oversized = input(f.employee.id, {
      materials: [{ id: "large", kind: "manual_fact", reference: "x".repeat(5_000) }],
    });
    expect((await handleEmployeeGoals(request("", "POST", oversized), f.env))?.status).toBe(400);
    expect((await handleEmployeeGoals(request("", "POST", input(f.employee.id, { leadEmployeeVersion: 99 })), f.env))?.status).toBe(400);
  });

  it("derives team scope server-side and hides goals across workspace boundaries", async () => {
    const f = await fixture();
    const workspace = await createTeamWorkspace(f.env, alice, { name: "Team" }, 100);
    const teamOrg = `team:${workspace.workspaceId}`;
    const teamEmployee = await createCustomAgent(f.env, teamOrg, "team-researcher", {
      name: "Team Researcher", instructions: "Research carefully.", roleTemplateId: "research",
    });
    const headers = { "X-Shiba-Workspace": workspace.workspaceId };
    const createdResponse = await handleEmployeeGoals(request("", "POST", input(teamEmployee.id), headers), f.env);
    expect(createdResponse?.status).toBe(201);
    const created = await json<EmployeeGoalDetail>(must(createdResponse));
    expect(created.goal.orgId).toBe(teamOrg);
    expect(created.goal.workspaceId).toBe(workspace.workspaceId);

    const otherWorkspace = await createTeamWorkspace(f.env, "eve@example.test", { name: "Other" }, 200);
    const otherEmployee = await createCustomAgent(f.env, `team:${otherWorkspace.workspaceId}`, "other-researcher", {
      name: "Other Researcher", instructions: "Research carefully.", roleTemplateId: "research",
    });
    const cross = await handleEmployeeGoals(request("", "POST", input(otherEmployee.id), headers), f.env);
    expect(cross?.status).toBe(404);

    auth.userId = "eve@example.test";
    expect((await handleEmployeeGoals(request("", "GET", undefined, headers), f.env))?.status).toBe(404);
    expect((await handleEmployeeGoals(request(`/${created.goal.goalId}`, "GET", undefined, headers), f.env))?.status).toBe(404);
  });

  it("uses employee access levels for team reads and mutations", async () => {
    const f = await fixture();
    const workspace = await createTeamWorkspace(f.env, alice, { name: "Team" }, 100);
    const teamOrg = `team:${workspace.workspaceId}`;
    const teamEmployee = await createCustomAgent(f.env, teamOrg, "team-researcher", {
      name: "Team Researcher", instructions: "Research carefully.", roleTemplateId: "research",
    });
    const invite = await createTeamWorkspaceInvitation(f.env, workspace.workspaceId, alice, { email: bob, role: "member" }, 200);
    await acceptTeamWorkspaceInvitation(f.env, bob, invite.token, 300);
    f.sqlite.prepare("INSERT INTO employee_access(tenant_id,workspace_id,employee_id,principal_kind,principal_id,principal_name,level) VALUES ('self-hosted',?,?,'everyone','*','Everyone','none')")
      .run(workspace.workspaceId, teamEmployee.id);
    f.sqlite.prepare("INSERT INTO employee_access(tenant_id,workspace_id,employee_id,principal_kind,principal_id,principal_name,level) VALUES ('self-hosted',?,?,'user',?,?,'view')")
      .run(workspace.workspaceId, teamEmployee.id, bob, bob);
    const headers = { "X-Shiba-Workspace": workspace.workspaceId };
    const createdResponse = await handleEmployeeGoals(request("", "POST", input(teamEmployee.id), headers), f.env);
    const created = await json<EmployeeGoalDetail>(must(createdResponse));
    expect(createdResponse?.status).toBe(201);

    auth.userId = bob;
    expect((await handleEmployeeGoals(request(`/${created.goal.goalId}`, "GET", undefined, headers), f.env))?.status).toBe(200);
    expect((await handleEmployeeGoals(request("", "POST", input(teamEmployee.id), headers), f.env))?.status).toBe(403);
    expect((await handleEmployeeGoals(request(`/${created.goal.goalId}/plan`, "POST", {
      expectedRevision: created.goal.revision,
      plan: plan("Bob cannot mutate"),
    }, headers), f.env))?.status).toBe(403);
    const list = await json<{ goals: unknown[] }>(must(await handleEmployeeGoals(request("", "GET", undefined, headers), f.env)));
    expect(list.goals).toHaveLength(1);
  });


  it("requests approval-backed artifact execution, freezes goal context, and links the exact approval/run pair", async () => {
    const f = await fixture();
    const createdResponse = await handleEmployeeGoals(request("", "POST", input(f.employee.id, {
      materials: [{ id: "brief", kind: "manual_fact", reference: "Audience is founders." }],
    })), f.env);
    const created = await json<EmployeeGoalDetail>(must(createdResponse));
    const response = await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", {
      expectedRevision: created.goal.revision,
    }), f.env);
    expect(response?.status).toBe(200);
    const body = await json<EmployeeGoalDetail & { approvalId: string; runId: string; deduped: boolean }>(must(response));
    expect(body.approvalId).toBe("approval-1");
    expect(body.runId).toBe("agent-tool:approval-1");
    expect(body.goal.state).toBe("awaiting_approval");
    expect(body.links).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "approval", approvalId: "approval-1" }),
      expect.objectContaining({ kind: "run", runId: "agent-tool:approval-1" }),
    ]));
    expect(runQueue.queue).toHaveBeenCalledTimes(1);
    const queuedInput = runQueue.queue.mock.calls[0]?.[2] as {
      task: string; customAgentId: string; profileVersion: number; commandId: string;
      executionTarget: { kind: string; expectedDeliverables: string[] };
    };
    expect(queuedInput.customAgentId).toBe(f.employee.id);
    expect(queuedInput.profileVersion).toBe(1);
    expect(queuedInput.commandId).toBe(`employee-goal:${created.goal.goalId}:r${created.goal.revision}`);
    expect(queuedInput.executionTarget).toMatchObject({ kind: "artifact-workspace", expectedDeliverables: ["research/report.md", "research/sources.json"] });
    expect(queuedInput.task).toContain("Produce a sourced research brief.");
    expect(queuedInput.task).toContain("Audience is founders.");
    expect(queuedInput.task).toContain("Claims have sources.");
    expect(queuedInput.task).toContain("not authority to publish, send, delete");

    const replay = await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", {
      expectedRevision: created.goal.revision,
    }), f.env);
    expect(replay?.status).toBe(200);
    const replayed = await json<EmployeeGoalDetail & { deduped: boolean }>(must(replay));
    expect(replayed.deduped).toBe(true);
    expect(replayed.links).toHaveLength(2);
    expect(runQueue.queue).toHaveBeenCalledTimes(1);
  });


  it("fails closed when team execution signing is unavailable", async () => {
    const f = await fixture();
    const workspace = await createTeamWorkspace(f.env, alice, { name: "Team" }, 100);
    const teamOrg = `team:${workspace.workspaceId}`;
    const teamEmployee = await createCustomAgent(f.env, teamOrg, "team-researcher-signing", {
      name: "Team Researcher", instructions: "Research carefully.", roleTemplateId: "research",
    });
    const headers = { "X-Shiba-Workspace": workspace.workspaceId };
    const created = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", input(teamEmployee.id), headers), f.env)));
    delete (f.env as { INTERNAL_SIGNING_KEY?: string }).INTERNAL_SIGNING_KEY;
    const detail = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request(`/${created.goal.goalId}`, "GET", undefined, headers), f.env)));
    expect(detail.readiness.state).toBe("blocked");
    expect(detail.readiness.reasons).toEqual([expect.objectContaining({ code: "unsupported_requirement", message: expect.stringContaining("internal signing key") })]);
    const response = await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", {
      expectedRevision: created.goal.revision,
    }, headers), f.env);
    expect(response?.status).toBe(409);
    expect(await json<{ code?: string }>(must(response))).toMatchObject({ code: "goal_not_ready" });
    expect(runQueue.queue).not.toHaveBeenCalled();
  });

  it("requests team artifact execution through an exact shared-room handoff and dedupes retries", async () => {
    const f = await fixture();
    const workspace = await createTeamWorkspace(f.env, alice, { name: "Team" }, 100);
    const invite = await createTeamWorkspaceInvitation(f.env, workspace.workspaceId, alice, { email: bob, role: "member" }, 150);
    await acceptTeamWorkspaceInvitation(f.env, bob, invite.token, 160);
    const teamOrg = `team:${workspace.workspaceId}`;
    const teamEmployee = await createCustomAgent(f.env, teamOrg, "team-researcher-execute", {
      name: "Team Researcher", instructions: "Research carefully.", roleTemplateId: "research",
    });
    f.sqlite.prepare("INSERT INTO employee_access(tenant_id,workspace_id,employee_id,principal_kind,principal_id,principal_name,level) VALUES ('self-hosted',?,?,'user',?,?,'chat')")
      .run(workspace.workspaceId, teamEmployee.id, bob, bob);
    const headers = { "X-Shiba-Workspace": workspace.workspaceId };
    const created = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", input(teamEmployee.id, {
      materials: [{ id: "brief", kind: "manual_fact", reference: "Audience is operators." }],
    }), headers), f.env)));
    const sessionHeaders = {
      ...headers,
      cookie: "shiba-session=test-session",
      "cf-access-authenticated-user-email": alice,
    };
    const response = await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", {
      expectedRevision: created.goal.revision,
    }, sessionHeaders), f.env);
    expect(response?.status).toBe(200);
    const body = await json<EmployeeGoalDetail & { approvalId: string; runId: string; roomId: string; roomHandoffId: string; deduped: boolean }>(must(response));
    expect(body).toMatchObject({
      approvalId: "approval-1",
      runId: "agent-tool:approval-1",
      deduped: false,
    });
    expect(body.roomId).toMatch(/^room_[a-f0-9]{24}$/);
    expect(body.roomHandoffId).toMatch(/^goal_[a-f0-9]{32}$/);
    const publicMetadataSeed = createHash("sha256").update([
      "shiba-team-goal-execution/v1",
      workspace.workspaceId,
      created.goal.goalId,
      String(created.goal.revision),
    ].join("\n")).digest("hex");
    expect(body.roomId).not.toBe(`room_${publicMetadataSeed.slice(0, 24)}`);
    expect(body.roomHandoffId).not.toBe(`goal_${publicMetadataSeed.slice(24, 56)}`);
    expect(body.goal.state).toBe("awaiting_approval");
    expect(body.execution).toMatchObject({
      approvalId: "approval-1",
      runId: "agent-tool:approval-1",
      roomId: body.roomId,
      roomHandoffId: body.roomHandoffId,
    });
    expect(runQueue.queue).toHaveBeenCalledTimes(1);
    const queuedRequest = runQueue.queue.mock.calls[0]?.[0] as Request;
    expect(queuedRequest.headers.get("cookie")).toBe("shiba-session=test-session");
    expect(queuedRequest.headers.get("cf-access-authenticated-user-email")).toBe(alice);
    expect(queuedRequest.headers.get("x-shiba-workspace")).toBe(workspace.workspaceId);
    expect(queuedRequest.headers.get("authorization")).toBeNull();
    expect(queuedRequest.headers.get("x-shiba-agent-principal")).toBeNull();
    const queuedInput = runQueue.queue.mock.calls[0]?.[2] as {
      task: string; customAgentId: string; profileVersion: number; commandId: string;
      collaborationHandoffId: string; executorAgentName: string;
      executionTarget: { kind: string; expectedDeliverables: string[] };
    };
    expect(queuedInput).toMatchObject({
      customAgentId: teamEmployee.id,
      profileVersion: 1,
      commandId: body.roomHandoffId,
      collaborationHandoffId: body.roomHandoffId,
    });
    expect(queuedInput.executorAgentName).toMatch(new RegExp(`^web:${alice.replace(/[.@]/g, "\\$&")}:[0-9a-f-]{36}$`));
    expect(queuedInput.executionTarget).toMatchObject({ kind: "artifact-workspace", expectedDeliverables: ["research/report.md", "research/sources.json"] });
    expect(queuedInput.task).toContain("Produce a sourced research brief.");
    expect(queuedInput.task).toContain("Audience is operators.");

    const handoff = f.sqlite.prepare(`SELECT room_id,handoff_id,task_id,sender_user_id,sender_actor_id,recipient_user_id,recipient_actor_id,profile_version,approval_id,run_id,remaining_budget,granted_capabilities_json
      FROM collaboration_handoffs WHERE handoff_id=?`).get(body.roomHandoffId) as Record<string, unknown>;
    expect(handoff).toMatchObject({
      room_id: body.roomId,
      handoff_id: body.roomHandoffId,
      sender_user_id: alice,
      sender_actor_id: `human:${alice}`,
      recipient_user_id: alice,
      recipient_actor_id: `agent:${teamEmployee.id}`,
      profile_version: 1,
      approval_id: "approval-1",
      run_id: "agent-tool:approval-1",
      remaining_budget: 0,
    });
    expect(JSON.parse(String(handoff.granted_capabilities_json))).toEqual(["room.read", "message.send"]);
    expect((f.sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_memberships WHERE room_id=? AND status='active'").get(body.roomId) as { count: number }).count).toBe(2);

    const replay = await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", {
      expectedRevision: created.goal.revision,
    }, sessionHeaders), f.env);
    expect(replay?.status).toBe(200);
    const replayed = await json<EmployeeGoalDetail & { approvalId: string; runId: string; deduped: boolean }>(must(replay));
    expect(replayed).toMatchObject({
      approvalId: "approval-1",
      runId: "agent-tool:approval-1",
      deduped: true,
    });
    expect(replayed.execution).toMatchObject({
      approvalId: "approval-1",
      runId: "agent-tool:approval-1",
      roomId: body.roomId,
      roomHandoffId: body.roomHandoffId,
    });
    expect(runQueue.queue).toHaveBeenCalledTimes(1);

    auth.userId = bob;
    const crossMemberReplay = await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", {
      expectedRevision: created.goal.revision,
    }, headers), f.env);
    expect(crossMemberReplay?.status).toBe(200);
    const crossMemberReplayBody = await json<EmployeeGoalDetail & { approvalId: string; deduped: boolean; roomId?: string }>(must(crossMemberReplay));
    expect(crossMemberReplayBody).toMatchObject({ approvalId: "approval-1", deduped: true });
    expect(crossMemberReplayBody.roomId).toBeUndefined();
    expect(crossMemberReplayBody.execution?.roomId).toBeUndefined();
    expect(crossMemberReplayBody.execution?.roomHandoffId).toBeUndefined();
    expect(runQueue.queue).toHaveBeenCalledTimes(1);

    auth.userId = alice;
    const executorAgentName = queuedInput.executorAgentName;
    routing.getAgentByName.mockResolvedValue({
      fetch: vi.fn(async (input: string | Request) => requestUrl(input).includes("/api/approvals/approval-1")
        ? Response.json({
            approval: {
              approvalId: "approval-1",
              status: "approved",
              threadKey: executorAgentName,
              collaborationHandoffId: body.roomHandoffId,
              customAgentId: teamEmployee.id,
              customAgentVersion: 1,
            },
          })
        : Response.json({
            run: {
              runId: "agent-tool:approval-1",
              status: "completed",
              summary: "Shared draft captured.",
              collaborationHandoffId: body.roomHandoffId,
              customAgentId: teamEmployee.id,
              customAgentVersion: 1,
              deliverables: [
                { path: "research/report.md", mediaType: "text/markdown", bytes: 20, sha256: "a".repeat(64), review: { status: "approved" } },
                { path: "research/sources.json", mediaType: "application/json", bytes: 20, sha256: "b".repeat(64), review: { status: "approved" } },
              ],
            },
          })),
    });
    const projected = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request(`/${created.goal.goalId}`, "GET", undefined, headers), f.env)));
    expect(routing.getAgentByName).toHaveBeenCalledWith(f.env.WorkOrchestrator, executorAgentName);
    expect(projected.execution).toMatchObject({
      state: "completed",
      runStatus: "completed",
      summary: "Shared draft captured.",
      roomId: body.roomId,
      roomHandoffId: body.roomHandoffId,
    });

    auth.userId = bob;
    const viewer = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request(`/${created.goal.goalId}`, "GET", undefined, headers), f.env)));
    expect(viewer.execution?.state).toBe("completed");
    expect(viewer.execution?.summary).toBeUndefined();
    expect(viewer.execution?.deliverables).toBeUndefined();
    expect(viewer.execution?.roomId).toBeUndefined();
    expect(viewer.execution?.roomHandoffId).toBeUndefined();
    expect(viewer.links.some((link) => link.kind === "room_handoff")).toBe(false);
  });

  it("projects linked run evidence into goal review and terminal states", async () => {
    const f = await fixture();
    const created = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", input(f.employee.id)), f.env)));
    auth.userId = "Alice@Example.Test";
    await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", { expectedRevision: created.goal.revision }), f.env);
    let reviewStatus: "pending_review" | "approved" = "pending_review";
    const fetchStub = vi.fn(async (input: string | Request) => {
      if (requestUrl(input).includes("/api/approvals/approval-1")) {
        return Response.json({ approval: { approvalId: "approval-1", status: "approved" } });
      }
      return Response.json({
        run: {
          runId: "agent-tool:approval-1",
          status: "completed",
          summary: "Draft captured.",
          deliverables: [{
            path: "research/report.md", mediaType: "text/markdown", bytes: 20, sha256: "a".repeat(64),
            review: { status: reviewStatus },
          }, {
            path: "research/sources.json", mediaType: "application/json", bytes: 20, sha256: "b".repeat(64),
            review: { status: reviewStatus },
          }],
        },
      });
    });
    routing.getAgentByName.mockResolvedValue({ fetch: fetchStub });

    const awaitingReviewResponse = await handleEmployeeGoals(request(`/${created.goal.goalId}`, "GET"), f.env);
    expect(routing.getAgentByName).toHaveBeenCalledWith(f.env.WorkOrchestrator, "Alice@Example.Test");
    expect(awaitingReviewResponse?.status).toBe(200);
    const awaitingReview = await json<EmployeeGoalDetail>(must(awaitingReviewResponse));
    expect(awaitingReview.goal.state).toBe("awaiting_review");
    expect(awaitingReview.execution).toMatchObject({ state: "awaiting_review", runStatus: "completed", summary: "Draft captured." });
    expect(awaitingReview.execution?.deliverables).toHaveLength(2);

    reviewStatus = "approved";
    const completedResponse = await handleEmployeeGoals(request(`/${created.goal.goalId}`, "GET"), f.env);
    const completed = await json<EmployeeGoalDetail>(must(completedResponse));
    expect(completed.goal.state).toBe("completed");
    expect(completed.execution?.state).toBe("completed");
  });

  it("projects a failed run's preserved technical detail beside its plain-language error", async () => {
    const f = await fixture();
    const created = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", input(f.employee.id)), f.env)));
    await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", { expectedRevision: created.goal.revision }), f.env);
    routing.getAgentByName.mockResolvedValue({
      fetch: vi.fn(async (input: string | Request) => requestUrl(input).includes("/api/approvals/approval-1")
        ? Response.json({ approval: { approvalId: "approval-1", status: "approved" } })
        : Response.json({
          run: {
            runId: "agent-tool:approval-1",
            status: "error",
            error: "The provider key didn't work — check it in Settings and try again.",
            errorDetail: "401 Unauthorized: invalid x-api-key sk-ant-abcdefghijklmnopqrstuvwxyz",
          },
        })),
    });
    const body = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request(`/${created.goal.goalId}`, "GET"), f.env)));
    expect(body.execution?.error).toBe("The provider key didn't work — check it in Settings and try again.");
    expect(body.execution?.errorDetail).toBe("401 Unauthorized: invalid x-api-key [redacted]");
  });

  it("returns a rejected approval to planning without erasing immutable lineage", async () => {
    const f = await fixture();
    const created = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", input(f.employee.id)), f.env)));
    await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", { expectedRevision: created.goal.revision }), f.env);
    routing.getAgentByName.mockResolvedValue({
      fetch: vi.fn(async (input: string | Request) => requestUrl(input).includes("/api/approvals/approval-1")
        ? Response.json({ approval: { approvalId: "approval-1", status: "rejected" } })
        : Response.json({ error: "Run not found." }, { status: 404 })),
    });
    const response = await handleEmployeeGoals(request(`/${created.goal.goalId}`, "GET"), f.env);
    const body = await json<EmployeeGoalDetail>(must(response));
    expect(body.goal.state).toBe("planning");
    expect(body.execution?.state).toBe("approval_rejected");
    expect(body.links).toHaveLength(2);
  });

  it("refuses execution for unready goals, unsupported lanes, and stale revisions without queueing", async () => {
    const f = await fixture();
    const createdResponse = await handleEmployeeGoals(request("", "POST", input(f.employee.id)), f.env);
    const created = await json<EmployeeGoalDetail>(must(createdResponse));
    expect((await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", {
      expectedRevision: created.goal.revision + 1,
    }), f.env))?.status).toBe(409);

    const blockedResponse = await handleEmployeeGoals(request("", "POST", input(f.employee.id, {
      plan: { ...plan(), requiredResources: [{ capabilityId: "web", resourceId: "search" }] },
    })), f.env);
    const blocked = await json<EmployeeGoalDetail>(must(blockedResponse));
    const notReady = await handleEmployeeGoals(request(`/${blocked.goal.goalId}/execute`, "POST", {
      expectedRevision: blocked.goal.revision,
    }), f.env);
    expect(notReady?.status).toBe(409);
    expect(await json<{ code?: string }>(must(notReady))).toMatchObject({ code: "goal_not_ready" });

    const laneResponse = await handleEmployeeGoals(request("", "POST", input(f.employee.id, {
      plan: { ...plan(), executionLaneKind: "repository" },
    })), f.env);
    expect(laneResponse?.status).toBe(201);
    const laneGoal = await json<EmployeeGoalDetail>(must(laneResponse));
    const laneResult = await handleEmployeeGoals(request(`/${laneGoal.goal.goalId}/execute`, "POST", {
      expectedRevision: laneGoal.goal.revision,
    }), f.env);
    expect(laneResult?.status).toBe(409);
    expect(runQueue.queue).not.toHaveBeenCalled();

    const workspace = await createTeamWorkspace(f.env, alice, { name: "Team" }, 100);
    const teamOrg = `team:${workspace.workspaceId}`;
    const teamEmployee = await createCustomAgent(f.env, teamOrg, "team-engineer-execute", {
      name: "Team Engineer", instructions: "Make focused repository changes.", roleTemplateId: "engineering",
    });
    const headers = { "X-Shiba-Workspace": workspace.workspaceId };
    const teamCreated = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", repositoryInput(teamEmployee.id), headers), f.env)));
    const teamResult = await handleEmployeeGoals(request(`/${teamCreated.goal.goalId}/execute`, "POST", {
      expectedRevision: teamCreated.goal.revision,
    }, headers), f.env);
    expect(teamResult?.status).toBe(409);
    expect(await json<{ code?: string }>(must(teamResult))).toMatchObject({ code: "lane_unimplemented" });
    expect(runQueue.queue).not.toHaveBeenCalled();
  });

  it("requests approval-backed repository execution with exact frozen inputs, dedupes retries, and preserves hash coverage", async () => {
    const f = await fixture();
    const created = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", repositoryInput(f.engineer.id)), f.env)));
    expect(created.readiness.state).toBe("ready");
    const response = await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", {
      expectedRevision: created.goal.revision,
    }), f.env);
    expect(response?.status).toBe(200);
    const body = await json<EmployeeGoalDetail & { approvalId: string; runId: string; deduped: boolean }>(must(response));
    expect(body).toMatchObject({ approvalId: "approval-1", runId: "agent-tool:approval-1", deduped: false });
    expect(body.goal.state).toBe("awaiting_approval");
    expect(body.links).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "approval", approvalId: "approval-1" }),
      expect.objectContaining({ kind: "run", runId: "agent-tool:approval-1" }),
    ]));
    const queuedInput = runQueue.queue.mock.calls[0]?.[2] as {
      task: string; repoUrl?: string; expectedDeliverables?: string[]; customAgentId: string; profileVersion: number; commandId: string;
      executionTarget: { kind: "repository"; repoUrl: string; baseBranch: string };
    };
    expect(queuedInput).toMatchObject({
      repoUrl: repositoryTarget.repoUrl,
      expectedDeliverables: ["reports/fix.md"],
      customAgentId: f.engineer.id,
      profileVersion: 1,
      commandId: `employee-goal:${created.goal.goalId}:r${created.goal.revision}`,
      executionTarget: { kind: "repository", ...repositoryTarget },
    });
    expect(queuedInput.task).toContain(`Repository target, exactly: ${repositoryTarget.repoUrl} (base branch ${repositoryTarget.baseBranch})`);
    const frozenInput = {
      repoUrl: queuedInput.repoUrl ?? "",
      task: queuedInput.task,
      baseBranch: queuedInput.executionTarget.baseBranch,
      publishPullRequest: false,
      executionTarget: queuedInput.executionTarget,
      expectedDeliverables: queuedInput.expectedDeliverables,
      customAgentId: queuedInput.customAgentId,
      customAgentVersion: queuedInput.profileVersion,
    };
    const frozenHash = runInputHash(frozenInput);
    expect(frozenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(runInputHash({ ...frozenInput, baseBranch: "release" })).not.toBe(frozenHash);
    expect(runInputHash({ ...frozenInput, executionTarget: { ...queuedInput.executionTarget, repoUrl: "https://github.com/acme/other" } })).not.toBe(frozenHash);
    expect(runInputHash({ ...frozenInput, expectedDeliverables: ["reports/other.md"] })).not.toBe(frozenHash);

    const replay = await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", {
      expectedRevision: created.goal.revision,
    }), f.env);
    expect(replay?.status).toBe(200);
    expect((await json<EmployeeGoalDetail & { deduped: boolean }>(must(replay))).deduped).toBe(true);
    expect(runQueue.queue).toHaveBeenCalledTimes(1);
  });

  it("projects repository diff, changed files, test evidence, and review state across reloads", async () => {
    const f = await fixture();
    const created = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", repositoryInput(f.engineer.id)), f.env)));
    await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", { expectedRevision: created.goal.revision }), f.env);
    let reviewStatus: "pending_review" | "approved" = "pending_review";
    routing.getAgentByName.mockResolvedValue({
      fetch: vi.fn(async (input: string | Request) => requestUrl(input).includes("/api/approvals/approval-1")
        ? Response.json({ approval: { approvalId: "approval-1", status: "approved" } })
        : Response.json({
            run: {
              runId: "agent-tool:approval-1",
              status: "completed",
              summary: "Fixed and verified.",
              diff: "diff --git a/reports/fix.md b/reports/fix.md\n+fix",
              changedFiles: ["reports/fix.md"],
              testEvidence: { command: "pnpm test", exitCode: 0, outputTail: "1 passed" },
              deliverables: [{
                path: "reports/fix.md", mediaType: "text/markdown", bytes: 20, sha256: "c".repeat(64),
                review: { status: reviewStatus },
              }],
            },
          })),
    });
    const firstRead = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request(`/${created.goal.goalId}`, "GET"), f.env)));
    expect(firstRead.goal.state).toBe("awaiting_review");
    expect(firstRead.execution).toMatchObject({
      state: "awaiting_review",
      diff: "diff --git a/reports/fix.md b/reports/fix.md\n+fix",
      changedFiles: ["reports/fix.md"],
      testEvidence: { command: "pnpm test", exitCode: 0, outputTail: "1 passed" },
    });
    expect(firstRead.execution?.deliverables?.[0]?.review?.status).toBe("pending_review");
    expect(firstRead.links).toHaveLength(2);

    reviewStatus = "approved";
    const reloaded = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request(`/${created.goal.goalId}`, "GET"), f.env)));
    expect(reloaded.goal.state).toBe("completed");
    expect(reloaded.execution?.state).toBe("completed");
    expect(reloaded.links).toEqual(firstRead.links);
    expect(reloaded.planVersions.map((version) => version.version)).toEqual([1]);
  });

  it("returns a rejected repository approval to planning and requires a fresh approval for altered scope", async () => {
    const f = await fixture();
    runQueue.queue
      .mockImplementationOnce(async () => Response.json({ ok: true, approvalId: "approval-1" }))
      .mockImplementationOnce(async () => Response.json({ ok: true, approvalId: "approval-2" }));
    const created = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", repositoryInput(f.engineer.id)), f.env)));
    await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", { expectedRevision: created.goal.revision }), f.env);
    routing.getAgentByName.mockResolvedValue({
      fetch: vi.fn(async (input: string | Request) => requestUrl(input).includes("/api/approvals/approval-1")
        ? Response.json({ approval: { approvalId: "approval-1", status: "rejected" } })
        : Response.json({ error: "Run not found." }, { status: 404 })),
    });
    const rejected = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request(`/${created.goal.goalId}`, "GET"), f.env)));
    expect(rejected.goal.state).toBe("planning");
    expect(rejected.execution?.state).toBe("approval_rejected");

    const edited = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request(`/${created.goal.goalId}/plan`, "POST", {
      expectedRevision: rejected.goal.revision,
      plan: repositoryPlan("Fix the approved issue on the release branch", {
        repository: { repoUrl: repositoryTarget.repoUrl, baseBranch: "release" },
      }),
    }), f.env)));
    expect(edited.goal.currentPlanVersion).toBe(2);
    const second = await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", {
      expectedRevision: edited.goal.revision,
    }), f.env);
    expect(second?.status).toBe(200);
    const secondBody = await json<EmployeeGoalDetail & { approvalId: string }>(must(second));
    expect(secondBody.approvalId).toBe("approval-2");
    expect(secondBody.links).toHaveLength(4);
    expect(secondBody.links.at(-2)).toEqual(expect.objectContaining({ kind: "approval", approvalId: "approval-2" }));
    const secondQueue = runQueue.queue.mock.calls[1]?.[2] as { commandId: string; executionTarget: { baseBranch: string } };
    expect(secondQueue.executionTarget.baseBranch).toBe("release");
    expect(secondQueue.commandId).toBe(`employee-goal:${created.goal.goalId}:r${edited.goal.revision}`);
    expect(secondQueue.commandId).not.toBe(`employee-goal:${created.goal.goalId}:r${created.goal.revision}`);
  });

  it("cancels a repository goal before execution and then refuses execution", async () => {
    const f = await fixture();
    const created = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", repositoryInput(f.engineer.id)), f.env)));
    const cancelled = await handleEmployeeGoals(request(`/${created.goal.goalId}/cancel`, "POST", {
      expectedRevision: created.goal.revision,
      reason: "Repository work no longer needed.",
    }), f.env);
    expect(cancelled?.status).toBe(200);
    expect((await json<EmployeeGoalDetail>(must(cancelled))).goal.state).toBe("cancelled");
    const execute = await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", {
      expectedRevision: created.goal.revision,
    }), f.env);
    expect(execute?.status).toBe(409);
    expect(runQueue.queue).not.toHaveBeenCalled();
  });

  it("denies personal repository goals across owners and keeps supplied-events closed", async () => {
    const f = await fixture();
    const created = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", repositoryInput(f.engineer.id)), f.env)));
    auth.userId = bob;
    expect((await handleEmployeeGoals(request(`/${created.goal.goalId}`, "GET"), f.env))?.status).toBe(404);
    expect((await handleEmployeeGoals(request("", "GET"), f.env))?.status).toBe(200);
    const list = await json<{ goals: unknown[] }>(must(await handleEmployeeGoals(request("", "GET"), f.env)));
    expect(list.goals).toEqual([]);
    expect((await handleEmployeeGoals(request(`/${created.goal.goalId}/plan`, "POST", {
      expectedRevision: created.goal.revision,
      plan: repositoryPlan("Bob cannot edit"),
    }), f.env))?.status).toBe(404);
    expect((await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", {
      expectedRevision: created.goal.revision,
    }), f.env))?.status).toBe(404);
    expect((await handleEmployeeGoals(request(`/${created.goal.goalId}/cancel`, "POST", {
      expectedRevision: created.goal.revision,
    }), f.env))?.status).toBe(404);
    expect(runQueue.queue).not.toHaveBeenCalled();

    auth.userId = alice;
    const operations = await createCustomAgent(f.env, "self-hosted", "operator", {
      name: "Operator", instructions: "Write operations runbooks.", roleTemplateId: "operations",
    });
    const supplied = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", input(operations.id, {
      deliverableContract: { kind: "workspace-files", requiredPaths: ["operations/runbook.md"] },
      plan: { summary: "Triage supplied events", executionLaneKind: "supplied-events", tasks: [], requiredResources: [], questions: [] },
    })), f.env)));
    const closed = await handleEmployeeGoals(request(`/${supplied.goal.goalId}/execute`, "POST", {
      expectedRevision: supplied.goal.revision,
    }), f.env);
    expect(closed?.status).toBe(409);
    expect(runQueue.queue).not.toHaveBeenCalled();
  });

  it("validates handoff links through the same workspace and reports not-found honestly", async () => {
    const f = await fixture();
    const createdResponse = await handleEmployeeGoals(request("", "POST", input(f.employee.id)), f.env);
    const created = await json<EmployeeGoalDetail>(must(createdResponse));
    const response = await handleEmployeeGoals(request(`/${created.goal.goalId}/links/handoff`, "POST", {
      expectedRevision: created.goal.revision,
      handoffId: "hf_missing",
    }), f.env);
    expect(response?.status).toBe(404);
    expect(await json<{ code?: string }>(must(response))).toMatchObject({ code: "handoff_not_found" });
  });

  function completedGoalRun(runId: string, createdAt: number, reportSha: string) {
    return {
      runId, createdAt, status: "completed", sandboxId: `sbx-${runId}`,
      expectedDeliverables: ["research/report.md", "research/sources.json"],
      deliverables: [{
        path: "research/report.md", mediaType: "text/markdown; charset=utf-8", bytes: 20, sha256: reportSha,
        artifactId: `artifact_${runId.slice(-1).repeat(32)}`, version: 1, sourceRunId: runId,
        review: { status: "approved", revision: 1 }, content: "private body",
      }, {
        path: "research/sources.json", mediaType: "application/json; charset=utf-8", bytes: 20, sha256: "b".repeat(64),
      }],
    };
  }

  it("derives deliverable versions across a follow-up goal's runs without exposing bodies", async () => {
    const f = await fixture();
    runQueue.queue
      .mockImplementationOnce(async () => Response.json({ ok: true, approvalId: "approval-1" }))
      .mockImplementationOnce(async () => Response.json({ ok: true, approvalId: "approval-2" }));
    const parent = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", input(f.employee.id)), f.env)));
    await handleEmployeeGoals(request(`/${parent.goal.goalId}/execute`, "POST", { expectedRevision: parent.goal.revision }), f.env);
    const child = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", input(f.employee.id, { parentGoalId: parent.goal.goalId })), f.env)));
    await handleEmployeeGoals(request(`/${child.goal.goalId}/execute`, "POST", { expectedRevision: child.goal.revision }), f.env);
    const runs: Record<string, unknown> = {
      "agent-tool:approval-1": completedGoalRun("agent-tool:approval-1", 1_000, "a".repeat(64)),
      "agent-tool:approval-2": completedGoalRun("agent-tool:approval-2", 2_000, "c".repeat(64)),
    };
    routing.getAgentByName.mockResolvedValue({
      fetch: vi.fn(async (url: string) => {
        const run = runs[decodeURIComponent(url.split("/api/runs/")[1] ?? "")];
        return run ? Response.json({ run }) : Response.json({ error: "Run not found." }, { status: 404 });
      }),
    });

    const response = await handleEmployeeGoals(request(`/${child.goal.goalId}/deliverable-versions`, "GET"), f.env);
    expect(response?.status).toBe(200);
    const raw = await must(response).text();
    expect(raw).not.toContain("private body");
    const body = JSON.parse(raw) as { lineageGoalIds: string[]; deliverables: { path: string; textDiffable: boolean; versions: Record<string, unknown>[] }[] };
    expect(body.lineageGoalIds).toEqual([parent.goal.goalId, child.goal.goalId]);
    const report = body.deliverables.find((item) => item.path === "research/report.md");
    expect(report?.textDiffable).toBe(true);
    expect(report?.versions).toEqual([
      expect.objectContaining({ version: 1, goalId: parent.goal.goalId, runId: "agent-tool:approval-1", index: 0, sha256: "a".repeat(64), artifactVersion: 1, reviewStatus: "approved", downloadPath: "/api/runs/agent-tool%3Aapproval-1/deliverables/0" }),
      expect.objectContaining({ version: 2, goalId: child.goal.goalId, runId: "agent-tool:approval-2", index: 0, sha256: "c".repeat(64), artifactVersion: 1 }),
    ]);
    expect(body.deliverables.find((item) => item.path === "research/sources.json")?.versions.map((item) => item.reviewStatus)).toEqual(["pending_review", "pending_review"]);
  });

  it("returns 503 when a linked run lookup fails", async () => {
    const f = await fixture();
    const created = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", input(f.employee.id)), f.env)));
    await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", { expectedRevision: created.goal.revision }), f.env);
    routing.getAgentByName.mockResolvedValue({
      fetch: vi.fn(async () => new Response(null, { status: 500 })),
    });

    const response = await handleEmployeeGoals(request(`/${created.goal.goalId}/deliverable-versions`, "GET"), f.env);
    expect(response?.status).toBe(503);
    expect(await must(response).json()).toMatchObject({ code: "versions_unavailable" });
  });

  it.each([
    ["a rejected lookup", async () => { throw new Error("Run store unavailable"); }],
    ["invalid JSON", async () => new Response("Invalid JSON")],
    ["a mismatched run", async () => Response.json({ run: completedGoalRun("other-run", 1_000, "a".repeat(64)) })],
  ] as const)("does not return a renumbered history after %s for an ancestor run", async (_failure, ancestorResponse) => {
    const f = await fixture();
    runQueue.queue
      .mockImplementationOnce(async () => Response.json({ ok: true, approvalId: "approval-1" }))
      .mockImplementationOnce(async () => Response.json({ ok: true, approvalId: "approval-2" }));
    const parent = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", input(f.employee.id)), f.env)));
    await handleEmployeeGoals(request(`/${parent.goal.goalId}/execute`, "POST", { expectedRevision: parent.goal.revision }), f.env);
    const child = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", input(f.employee.id, { parentGoalId: parent.goal.goalId })), f.env)));
    await handleEmployeeGoals(request(`/${child.goal.goalId}/execute`, "POST", { expectedRevision: child.goal.revision }), f.env);
    routing.getAgentByName.mockResolvedValue({
      fetch: vi.fn(async (url: string) => {
        const runId = decodeURIComponent(url.split("/api/runs/")[1] ?? "");
        if (runId === "agent-tool:approval-1") return ancestorResponse();
        return Response.json({ run: completedGoalRun(runId, 2_000, "c".repeat(64)) });
      }),
    });

    const response = must(await handleEmployeeGoals(request(`/${child.goal.goalId}/deliverable-versions`, "GET"), f.env));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "Deliverable versions are temporarily unavailable.",
      code: "versions_unavailable",
    });
  });

  it("returns 404 for another owner's deliverable versions and omits runs outside the owner's run store", async () => {
    const f = await fixture();
    const created = await json<EmployeeGoalDetail>(must(await handleEmployeeGoals(request("", "POST", input(f.employee.id)), f.env)));
    await handleEmployeeGoals(request(`/${created.goal.goalId}/execute`, "POST", { expectedRevision: created.goal.revision }), f.env);
    const fetchStub = vi.fn(async () => Response.json({ error: "Run not found." }, { status: 404 }));
    routing.getAgentByName.mockResolvedValue({ fetch: fetchStub });

    auth.userId = bob;
    expect((await handleEmployeeGoals(request(`/${created.goal.goalId}/deliverable-versions`, "GET"), f.env))?.status).toBe(404);
    expect(fetchStub).not.toHaveBeenCalled();

    auth.userId = alice;
    const response = await handleEmployeeGoals(request(`/${created.goal.goalId}/deliverable-versions`, "GET"), f.env);
    expect(response?.status).toBe(200);
    expect(routing.getAgentByName).toHaveBeenCalledWith(f.env.WorkOrchestrator, alice);
    const body = await json<{ deliverables: { versions: unknown[] }[] }>(must(response));
    expect(body.deliverables.every((item) => item.versions.length === 0)).toBe(true);
  });
});

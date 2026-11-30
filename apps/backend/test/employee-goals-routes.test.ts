import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EmployeeGoalCreateInput, EmployeeGoalDetail, EmployeeGoalPlan } from "@shiba/shared";
import type { Env } from "../src/env.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { handleEmployeeGoals } from "../src/employee-goals-routes.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const auth = vi.hoisted(() => ({ userId: "alice@example.test", authorized: true }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => auth.authorized),
  resolveUserId: vi.fn(async () => auth.userId),
}));

const alice = "alice@example.test";
const bob = "bob@example.test";

function plan(summary = "Research the brief"): EmployeeGoalPlan {
  return { summary, executionLaneKind: "artifact-workspace", tasks: [], requiredResources: [], questions: [] };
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
  const env = { AGENT_AUDIT: database, AI_GATEWAY_TOKEN: "configured" } as unknown as Env;
  const employee = await createCustomAgent(env, "self-hosted", "researcher", {
    name: "Researcher", instructions: "Research carefully.", roleTemplateId: "research",
  });
  return { env, sqlite, employee };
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
beforeEach(() => { auth.userId = alice; auth.authorized = true; });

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
});

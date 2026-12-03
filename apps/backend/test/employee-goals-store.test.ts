import { describe, expect, it } from "vitest";
import type { EmployeeGoalCreateInput, EmployeeGoalPlan } from "@shiba/shared";
import type { AuditEnv } from "../src/audit.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import {
  cancelEmployeeGoal,
  createEmployeeGoal,
  linkEmployeeGoalExecution,
  linkEmployeeGoalHandoff,
  listEmployeeGoals,
  readEmployeeGoalDetail,
  reconcileEmployeeGoalExecutionState,
  updateEmployeeGoalPlan,
} from "../src/employee-goals-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const alice = "alice@example.test";
const personal = { orgId: "self-hosted", workspaceId: null };

function plan(summary = "Draft the plan", lane: EmployeeGoalPlan["executionLaneKind"] = "artifact-workspace"): EmployeeGoalPlan {
  return {
    summary,
    executionLaneKind: lane,
    tasks: [{ id: "draft", title: "Draft deliverable", dependsOn: [], expectedOutputs: ["research/report.md"] }],
    requiredResources: [],
    questions: [],
  };
}

function input(leadEmployeeId: string, overrides: Partial<EmployeeGoalCreateInput> = {}): EmployeeGoalCreateInput {
  return {
    leadEmployeeId,
    leadEmployeeVersion: 1,
    outcome: "Produce a sourced research brief.",
    materials: [{ id: "brief", kind: "manual_fact", reference: "Audience is founders." }],
    deliverableContract: { kind: "workspace-files", requiredPaths: ["research/report.md", "research/sources.json"] },
    successCriteria: [{ id: "sources", description: "Every material claim has a source.", verification: "deterministic" }],
    executionLimits: {},
    plan: plan(),
    ...overrides,
  };
}

async function fixture(orgId = "self-hosted") {
  const { database, sqlite } = customAgentD1();
  const env = { AGENT_AUDIT: database } as AuditEnv;
  const employee = await createCustomAgent(env, orgId, "researcher", {
    name: "Researcher",
    instructions: "Research carefully.",
    roleTemplateId: "research",
  });
  return { env, sqlite, employee };
}

describe("employee goal store", () => {
  it("creates a pinned workspace goal with immutable plan version one", async () => {
    const f = await fixture();
    const detail = await createEmployeeGoal(f.env, personal, alice, input(f.employee.id), 1_000);
    expect(detail.goal).toMatchObject({
      orgId: "self-hosted",
      workspaceId: null,
      ownerUserId: alice,
      leadEmployeeId: f.employee.id,
      leadEmployeeVersion: 1,
      state: "planning",
      currentPlanVersion: 1,
      revision: 1,
    });
    expect(detail.currentPlan.version).toBe(1);
    expect(detail.planVersions).toHaveLength(1);
    expect(detail.links).toEqual([]);
  });

  it("rejects forged versions and employees outside the authenticated org scope", async () => {
    const f = await fixture();
    await expect(createEmployeeGoal(f.env, personal, alice, input(f.employee.id, { leadEmployeeVersion: 2 })))
      .rejects.toMatchObject({ status: 400, code: "employee_version_invalid" });
    const otherOrg = "team:ws_0123456789abcdef01234567";
    const other = await createCustomAgent(f.env, otherOrg, "other-researcher", {
      name: "Other researcher",
      instructions: "Research carefully.",
      roleTemplateId: "research",
    });
    await expect(createEmployeeGoal(f.env, personal, alice, input(other.id)))
      .rejects.toMatchObject({ status: 404, code: "employee_not_found" });
  });

  it("scopes list and read by workspace even inside one team org", async () => {
    const orgId = "team:ws_0123456789abcdef01234567";
    const f = await fixture(orgId);
    const scopeA = { orgId, workspaceId: "ws_0123456789abcdef01234567" };
    const scopeB = { orgId, workspaceId: "ws_89abcdef0123456701234567" };
    const detail = await createEmployeeGoal(f.env, scopeA, alice, input(f.employee.id));
    expect((await listEmployeeGoals(f.env, scopeA)).map((goal) => goal.goalId)).toEqual([detail.goal.goalId]);
    expect(await listEmployeeGoals(f.env, scopeB)).toEqual([]);
    expect(await readEmployeeGoalDetail(f.env, scopeB, detail.goal.goalId)).toBeNull();
  });

  it("creates immutable plan history with CAS and never rewrites version one", async () => {
    const f = await fixture();
    const created = await createEmployeeGoal(f.env, personal, alice, input(f.employee.id), 1_000);
    const updated = await updateEmployeeGoalPlan(f.env, personal, created.goal.goalId, alice, {
      expectedRevision: created.goal.revision,
      plan: plan("Revise the plan"),
    }, 2_000);
    expect(updated.goal.currentPlanVersion).toBe(2);
    expect(updated.goal.revision).toBe(2);
    expect(updated.planVersions.map((version) => [version.version, version.plan.summary])).toEqual([
      [1, "Draft the plan"],
      [2, "Revise the plan"],
    ]);
    await expect(updateEmployeeGoalPlan(f.env, personal, created.goal.goalId, alice, {
      expectedRevision: created.goal.revision,
      plan: plan("Stale revision"),
    })).rejects.toMatchObject({ status: 409, code: "goal_revision_conflict" });
    expect(() => f.sqlite.prepare("UPDATE employee_goal_plan_versions SET plan_json=? WHERE goal_id=? AND plan_version=1").run("{}", created.goal.goalId))
      .toThrow(/immutable/);
    expect(() => f.sqlite.prepare("DELETE FROM employee_goal_plan_versions WHERE goal_id=? AND plan_version=1").run(created.goal.goalId))
      .toThrow(/immutable/);
    const reread = await readEmployeeGoalDetail(f.env, personal, created.goal.goalId);
    expect(reread?.planVersions[0]?.plan.summary).toBe("Draft the plan");
  });

  it("cancels exactly once through CAS and keeps planning surfaces non-executable", async () => {
    const f = await fixture();
    const created = await createEmployeeGoal(f.env, personal, alice, input(f.employee.id), 1_000);
    const cancelled = await cancelEmployeeGoal(f.env, personal, created.goal.goalId, {
      expectedRevision: created.goal.revision,
      reason: "No longer needed.",
    }, 2_000);
    expect(cancelled.goal.state).toBe("cancelled");
    expect(cancelled.goal.cancelReason).toBe("No longer needed.");
    await expect(cancelEmployeeGoal(f.env, personal, created.goal.goalId, {
      expectedRevision: cancelled.goal.revision,
    })).rejects.toMatchObject({ status: 409 });
    await expect(updateEmployeeGoalPlan(f.env, personal, created.goal.goalId, alice, {
      expectedRevision: cancelled.goal.revision,
      plan: plan("Cannot edit a cancelled goal"),
    })).rejects.toMatchObject({ status: 409 });
  });

  it("records same-scope parent lineage without creating execution authority", async () => {
    const f = await fixture();
    const parent = await createEmployeeGoal(f.env, personal, alice, input(f.employee.id), 1_000);
    const child = await createEmployeeGoal(f.env, personal, alice, input(f.employee.id, { parentGoalId: parent.goal.goalId }), 2_000);
    expect(child.links).toEqual([expect.objectContaining({ kind: "parent_goal", parentGoalId: parent.goal.goalId })]);
    const rereadParent = await readEmployeeGoalDetail(f.env, personal, parent.goal.goalId);
    expect(rereadParent?.goal.revision).toBe(2);
    expect(rereadParent?.links).toEqual([expect.objectContaining({ kind: "child_goal", childGoalId: child.goal.goalId })]);
    const teamOrg = "team:ws_0123456789abcdef01234567";
    const teamEmployee = await createCustomAgent(f.env, teamOrg, "team-researcher-lineage", {
      name: "Team researcher",
      instructions: "Research carefully.",
      roleTemplateId: "research",
    });
    const teamScoped = { orgId: teamOrg, workspaceId: "ws_0123456789abcdef01234567" };
    await expect(createEmployeeGoal(f.env, teamScoped, alice, input(teamEmployee.id, { parentGoalId: parent.goal.goalId })))
      .rejects.toMatchObject({ status: 404, code: "parent_goal_not_found" });
  });


  it("links one exact approval/run pair atomically and dedupes the same retry", async () => {
    const f = await fixture();
    const created = await createEmployeeGoal(f.env, personal, alice, input(f.employee.id), 1_000);
    const linked = await linkEmployeeGoalExecution(f.env, personal, created.goal.goalId, alice, {
      expectedRevision: created.goal.revision,
      approvalId: "approval-1",
      runId: "agent-tool:approval-1",
    }, 2_000);
    expect(linked.deduped).toBe(false);
    expect(linked.detail.goal.state).toBe("awaiting_approval");
    expect(linked.detail.goal.revision).toBe(2);
    expect(linked.detail.links).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "approval", approvalId: "approval-1" }),
      expect.objectContaining({ kind: "run", runId: "agent-tool:approval-1" }),
    ]));

    const retry = await linkEmployeeGoalExecution(f.env, personal, created.goal.goalId, alice, {
      expectedRevision: created.goal.revision,
      approvalId: "approval-1",
      runId: "agent-tool:approval-1",
    }, 3_000);
    expect(retry.deduped).toBe(true);
    expect(retry.detail.goal.revision).toBe(2);
    expect(retry.detail.links).toHaveLength(2);

    await expect(linkEmployeeGoalExecution(f.env, personal, created.goal.goalId, alice, {
      expectedRevision: created.goal.revision,
      approvalId: "approval-2",
      runId: "agent-tool:approval-2",
    }, 4_000)).rejects.toMatchObject({ status: 409, code: "goal_execution_conflict" });

    const returnedToPlanning = await reconcileEmployeeGoalExecutionState(
      f.env, personal, created.goal.goalId, retry.detail.goal.revision, "planning", 5_000,
    );
    const second = await linkEmployeeGoalExecution(f.env, personal, created.goal.goalId, alice, {
      expectedRevision: returnedToPlanning.goal.revision,
      approvalId: "approval-2",
      runId: "agent-tool:approval-2",
    }, 6_000);
    expect(second.detail.links).toHaveLength(4);
    expect(second.detail.links.at(-2)).toEqual(expect.objectContaining({ kind: "approval", approvalId: "approval-2" }));
    expect(second.detail.links.at(-1)).toEqual(expect.objectContaining({ kind: "run", runId: "agent-tool:approval-2" }));
  });

  it("links only an existing handoff in the same collaboration workspace", async () => {
    const f = await fixture();
    const scope = { orgId: "team:ws_0123456789abcdef01234567", workspaceId: "ws_0123456789abcdef01234567" };
    const employee = await createCustomAgent(f.env, scope.orgId, "team-researcher", {
      name: "Researcher", instructions: "Research carefully.", roleTemplateId: "research",
    });
    const goal = await createEmployeeGoal(f.env, scope, alice, input(employee.id), 1_000);
    await expect(linkEmployeeGoalHandoff(f.env, scope, goal.goal.goalId, alice, {
      expectedRevision: goal.goal.revision,
      handoffId: "hf_missing",
    })).rejects.toMatchObject({ status: 404, code: "handoff_not_found" });
    f.sqlite.prepare(`INSERT INTO collaboration_rooms(room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at)
      VALUES ('room_test','self-hosted',?,'Room','shared',?,1000)`).run(scope.workspaceId, alice);
    const membership = f.sqlite.prepare(`INSERT INTO collaboration_memberships(
      tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,created_at
    ) VALUES ('self-hosted',?,'room_test',?,?,?,?,?,'active','[]',1000)`);
    membership.run(scope.workspaceId, alice, "Alice", "human:alice", "human", "owner");
    membership.run(scope.workspaceId, alice, "Researcher", `agent:${employee.id}`, "agent", "agent");
    f.sqlite.prepare(`INSERT INTO collaboration_handoffs(
      handoff_id,tenant_id,workspace_id,room_id,task_id,sender_user_id,sender_actor_id,recipient_user_id,recipient_actor_id,
      root_handoff_id,depth,ancestor_handoff_ids_json,remaining_budget,granted_capabilities_json,status,created_at
    ) VALUES ('hf_real','self-hosted',?,'room_test','task_test',?,?,?,?, 'hf_real',0,'[]',1,'[]','active',1000)`)
      .run(scope.workspaceId, alice, "human:alice", alice, `agent:${employee.id}`);
    const linked = await linkEmployeeGoalHandoff(f.env, scope, goal.goal.goalId, alice, {
      expectedRevision: goal.goal.revision,
      handoffId: "hf_real",
    }, 2_000);
    expect(linked.links).toEqual([expect.objectContaining({ kind: "room_handoff", roomHandoffId: "hf_real" })]);
    await expect(linkEmployeeGoalHandoff(f.env, scope, goal.goal.goalId, alice, {
      expectedRevision: linked.goal.revision,
      handoffId: "hf_real",
    })).rejects.toMatchObject({ status: 409 });
  });
});

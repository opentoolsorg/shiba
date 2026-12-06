// @vitest-environment happy-dom
import { storedApprovalInputHash } from "@shiba/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EmployeeGoalDetail } from "@shiba/shared";
import { EmployeeWorkspace } from "./EmployeeWorkspace";
import type { CustomAgentWire } from "./CustomAgentsView";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const employee: CustomAgentWire = {
  id: "agent-1",
  slug: "researcher",
  version: 3,
  config: {
    name: "Researcher",
    instructions: "Research carefully.",
    roleTemplateId: "research",
  },
};

function detail(overrides: Partial<EmployeeGoalDetail> = {}): EmployeeGoalDetail {
  const goal = {
    goalId: "ego_1",
    orgId: "self-hosted",
    workspaceId: null,
    ownerUserId: "owner@example.test",
    leadEmployeeId: "agent-1",
    leadEmployeeVersion: 3,
    outcome: "Produce a market brief.",
    materials: [{ id: "source-1", kind: "manual_fact" as const, reference: "Founder interview notes" }],
    deliverableContract: { kind: "workspace-files" as const, requiredPaths: ["research/report.md", "research/sources.json"] },
    successCriteria: [{ id: "criterion-1", description: "Claims have sources.", verification: "human_review" as const }],
    executionLimits: {},
    state: "planning" as const,
    currentPlanVersion: 2,
    revision: 4,
    createdAt: 1_000,
    updatedAt: 2_000,
  };
  const planV1 = {
    goalId: "ego_1",
    version: 1,
    plan: { summary: "Initial plan", executionLaneKind: "artifact-workspace" as const, tasks: [], requiredResources: [], questions: [] },
    createdByUserId: "owner@example.test",
    createdAt: 1_000,
  };
  const planV2 = {
    ...planV1,
    version: 2,
    plan: { ...planV1.plan, summary: "Revised plan", requiredResources: [{ capabilityId: "web", resourceId: "search" }] },
    createdAt: 2_000,
  };
  return {
    goal,
    currentPlan: planV2,
    planVersions: [planV1, planV2],
    links: [{ linkId: "egl_1", goalId: "ego_1", kind: "room_handoff", roomHandoffId: "hf_1", createdByUserId: "owner@example.test", createdAt: 2_000 }],
    readiness: { state: "blocked", reasons: [{ code: "required_resource_missing", severity: "blocked", message: "A required explicit resource grant is missing.", capabilityId: "web", resourceId: "search" }] },
    ...overrides,
  };
}

function stubGoals(detailBody = detail()) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "POST" && url.endsWith("/plan")) return Response.json(detailBody);
    if (url.includes("/api/employee-goals/ego_1")) return Response.json(detailBody);
    if (init?.method === "POST" && url.endsWith("/api/employee-goals")) return Response.json(detailBody, { status: 201 });
    return Response.json({ goals: [{ goal: detailBody.goal, readiness: detailBody.readiness }] });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function openGoals(workspaceId?: string) {
  render(<EmployeeWorkspace employee={employee} workspaceId={workspaceId} />);
  fireEvent.click(screen.getByRole("tab", { name: "Goals" }));
  await screen.findByText("Goals for Researcher");
}

describe("EmployeeGoalsPanel", () => {
  it("shows honest readiness, owner, pinned version, materials, criteria, links, and immutable history without an execute action", async () => {
    const fetchMock = stubGoals();
    await openGoals("ws_team");
    expect(await screen.findByText("owner@example.test", { exact: false })).toBeTruthy();
    expect(screen.getByText(/pinned at profile v3/)).toBeTruthy();
    expect(screen.getByText("readiness blocked")).toBeTruthy();
    expect(screen.getByText("A required explicit resource grant is missing.")).toBeTruthy();
    expect(screen.getByText(/manual_fact:source-1/)).toBeTruthy();
    expect(screen.getByText("Claims have sources.")).toBeTruthy();
    expect(screen.getByText("Room handoff hf_1")).toBeTruthy();
    expect(screen.getByText(/v1 ·/)).toBeTruthy();
    expect(screen.getByText(/v2 ·/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /execute/i })).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/employee-goals?leadEmployeeId=agent-1",
      expect.objectContaining({ headers: expect.objectContaining({ "X-Shiba-Workspace": "ws_team" }) }),
    ));
  });

  it("creates a planning goal with the pinned employee version and no authority implications", async () => {
    const fetchMock = stubGoals();
    await openGoals();
    fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: "Research competitor positioning" } });
    fireEvent.change(screen.getByLabelText("Initial plan summary"), { target: { value: "Collect sources, then draft." } });
    fireEvent.click(screen.getByRole("button", { name: "Save planning goal" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url) === "/api/employee-goals" && init?.method === "POST")).toBe(true));
    const create = fetchMock.mock.calls.find(([url, init]) => String(url) === "/api/employee-goals" && init?.method === "POST");
    const body = JSON.parse(String(create?.[1]?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      leadEmployeeId: "agent-1",
      leadEmployeeVersion: 3,
      outcome: "Research competitor positioning",
      executionLimits: {},
    });
    expect(body).not.toHaveProperty("roleTemplateId");
    expect(screen.getByText(/no sandbox starts until a human approves that card/)).toBeTruthy();
  });


  it("shows a failed execution's technical details collapsed beneath its plain-language error", async () => {
    stubGoals(detail({
      execution: {
        approvalId: "approval-1", runId: "agent-tool:approval-1", state: "failed", runStatus: "error",
        error: "The provider key didn't work — check it in Settings and try again.",
        errorDetail: "401 Unauthorized: invalid x-api-key [redacted]",
      },
    }));
    await openGoals();
    expect(await screen.findByText("The provider key didn't work — check it in Settings and try again.")).toBeTruthy();
    expect(screen.getByLabelText("Technical failure details").textContent).toBe("401 Unauthorized: invalid x-api-key [redacted]");
  });
  it("requests approval-backed execution for a ready personal artifact-workspace goal", async () => {
    const readyDetail = detail({
      links: [],
      readiness: { state: "ready", reasons: [] },
    });
    let currentDetail = readyDetail;
    const frozenApproval = {
      approvalId: "approval-1", threadKey: "owner@example.test", repoUrl: "", task: "Frozen goal task", createdAt: 3_000,
      status: "pending", kind: "run", customAgentVersion: 3, expectedDeliverables: ["research/report.md", "research/sources.json"],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/approvals" && init?.method === "POST") return Response.json({ result: "approved" });
      if (url === "/api/approvals") return Response.json({ approvals: [frozenApproval] });
      if (init?.method === "POST" && url.endsWith("/execute")) {
        currentDetail = {
          ...readyDetail,
          goal: { ...readyDetail.goal, state: "awaiting_approval", revision: 5 },
          links: [
            { linkId: "egl_a", goalId: "ego_1", kind: "approval", approvalId: "approval-1", createdByUserId: "owner@example.test", createdAt: 3_000 },
            { linkId: "egl_r", goalId: "ego_1", kind: "run", runId: "agent-tool:approval-1", createdByUserId: "owner@example.test", createdAt: 3_000 },
          ],
          execution: { approvalId: "approval-1", runId: "agent-tool:approval-1", state: "approval_pending", runStatus: "pending" },
        };
        return Response.json(currentDetail);
      }
      if (url.includes("/api/employee-goals/ego_1")) return Response.json(currentDetail);
      return Response.json({ goals: [{ goal: readyDetail.goal, readiness: readyDetail.readiness }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    await openGoals();
    const button = await screen.findByRole("button", { name: "Request approval to execute" });
    fireEvent.click(button);
    expect(await screen.findByText(/Execution state:/)).toBeTruthy();
    expect(screen.getByText("approval_pending")).toBeTruthy();
    const execute = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith("/execute") && init?.method === "POST");
    expect(String(execute?.[0])).toBe("/api/employee-goals/ego_1/execute");
    expect(JSON.parse(String(execute?.[1]?.body))).toEqual({ expectedRevision: 4 });
    expect(screen.getAllByText("research/report.md").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Awaiting captured file").length).toBeGreaterThan(0);
    const approve = await screen.findByRole("button", { name: "Approve" });
    fireEvent.click(approve);
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => url === "/api/approvals" && init?.method === "POST")).toBe(true));
    const decision = fetchMock.mock.calls.find(([url, init]) => url === "/api/approvals" && init?.method === "POST");
    const decisionBody = JSON.parse(String(decision?.[1]?.body)) as Record<string, unknown>;
    expect(decisionBody).toMatchObject({ threadKey: "owner@example.test", approvalId: "approval-1", approved: true });
    // Regression: employee-goal decisions must be hash-bound like the canonical dashboard path.
    expect(decisionBody.expectedInputHash).toBe(storedApprovalInputHash(frozenApproval as never));
  });

  it("saves plan edits as a new immutable version using the current CAS revision", async () => {
    const fetchMock = stubGoals();
    await openGoals();
    const editor = await screen.findByLabelText("Plan summary");
    fireEvent.change(editor, { target: { value: "Revised again before execution" } });
    fireEvent.click(screen.getByRole("button", { name: "Save new immutable plan version" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith("/plan") && init?.method === "POST")).toBe(true));
    const update = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith("/plan") && init?.method === "POST");
    expect(String(update?.[0])).toBe("/api/employee-goals/ego_1/plan");
    const body = JSON.parse(String(update?.[1]?.body)) as { expectedRevision: number; plan: { summary: string; requiredResources: unknown[] } };
    expect(body.expectedRevision).toBe(4);
    expect(body.plan.summary).toBe("Revised again before execution");
    expect(body.plan.requiredResources).toEqual([{ capabilityId: "web", resourceId: "search" }]);
  });

  it("shows stale-version conflicts instead of pretending a plan was saved", async () => {
    const original = detail();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/plan")) {
        return Response.json({ error: "Goal not found, not editable, or its revision changed." }, { status: 409 });
      }
      if (url.includes("/api/employee-goals/ego_1")) return Response.json(original);
      return Response.json({ goals: [{ goal: original.goal, readiness: original.readiness }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    await openGoals();
    fireEvent.change(await screen.findByLabelText("Plan summary"), { target: { value: "Stale edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Save new immutable plan version" }));
    expect((await screen.findByRole("alert")).textContent).toContain("revision changed");
  });
});

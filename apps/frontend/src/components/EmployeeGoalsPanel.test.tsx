// @vitest-environment happy-dom
import { storedApprovalInputHash } from "@shiba/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EmployeeGoalDetail } from "@shiba/shared";
import { INVITED_RUN_NOTICE } from "../run-access";
import { EmployeePage } from "./employees/EmployeePage";
import type { CustomAgentWire } from "./CustomAgentsView";

vi.mock("./RoomApprovalReview", () => ({
  RoomApprovalReview: (props: { onDecided?: (result: "approved" | "rejected") => void }) => (
    <>
      <div>Shared-room approval review</div>
      <button type="button" onClick={() => props.onDecided?.("approved")}>Approve room handoff</button>
    </>
  ),
}));

vi.mock("./WorkspacePanel", async (importOriginal) => {
  const original = await importOriginal<typeof import("./WorkspacePanel")>();
  return {
    ...original,
    StoredApprovalCard: (props: Parameters<typeof original.StoredApprovalCard>[0]) => (
      <>
        <original.StoredApprovalCard {...props} />
        <button type="button" onClick={() => props.onDecide(props.approval, true)}>Repeat decision</button>
      </>
    ),
  };
});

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

async function openGoals(workspaceId?: string, options: { canStartRuns?: boolean; onOpenHandoff?: (roomId: string, handoffId: string) => void } = {}) {
  const view = render(<EmployeePage
    employee={employee}
    workspaceId={workspaceId}
    workspaceName={workspaceId ? "Team" : undefined}
    actorId="owner@example.test"
    section="goals"
    onBack={() => undefined}
    onSelectSection={() => undefined}
    canStartRuns={options.canStartRuns}
    {...(options.onOpenHandoff ? { onOpenHandoff: options.onOpenHandoff } : {})}
  />);
  await screen.findByText("Goals for Researcher");
  return view;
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
    expect(screen.getByText(/no sandbox starts until a human approves it/)).toBeTruthy();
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
  it("projects reconciled detail state into a stale goal list row", async () => {
    const failedDetail = detail({
      goal: { ...detail().goal, state: "failed", revision: 5, updatedAt: 3_000 },
      execution: { approvalId: "approval-1", runId: "agent-tool:approval-1", state: "failed", runStatus: "error", error: "Workspace setup failed." },
    });
    const staleListGoal = { ...failedDetail.goal, state: "awaiting_approval" as const, revision: 4 };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/employee-goals/ego_1")) return Response.json(failedDetail);
      return Response.json({ goals: [{ goal: staleListGoal, readiness: failedDetail.readiness }] });
    }));
    await openGoals();
    expect(await screen.findByRole("button", { name: /failed · readiness blocked/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /awaiting_approval · readiness blocked/ })).toBeNull();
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


  it("requests team execution through the shared-room review lane without personal approvals or downloads", async () => {
    const readyDetail = detail({
      goal: { ...detail().goal, workspaceId: "ws_team", orgId: "team:ws_team" },
      links: [],
      readiness: { state: "ready", reasons: [] },
    });
    let currentDetail = readyDetail;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/execute")) {
        currentDetail = {
          ...readyDetail,
          goal: { ...readyDetail.goal, state: "awaiting_approval", revision: 5 },
          execution: {
            approvalId: "approval-1",
            runId: "agent-tool:approval-1",
            roomId: "room_0123456789abcdef01234567",
            roomHandoffId: "goal_0123456789abcdef0123456789abcdef",
            state: "approval_pending",
            runStatus: "pending",
          },
        };
        return Response.json(currentDetail);
      }
      if (url.includes("/api/employee-goals/ego_1")) return Response.json(currentDetail);
      return Response.json({ goals: [{ goal: readyDetail.goal, readiness: readyDetail.readiness }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const openHandoff = vi.fn();
    const { unmount } = await openGoals("ws_team", { canStartRuns: false });
    expect((await screen.findByRole("note")).textContent).toContain(INVITED_RUN_NOTICE);
    await screen.findByRole("region", { name: "Goal execution" });
    expect(screen.queryByRole("button", { name: "Request approval to execute" })).toBeNull();
    unmount();
    await openGoals("ws_team", { onOpenHandoff: openHandoff });
    expect(await screen.findByText(/Team execution creates a dedicated shared-room handoff/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Request approval to execute" }));
    expect(await screen.findByText("Shared-room approval review")).toBeTruthy();
    expect(screen.getByText(/Shared deliverables are reviewed and downloaded inside the room/)).toBeTruthy();
    expect(screen.queryByText("Awaiting captured file")).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/approvals")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Open shared room" }));
    expect(openHandoff).toHaveBeenCalledWith("room_0123456789abcdef01234567", "goal_0123456789abcdef0123456789abcdef");
    fireEvent.click(screen.getByRole("button", { name: "Approve room handoff" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/employee-goals/ego_1")).length).toBeGreaterThan(1));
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

  it("selects goal deliverable versions, diffs text versions, and only lists binary versions", async () => {
    const executed = detail({
      goal: { ...detail().goal, state: "awaiting_review", deliverableContract: { kind: "workspace-files", requiredPaths: ["research/report.md", "research/deck.pdf"] } },
      execution: { approvalId: "approval-2", runId: "agent-tool:approval-2", state: "awaiting_review", runStatus: "completed", deliverables: [] },
    });
    const version = (n: number, index: number) => ({
      version: n, goalId: "ego_1", runId: `agent-tool:approval-${n}`, index, createdAt: n * 1_000, bytes: 10, sha256: String(n).repeat(64),
      mediaType: "text/markdown; charset=utf-8", reviewStatus: n === 1 ? "approved" : "pending_review",
      downloadPath: `/api/runs/agent-tool%3Aapproval-${n}/deliverables/${index}`,
    });
    const versions = {
      goalId: "ego_1",
      lineageGoalIds: ["ego_1"],
      deliverables: [
        { path: "research/report.md", textDiffable: true, versions: [version(1, 0), version(2, 0)] },
        { path: "research/deck.pdf", textDiffable: false, versions: [version(1, 1), version(2, 1)] },
      ],
    };
    let finishDownload!: (response: Response) => void;
    const pendingDownload = new Promise<Response>((resolve) => { finishDownload = resolve; });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/deliverable-versions")) return Response.json(versions);
      if (url === "/api/runs/agent-tool%3Aapproval-1/deliverables/0") return new Response("# Brief\nOld line\n");
      if (url === "/api/runs/agent-tool%3Aapproval-2/deliverables/0") return pendingDownload;
      if (url.includes("/api/employee-goals/ego_1")) return Response.json(executed);
      if (url.includes("/history")) return Response.json({ versions: [] });
      return Response.json({ goals: [{ goal: executed.goal, readiness: executed.readiness }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    await openGoals();
    const selector = await screen.findByLabelText("Version of research/report.md");
    const baseSelector = screen.getByLabelText<HTMLSelectElement>("Compare research/report.md with version");
    expect((selector as HTMLSelectElement).value).toBe("2");
    expect(screen.getByRole("link", { name: "Download report.md v2" }).getAttribute("href")).toBe("/api/runs/agent-tool%3Aapproval-2/deliverables/0");
    fireEvent.click(screen.getByRole("button", { name: "Compare v1 → v2" }));
    expect((selector as HTMLSelectElement).disabled).toBe(true);
    expect(baseSelector.disabled).toBe(true);
    finishDownload(new Response("# Brief\nNew line\n"));
    const changes = await screen.findByLabelText("Changes in research/report.md from v1 to v2");
    expect(changes.textContent).toContain("- Old line");
    expect(changes.textContent).toContain("+ New line");
    expect((selector as HTMLSelectElement).disabled).toBe(false);
    expect(baseSelector.disabled).toBe(false);
    fireEvent.change(selector, { target: { value: "1" } });
    expect(screen.getByRole("link", { name: "Download report.md v1" }).getAttribute("href")).toBe("/api/runs/agent-tool%3Aapproval-1/deliverables/0");
    expect(screen.getByLabelText("Version of research/deck.pdf")).toBeTruthy();
    expect(screen.queryByLabelText("Compare research/deck.pdf with version")).toBeNull();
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

  it("offers claim choices after a repo claim conflict and sends the chosen one with the same input hash", async () => {
    const claimConflict = { actorId: "maya", branch: "main", repo: "acme/shop", runId: "run-9" };
    const fetchMock = stubPendingGoal((call) => call === 1
      ? Response.json({ error: "Branch is claimed.", code: "repo_claim_conflict", conflict: claimConflict }, { status: 409 })
      : Response.json({ result: "approved" }));
    await openGoals();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("button", { name: "Queue after it" })).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toContain("Someone is already working on this branch");
    fireEvent.click(screen.getByRole("button", { name: "Queue after it" }));
    await waitFor(() => expect(decisionPosts(fetchMock)).toHaveLength(2));
    const [first, second] = decisionPosts(fetchMock);
    if (!first || !second) throw new Error("expected two decision posts");
    expect(JSON.parse(String(first[1]?.body))).not.toHaveProperty("claimAction");
    expect(JSON.parse(String(second[1]?.body))).toMatchObject({ approvalId: "approval-1", approved: true, claimAction: "queue" });
    expect(JSON.parse(String(second[1]?.body)).expectedInputHash).toBe(JSON.parse(String(first[1]?.body)).expectedInputHash);
    expect(second[1]?.headers).not.toHaveProperty("X-Shiba-Workspace");
  });

  it("disables the goal's busy controls while a decision is in flight and re-enables them once it settles", async () => {
    let settle: (response: Response) => void = () => {};
    stubPendingGoal(() => new Promise<Response>((resolve) => { settle = resolve; }));
    await openGoals();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect((await screen.findByRole("button", { name: "Save planning goal" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Approved" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Reject" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => settle(Response.json({ result: "approved" })));
    await waitFor(() => expect((screen.getByRole("button", { name: "Save planning goal" }) as HTMLButtonElement).disabled).toBe(false));
    expect((screen.getByRole("button", { name: "Approved" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not re-send a recorded decision and leaves the goal's controls enabled", async () => {
    const fetchMock = stubPendingGoal(() => Response.json({ result: "approved" }));
    await openGoals();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Save planning goal" }) as HTMLButtonElement).disabled).toBe(false));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Repeat decision" })));
    expect(decisionPosts(fetchMock)).toHaveLength(1);
    expect((screen.getByRole("button", { name: "Save planning goal" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Refresh goal state" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each([
    ["a repo claim conflict", () => Response.json({ error: "Branch is claimed.", code: "repo_claim_conflict", conflict: { actorId: "maya", branch: "main", repo: "acme/shop", runId: "run-9" } }, { status: 409 })],
    ["a failed decision", () => Response.json({ error: "Approval store is down." }, { status: 500 })],
  ])("re-enables the goal's busy controls after %s", async (_label, respond) => {
    let settle: (response: Response) => void = () => {};
    stubPendingGoal(() => new Promise<Response>((resolve) => { settle = resolve; }));
    await openGoals();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await screen.findByRole("button", { name: "Save planning goal" });
    expect((screen.getByRole("button", { name: "Save planning goal" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => settle(respond()));
    await waitFor(() => expect((screen.getByRole("button", { name: "Save planning goal" }) as HTMLButtonElement).disabled).toBe(false));
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows approvals as unavailable while the pending goal approval cannot be read", async () => {
    stubPendingGoal(() => Response.json({ result: "approved" }), 500);
    await openGoals();
    expect(await screen.findByText(/Approvals are unavailable/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
});

const pendingApproval = {
  approvalId: "approval-1", threadKey: "owner@example.test", repoUrl: "", task: "Frozen goal task", createdAt: 3_000,
  status: "pending", kind: "run", customAgentVersion: 3, expectedDeliverables: ["research/report.md", "research/sources.json"],
};

function awaitingApprovalDetail(): EmployeeGoalDetail {
  const base = detail({ links: [], readiness: { state: "ready", reasons: [] } });
  return {
    ...base,
    goal: { ...base.goal, state: "awaiting_approval", revision: 5 },
    links: [
      { linkId: "egl_a", goalId: "ego_1", kind: "approval", approvalId: "approval-1", createdByUserId: "owner@example.test", createdAt: 3_000 },
      { linkId: "egl_r", goalId: "ego_1", kind: "run", runId: "agent-tool:approval-1", createdByUserId: "owner@example.test", createdAt: 3_000 },
    ],
    execution: { approvalId: "approval-1", runId: "agent-tool:approval-1", state: "approval_pending", runStatus: "pending" },
  };
}

function decisionPosts(fetchMock: { mock: { calls: unknown[][] } }) {
  return fetchMock.mock.calls.filter(([url, init]) => url === "/api/approvals" && (init as RequestInit | undefined)?.method === "POST") as [string, RequestInit][];
}

/** A goal whose approval is pending; POST /api/approvals is answered by `decide`, numbered from 1. */
function stubPendingGoal(decide: (call: number) => Response | Promise<Response>, approvalsStatus = 200) {
  const goal = awaitingApprovalDetail();
  let decisions = 0;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/approvals" && init?.method === "POST") {
      decisions += 1;
      return decide(decisions);
    }
    if (url === "/api/approvals") {
      return approvalsStatus === 200
        ? Response.json({ approvals: [pendingApproval] })
        : Response.json({ error: "Approvals store is down." }, { status: approvalsStatus });
    }
    if (url.includes("/api/employee-goals/ego_1")) return Response.json(goal);
    return Response.json({ goals: [{ goal: goal.goal, readiness: goal.readiness }] });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

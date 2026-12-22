// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardView } from "./DashboardView";
import type { EmployeeSurfacesOverview } from "@shiba/shared";
import type { RetainedRun } from "../types";

/** What the Worker says about Slack. Each test may change it before it renders. */
let overview: EmployeeSurfacesOverview;
beforeEach(() => {
  overview = { days: 7, employees: [], incomplete: false };
  vi.stubGlobal("fetch", async (path: string) => path === "/api/custom-agents/surfaces" ? Response.json(overview) : Response.json({}, { status: 404 }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const mockRun: RetainedRun = {
  runId: "run-12345678",
  sandboxId: "sb-123",
  generation: 1,
  task: "Optimize database queries",
  repoUrl: "https://github.com/shiba/core",
  baseBranch: "main",
  status: "completed",
  createdAt: 1000,
  updatedAt: 60000,
  publishPullRequest: true,
};

describe("DashboardView", () => {
  it("renders overview heading, breadcrumb, connection state and a new task action", () => {
    const onNewTask = vi.fn();
    render(
      <DashboardView
        runs={[]}
        pendingApprovals={[]}
        storedApprovals={[]}
        connectionLabel="Connected"
        connectionTone="ok"
        runsError={null}
        onNavigate={vi.fn()}
        onNewTask={onNewTask}
        onInspectRun={vi.fn()}
        scope="workspace"
      />,
    );

    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toBeTruthy();
    expect(screen.getAllByText("Workspace").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Home").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "Workspace" })).toBeTruthy();
    expect(screen.getByText("Connected")).toBeTruthy();

    // New task button
    const newTaskBtn = screen.getByRole("button", { name: "New task" });
    fireEvent.click(newTaskBtn);
    expect(onNewTask).toHaveBeenCalledOnce();
  });

  it("renders stat cards with computed metrics and navigates", () => {
    const onNavigate = vi.fn();
    render(
      <DashboardView
        runs={[mockRun]}
        pendingApprovals={[
          { approvalId: "app-1", messageId: "m1", toolCallId: "tc1", tool: "deploy", input: {} },
        ]}
        storedApprovals={[]}
        connectionLabel="Connected"
        connectionTone="ok"
        runsError={null}
        onNavigate={onNavigate}
        onNewTask={vi.fn()}
        onInspectRun={vi.fn()}
      />,
    );

    expect(screen.getByText("Total runs")).toBeTruthy();
    expect(screen.getByText("1 requested a PR")).toBeTruthy();
    expect(screen.getByText("Pending approvals")).toBeTruthy();
    expect(screen.getByText("100%")).toBeTruthy();

    fireEvent.click(screen.getByText("Total runs").closest("button")!);
    expect(onNavigate).toHaveBeenCalledWith("analytics");
  });

  it("shows launch blocked banner and runs error when present", () => {
    render(
      <DashboardView
        runs={[]}
        pendingApprovals={[]}
        storedApprovals={[]}
        connectionLabel="Error"
        connectionTone="error"
        launchBlocked={true}
        runsError="Failed to fetch runs"
        onNavigate={vi.fn()}
        onNewTask={vi.fn()}
        onInspectRun={vi.fn()}
      />,
    );

    expect(screen.getByTestId("launch-blocked-banner")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Failed to fetch runs");
    expect(screen.getByRole("button", { name: /Total runs/ }).textContent).toContain("—");
    expect(screen.queryByRole("heading", { name: "No runs yet" })).toBeNull();
  });

  it("inspects recent run on click", () => {
    const onInspectRun = vi.fn();
    render(
      <DashboardView
        runs={[mockRun]}
        pendingApprovals={[]}
        storedApprovals={[]}
        connectionLabel="Connected"
        connectionTone="ok"
        runsError={null}
        onNavigate={vi.fn()}
        onNewTask={vi.fn()}
        onInspectRun={onInspectRun}
      />,
    );

    fireEvent.click(screen.getByText("Optimize database queries").closest("button")!);
    expect(onInspectRun).toHaveBeenCalledWith("run-12345678");
  });

  it("shows the workspace employee roster and marks employees with active shared work", () => {
    render(
      <DashboardView
        runs={[{ ...mockRun, status: "running", customAgentId: "employee-2" }]}
        pendingApprovals={[]}
        storedApprovals={[]}
        employees={[
          { id: "employee-1", name: "Ava", role: "Engineer", emoji: "🛠️" },
          { id: "employee-2", name: "Mira", role: "Researcher", emoji: "🔎" },
        ]}
        sharedTasks={[
          { id: "task-1", workspaceId: "ws-1", roomId: "room-1", roomTitle: "Team room", title: "Prepare checkout fix", assigneeKind: "agent", assigneeActorId: "agent:employee-1", status: "in-progress", updatedAt: 1000 },
        ]}
        workspaceName="Acme operations"
        scope="workspace"
        connectionLabel="Connected"
        connectionTone="ok"
        runsError={null}
        onNavigate={vi.fn()}
        onNewTask={vi.fn()}
        onInspectRun={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "Acme operations" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Your AI employees" })).toBeTruthy();
    expect(screen.getByText("2 employees · 1 working now")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Ava Engineer 1 working/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Mira Researcher$/ })).toBeTruthy();
    const summary = screen.getByRole("region", { name: "Run summary" });
    expect(within(summary).queryByText("Total runs")).toBeNull();
    expect(within(summary).queryByText("Active sandboxes")).toBeNull();
    expect(within(summary).queryByText("Success rate")).toBeNull();
    expect(within(summary).getByRole("button", { name: /Shared tasks.*1 active in this workspace/ })).toBeTruthy();
    expect(within(summary).getByRole("button", { name: /Slack threads/ })).toBeTruthy();
    expect(within(summary).getByRole("button", { name: /Completion rate.*No finished shared tasks yet/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Work is in motion" })).toBeTruthy();
    expect(screen.getByText("1 shared task is queued or in progress. Open Work to follow progress and next steps.")).toBeTruthy();
    expect(screen.queryByText(/run is running or pending/)).toBeNull();
  });

  it("keeps workspace actions in workspace scope and opens the selected shared task", () => {
    const onOpenSharedTask = vi.fn();
    render(
      <DashboardView
        runs={[]}
        pendingApprovals={[{ approvalId: "personal-1", messageId: "m1", toolCallId: "tc1", tool: "personal-deploy", input: {} }]}
        storedApprovals={[]}
        employees={[{ id: "employee-1", name: "Ava", role: "Engineer", emoji: "🛠️" }]}
        sharedTasks={[
          {
            id: "task-1",
            workspaceId: "ws-1",
            roomId: "room-1",
            roomTitle: "Team room",
            title: "Prepare checkout fix",
            assigneeKind: "agent",
            assigneeActorId: "agent:employee-1",
            status: "in-progress",
            updatedAt: 1000,
          },
        ]}
        workspaceId="ws-1"
        workspaceName="Acme operations"
        scope="workspace"
        connectionLabel="Connected"
        connectionTone="ok"
        runsError={null}
        onNavigate={vi.fn()}
        onNewTask={vi.fn()}
        onInspectRun={vi.fn()}
        onOpenSharedTask={onOpenSharedTask}
      />,
    );

    expect(screen.getByRole("heading", { name: "Shared work queue" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Your AI employees" })).toBeTruthy();
    expect(screen.queryByText("Recent activity")).toBeNull();
    expect(screen.queryByText("MCP principals")).toBeNull();
    expect(screen.getByText("Manage people")).toBeTruthy();
    expect(screen.queryByText("personal-deploy")).toBeNull();
    expect(screen.getByRole("button", { name: /Pending approvals.*0.*all caught up/ })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Needs your review" })).toBeNull();
    expect(screen.getByText("1 working")).toBeTruthy();
    fireEvent.click(screen.getByText("Prepare checkout fix").closest("button")!);
    expect(onOpenSharedTask).toHaveBeenCalledWith(expect.objectContaining({ id: "task-1", roomId: "room-1" }));
  });
});

describe("Dashboard overview hierarchy", () => {
  const props = {
    runs: [],
    pendingApprovals: [],
    storedApprovals: [],
    connectionLabel: "Connected",
    connectionTone: "ok" as const,
    runsError: null,
    onNavigate: vi.fn(),
    onNewTask: vi.fn(),
    onInspectRun: vi.fn(),
  };

  it("puts the approval review ahead of setup and keeps exact inline decisions available", () => {
    const onNavigate = vi.fn();
    render(
      <DashboardView
        {...props}
        onNavigate={onNavigate}
        launchBlocked
        pendingApprovals={[
          { approvalId: "a", messageId: "m", toolCallId: "tc", tool: "deploy", input: {} },
        ]}
      />,
    );
    expect(screen.getByRole("heading", { name: "Your review comes first" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review approvals" }));
    expect(onNavigate).toHaveBeenCalledWith("approvals");
    expect(screen.getByRole("button", { name: /^Approve$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Reject$/ })).toBeTruthy();
  });

  it("directs a blocked empty workspace to setup and never fabricates a success rate", () => {
    const onNavigate = vi.fn();
    render(<DashboardView {...props} launchBlocked onNavigate={onNavigate} />);
    expect(screen.getByRole("heading", { name: "Connect a provider to get started" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Success rate/ }).textContent).toContain("—");
    expect(screen.queryByText("100%")).toBeNull();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Open providers" })[0] as HTMLButtonElement,
    );
    expect(onNavigate).toHaveBeenCalledWith("providers");
  });

  it("keeps workspace shortcuts connected to their owning routes", () => {
    const onNavigate = vi.fn();
    render(<DashboardView {...props} onNavigate={onNavigate} />);
    for (const [label, route] of [
      ["Connect your tools", "integrations"],
      ["Add useful context", "memory"],
      ["Meet your agents", "custom-agents"],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(label) }));
      expect(onNavigate).toHaveBeenLastCalledWith(route);
    }
  });

  it("sorts recent activity by the latest update and limits it to six runs", () => {
    const onInspectRun = vi.fn();
    const runs = Array.from({ length: 8 }, (_, index) => ({
      ...mockRun,
      runId: `run-${index}`,
      task: `Task ${index}`,
      updatedAt: 1000 + index,
    }));
    render(<DashboardView {...props} runs={runs} onInspectRun={onInspectRun} />);
    expect(screen.queryByText("Task 0")).toBeNull();
    expect(screen.queryByText("Task 1")).toBeNull();
    expect(screen.getByText("6 shown")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Task 7/ }));
    expect(onInspectRun).toHaveBeenCalledWith("run-7");
  });

  it("shows the shared employee work queue and opens the owning employee", () => {
    const onOpenEmployee = vi.fn();
    const onOpenSharedTask = vi.fn();
    const task = {
      id: "task-1", workspaceId: "ws-1", roomId: "room-1", roomTitle: "Launch room",
      title: "Prepare launch brief", assigneeKind: "agent" as const, assigneeActorId: "agent:emp-1",
      assigneeName: "Rex", status: "in-progress" as const, updatedAt: 2000,
    };
    render(
      <DashboardView
        {...props}
        scope="workspace"
        workspaceId="ws-1"
        workspaceName="Acme"
        employees={[{ id: "emp-1", name: "Rex", role: "Researcher" }]}
        sharedTasks={[task]}
        onOpenEmployee={onOpenEmployee}
        onOpenSharedTask={onOpenSharedTask}
      />,
    );
    expect(screen.getByRole("heading", { name: "Shared work queue" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Your AI employees" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Prepare launch brief/ }));
    expect(onOpenSharedTask).toHaveBeenCalledWith(task);
    fireEvent.click(screen.getByRole("button", { name: /Rex Researcher/ }));
    expect(onOpenEmployee).toHaveBeenCalledWith("emp-1");
  });

  it("counts the team's Slack threads, and leaves out a suggestion when nothing waits", async () => {
    overview.employees = [{ employeeId: "emp-1", access: "chat", lastAnswerAt: Date.now(), recentThreads: 4, places: [{ surface: "slack", kind: "app", workspaceName: "Acme", channelName: null, problem: null }] }];
    render(<DashboardView {...props} scope="workspace" workspaceId="ws-1" employees={[{ id: "emp-1", name: "Rex", role: "Researcher" }]} />);
    expect(await screen.findByRole("button", { name: /Slack threads.*4.*last 7 days/ })).toBeTruthy();
    expect(screen.getByText("1 employee · 1 in Slack")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Make room for your next idea" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Meet your agents/ })).toBeNull();
  });
});

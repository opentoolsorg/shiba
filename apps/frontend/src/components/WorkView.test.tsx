// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TeamWorkItem } from "../team-work-items";
import type { RetainedRun, StoredApproval } from "../types";
import { WorkView } from "./WorkView";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const mockRuns: RetainedRun[] = [
  {
    runId: "run-1",
    task: "Retry webhook handler",
    repoUrl: "https://github.com/acme/api",
    status: "running",
    sandboxId: "sb-1",
    baseBranch: "main",
    publishPullRequest: false,
    generation: 1,
    createdAt: Date.now() - 100_000,
    updatedAt: Date.now() - 50_000,
  },
  {
    runId: "run-2",
    task: "Fix flaky checkout test",
    repoUrl: "https://github.com/acme/web",
    status: "completed",
    sandboxId: "sb-2",
    baseBranch: "main",
    publishPullRequest: true,
    pullUrl: "https://github.com/acme/web/pull/1",
    generation: 1,
    createdAt: Date.now() - 200_000,
    updatedAt: Date.now() - 120_000,
  },
  {
    runId: "run-3",
    task: "Bump Node to 22",
    repoUrl: "https://github.com/acme/infra",
    status: "completed",
    sandboxId: "sb-3",
    baseBranch: "main",
    publishPullRequest: false,
    generation: 1,
    createdAt: Date.now() - 300_000,
    updatedAt: Date.now() - 250_000,
  },
];

const mockApprovals: StoredApproval[] = [
  {
    threadKey: "th-1",
    approvalId: "app-1",
    task: "Add pagination to audit log API",
    repoUrl: "https://github.com/acme/api",
    status: "pending",
    createdAt: Date.now() - 30_000,
    payload: {},
  },
];

const sharedTask: TeamWorkItem = {
  id: "handoff-1", workspaceId: "workspace-1", roomId: "room-1", roomTitle: "Launch team",
  title: "Review the launch brief", assigneeKind: "human", assigneeActorId: "human-1", assigneeUserId: "user-1",
  assigneeName: "Alex", status: "queued", updatedAt: 100,
};

/** A task of the workspace store. Its room fields are always empty. */
const savedTask: TeamWorkItem = { ...sharedTask, id: "task_saved", roomId: "", roomTitle: "" };

describe("WorkView", () => {
  it("flags a run waiting on an employee question and lets the owner answer it from Work", async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true, questions: [{
      runId: "run-1", blockId: "pick-region", status: "pending", fallbackText: "Which region should the launch target?",
      block: { version: 1, type: "quick_replies", id: "pick-region", prompt: "Which region should the launch target?", options: [{ id: "eu", label: "EU" }, { id: "us", label: "US" }] },
    }] }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<WorkView runs={mockRuns} pendingQuestions={[
        { runId: "run-1", askId: "pick-region", prompt: "Which region should the launch target?", updatedAt: Date.now() },
        { runId: "run-2", askId: "stale", prompt: "Finished run", updatedAt: Date.now() },
      ]} />);
      const row = (title: string) => screen.getByText(title).closest("button")!;
      expect(row("Retry webhook handler").textContent).toContain("Question for you");
      expect(row("Fix flaky checkout test").textContent).not.toContain("Question for you");
      fireEvent.click(screen.getByText("Retry webhook handler"));
      const inspector = within(screen.getByRole("dialog", { name: /Retry webhook handler/ }));
      expect(inspector.getByRole("region", { name: "Question from the employee" })).toBeTruthy();
      await waitFor(() => expect(inspector.getByRole("button", { name: "EU" })).toBeTruthy());
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/ui-blocks", expect.anything());
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows a frozen artifact workspace instead of an unknown repository in approvals and runs", () => {
    const launchNotes = {
      kind: "artifact-workspace" as const,
      workspaceName: "Launch notes",
      expectedDeliverables: ["deliverables/brief.md"],
    };
    render(<WorkView
      storedApprovals={[
        { ...mockApprovals[0]!, approvalId: "artifact", task: "Draft the launch brief", repoUrl: "", executionTarget: launchNotes },
        mockApprovals[0]!,
      ]}
      runs={[{ ...mockRuns[0]!, task: "Draft a checklist", repoUrl: "", executionTarget: { ...launchNotes, workspaceName: undefined } }]}
    />);
    fireEvent.click(screen.getByText("Draft the launch brief"));
    const inspector = within(screen.getByRole("dialog", { name: /Draft the launch brief/ }));
    expect(inspector.getByText("Artifact workspace · Launch notes")).toBeTruthy();
    expect(screen.queryByText("unknown repository")).toBeNull();
    fireEvent.click(inspector.getByRole("button", { name: "Close task" }));
    expect(screen.getByText("acme/api")).toBeTruthy();
    fireEvent.click(screen.getByText("Draft a checklist"));
    expect(within(screen.getByRole("dialog", { name: /Draft a checklist/ })).getByText("Artifact workspace")).toBeTruthy();
  });

  it("derives published PRs from pullUrl, excludes archived runs and separates unsuccessful runs", () => {
    const base = mockRuns[2]!;
    render(<WorkView runs={[
      { ...base, runId: "requested", task: "Requested only", publishPullRequest: true },
      { ...base, runId: "published", task: "Published", publishPullRequest: false, pullUrl: "https://github.com/acme/infra/pull/2" },
      { ...base, runId: "archived", task: "Archived", archivedAt: 1 },
      ...(["error", "aborted", "cancelled", "unknown"] as const).map((status) => ({ ...base, runId: status, task: `Unsuccessful ${status}`, status })),
    ]} sessions={[{ id: "archived", title: "Archived session", status: "completed", repoName: "infra", updatedAt: 1 }]} />);
    const review = screen.getByRole("region", { name: "In review - 2" });
    expect(within(review).getByText("Published")).toBeTruthy();
    expect(within(review).getByText("Unsuccessful cancelled")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Failed - 3" })).getAllByRole("button")).toHaveLength(3);
    expect(within(screen.getByRole("region", { name: "Done - 1" })).getByText("Requested only")).toBeTruthy();
    expect(within(review).getAllByRole("button")).toHaveLength(2);
    expect(screen.queryByText("Archived")).toBeNull();
    expect(screen.queryByText("Archived session")).toBeNull();
    expect(screen.getByText("5 open")).toBeTruthy();
  });

  it("shows the real pull request state on the run row and moves settled PRs out of review", () => {
    const base = mockRuns[2]!;
    const withPr = (runId: string, task: string, state?: "open" | "closed" | "merged", draft = false): RetainedRun => ({
      ...base, runId, task, publishPullRequest: true,
      pullUrl: `https://github.com/acme/infra/pull/${runId.length}`,
      ...(state ? { pullRequest: { owner: "acme", repo: "infra", number: 1, url: "https://github.com/acme/infra/pull/1", state, draft } } : {}),
    });
    render(<WorkView runs={[
      withPr("a", "Unobserved PR"),
      withPr("bb", "Draft PR", "open", true),
      withPr("ccc", "Open PR", "open"),
      withPr("dddd", "Merged PR", "merged"),
      withPr("eeeee", "Closed PR", "closed"),
    ]} />);
    const review = screen.getByRole("region", { name: "In review - 3" });
    const row = (name: string) => within(review).getByText(name).closest("button")!;
    expect(row("Unobserved PR").textContent).toContain("PR linked");
    expect(row("Draft PR").textContent).toContain("PR draft");
    expect(row("Open PR").textContent).toContain("PR open");
    const done = screen.getByRole("region", { name: "Done - 2" });
    expect(within(done).getByText("Merged PR").closest("button")!.textContent).toContain("PR merged");
    expect(within(done).getByText("Closed PR").closest("button")!.textContent).toContain("PR closed");
  });

  it("carries the pull request state to the Board and Timeline", () => {
    const base = mockRuns[2]!;
    const pr = (runId: string, task: string, state: "open" | "closed" | "merged", draft = false): RetainedRun => ({
      ...base, runId, task, pullUrl: "https://github.com/acme/infra/pull/1",
      pullRequest: { owner: "acme", repo: "infra", number: 1, url: "https://github.com/acme/infra/pull/1", state, draft },
    });
    render(<WorkView runs={[pr("m", "Merged work", "merged"), pr("d", "Draft work", "open", true)]} />);
    fireEvent.click(screen.getByRole("button", { name: "Board" }));
    expect(screen.getByTestId("board-column-done").textContent).toContain("Merged work");
    expect(screen.getByTestId("board-column-in_review").textContent).toContain("Draft work");
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const timeline = screen.getByRole("region", { name: "Timeline view" });
    expect(within(timeline).getByText("PR merged")).toBeTruthy();
    expect(within(timeline).getByText("PR draft")).toBeTruthy();
  });

  it("lists an errored run under Failed, not In review", () => {
    const errored: RetainedRun = { ...mockRuns[2]!, runId: "run-err", task: "Sync the changelog", status: "error" };
    render(<WorkView runs={[errored]} />);
    const failed = screen.getByRole("region", { name: "Failed - 1" });
    expect(within(failed).getByText("Sync the changelog")).toBeTruthy();
    expect(within(failed).getByText("Error")).toBeTruthy();
    expect(screen.queryByRole("region", { name: /^In review/ })).toBeNull();
  });

  it("hides the Failed group when nothing failed", () => {
    render(<WorkView runs={mockRuns} storedApprovals={mockApprovals} />);
    expect(screen.queryByRole("region", { name: /^Failed/ })).toBeNull();
  });

  it("passes approval kind from every view without inventing repository metadata", () => {
    const onSelectTask = vi.fn();
    render(<WorkView pendingApprovals={[{ approvalId: "chat", messageId: "msg", toolCallId: "tool", tool: "shell", input: {} }]} onSelectTask={onSelectTask} />);
    for (const mode of ["List", "Board", "Timeline"]) {
      fireEvent.click(screen.getByRole("button", { name: mode }));
      fireEvent.click(screen.getByRole("button", { name: /^Approve tool: shell/ }));
      expect(screen.getByRole("dialog", { name: /Work inspector/ })).toBeTruthy();
      expect(onSelectTask).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Open approval queue" }));
      expect(onSelectTask).toHaveBeenLastCalledWith("chat", "approval");
      fireEvent.click(screen.getByRole("button", { name: "Close task" }));
      onSelectTask.mockClear();
    }
    expect(screen.queryByText("repository")).toBeNull();
  });
  it("renders one title and counts open tasks", () => {
    render(<WorkView runs={mockRuns} storedApprovals={mockApprovals} />);
    expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["All tasks"]);
    expect(screen.getByText(/3 open/)).toBeTruthy();
    const running = screen.getByRole("region", { name: "In progress - 1" });
    expect(running.querySelector("summary")?.textContent).toBe("In progress1 item");
    const done = screen.getByRole("region", { name: "Done - 1" });
    expect(done.querySelector("summary")?.textContent).toBe("Done1 item");
    const review = screen.getByRole("region", { name: "In review - 2" });
    expect(review.querySelector("summary")?.textContent).toBe("In review2 items");
  });

  it("switches between List, Board, and Timeline views", () => {
    render(<WorkView runs={mockRuns} storedApprovals={mockApprovals} />);

    // Default is List
    expect(screen.getByRole("region", { name: "List view" })).toBeTruthy();
    expect(screen.getByText("Retry webhook handler")).toBeTruthy();

    // Switch to Board
    fireEvent.click(screen.getByRole("button", { name: /Board/ }));
    expect(screen.getByRole("region", { name: "Board view" })).toBeTruthy();
    expect(screen.getByText("Bump Node to 22")).toBeTruthy();

    // Switch to Timeline
    fireEvent.click(screen.getByRole("button", { name: /Timeline/ }));
    expect(screen.getByRole("region", { name: "Timeline view" })).toBeTruthy();

    // Switch back to List
    fireEvent.click(screen.getByRole("button", { name: /List/ }));
    expect(screen.getByRole("region", { name: "List view" })).toBeTruthy();
  });

  it("calls onQuickAddTask when submitting quick-add row", async () => {
    const onQuickAddTask = vi.fn().mockResolvedValue(true);
    render(<WorkView runs={mockRuns} onQuickAddTask={onQuickAddTask} />);

    const input = screen.getByRole("textbox", { name: "Describe a task" });
    fireEvent.change(input, { target: { value: "Investigate latency spikes" } });
    fireEvent.submit(input.closest("form")!);

    expect(onQuickAddTask).toHaveBeenCalledWith("Investigate latency spikes");
    await waitFor(() => expect((input as HTMLInputElement).value).toBe(""));
  });

  it("keeps multiline quick-add details in the personal task draft", async () => {
    const onQuickAddTask = vi.fn().mockResolvedValue(true);
    render(<WorkView onQuickAddTask={onQuickAddTask} />);

    const input = screen.getByRole("textbox", { name: "Describe a task" });
    fireEvent.change(input, { target: { value: "Investigate latency spikes\nCompare the slow traces\nInclude the deploy window" } });
    fireEvent.submit(input.closest("form")!);

    expect(onQuickAddTask).toHaveBeenCalledWith("Investigate latency spikes\nCompare the slow traces\nInclude the deploy window");
    await waitFor(() => expect((input as HTMLInputElement).value).toBe(""));
  });

  it("clears quick-add optimistically and keeps a failed submission retryable", async () => {
    const onQuickAddTask = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<WorkView onQuickAddTask={onQuickAddTask} />);
    const input = screen.getByRole("textbox", { name: "Describe a task" }) as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "Keep this draft" } });
    fireEvent.submit(input.closest("form")!);
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);

    expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t add “Keep this draft”");
    expect(onQuickAddTask).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Retry Keep this draft" }));
    await waitFor(() => expect(onQuickAddTask).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(input.value).toBe("");
  });

  it("keeps a rejected quick-add submission as a retry card without locking the composer", async () => {
    render(<WorkView onQuickAddTask={vi.fn().mockRejectedValue(new Error("Offline"))} />);
    const input = screen.getByRole("textbox", { name: "Describe a task" }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Keep this offline draft" } });
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t add “Keep this offline draft”");
    expect(screen.getByRole("button", { name: "Retry Keep this offline draft" })).toBeTruthy();
    expect(input.value).toBe("");
    expect(input.disabled).toBe(false);
  });

  it("filters tasks when search input is used", () => {
    render(<WorkView runs={mockRuns} storedApprovals={mockApprovals} />);

    const searchButton = screen.getByRole("button", { name: "Filter tasks" });
    searchButton.focus();
    fireEvent.click(searchButton);
    const searchInput = screen.getByRole("searchbox", { name: "Filter tasks" });
    expect(document.activeElement).toBe(searchInput);
    fireEvent.change(searchInput, { target: { value: "webhook" } });

    expect(screen.getByText("Retry webhook handler")).toBeTruthy();
    expect(screen.queryByText("Bump Node to 22")).toBeNull();
    const boardButton = screen.getByRole("button", { name: "Board" });
    boardButton.focus();
    fireEvent.click(boardButton);
    expect(document.activeElement).toBe(boardButton);

    fireEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByText("Bump Node to 22")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Filter tasks" }));
    expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "Filter tasks" }));
  });

  it("calls onReviewApproval when clicking Review in Needs approval", () => {
    const onReviewApproval = vi.fn();
    render(<WorkView storedApprovals={mockApprovals} onReviewApproval={onReviewApproval} />);

    const reviewBtn = screen.getByRole("button", { name: "Review" });
    fireEvent.click(reviewBtn);
    expect(onReviewApproval).not.toHaveBeenCalled();
    expect(screen.getByRole("tab", { name: "Approval" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Open approval review" }));
    expect(onReviewApproval).toHaveBeenCalledWith("app-1");
  });

  it("keeps personal history separate from explicitly scoped shared work", () => {
    const { rerender } = render(<WorkView runs={mockRuns} storedApprovals={mockApprovals} sharedTasks={[sharedTask]} />);
    expect(screen.getByText("Retry webhook handler")).toBeTruthy();
    expect(screen.queryByText(sharedTask.title)).toBeNull();

    rerender(<WorkView runs={mockRuns} storedApprovals={mockApprovals} workspaceId="workspace-1" workspaceName="Launch workspace" sharedTasks={[sharedTask]} />);
    expect(screen.getByText(sharedTask.title)).toBeTruthy();
    expect(screen.queryByText("Retry webhook handler")).toBeNull();
    expect(screen.queryByText("Add pagination to audit log API")).toBeNull();
  });

  it("renders centered empty state when there are zero tasks", () => {
    const onNewTask = vi.fn();
    render(<WorkView runs={[]} storedApprovals={[]} sessions={[]} onNewTask={onNewTask} />);
    expect(screen.getByText("No tasks yet")).toBeTruthy();
    expect(screen.getByText("Each task starts its own thread.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Describe a new task" }));
    expect(onNewTask).toHaveBeenCalledOnce();
  });

  it("shows Review for pending approvals in Board and Timeline as well as List", () => {
    const onReviewApproval = vi.fn();
    render(<WorkView storedApprovals={mockApprovals} onReviewApproval={onReviewApproval} />);
    fireEvent.click(screen.getByRole("button", { name: "Board" }));
    fireEvent.click(screen.getByRole("button", { name: /^Review/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open approval review" }));
    expect(onReviewApproval).toHaveBeenLastCalledWith("app-1");
    fireEvent.click(screen.getByRole("button", { name: "Close task" }));
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    fireEvent.click(screen.getByRole("button", { name: /^Review/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open approval review" }));
    expect(onReviewApproval).toHaveBeenCalledTimes(2);
  });

  it("keeps failed runs out of completed and distinguishes PR-linked runs on the board", () => {
    const failed: RetainedRun = { ...mockRuns[2]!, runId: "run-failed", task: "Broken migration", status: "error" };
    render(<WorkView runs={[...mockRuns, failed]} />);
    fireEvent.click(screen.getByRole("button", { name: "Board" }));
    expect(screen.getByTestId("board-column-done").textContent).not.toContain("Broken migration");
    expect(screen.getByTestId("board-column-in_review").textContent).toContain("Fix flaky checkout test");
    expect(screen.getByTestId("board-column-in_review").textContent).toContain("Broken migration");
  });

  it("keeps cancelled and PR-open labels distinct in the Timeline", () => {
    const cancelled: RetainedRun = { ...mockRuns[2]!, runId: "run-cancelled", task: "Dropped migration", status: "cancelled" };
    render(<WorkView runs={[...mockRuns, cancelled]} />);
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const timeline = screen.getByRole("region", { name: "Timeline view" });
    expect(within(timeline).getByText("Cancelled")).toBeTruthy();
    expect(within(timeline).getByText("PR linked")).toBeTruthy();
    expect(within(timeline).queryByText("Error")).toBeNull();
  });

  it("groups needs-provider chats with attention and offers no approval review for them", () => {
    const onReviewApproval = vi.fn();
    const sessions = [{ id: "s-np", title: "Connect a provider", repoName: "", status: "needs-provider", updatedAt: 5 }];
    render(<WorkView sessions={sessions} onReviewApproval={onReviewApproval} />);
    const waiting = screen.getByRole("region", { name: /^In review - 1$/ });
    expect(waiting.textContent).toContain("Connect a provider");
    expect(screen.queryByRole("region", { name: /^Done/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Review/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Board" }));
    expect(screen.queryByRole("button", { name: /^Review/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    expect(screen.queryByRole("button", { name: /^Review/ })).toBeNull();
  });

  it("supports controlled view and invokes onViewChange", () => {
    const onViewChange = vi.fn();
    const { rerender } = render(<WorkView view="list" onViewChange={onViewChange} runs={mockRuns} />);
    expect(screen.getByRole("region", { name: "List view" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Board" }));
    expect(onViewChange).toHaveBeenCalledWith("board");

    rerender(<WorkView view="organization" onViewChange={onViewChange} runs={mockRuns} />);
    expect(screen.getByRole("region", { name: "Organization view" })).toBeTruthy();
  });

  it("renders employees in organization view and handles onOpenEmployee", () => {
    const onOpenEmployee = vi.fn();
    const mockEmployees = [
      { id: "emp-1", name: "Coder Agent", role: "Software Engineer", department: "Engineering" },
    ];
    render(
      <WorkView
        view="organization"
        employees={mockEmployees}
        onOpenEmployee={onOpenEmployee}
      />
    );
    expect(screen.getByText("Coder Agent")).toBeTruthy();
    expect(screen.getByText("Software Engineer")).toBeTruthy();
    fireEvent.click(screen.getByTestId("employee-card-emp-1"));
    expect(onOpenEmployee).toHaveBeenCalledWith("emp-1");
  });

  it("shows no side panel, and New task calls its handler", () => {
    const onNewTask = vi.fn();
    render(<WorkView runs={mockRuns} storedApprovals={mockApprovals} onNewTask={onNewTask} />);
    expect(screen.queryByRole("complementary")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    expect(onNewTask).toHaveBeenCalledOnce();
  });

  it("filters personal work to what needs the viewer, in each view, and has no Assigned to me", () => {
    render(<WorkView runs={mockRuns} storedApprovals={mockApprovals} />);
    const filters = within(screen.getByRole("group", { name: "Show tasks" }));
    expect(filters.queryByRole("button", { name: /Assigned to me/ })).toBeNull();
    expect(screen.getByText("Bump Node to 22")).toBeTruthy();
    fireEvent.click(filters.getByRole("button", { name: /Needs you/ }));
    expect(screen.getByText("Add pagination to audit log API")).toBeTruthy();
    expect(screen.queryByText("Bump Node to 22")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Board" }));
    expect(screen.getByText("Add pagination to audit log API")).toBeTruthy();
    expect(screen.queryByText("Bump Node to 22")).toBeNull();
  });

  it("syncs the view with ?view= and adopts a deep link over the controlled default", () => {
    window.history.replaceState(null, "", "/work?view=board");
    const onViewChange = vi.fn();
    const { unmount } = render(<WorkView view="list" onViewChange={onViewChange} />);
    expect(onViewChange).toHaveBeenCalledWith("board");
    unmount();
    window.history.replaceState(null, "", "/work?view=timeline");
    render(<WorkView />);
    expect(screen.getByRole("region", { name: "Timeline view" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(window.location.search).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Organization" }));
    expect(window.location.search).toBe("?view=organization");
  });

  it("filters workspace tasks by exact viewer identity", () => {
    render(<WorkView workspaceId="workspace-1" currentActorId="human-1" sharedTasks={[
      sharedTask,
      { ...sharedTask, id: "employee", title: "Employee task", assigneeKind: "agent", assigneeActorId: "human-1" },
      { ...sharedTask, id: "owned", title: "Owned by me", assigneeActorId: "human-2", ownerId: "human-1" },
      { ...sharedTask, id: "allowed", title: "Authorized review", status: "needs-approval", approvalRequired: true, viewerCanApprove: true },
      { ...sharedTask, id: "unproved", title: "Another owner review", status: "needs-approval", approvalRequired: true, assigneeActorId: "human-2" },
      { ...sharedTask, id: "settled", title: "Already completed", status: "completed" },
    ]} />);
    const list = within(screen.getByRole("region", { name: "List view" }));
    expect(list.getByText("Employee task")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Assigned to me 3" }));
    expect(list.getByText(sharedTask.title)).toBeTruthy();
    expect(list.getByText("Owned by me")).toBeTruthy();
    expect(list.queryByText("Employee task")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Needs you 1" }));
    expect(list.getByText("Authorized review")).toBeTruthy();
    expect(list.queryByText("Another owner review")).toBeNull();
    expect(screen.getByText("5 open")).toBeTruthy();
  });

  it("opens a task in the detail panel via ?task=, highlights it and closes it", () => {
    const onUpdateTask = vi.fn();
    render(<WorkView workspaceId="workspace-1" sharedTasks={[sharedTask]} onUpdateTask={onUpdateTask} />);
    expect(screen.queryByRole("complementary", { name: "Task details" })).toBeNull();
    fireEvent.click(within(screen.getByRole("region", { name: "List view" })).getByRole("button", { name: new RegExp(`^${sharedTask.title}`) }));
    expect(new URLSearchParams(window.location.search).get("task")).toBe(sharedTask.id);
    expect(screen.getByLabelText("Task details")).toBeTruthy();
    expect(document.querySelector(`[data-task-id="${sharedTask.id}"]`)?.getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Close task" }));
    expect(screen.queryByLabelText("Task details")).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("restores a deep-linked task and archives it", async () => {
    window.history.replaceState(null, "", `/work?task=${savedTask.id}`);
    const onArchiveTask = vi.fn();
    render(<WorkView workspaceId="workspace-1" sharedTasks={[savedTask]} onArchiveTask={onArchiveTask} />);
    expect(screen.getByLabelText("Task details")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Archive task" }));
    expect(onArchiveTask).toHaveBeenCalledWith(savedTask.id);
    await waitFor(() => expect(screen.queryByLabelText("Task details")).toBeNull());
  });

  it("marks workspace tasks done and creates them from the quick-add bar", async () => {
    const onUpdateTask = vi.fn();
    const onCreateTask = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ ...savedTask, id: "new" });
    render(<WorkView workspaceId="workspace-1" sharedTasks={[savedTask]} onUpdateTask={onUpdateTask} onCreateTask={onCreateTask} />);
    fireEvent.click(screen.getByRole("button", { name: `Status of ${savedTask.title}: Todo` }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Done" }));
    expect(onUpdateTask).toHaveBeenCalledWith(savedTask.id, { status: "done" });
    const input = screen.getByRole("textbox", { name: "Describe a task" }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Draft the launch post" } });
    await act(async () => { fireEvent.submit(input.closest("form")!); });
    expect(onCreateTask).toHaveBeenCalledWith("Draft the launch post", { status: "todo", priority: "medium" });
    expect(input.value).toBe("");
    fireEvent.click(await screen.findByRole("button", { name: "Retry Draft the launch post" }));
    await waitFor(() => expect(onCreateTask).toHaveBeenCalledTimes(2));
    fireEvent.keyDown(document, { key: "c" });
    expect(document.activeElement).toBe(input);
  });

  it("shows the workspace Organization view and clears cached work on an access error", () => {
    const { rerender } = render(<WorkView workspaceId="workspace-1" view="organization" employees={[{ id: "emp-1", name: "Coder Agent", role: "Software Engineer" }]} />);
    expect(screen.getByRole("region", { name: "Organization view" })).toBeTruthy();
    expect(screen.getByText("Coder Agent")).toBeTruthy();
    rerender(<WorkView workspaceId="workspace-1" sharedTasks={[sharedTask]} sharedTasksError="Workspace access is unavailable." />);
    expect(screen.getByRole("alert").textContent).toContain("Workspace access is unavailable.");
    expect(screen.queryByText(sharedTask.title)).toBeNull();
    expect(screen.getByText("0 open")).toBeTruthy();
  });

  it("keeps the tasks on screen and says so when a refresh failed", () => {
    render(<WorkView workspaceId="workspace-1" sharedTasks={[sharedTask]} sharedTasksStale />);
    expect(screen.getByText("Shiba could not refresh the tasks. It tries again.")).toBeTruthy();
    expect(screen.getByText(sharedTask.title)).toBeTruthy();
  });

  it("shows work from a chat read-only, with its owner and the way to the chat", () => {
    const onOpenSharedTask = vi.fn();
    const props = { workspaceId: "workspace-1", sharedTasks: [sharedTask], onUpdateTask: vi.fn(), onArchiveTask: vi.fn(), onCommentTask: vi.fn(), onOpenSharedTask };
    render(<WorkView {...props} />);
    const list = within(screen.getByRole("region", { name: "List view" }));
    expect(list.queryByRole("button", { name: /^(Status of|Owner of|Mark)/ })).toBeNull();
    fireEvent.click(list.getByRole("button", { name: sharedTask.title }));
    const panel = within(screen.getByLabelText("Task details"));
    expect(panel.getByText("Open")).toBeTruthy();
    expect(panel.getByText("Alex")).toBeTruthy();
    expect(panel.queryAllByRole("combobox")).toHaveLength(0);
    expect(panel.queryAllByRole("textbox")).toHaveLength(0);
    expect(panel.queryByRole("button", { name: "Archive task" })).toBeNull();
    fireEvent.click(panel.getByRole("button", { name: "Open chat" }));
    expect(onOpenSharedTask).toHaveBeenCalledExactlyOnceWith(sharedTask);
  });

  it("captions the editable team board and offers scheduling, details and the new-task footer", async () => {
    const onUpdateTask = vi.fn();
    const onCreateTask = vi.fn().mockResolvedValue({ ...sharedTask, id: "new" });
    const { rerender } = render(<WorkView workspaceId="workspace-1" view="list" sharedTasks={[sharedTask]} onUpdateTask={onUpdateTask} onCreateTask={onCreateTask} agents={[{ id: "agent:coder", name: "Coder" }]} />);
    fireEvent.keyDown(document, { key: "c" });
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Describe a task" }));
    fireEvent.click(screen.getByRole("button", { name: "Assignee" }));
    fireEvent.click(screen.getByRole("button", { name: "Coder" }));
    const input = screen.getByRole("textbox", { name: "Describe a task" });
    fireEvent.change(input, { target: { value: "Plan the launch" } });
    await act(async () => { fireEvent.submit(input.closest("form")!); });
    expect(onCreateTask).toHaveBeenCalledWith("Plan the launch", { status: "todo", priority: "medium", ownerId: "agent:coder" });
    rerender(<WorkView workspaceId="workspace-1" view="board" sharedTasks={[sharedTask]} onUpdateTask={onUpdateTask} />);
    expect(screen.getByText("Moving a card changes planning status only; execution approval stays separate.")).toBeTruthy();
    const planningTask = { ...sharedTask, id: `task_${"1".repeat(24)}`, title: "Plan the release", roomId: "", roomTitle: "" };
    rerender(<WorkView workspaceId="workspace-1" view="timeline" sharedTasks={[sharedTask, planningTask]} onUpdateTask={onUpdateTask} />);
    expect(screen.queryByRole("button", { name: `Schedule a task: ${sharedTask.title}` })).toBeNull();
    expect(screen.queryByRole("button", { name: `Schedule a task: ${planningTask.title}` })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${planningTask.title}`) }));
    expect(within(screen.getByLabelText("Task details")).getByLabelText("Start date")).toBeTruthy();
  });

  it("offers no board caption, scheduling or details when work cannot be edited", () => {
    const { rerender } = render(<WorkView workspaceId="workspace-1" view="board" sharedTasks={[sharedTask]} />);
    expect(screen.queryByText(/Moving a card changes planning status only/)).toBeNull();
    rerender(<WorkView workspaceId="workspace-1" view="timeline" sharedTasks={[sharedTask]} />);
    expect(screen.queryByRole("button", { name: /Schedule a task/ })).toBeNull();
    rerender(<WorkView runs={mockRuns} view="board" />);
    expect(screen.queryByText(/Moving a card changes planning status only/)).toBeNull();
  });

  it("opens an approval review or conversation from the task panel without deciding", () => {
    const onOpenSharedTask = vi.fn();
    const pendingTask = { ...sharedTask, status: "needs-approval", approvalRequired: true, viewerCanApprove: true } satisfies TeamWorkItem;
    window.history.replaceState(null, "", `/work?task=${pendingTask.id}`);
    render(<WorkView workspaceId="workspace-1" sharedTasks={[pendingTask]} onOpenSharedTask={onOpenSharedTask} />);
    fireEvent.click(screen.getByRole("button", { name: "Review exact request" }));
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
    expect(onOpenSharedTask).toHaveBeenCalledTimes(2);
    expect(onOpenSharedTask).toHaveBeenCalledWith(pendingTask);
    expect(screen.queryByRole("button", { name: /^(approve|reject)/i })).toBeNull();
  });

  describe("owner conversation", () => {
    const owned = (over: Partial<TeamWorkItem> = {}): TeamWorkItem => ({
      ...savedTask, id: "task_owned", title: "Draft launch notes", status: "in-progress", ownerId: "agent:cag-aaaaaaaaaaaaaaaaaaaaaaaa",
      assigneeKind: "agent", objective: "Write the notes", ...over,
    });
    const link = { ownerId: "agent:cag-aaaaaaaaaaaaaaaaaaaaaaaa", employeeId: "cag-aaaaaaaaaaaaaaaaaaaaaaaa" };
    const open = (task: TeamWorkItem, onOpenOwnerConversation = vi.fn()) => {
      window.history.replaceState(null, "", `/work?task=${task.id}`);
      render(<WorkView workspaceId="workspace-1" sharedTasks={[task]} onOpenOwnerConversation={onOpenOwnerConversation} />);
      return onOpenOwnerConversation;
    };

    it("opens the owner employee with the task when the server authorized chat", () => {
      const task = owned({ ownerConversation: link });
      const handler = open(task);
      fireEvent.click(screen.getByRole("button", { name: "Open employee page" }));
      expect(handler).toHaveBeenCalledExactlyOnceWith(task, link.employeeId);
    });

    it("offers no link without server authorization, for a stale owner, or for a human owner", () => {
      open(owned());
      expect(screen.queryByRole("button", { name: "Open employee page" })).toBeNull();
      cleanup();
      open(owned({ ownerConversation: { ...link, ownerId: "agent:someone-else" } }));
      expect(screen.queryByRole("button", { name: "Open employee page" })).toBeNull();
      cleanup();
      open(owned({ ownerId: "human:me", assigneeKind: "human" }));
      expect(screen.queryByRole("button", { name: "Open employee page" })).toBeNull();
    });
  });

  describe("a task of an AI employee that nobody asked yet", () => {
    const owner = "agent:cag-aaaaaaaaaaaaaaaaaaaaaaaa";
    const owned = (over: Partial<TeamWorkItem> = {}): TeamWorkItem => ({
      ...savedTask, id: "task_owned", title: "Draft launch notes", status: "todo", ownerId: owner, assigneeActorId: owner, assigneeKind: "agent",
      ownerConversation: { ownerId: owner, employeeId: "cag-aaaaaaaaaaaaaaaaaaaaaaaa" }, ...over,
    });
    const mount = (tasks: TeamWorkItem[], props: Record<string, unknown> = {}) =>
      render(<WorkView workspaceId="workspace-1" sharedTasks={tasks} agents={[{ id: owner, name: "Shiba" }]} onUpdateTask={vi.fn()} {...props} />);
    const note = "Shiba does not start this by itself.";

    it("says so in the task and opens the chat with it", () => {
      const onAskOwner = vi.fn();
      const task = owned();
      window.history.replaceState(null, "", `/work?task=${task.id}`);
      mount([task], { onAskOwner });
      expect(screen.getByText(note)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Ask Shiba" }));
      expect(onAskOwner).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: task.id }), "cag-aaaaaaaaaaaaaaaaaaaaaaaa");
    });

    it("keeps the line but not the button when the viewer may not chat with the owner", () => {
      window.history.replaceState(null, "", "/work?task=task_owned");
      mount([owned({ ownerConversation: undefined })], { onAskOwner: vi.fn() });
      expect(screen.getByText(note)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Ask Shiba" })).toBeNull();
    });

    it.each([["chat", true], ["view", false]])("reads the viewer's own access (%s) while a live row has no chat link yet", async (access, offered) => {
      const fetchMock = vi.fn(async () => Response.json({ employees: [{ employeeId: "cag-aaaaaaaaaaaaaaaaaaaaaaaa", access, places: [] }] }));
      vi.stubGlobal("fetch", fetchMock);
      try {
        const onAskOwner = vi.fn();
        window.history.replaceState(null, "", "/work?task=task_owned");
        mount([owned({ ownerConversation: undefined })], { onAskOwner });
        await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
        await act(async () => { await Promise.resolve(); });
        if (!offered) return void expect(screen.queryByRole("button", { name: "Ask Shiba" })).toBeNull();
        fireEvent.click(await screen.findByRole("button", { name: "Ask Shiba" }));
        expect(onAskOwner).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "task_owned" }), "cag-aaaaaaaaaaaaaaaaaaaaaaaa");
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("says nothing for a run, a finished task or a person's task", () => {
      for (const over of [{ roomId: "room", runId: "run", status: "running" }, { status: "done" }, { ownerId: "human:me", assigneeActorId: "human:me", assigneeKind: "human" }] as Partial<TeamWorkItem>[]) {
        window.history.replaceState(null, "", "/work?task=task_owned");
        mount([owned(over)]);
        expect(screen.getByLabelText("Task details")).toBeTruthy();
        expect(screen.queryByText(/does not start this by itself/)).toBeNull();
        cleanup();
      }
    });

    it("says it once above the task box after such a task is made", async () => {
      const task = owned();
      const onCreateTask = vi.fn(async () => task);
      mount([task], { onCreateTask, onAskOwner: vi.fn() });
      expect(screen.queryByText(note)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /Needs you/ }));
      const input = screen.getByRole("textbox", { name: "Describe a task" });
      fireEvent.change(input, { target: { value: task.title } });
      await act(async () => { fireEvent.submit(input.closest("form")!); });
      expect(screen.getByText(note)).toBeTruthy();
      // The new task is on screen, whatever filter was chosen.
      expect(within(screen.getByRole("region", { name: "List view" })).getByText(task.title)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Close this note" }));
      expect(screen.queryByText(note)).toBeNull();
    });
  });

  it("puts the cursor in the task box for a New task from another page", async () => {
    const onNewTaskFocused = vi.fn();
    render(<WorkView workspaceId="workspace-1" sharedTasks={[sharedTask]} onCreateTask={vi.fn()} focusNewTask onNewTaskFocused={onNewTaskFocused} />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Describe a task" })));
    expect(onNewTaskFocused).toHaveBeenCalledOnce();
  });

  describe("reviewer decisions", () => {
    const reviewed = (over: Partial<TeamWorkItem> = {}): TeamWorkItem => ({
      ...savedTask, id: "task_review", title: "Pricing page copy", status: "in-review", ownerId: "human:owner", assigneeActorId: "human:owner",
      reviewerId: "human:me", version: 1, ...over,
    });
    const open = (tasks: TeamWorkItem[], actor = "human:me") => {
      window.history.replaceState(null, "", "/work?task=task_review");
      return render(<WorkView workspaceId="workspace-1" currentActorId={actor} sharedTasks={tasks} />);
    };

    it("lists in-review tasks you review and blocked tasks you own or review in Needs you", () => {
      render(<WorkView workspaceId="workspace-1" currentActorId="human:me" sharedTasks={[
        reviewed(),
        reviewed({ id: "t2", title: "Someone else reviews", reviewerId: "human:you" }),
        reviewed({ id: "t3", title: "Stuck on legal", status: "in-progress", blocked: true, ownerId: "human:me", reviewerId: undefined }),
        reviewed({ id: "t4", title: "Stuck but not mine", status: "in-progress", blocked: true, ownerId: "human:you", reviewerId: "human:you" }),
      ]} />);
      fireEvent.click(screen.getByRole("button", { name: "Needs you 2" }));
      const list = within(screen.getByRole("region", { name: "List view" }));
      expect(list.getByText("Pricing page copy")).toBeTruthy();
      expect(list.getByText("Stuck on legal")).toBeTruthy();
      expect(list.queryByText("Someone else reviews")).toBeNull();
      expect(list.queryByText("Stuck but not mine")).toBeNull();
    });

    it("shows the decision buttons only to the named reviewer", () => {
      const view = open([reviewed()]);
      expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Send back" })).toBeTruthy();
      view.unmount();
      open([reviewed()], "human:owner");
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Send back" })).toBeNull();
    });

    it("posts the decision to the workspace route and shows the task as decided without a refetch", async () => {
      const decided = { ...reviewed(), status: "in-progress", updatedAt: 200, version: 2, activity: [{ id: "act_1", at: 200, kind: "change", text: "Sent the task back: Add pricing" }] };
      const fetchMock = vi.fn(async () => Response.json({ task: decided }));
      vi.stubGlobal("fetch", fetchMock);
      try {
        const view = open([reviewed()]);
        fireEvent.click(screen.getByRole("button", { name: "Send back" }));
        fireEvent.change(screen.getByLabelText("What needs to change?"), { target: { value: "Add pricing" } });
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send back" })); });
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe("/api/workspaces/workspace-1/work/task_review/decision");
        expect(init.method).toBe("POST");
        expect(JSON.parse(String(init.body))).toEqual({ decision: "send-back", reason: "Add pricing", expectedVersion: 1 });
        expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
        expect(screen.getByRole("button", { name: "Needs you", hidden: true })).toBeTruthy();
        // A later live event has the new board fields, but not the activity.
        view.rerender(<WorkView workspaceId="workspace-1" currentActorId="human:me" sharedTasks={[reviewed({ title: "Pricing copy", status: "in-progress", updatedAt: 300 })]} />);
        expect(screen.getAllByText("Pricing copy").length).toBeGreaterThan(0);
        expect(screen.getByText(/Sent the task back: Add pricing/)).toBeTruthy();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("keeps the task in review and shows the refusal when the server says no", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Only the reviewer or a workspace admin can decide this review." }, { status: 403 })));
      try {
        open([reviewed()]);
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Approve" })); });
        expect((await screen.findByRole("alert")).textContent).toContain("Only the reviewer");
        expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe("marking a reviewed task done", () => {
    const reviewedTask = (over: Partial<TeamWorkItem> = {}): TeamWorkItem => ({
      ...savedTask, id: "task_locked", title: "Locked copy", status: "in-progress", ownerId: "human:me", assigneeActorId: "human:me",
      reviewerId: "human:you", ...over,
    });
    const mount = (task: TeamWorkItem, extra: Record<string, unknown> = {}) => {
      const onUpdateTask = vi.fn();
      window.history.replaceState(null, "", "/work");
      render(<WorkView workspaceId="workspace-1" currentActorId="human:me" sharedTasks={[task]} onUpdateTask={onUpdateTask} {...extra} />);
      return onUpdateTask;
    };

    it("blocks every control that would set it done for a member who is not the reviewer", async () => {
      const onUpdateTask = mount(reviewedTask());
      const menuHasDone = async () => {
        fireEvent.click(screen.getByRole("button", { name: "Status of Locked copy: In progress" }));
        const present = screen.queryByRole("menuitemradio", { name: "Done" }) !== null;
        fireEvent.keyDown(document, { key: "Escape" });
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
        return present;
      };
      expect(await menuHasDone()).toBe(false);
      fireEvent.click(screen.getByRole("button", { name: "Board" }));
      expect(await menuHasDone()).toBe(false);
      const store = new Map<string, string>();
      const dataTransfer = { setData: (k: string, v: string) => store.set(k, v), getData: (k: string) => store.get(k) ?? "" };
      fireEvent.dragStart(screen.getByTestId("board-card-task_locked"), { dataTransfer });
      fireEvent.drop(screen.getByTestId("board-column-done"), { dataTransfer });
      fireEvent.click(screen.getByTestId("board-card-task_locked"));
      const panelStatus = screen.getByLabelText("Status") as HTMLSelectElement;
      expect(Array.from(panelStatus.options).map((option) => option.value)).not.toContain("done");
      expect(onUpdateTask).not.toHaveBeenCalled();
    });

    it("keeps Done available to the reviewer, to an admin and on tasks without a reviewer", async () => {
      for (const [task, actor] of [
        [reviewedTask({ reviewerId: "human:me" }), "human:me"],
        [reviewedTask({ viewerIsAdmin: true }), "human:me"],
        [reviewedTask({ reviewerId: undefined }), "human:me"],
      ] as const) {
        const onUpdateTask = mount(task);
        fireEvent.click(within(screen.getByRole("region", { name: "List view" })).getByRole("button", { name: "Status of Locked copy: In progress" }));
        fireEvent.click(await screen.findByRole("menuitemradio", { name: "Done" }));
        expect(onUpdateTask).toHaveBeenCalledWith("task_locked", { status: "done" });
        cleanup();
        expect(actor).toBe("human:me");
      }
    });
  });
});

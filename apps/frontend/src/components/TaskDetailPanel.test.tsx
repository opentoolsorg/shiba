// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TeamWorkItem } from "../team-work-items";
import { TaskDetailPanel, taskStatusOption } from "./TaskDetailPanel";

vi.mock("./TaskDetailSections", () => ({
  TaskDetailSections: ({ task }: { task: TeamWorkItem }) => (
    <section aria-label="Sections">{task.id}</section>
  ),
}));
vi.mock("./TaskActivity", () => ({
  TaskActivity: ({ onComment }: { onComment(text: string): void }) => (
    <button type="button" onClick={() => onComment("hello")}>
      Comment
    </button>
  ),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const task = (overrides: Partial<TeamWorkItem> = {}): TeamWorkItem => ({
  id: "t1",
  workspaceId: "ws",
  roomId: "",
  roomTitle: "",
  title: "Ship onboarding",
  assigneeKind: "human",
  status: "queued",
  updatedAt: 1,
  ...overrides,
});
const agents = [
  { id: "coding-coworker", name: "Agni" },
  { id: "pr-reviewer", name: "Ved" },
];

function setup(props: Partial<Parameters<typeof TaskDetailPanel>[0]> = {}) {
  const handlers = { onChange: vi.fn(), onArchive: vi.fn(), onClose: vi.fn(), onComment: vi.fn() };
  const view = render(<TaskDetailPanel task={task()} agents={agents} {...handlers} {...props} />);
  return { ...handlers, ...view };
}

describe("TaskDetailPanel", () => {
  it("renders the header, title, and default property values", () => {
    setup();
    expect(screen.getByRole("complementary", { name: "Task details" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Task" })).toBeDefined();
    expect((screen.getByLabelText("Task title") as HTMLTextAreaElement).value).toBe(
      "Ship onboarding",
    );
    expect(
      (screen.getByLabelText("Status") as HTMLSelectElement).selectedOptions[0]?.textContent,
    ).toBe("Todo");
    expect(
      (screen.getByLabelText("Owner") as HTMLSelectElement).selectedOptions[0]?.textContent,
    ).toBe("Assign a person or employee");
    expect(
      (screen.getByLabelText("Reviewer") as HTMLSelectElement).selectedOptions[0]?.textContent,
    ).toBe("None");
    expect((screen.getByLabelText("Priority") as HTMLSelectElement).value).toBe("medium");
    expect(
      (screen.getByLabelText("Inside") as HTMLSelectElement).selectedOptions[0]?.textContent,
    ).toBe("Not inside another task");
    expect(screen.getByRole("switch", { name: "Blocked" }).getAttribute("aria-checked")).toBe(
      "false",
    );
    expect(screen.getByRole("region", { name: "Sections" }).textContent).toBe("t1");
  });

  it("lists all five statuses and maps run-derived statuses to the nearest option", () => {
    setup();
    const options = Array.from((screen.getByLabelText("Status") as HTMLSelectElement).options).map(
      (o) => o.textContent,
    );
    expect(options).toEqual(["Backlog", "Todo", "In progress", "In review", "Done"]);
    expect(taskStatusOption("needs-approval")).toBe("in-review");
    expect(taskStatusOption("queued")).toBe("todo");
    expect(taskStatusOption("running")).toBe("in-progress");
    expect(taskStatusOption("completed")).toBe("done");
    expect(taskStatusOption("blocked")).toBe("todo");
    expect(taskStatusOption("in-review")).toBe("in-review");
  });

  it("emits patches for status, owner, reviewer, priority, dates, parent, and blocked", () => {
    const parent = task({ id: "p1", title: "Launch" });
    const { onChange } = setup({ tasks: [task(), parent] });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "in-progress" } });
    fireEvent.change(screen.getByLabelText("Owner"), { target: { value: "coding-coworker" } });
    fireEvent.change(screen.getByLabelText("Reviewer"), { target: { value: "pr-reviewer" } });
    fireEvent.change(screen.getByLabelText("Priority"), { target: { value: "urgent" } });
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-11-05" } });
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-11-09" } });
    fireEvent.change(screen.getByLabelText("Inside"), { target: { value: "p1" } });
    fireEvent.click(screen.getByRole("switch", { name: "Blocked" }));
    expect(onChange.mock.calls.map(([patch]) => patch)).toEqual([
      { status: "in-progress" },
      { ownerId: "coding-coworker" },
      { reviewerId: "pr-reviewer" },
      { priority: "urgent" },
      { startDate: "2026-11-05" },
      { endDate: "2026-11-09" },
      { parentId: "p1" },
      { blocked: true },
    ]);
  });

  it("offers workspace humans and employees as owners and saves a human owner", () => {
    const { onChange } = setup({ owners: [...agents, { id: "human:alex@example.test", name: "alex@example.test" }] });
    const owner = screen.getByLabelText("Owner") as HTMLSelectElement;
    expect(Array.from(owner.options).map((option) => option.textContent)).toEqual([
      "Assign a person or employee",
      "Agni",
      "Ved",
      "alex@example.test",
    ]);
    fireEvent.change(owner, { target: { value: "human:alex@example.test" } });
    expect(onChange).toHaveBeenCalledWith({ ownerId: "human:alex@example.test" });
  });

  it("shows a human owner's name without an employee avatar", () => {
    setup({
      task: task({ ownerId: "human:alex@example.test" }),
      owners: [{ id: "human:alex@example.test", name: "alex@example.test" }],
    });
    expect((screen.getByLabelText("Owner") as HTMLSelectElement).selectedOptions[0]?.textContent).toBe("alex@example.test");
    expect(document.querySelector(".shiba-agent-mascot")).toBeNull();
  });

  it("excludes the task itself from parent options and shows the owner avatar", () => {
    setup({
      task: task({ ownerId: "coding-coworker" }),
      tasks: [task(), task({ id: "p1", title: "Launch" })],
    });
    const parents = Array.from((screen.getByLabelText("Inside") as HTMLSelectElement).options).map(
      (o) => o.textContent,
    );
    expect(parents).toEqual(["Not inside another task", "Launch"]);
    expect((screen.getByLabelText("Owner") as HTMLSelectElement).value).toBe("coding-coworker");
    expect(document.querySelector('.shiba-agent-mascot[data-shape="pointed"][data-eyes="happy"]')).not.toBeNull();
  });

  it("shows an agent proposal with its reason and approves it into Todo", () => {
    const proposed = task({
      status: "proposed",
      createdBy: "agent:coding-coworker",
      proposalReason: "Three customers are waiting for this.",
      createdAt: Date.now(),
    });
    const { onChange, onArchive } = setup({
      task: proposed,
      agents: [{ id: "agent:coding-coworker", name: "Agni" }],
    });
    expect(screen.getByRole("region", { name: "Agni proposed this" })).toBeDefined();
    expect(screen.getByText("Three customers are waiting for this.")).toBeDefined();
    expect(Array.from((screen.getByLabelText("Status") as HTMLSelectElement).options).map((option) => option.textContent)).toContain("Proposed");
    fireEvent.click(screen.getByRole("button", { name: "Approve into Todo" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ status: "todo" });
    expect(onArchive).not.toHaveBeenCalled();
  });

  it("dismisses a proposal with an optional reason in the task history", async () => {
    const { onArchive, onComment } = setup({
      task: task({ status: "proposed", createdBy: "agent:coding-coworker", proposalReason: "Worth doing." }),
      agents: [{ id: "agent:coding-coworker", name: "Agni" }],
    });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    fireEvent.change(screen.getByLabelText(/Why not/), { target: { value: "Not this quarter" } });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss proposal" }));
    expect(onComment).toHaveBeenCalledExactlyOnceWith("Dismissed: Not this quarter");
    await waitFor(() => expect(onArchive).toHaveBeenCalledOnce());
  });

  it("archives a dismissed proposal only after its feedback comment finishes", async () => {
    let finishComment!: () => void;
    const onComment = vi.fn(() => new Promise<void>((resolve) => { finishComment = resolve; }));
    const onArchive = vi.fn();
    setup({
      task: task({ status: "proposed", createdBy: "agent:coding-coworker" }),
      onComment,
      onArchive,
    });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    fireEvent.change(screen.getByLabelText(/Why not/), { target: { value: "Not this quarter" } });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss proposal" }));
    expect(onComment).toHaveBeenCalledOnce();
    expect(onArchive).not.toHaveBeenCalled();
    finishComment();
    await waitFor(() => expect(onArchive).toHaveBeenCalledOnce());
  });

  it("blocks cancellation and repeated dismissal while proposal feedback is pending", async () => {
    let finishComment!: () => void;
    const onComment = vi.fn(() => new Promise<void>((resolve) => { finishComment = resolve; }));
    setup({
      task: task({ status: "proposed", createdBy: "agent:coding-coworker" }),
      onComment,
    });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    fireEvent.change(screen.getByLabelText(/Why not/), { target: { value: "Not this quarter" } });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss proposal" }));
    expect(screen.getByRole("button", { name: "Dismiss proposal" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByLabelText(/Why not/)).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss proposal" }));
    expect(onComment).toHaveBeenCalledOnce();
    finishComment();
    await waitFor(() => expect(screen.getByRole("button", { name: "Dismiss proposal" })).not.toBeDisabled());
  });

  it("debounces title edits into a single patch and flushes on blur-sm", () => {
    vi.useFakeTimers();
    const { onChange } = setup();
    const title = screen.getByLabelText("Task title");
    fireEvent.change(title, { target: { value: "Ship" } });
    fireEvent.change(title, { target: { value: "Ship it" } });
    expect(onChange).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ title: "Ship it" });

    fireEvent.change(title, { target: { value: "Ship it now" } });
    fireEvent.blur(title);
    expect(onChange).toHaveBeenLastCalledWith({ title: "Ship it now" });
    act(() => vi.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("never saves a blank title and restores the current one", () => {
    const { onChange } = setup();
    const title = screen.getByLabelText("Task title") as HTMLTextAreaElement;
    fireEvent.change(title, { target: { value: "   " } });
    fireEvent.blur(title);
    expect(onChange).not.toHaveBeenCalled();
    expect(title.value).toBe("Ship onboarding");
  });

  it("saves a pending title edit to the original task when switching tasks", () => {
    const first = vi.fn();
    const second = vi.fn();
    const handlers = { onArchive: vi.fn(), onClose: vi.fn() };
    const { rerender } = render(
      <TaskDetailPanel task={task()} agents={agents} onChange={first} {...handlers} />,
    );
    fireEvent.change(screen.getByLabelText("Task title"), { target: { value: "Renamed" } });
    rerender(
      <TaskDetailPanel
        task={task({ id: "t2", title: "Other" })}
        agents={agents}
        onChange={second}
        {...handlers}
      />,
    );
    expect(first).toHaveBeenCalledWith({ title: "Renamed" });
    expect(second).not.toHaveBeenCalled();
    expect((screen.getByLabelText("Task title") as HTMLTextAreaElement).value).toBe("Other");
  });

  it("archives, closes, closes on Escape, and forwards comments", () => {
    const { onArchive, onClose, onComment } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Archive task" }));
    expect(onArchive).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Close task" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    expect(onComment).toHaveBeenCalledWith("hello");
  });

  it("shows the decision block for a pending approval and only opens the review", () => {
    const onReviewDecision = vi.fn();
    const onOpenConversation = vi.fn();
    const { onChange } = setup({
      task: task({ status: "needs-approval", approvalRequired: true, viewerCanApprove: true, roomId: "room-1" }),
      onReviewDecision,
      onOpenConversation,
    });
    expect(screen.getByRole("heading", { name: "Waiting for your decision" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Review exact request" }));
    expect(onReviewDecision).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Open linked conversation" }));
    expect(onOpenConversation).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: /approve|reject|decline|allow/i })).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("offers no review link to someone who cannot decide, and no block without a pending approval", () => {
    const { rerender } = setup({
      task: task({ status: "needs-approval", approvalRequired: true, viewerCanApprove: false }),
      onReviewDecision: vi.fn(),
    });
    expect(screen.getByRole("heading", { name: "Waiting for approval" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Review exact request" })).toBeNull();
    rerender(<TaskDetailPanel task={task({ status: "running", runId: "run-1" })} agents={agents} onChange={vi.fn()} onArchive={vi.fn()} onClose={vi.fn()} onReviewDecision={vi.fn()} />);
    expect(screen.queryByRole("heading", { name: /Waiting for/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open linked conversation" })).toBeNull();
  });

  describe("owner conversation", () => {
    it("opens the owner's employee page, full width on mobile, without changing the task", () => {
      const onOpenOwnerConversation = vi.fn();
      const { onChange } = setup({ onOpenOwnerConversation });
      const button = screen.getByRole("button", { name: "Open employee page" });
      expect(button.className).toContain("w-full");
      expect(button.className).toContain("sm:w-fit");
      fireEvent.click(button);
      expect(onOpenOwnerConversation).toHaveBeenCalledOnce();
      expect(onChange).not.toHaveBeenCalled();
    });

    it("renders no link when the caller does not authorize one, and keeps the room link separate", () => {
      setup({ onOpenConversation: vi.fn(), task: task({ roomId: "room-1" }) });
      expect(screen.queryByRole("button", { name: "Open employee page" })).toBeNull();
      expect(screen.getByRole("button", { name: "Open linked conversation" })).toBeDefined();
    });
  });

  describe("reviewer decision", () => {
    const reviewing = (onDecideReview = vi.fn(async () => {})) => {
      setup({ task: task({ status: "in-review", reviewerId: "human:me" }), onDecideReview });
      return onDecideReview;
    };

    it("shows Approve and Send back only to the reviewer of an in-review task", () => {
      reviewing();
      expect(screen.getByRole("heading", { name: "Waiting for your review" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Approve" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Send back" })).toBeDefined();
      cleanup();
      setup({ task: task({ status: "in-review", reviewerId: "human:you" }) });
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Send back" })).toBeNull();
      cleanup();
      setup({ task: task({ status: "in-progress", reviewerId: "human:me" }), onDecideReview: vi.fn(async () => {}) });
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    });

    it("approves in one click", async () => {
      const onDecideReview = reviewing();
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Approve" })); });
      expect(onDecideReview).toHaveBeenCalledWith({ decision: "approve" });
    });

    it("keeps Send back disabled until a reason is typed, then sends the trimmed reason", async () => {
      const onDecideReview = reviewing();
      fireEvent.click(screen.getByRole("button", { name: "Send back" }));
      const confirm = screen.getByRole("button", { name: "Send back" }) as HTMLButtonElement;
      expect(confirm.disabled).toBe(true);
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
      fireEvent.change(screen.getByLabelText("What needs to change?"), { target: { value: "   " } });
      expect(confirm.disabled).toBe(true);
      fireEvent.change(screen.getByLabelText("What needs to change?"), { target: { value: "  Add the pricing section  " } });
      expect(confirm.disabled).toBe(false);
      await act(async () => { fireEvent.click(confirm); });
      expect(onDecideReview).toHaveBeenCalledWith({ decision: "send-back", reason: "Add the pricing section" });
    });

    it("cancels the send back form and shows a refused decision without losing the buttons", async () => {
      const onDecideReview = reviewing(vi.fn(async () => { throw new Error("Only the reviewer or a workspace admin can decide this review."); }));
      fireEvent.click(screen.getByRole("button", { name: "Send back" }));
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.getByRole("button", { name: "Approve" })).toBeDefined();
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Approve" })); });
      expect(onDecideReview).toHaveBeenCalledOnce();
      expect(screen.getByRole("alert").textContent).toContain("Only the reviewer");
      expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(false);
    });

    it("lets the buttons wrap instead of scrolling sideways on a narrow screen", () => {
      reviewing();
      const row = screen.getByRole("button", { name: "Approve" }).parentElement!;
      expect(row.className).toContain("flex-wrap");
      for (const name of ["Approve", "Send back"]) {
        expect(screen.getByRole("button", { name }).className).toContain("min-h-11");
      }
    });
  });

  describe("completing a reviewed task", () => {
    const statusOptions = () =>
      Array.from((screen.getByLabelText("Status") as HTMLSelectElement).options).map((option) => option.value);

    it("offers Done by default and when the viewer may complete the task", () => {
      setup({ task: task({ status: "in-progress" }) });
      expect(statusOptions()).toContain("done");
      cleanup();
      setup({ task: task({ status: "in-progress" }), canComplete: true });
      expect(statusOptions()).toContain("done");
    });

    it("does not offer Done to a viewer who may not complete the task, but keeps it for a finished task", () => {
      setup({ task: task({ status: "in-progress", reviewerId: "human:you" }), canComplete: false });
      expect(statusOptions()).toEqual(["backlog", "todo", "in-progress", "in-review"]);
      cleanup();
      setup({ task: task({ status: "done", reviewerId: "human:you" }), canComplete: false });
      expect(statusOptions()).toContain("done");
    });
  });
});

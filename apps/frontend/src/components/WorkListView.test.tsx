// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TeamWorkItem } from "../team-work-items";
import { WorkListView, workListGroup } from "./WorkListView";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function task(
  id: string,
  title: string,
  status: TeamWorkItem["status"],
  extra: Partial<TeamWorkItem> = {},
): TeamWorkItem {
  return {
    id,
    workspaceId: "w1",
    roomId: "",
    roomTitle: "",
    title,
    assigneeKind: "human",
    status,
    updatedAt: 1,
    ...extra,
  };
}

const tasks = [
  task("a", "Write spec", "queued"),
  task("b", "Ship build", "running", {
    assigneeKind: "agent",
    assigneeActorId: "coding-coworker",
    assigneeName: "Coder",
  }),
  task("c", "Review PR", "needs-approval", { assigneeActorId: "u1", assigneeName: "Priya" }),
  task("d", "Old thing", "completed"),
  task("e", "Archived", "queued", { archived: true }),
];

function renderList(props: Partial<Parameters<typeof WorkListView>[0]> = {}) {
  const onOpen = vi.fn();
  const onToggleDone = vi.fn();
  const view = render(<WorkListView tasks={tasks} onOpen={onOpen} onToggleDone={onToggleDone} {...props} />);
  return { onOpen, onToggleDone, view };
}

describe("workListGroup", () => {
  it("maps server statuses onto the five planning groups", () => {
    expect(workListGroup("queued")).toBe("todo");
    expect(workListGroup("running")).toBe("in_progress");
    expect(workListGroup("needs-approval")).toBe("in_review");
    expect(workListGroup("completed")).toBe("done");
    expect(workListGroup("unknown")).toBe("backlog");
  });
});

describe("WorkListView", () => {
  it("keeps cancelled work out of Done", () => {
    renderList({ tasks: [...tasks, task("x", "Rejected request", "cancelled", { roomId: "r1", roomTitle: "Room" })] });
    const done = screen.getByTestId("work-group-done");
    const cancelled = screen.getByTestId("work-group-cancelled");
    for (const group of [done, cancelled]) fireEvent.click(within(group).getAllByRole("button")[0]!);
    expect(within(done).queryByText("Rejected request")).toBeNull();
    expect(within(cancelled).getByText("Rejected request")).toBeTruthy();
  });

  it("shows the real empty state when there are no tasks", () => {
    renderList({ tasks: [] });
    expect(screen.getByText("No tasks yet")).toBeTruthy();
    expect(screen.getByText("Describe a task below. It lands in Todo.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Describe a new task" })).toBeNull();
  });

  it("treats a list of only archived tasks as empty", () => {
    renderList({ tasks: [task("x", "Gone", "queued", { archived: true })] });
    expect(screen.getByText("No tasks yet")).toBeTruthy();
  });

  it("groups tasks by status with counts, in planning order, hiding empty groups and archived tasks", () => {
    renderList();
    const headers = screen.getAllByRole("button", { expanded: true }).map((b) => b.textContent);
    expect(headers).toEqual(["In review1", "In progress1", "Todo1"]);
    expect(screen.getByRole("button", { name: "Done 1" }).getAttribute("aria-expanded")).toBe("false");
    expect(within(screen.getByRole("list", { name: "Todo" })).getByText("Write spec")).toBeTruthy();
    expect(screen.queryByText("Archived")).toBeNull();
  });

  it("collapses and expands a group", () => {
    renderList();
    const header = screen.getByRole("button", { name: /^Todo/ });
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Write spec")).toBeNull();
    fireEvent.click(header);
    expect(screen.getByText("Write spec")).toBeTruthy();
  });

  it("opens a task on row click and toggles done from the status circle without opening", () => {
    const { onOpen, onToggleDone } = renderList();
    fireEvent.click(screen.getByText("Write spec"));
    expect(onOpen).toHaveBeenCalledWith("a");
    fireEvent.click(screen.getByRole("button", { name: "Mark Write spec done" }));
    expect(onToggleDone).toHaveBeenCalledWith("a");
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Done 1" }));
    expect(
      screen.getByRole("button", { name: "Mark Old thing not done" }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("highlights the selected row", () => {
    renderList({ selectedId: "b" });
    const row = screen.getByText("Ship build").closest("[role=row]");
    expect(row?.getAttribute("aria-selected")).toBe("true");
    expect((row as HTMLElement | null)?.className).toContain("bg-(--panel)");
  });

  it("shows review, room, and due-date metadata in compact rows", () => {
    // The label adds the year when it is not the current one.
    vi.setSystemTime(new Date(2026, 10, 1));
    renderList({
      tasks: [
        task("meta", "Launch plan", "needs-approval", {
          roomTitle: "Runtime migration",
          endDate: "2026-11-29",
        }),
      ],
    });
    expect(screen.getByText("Ready for review")).toBeTruthy();
    expect(screen.getByText("Runtime migration")).toBeTruthy();
    expect(screen.getByText("Nov 29")).toBeTruthy();
  });

  it("uses the assigned teammate's saved Shiba preset", () => {
    const { view } = renderList({ agents: [{ id: "coding-coworker", name: "Coder", mascotPreset: "sleeping" }] });
    expect(view.container.querySelector("[data-eyes='sleepy']")).toBeTruthy();
  });

  it("renders agent avatars, human initials, and a dashed slot when unassigned", () => {
    const { view } = renderList();
    expect(view.container.querySelector(".shiba-agent-mascot")).toBeTruthy();
    expect(screen.getByText("P")).toBeTruthy();
    expect(screen.queryByText("C")).toBeNull();
    expect(view.container.querySelectorAll(".border-dashed")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Done 1" }));
    expect(view.container.querySelectorAll(".border-dashed")).toHaveLength(2);
  });

  it("moves focus between rows with arrow keys", () => {
    renderList();
    const first = screen.getByText("Review PR").closest("[role=row]") as HTMLElement;
    const second = screen.getByText("Ship build").closest("[role=row]") as HTMLElement;
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "ArrowUp" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "ArrowUp" });
    expect(document.activeElement).toBe(first);
  });

  it("orders rows by persistent rank within each status group", () => {
    renderList({
      tasks: [
        task("later", "Later", "todo", { rank: 2048 }),
        task("first", "First", "todo", { rank: 1024 }),
      ],
    });
    const text = screen.getByRole("list", { name: "Todo" }).textContent ?? "";
    expect(text.indexOf("First")).toBeLessThan(text.indexOf("Later"));
  });

  it("changes status through the row picker with the wire status", async () => {
    const onUpdateTask = vi.fn();
    renderList({ onUpdateTask });
    fireEvent.click(screen.getByRole("button", { name: "Status of Write spec: Todo" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "In review" }));
    expect(onUpdateTask).toHaveBeenCalledWith("a", { status: "in-review" });
  });

  it("renames a row inline with F2 and Enter", () => {
    const onUpdateTask = vi.fn();
    renderList({ onUpdateTask });
    const row = screen.getByText("Write spec").closest("[role=row]") as HTMLElement;
    fireEvent.keyDown(row, { key: "F2" });
    const input = screen.getByLabelText("Rename Write spec");
    fireEvent.change(input, { target: { value: "Write the launch spec" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onUpdateTask).toHaveBeenCalledWith("a", { title: "Write the launch spec" });
  });

  it("changes and clears the owner through the assignee picker", async () => {
    const onUpdateTask = vi.fn();
    const owners = [
      { id: "human:owner@example.com", name: "owner@example.com" },
      { id: "agent:coder", name: "Coder" },
    ];
    const props = { onOpen: vi.fn(), onToggleDone: vi.fn(), onUpdateTask, owners };
    const { rerender } = render(<WorkListView tasks={tasks} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Owner of Write spec: Unassigned" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Coder" }));
    expect(onUpdateTask).toHaveBeenCalledWith("a", { ownerId: "agent:coder" });

    const owned = tasks.map((item) => item.id === "a" ? { ...item, ownerId: "agent:coder", assigneeActorId: "agent:coder" } : item);
    rerender(<WorkListView tasks={owned} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Owner of Write spec: Coder" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Unassigned" }));
    expect(onUpdateTask).toHaveBeenCalledWith("a", { ownerId: null });
  });

  it("groups agent proposals first with the approval hint and lets a person move one to Todo", async () => {
    const onUpdateTask = vi.fn();
    renderList({
      tasks: [task("idea", "Agent idea", "proposed"), task("normal", "Normal", "todo")],
      onUpdateTask,
    });
    expect(screen.getByTestId("work-group-proposed").textContent).toContain("Agents want to do these. Approve to start them.");
    expect(screen.getByRole("list", { name: "Proposed" }).textContent).toContain("Agent idea");
    fireEvent.click(screen.getByRole("button", { name: "Status of Normal: Todo" }));
    expect(screen.queryByRole("menuitemradio", { name: "Proposed" })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Status of Agent idea: Proposed" }));
    expect(screen.getByRole("menuitemradio", { name: "Proposed" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Todo" }));
    expect(onUpdateTask).toHaveBeenCalledWith("idea", { status: "todo" });
  });

  it("pages large groups one hundred rows at a time", () => {
    const many = Array.from({ length: 101 }, (_, index) => task(`t${index}`, `Task ${index + 1}`, "todo", { rank: (index + 1) * 1024 }));
    renderList({ tasks: many });
    expect(screen.getByText("Task 100")).toBeTruthy();
    expect(screen.queryByText("Task 101")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 1 more" }));
    expect(screen.getByText("Task 101")).toBeTruthy();
  });

  it("disables the done toggle for a task only its reviewer or an admin may complete, and still allows reopening", () => {
    const onToggleDone = vi.fn();
    render(
      <WorkListView
        tasks={[task("r", "Reviewed", "in-progress"), task("o", "Open", "in-progress"), task("d", "Finished", "done")]}
        onOpen={vi.fn()}
        onToggleDone={onToggleDone}
        canComplete={(item) => item.id !== "r" && item.id !== "d"}
      />,
    );
    const locked = screen.getByRole("button", { name: "Mark Reviewed done" }) as HTMLButtonElement;
    expect(locked.disabled).toBe(true);
    fireEvent.click(locked);
    expect(onToggleDone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Mark Open done" }));
    fireEvent.click(screen.getByRole("button", { name: "Done 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark Finished not done" }));
    expect(onToggleDone.mock.calls).toEqual([["o"], ["d"]]);
  });
});

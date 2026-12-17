// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkTimelineView } from "./WorkTimelineView";

// Thursday Nov 5 2026. With no older task the timeline starts on Monday Oct 26.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 5, 12));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const DAY_W = 24;

function bar(name: string): HTMLElement {
  return screen.getByRole("button", { name });
}

describe("WorkTimelineView", () => {
  it("keeps impossible calendar dates undated instead of drawing a fabricated date", () => {
    render(<WorkTimelineView tasks={[{ id: "invalid", title: "Invalid date", status: "pending", startDate: "2026-02-30" }]} onOpen={vi.fn()} />);
    expect(screen.getByText("No dates")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Invalid date, / })).toBeNull();
    expect(screen.getByRole("button", { name: "Invalid date Pending" })).toBeTruthy();
  });

  it("renders the empty state when there are no tasks", () => {
    render(<WorkTimelineView tasks={[]} onOpen={vi.fn()} />);
    expect(screen.getByText("No tasks yet")).toBeTruthy();
    expect(screen.getByText("Add a task below. It lands in Todo.")).toBeTruthy();
    expect(screen.queryByTestId("timeline-scroller")).toBeNull();
  });

  it("renders custom empty state text when provided", () => {
    render(
      <WorkTimelineView
        tasks={[]}
        onOpen={vi.fn()}
        emptyTitle="Nothing here"
        emptyDescription="Nothing dated yet."
      />,
    );
    expect(screen.getByText("Nothing here")).toBeTruthy();
    expect(screen.getByText("Nothing dated yet.")).toBeTruthy();
  });

  it("tracks scrolling when the scroller first appears after an empty state", async () => {
    const tasks = Array.from({ length: 100 }, (_, index) => ({
      id: `t${index}`,
      title: `Task ${String(index).padStart(2, "0")}`,
      status: "todo",
    }));
    const { rerender } = render(<WorkTimelineView tasks={[]} onOpen={vi.fn()} />);
    rerender(<WorkTimelineView tasks={tasks} onOpen={vi.fn()} />);
    const scroller = screen.getByTestId("timeline-scroller");
    Object.defineProperties(scroller, {
      clientHeight: { value: 800, configurable: true },
      clientWidth: { value: 1000, configurable: true },
      scrollTop: { value: 3000, configurable: true },
    });
    fireEvent.scroll(scroller);
    await waitFor(() => expect(screen.queryByText("Task 00")).toBeNull());
    expect(screen.getByText("Task 80")).toBeTruthy();
  });

  it("draws Monday week labels, weekday letters and a Today pill", () => {
    render(
      <WorkTimelineView
        tasks={[{ id: "t1", title: "Undated", status: "pending" }]}
        onOpen={vi.fn()}
      />,
    );
    for (const label of ["Oct 26", "Nov 2", "Nov 9", "Nov 16", "Nov 23", "Nov 30", "Dec 7", "Dec 14"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getAllByText("W").length).toBeGreaterThanOrEqual(5);
    expect(screen.getByTestId("timeline-today").textContent).toBe("Today");
    expect(screen.getByTestId("timeline-today-line").style.left).toBe(`${300 + (10 * DAY_W + DAY_W / 2)}px`);
  });

  it("positions dated tasks as full-day bars and opens them on click", () => {
    const onOpen = vi.fn();
    render(
      <WorkTimelineView
        tasks={[
          {
            id: "t1",
            title: "Ship timeline",
            status: "running",
            startDate: "2026-11-03",
            endDate: "2026-11-06",
          },
        ]}
        onOpen={onOpen}
      />,
    );
    const el = bar("Ship timeline, Nov 3 to Nov 6");
    expect(el.style.left).toBe(`${8 * DAY_W}px`);
    expect(el.style.width).toBe(`${4 * DAY_W}px`);
    expect(el.className).toContain("text-amber-600");
    fireEvent.click(el);
    expect(onOpen).toHaveBeenCalledWith("t1");
  });

  it("treats a single date as a one-day bar and orders reversed dates", () => {
    render(
      <WorkTimelineView
        tasks={[
          { id: "a", title: "Due only", status: "completed", endDate: "2026-11-10T09:00:00Z" },
          {
            id: "b",
            title: "Reversed",
            status: "error",
            startDate: "2026-11-12",
            endDate: "2026-11-10",
          },
        ]}
        onOpen={vi.fn()}
      />,
    );
    const due = bar("Due only, Nov 10");
    expect(due.style.width).toBe(`${DAY_W}px`);
    expect(due.className).toContain("text-green-600");
    const reversed = bar("Reversed, Nov 10 to Nov 12");
    expect(reversed.style.left).toBe(`${15 * DAY_W}px`);
    expect(reversed.style.width).toBe(`${3 * DAY_W}px`);
    expect(reversed.className).toContain("text-red-600");
  });

  it("shows only the row for undated tasks, with status, open action and assignee slot", () => {
    const onOpen = vi.fn();
    render(
      <WorkTimelineView
        tasks={[
          { id: "u1", title: "Investigate latency", status: "pr-open" },
          { id: "u2", title: "Write docs", status: "pending", assigneeName: "Prince Pal" },
          { id: "u3", title: "Bad date", status: "pending", startDate: "soon" },
        ]}
        onOpen={onOpen}
      />,
    );
    const rows = within(screen.getByRole("list", { name: "Timeline tasks" })).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Investigate latency PR linked" }));
    expect(onOpen).toHaveBeenCalledWith("u1");
    expect(screen.getAllByRole("img", { name: "Unassigned" })).toHaveLength(2);
    expect(screen.getByRole("img", { name: "Assigned to Prince Pal" }).textContent).toBe("PP");
  });

  it("names each pull request state on the timeline row", () => {
    render(
      <WorkTimelineView
        tasks={[
          { id: "p1", title: "Draft work", status: "pr-draft" },
          { id: "p2", title: "Open work", status: "pr-review" },
          { id: "p3", title: "Merged work", status: "pr-merged" },
          { id: "p4", title: "Closed work", status: "pr-closed" },
        ]}
        onOpen={vi.fn()}
      />,
    );
    for (const name of ["Draft work PR draft", "Open work PR open", "Merged work PR merged", "Closed work PR closed"]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
  });

  it("extends the grid backwards to include an older dated task", () => {
    render(
      <WorkTimelineView
        tasks={[
          {
            id: "old",
            title: "Old work",
            status: "completed",
            startDate: "2026-08-04",
            endDate: "2026-08-05",
          },
        ]}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByText("Jul 27")).toBeTruthy();
    expect(bar("Old work, Aug 4 to Aug 5").style.left).toBe(`${8 * DAY_W}px`);
  });

  it("groups descendants under an objective bar and collapses them", () => {
    render(
      <WorkTimelineView
        tasks={[
          { id: "parent", title: "Launch", status: "todo" },
          { id: "child", title: "Record video", status: "in-progress", parentId: "parent", startDate: "2026-11-03", endDate: "2026-11-05" },
          { id: "second", title: "Write post", status: "in-review", parentId: "parent", startDate: "2026-11-06", endDate: "2026-11-08" },
        ]}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Collapse Launch" })).toBeTruthy();
    const objective = screen.getByTestId("work-objective-bar");
    expect(objective.style.left).toBe(`${8 * DAY_W}px`);
    expect(objective.style.width).toBe(`${6 * DAY_W}px`);
    expect(screen.getByText("2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Collapse Launch" }));
    expect(screen.queryByText("Record video")).toBeNull();
    expect(screen.queryByText("Write post")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand Launch" }));
    expect(screen.getByText("Record video")).toBeTruthy();
  });

  it("drags a bar body one day and persists both dates", () => {
    const onUpdateDates = vi.fn();
    render(
      <WorkTimelineView
        tasks={[{ id: "move", title: "Move me", status: "todo", startDate: "2026-11-03", endDate: "2026-11-05" }]}
        onOpen={vi.fn()}
        onUpdateDates={onUpdateDates}
      />,
    );
    const el = bar("Move me, Nov 3 to Nov 5");
    fireEvent.pointerDown(el, { button: 0, clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 100 + DAY_W });
    fireEvent.pointerUp(window, { clientX: 100 + DAY_W });
    expect(onUpdateDates).toHaveBeenCalledWith("move", { startDate: "2026-11-04", endDate: "2026-11-06" });
  });

  it("cancels a drag when the task dates change underneath it", () => {
    const onUpdateDates = vi.fn();
    const initial = [{ id: "move", title: "Move me", status: "todo", startDate: "2026-11-03", endDate: "2026-11-05" }];
    const { rerender } = render(
      <WorkTimelineView tasks={initial} onOpen={vi.fn()} onUpdateDates={onUpdateDates} />,
    );
    const el = bar("Move me, Nov 3 to Nov 5");
    fireEvent.pointerDown(el, { button: 0, clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 100 + DAY_W });
    rerender(
      <WorkTimelineView
        tasks={[{ ...initial[0]!, startDate: "2026-11-04" }]}
        onOpen={vi.fn()}
        onUpdateDates={onUpdateDates}
      />,
    );
    fireEvent.pointerUp(window, { clientX: 100 + DAY_W });
    expect(onUpdateDates).not.toHaveBeenCalled();
    expect(screen.getByText("Task dates changed while dragging. Drag cancelled.")).toBeTruthy();
  });

  it("passes the task version with a drag update when one is known", () => {
    const onUpdateDates = vi.fn();
    render(
      <WorkTimelineView
        tasks={[{ id: "move", title: "Move me", status: "todo", startDate: "2026-11-03", endDate: "2026-11-05", version: 7 }]}
        onOpen={vi.fn()}
        onUpdateDates={onUpdateDates}
      />,
    );
    const el = bar("Move me, Nov 3 to Nov 5");
    fireEvent.pointerDown(el, { button: 0, clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 100 + DAY_W });
    fireEvent.pointerUp(window, { clientX: 100 + DAY_W });
    expect(onUpdateDates).toHaveBeenCalledWith("move", { startDate: "2026-11-04", endDate: "2026-11-06" }, 7);
  });

  it("cancels a dragged bar without persisting the preview dates", () => {
    const onUpdateDates = vi.fn();
    render(
      <WorkTimelineView
        tasks={[{ id: "move", title: "Move me", status: "todo", startDate: "2026-11-03", endDate: "2026-11-05" }]}
        onOpen={vi.fn()}
        onUpdateDates={onUpdateDates}
      />,
    );
    const el = bar("Move me, Nov 3 to Nov 5");
    fireEvent.pointerDown(el, { button: 0, clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 100 + DAY_W });
    fireEvent.pointerCancel(window, { clientX: 100 + DAY_W });
    expect(onUpdateDates).not.toHaveBeenCalled();
  });

  it("resizes a bar from its end grip", () => {
    const onUpdateDates = vi.fn();
    render(
      <WorkTimelineView
        tasks={[{ id: "resize", title: "Resize me", status: "todo", startDate: "2026-11-03", endDate: "2026-11-05" }]}
        onOpen={vi.fn()}
        onUpdateDates={onUpdateDates}
      />,
    );
    fireEvent.pointerDown(screen.getByTestId("work-bar-end"), { button: 0, clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 100 + 2 * DAY_W });
    fireEvent.pointerUp(window, { clientX: 100 + 2 * DAY_W });
    expect(onUpdateDates).toHaveBeenCalledWith("resize", { startDate: "2026-11-03", endDate: "2026-11-07" });
  });

  it("moves with arrow keys and resizes with Shift+arrow keys", () => {
    const onUpdateDates = vi.fn();
    render(
      <WorkTimelineView
        tasks={[{ id: "keys", title: "Keyboard", status: "todo", startDate: "2026-11-03", endDate: "2026-11-05" }]}
        onOpen={vi.fn()}
        onUpdateDates={onUpdateDates}
      />,
    );
    const el = bar("Keyboard, Nov 3 to Nov 5");
    fireEvent.keyDown(el, { key: "ArrowRight" });
    expect(onUpdateDates).toHaveBeenLastCalledWith("keys", { startDate: "2026-11-04", endDate: "2026-11-06" });
    fireEvent.keyDown(el, { key: "ArrowRight", shiftKey: true });
    expect(onUpdateDates).toHaveBeenLastCalledWith("keys", { startDate: "2026-11-03", endDate: "2026-11-06" });
  });

  it("clicking an empty day schedules an undated task", () => {
    const onUpdateDates = vi.fn();
    render(
      <WorkTimelineView
        tasks={[{ id: "empty", title: "Undated", status: "todo" }]}
        onOpen={vi.fn()}
        onUpdateDates={onUpdateDates}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Schedule Undated" }));
    expect(onUpdateDates).toHaveBeenCalledWith("empty", { startDate: "2026-10-26", endDate: "2026-10-26" });
  });

  it("draws a dependency arrow from a blocker to a waiting task", () => {
    render(
      <WorkTimelineView
        tasks={[
          { id: "blocker", title: "Migrate schema", status: "in-progress", startDate: "2026-11-02", endDate: "2026-11-03" },
          { id: "waiting", title: "Move records", status: "todo", startDate: "2026-11-05", endDate: "2026-11-07", waitingOn: ["blocker"] },
        ]}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByTestId("work-dependency").getAttribute("data-edge")).toBe("blocker>waiting");
  });

  it("fills the bar progress from checked done-when entries", () => {
    render(
      <WorkTimelineView
        tasks={[{ id: "progress", title: "Half done", status: "in-progress", startDate: "2026-11-03", endDate: "2026-11-06", doneWhen: ["[x] First", "[ ] Second"] }]}
        onOpen={vi.fn()}
      />,
    );
    const el = bar("Half done, Nov 3 to Nov 6");
    expect((el.children[1] as HTMLElement).style.width).toBe("50%");
  });

  it("offers Review only for rows waiting on approval", () => {
    const onReview = vi.fn();
    render(
      <WorkTimelineView
        tasks={[
          { id: "w1", title: "Deploy", status: "waiting-approval" },
          { id: "r1", title: "Build", status: "running" },
        ]}
        onOpen={vi.fn()}
        onReview={onReview}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Review Deploy" }));
    expect(onReview).toHaveBeenCalledWith("w1");
    expect(screen.queryByRole("button", { name: "Review Build" })).toBeNull();
  });

  it("offers Schedule a task only on undated rows and only with a handler", () => {
    const onSchedule = vi.fn();
    const tasks = [
      { id: "u1", title: "Plan launch", status: "todo", canSchedule: true },
      { id: "d1", title: "Build", status: "running", startDate: "2026-08-04", canSchedule: true },
      { id: "u2", title: "Room handoff", status: "queued" },
    ];
    const { rerender } = render(<WorkTimelineView tasks={tasks} onOpen={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Schedule a task/ })).toBeNull();
    rerender(<WorkTimelineView tasks={tasks} onOpen={vi.fn()} onSchedule={onSchedule} />);
    expect(screen.getAllByRole("button", { name: /Schedule a task/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Schedule a task: Plan launch" }));
    expect(onSchedule).toHaveBeenCalledWith("u1");
  });
});

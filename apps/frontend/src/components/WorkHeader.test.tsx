// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkFilters, WorkHeader } from "./WorkHeader";

afterEach(() => {
  cleanup();
});

const header = (props: Partial<Parameters<typeof WorkHeader>[0]> = {}) =>
  render(<WorkHeader activeView="list" onViewChange={vi.fn()} onSearch={vi.fn()} {...props} />);

describe("WorkHeader", () => {
  it("has one title with the number of open tasks", () => {
    header({ countLabel: "0 open" });
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["All tasks"]);
    expect(screen.getByText("0 open")).toBeTruthy();
  });

  it("handles search and new task clicks", () => {
    const onSearch = vi.fn();
    const onNewTask = vi.fn();
    header({ onSearch, newTask: { onNewTask } });

    const searchButton = screen.getByRole("button", { name: "Filter tasks" });
    expect(searchButton.getAttribute("aria-controls")).toBe("work-search");
    expect(searchButton.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(searchButton);
    expect(onSearch).toHaveBeenCalledTimes(1);

    const newTaskButton = screen.getByRole("button", { name: "New task" });
    fireEvent.click(newTaskButton);
    expect(onNewTask).toHaveBeenCalledTimes(1);
    expect(newTaskButton.textContent).toBe("New task");
  });

  it("marks the search control expanded when the filter input is open", () => {
    header({ searchOpen: true });
    expect(screen.getByRole("button", { name: "Filter tasks" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("switches between List, Board, Timeline and Organization", () => {
    const onViewChange = vi.fn();
    header({ onViewChange });
    const views = within(screen.getByRole("group", { name: "Work views" }));
    expect(views.getAllByRole("button").map((button) => [button.textContent, button.getAttribute("aria-pressed")]))
      .toEqual([["List", "true"], ["Board", "false"], ["Timeline", "false"], ["Organization", "false"]]);
    fireEvent.click(views.getByRole("button", { name: "Organization" }));
    expect(onViewChange).toHaveBeenCalledWith("organization");
  });
});

describe("WorkFilters", () => {
  it("offers All, Assigned to me and Needs you, with a count only when there is one", () => {
    const onFilterChange = vi.fn();
    render(<WorkFilters filter="all" onFilterChange={onFilterChange} assigned={0} needsYou={2} />);
    const filters = within(screen.getByRole("group", { name: "Show tasks" }));
    expect(filters.getAllByRole("button").map((button) => button.textContent)).toEqual(["All", "Assigned to me", "Needs you2"]);
    expect(filters.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(filters.getByRole("button", { name: /Needs you/ }));
    expect(onFilterChange).toHaveBeenCalledWith("needs-you");
  });

  it("names the problems of the Needs you page only under Needs you, and opens it", () => {
    const onOpen = vi.fn();
    const props = { onFilterChange: vi.fn(), needsYou: 0, problems: { count: 3, onOpen } };
    const { rerender } = render(<WorkFilters filter="all" {...props} />);
    expect(screen.queryByText(/problems are/)).toBeNull();
    rerender(<WorkFilters filter="needs-you" {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "3 problems are on the Needs you page" }));
    expect(onOpen).toHaveBeenCalledOnce();
    rerender(<WorkFilters filter="needs-you" {...props} problems={{ count: 0, onOpen }} />);
    expect(screen.queryByText(/on the Needs you page/)).toBeNull();
  });
});

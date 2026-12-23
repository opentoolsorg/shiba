// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NeedsYouView } from "./NeedsYouView";
import { WorkView } from "./WorkView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("a failed load is not an empty list", () => {
  it("Work list shows the load failure instead of an empty state or a zero count", () => {
    render(<WorkView runs={[]} storedApprovals={[]} sessions={[]} onNewTask={vi.fn()} runsError="Runs request failed: 500" />);
    expect(screen.getByRole("alert").textContent).toContain("Tasks couldn't load");
    expect(screen.queryByText("No tasks yet")).toBeNull();
    expect(screen.queryByText("0 open")).toBeNull();
  });

  it("Needs you says which list failed instead of claiming that nothing waits", () => {
    render(<NeedsYouView items={[]} failed={["approvals"]} onRefresh={vi.fn()} onOpenProblem={vi.fn()} onOpenTask={vi.fn()} onOpenRun={vi.fn()} approvals={null} />);
    expect(screen.getByRole("alert").textContent).toContain("We could not load your approvals.");
    expect(screen.queryByText("Nothing needs you")).toBeNull();
    expect(screen.queryByText("0 open")).toBeNull();
  });
});

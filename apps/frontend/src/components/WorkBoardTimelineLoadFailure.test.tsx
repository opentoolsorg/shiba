// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { WorkView } from "./WorkView";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("a failed runs load on the board and timeline", () => {
  it.each(["board", "timeline"] as const)("%s shows the load failure instead of an empty view", (view) => {
    render(<WorkView view={view} runs={[]} storedApprovals={[]} sessions={[]} onNewTask={vi.fn()} runsError="Runs request failed: 500" />);
    expect(screen.getByRole("alert").textContent).toContain("Tasks couldn't load");
    expect(screen.queryByText("Nothing here")).toBeNull();
    expect(screen.queryByText("0 open")).toBeNull();
  });
});

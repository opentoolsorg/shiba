// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RunProgressSummary } from "./RunProgressSummary";

afterEach(cleanup);

describe("RunProgressSummary", () => {
  it("names the run status and task and offers to view the details", () => {
    const onToggle = vi.fn();
    render(
      <RunProgressSummary
        run={{ status: "running", task: "Await webhook handler" }}
        expanded={false}
        onToggle={onToggle}
        controls="chat-run-progress chat-browser-panel"
      />,
    );
    const row = screen.getByTestId("run-progress-summary");
    expect(row.textContent).toContain("Running");
    expect(row.textContent).toContain("Await webhook handler");
    expect(row.textContent).toContain("View");
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(row.getAttribute("aria-controls")).toBe("chat-run-progress chat-browser-panel");
    fireEvent.click(row);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("offers to hide the details once expanded", () => {
    render(
      <RunProgressSummary
        run={{ status: "running", task: "Await webhook handler" }}
        expanded
        onToggle={() => {}}
        controls="chat-run-progress"
      />,
    );
    const row = screen.getByTestId("run-progress-summary");
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(row.textContent).toContain("Hide");
  });

  it("names the browser panel when there is no run", () => {
    render(<RunProgressSummary run={undefined} expanded={false} onToggle={() => {}} controls="chat-browser-panel" />);
    expect(screen.getByTestId("run-progress-summary").textContent).toContain("Browser");
  });
});

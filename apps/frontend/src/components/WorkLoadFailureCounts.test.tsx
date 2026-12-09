// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ApprovalsView } from "./ApprovalsView";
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

  it("Approvals hides the pending count when the queue failed to load", () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ entries: [] }) })));
    render(
      <ApprovalsView
        pendingApprovals={[]}
        decisions={{}}
        onDecideApproval={vi.fn()}
        storedApprovals={[]}
        storedApprovalDecisions={{ decisions: {}, conflicts: {}, receipts: {}, decide: vi.fn() }}
        decidedStoredApprovals={[]}
        storedApprovalsError="Approvals request failed: 500"
      />,
    );
    expect(screen.queryByText("0 open")).toBeNull();
    expect(screen.getByRole("heading", { name: "Needs approval" })).toBeTruthy();
  });
});

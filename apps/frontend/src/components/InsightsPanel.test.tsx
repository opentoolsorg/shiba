// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InsightsPanel } from "./InsightsPanel";
import { AppShell } from "../layouts/AppShell";

afterEach(cleanup);

describe("InsightsPanel", () => {
  it("renders its navigation without a duplicate scope switch", () => {
    const onScopeChange = vi.fn();
    const onSelect = vi.fn();

    render(
      <InsightsPanel
        scope="personal"
        onScopeChange={onScopeChange}
        active="dashboard"
        onSelect={onSelect}
        pendingApprovalsCount={3}
      />,
    );

    expect(screen.getByRole("heading", { name: "Insights" })).toBeTruthy();

    expect(screen.queryByRole("button", { name: "Workspace" })).toBeNull();
    expect(onScopeChange).not.toHaveBeenCalled();

    // Check nav items
    expect(screen.getByRole("button", { name: "Dashboard" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Usage" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Activity" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pull requests" })).toBeNull();
    expect(screen.getByRole("button", { name: /Approvals/ })).toBeTruthy();

    // Active item has aria-current="page"
    expect(screen.getByRole("button", { name: "Dashboard" }).getAttribute("aria-current")).toBe("page");

    // Badge is present for pending approvals
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByRole("status").getAttribute("aria-label")).toBe("3 pending approvals");

    // Selecting an item calls onSelect
    fireEvent.click(screen.getByRole("button", { name: "Usage" }));
    expect(onSelect).toHaveBeenCalledWith("analytics");

    fireEvent.click(screen.getByRole("button", { name: "Activity" }));
    expect(onSelect).toHaveBeenCalledWith("activity");

    fireEvent.click(screen.getByRole("button", { name: /Approvals/ }));
    expect(onSelect).toHaveBeenCalledWith("approvals");
  });

  it("lists only the dashboard for a team", () => {
    render(
      <AppShell activeView="dashboard" onNavigate={vi.fn()} pendingApprovalCount={0} workspaceMenu={{ workspaces: [], selectedWorkspaceId: "workspace-1", onSelect: vi.fn(), onCreate: vi.fn() }}>
        <InsightsPanel scope="workspace" onScopeChange={vi.fn()} active="dashboard" onSelect={vi.fn()} />
      </AppShell>,
    );
    const navigation = screen.getByRole("navigation", { name: "Insights navigation" });
    expect(within(navigation).getAllByRole("button").map((button) => button.textContent)).toEqual(["Dashboard"]);
  });

  it("hides the pending badge when count is zero", () => {
    render(
      <InsightsPanel
        scope="workspace"
        onScopeChange={vi.fn()}
        active="analytics"
        onSelect={vi.fn()}
        pendingApprovalsCount={0}
      />,
    );

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("button", { name: "Usage" }).getAttribute("aria-current")).toBe("page");
  });
});

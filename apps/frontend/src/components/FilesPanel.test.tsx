// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FilesPanel } from "./FilesPanel";
import { AppShell } from "../layouts/AppShell";

afterEach(cleanup);

describe("FilesPanel", () => {
  it("renders the five rows, marks the active one, and reports selection", () => {
    const onSelect = vi.fn();
    render(<FilesPanel scope="personal" onScopeChange={vi.fn()} active="notes" onSelect={onSelect} />);

    expect(screen.getByRole("heading", { name: "Files" })).toBeTruthy();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Files",
      "Notes",
      "Pages",
      "Projects",
      "Outputs",
    ]);
    expect(screen.getByRole("button", { name: "Notes" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "Files" }).getAttribute("aria-current")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Outputs" }));
    expect(onSelect).toHaveBeenCalledWith("outputs");
  });

  it("leaves Outputs out for a team", () => {
    render(
      <AppShell activeView="files" onNavigate={vi.fn()} pendingApprovalCount={0} workspaceMenu={{ workspaces: [], selectedWorkspaceId: "workspace-1", onSelect: vi.fn(), onCreate: vi.fn() }}>
        <FilesPanel scope="workspace" onScopeChange={vi.fn()} active="files" onSelect={vi.fn()} />
      </AppShell>,
    );
    const navigation = screen.getByRole("navigation", { name: "Files navigation" });
    expect(within(navigation).getAllByRole("button").map((button) => button.textContent)).toEqual(["Files", "Notes", "Pages", "Projects"]);
  });
});

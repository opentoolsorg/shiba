// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExtensionsPanel } from "./ExtensionsPanel";
import { AppShell } from "../layouts/AppShell";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ExtensionsPanel", () => {
  it("renders panel navigation without a duplicate scope switch", () => {
    const onScopeChange = vi.fn();
    const onSelect = vi.fn();

    render(
      <ExtensionsPanel
        scope="personal"
        onScopeChange={onScopeChange}
        active="skills"
        onSelect={onSelect}
      />
    );

    expect(screen.getByRole("heading", { name: "Extensions" })).toBeTruthy();

    expect(screen.queryByRole("button", { name: "Personal" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Workspace" })).toBeNull();
    expect(onScopeChange).not.toHaveBeenCalled();

    expect(screen.getByRole("button", { name: /Connectors/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Skills/i })).toBeTruthy();
    expect(
      screen.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent),
    ).toEqual(["Search extensions", "Connectors", "Skills", "MCP", "Spaces", "Mailbox"]);
    expect(screen.queryByRole("button", { name: /Providers/i })).toBeNull();

    const skillsBtn = screen.getByRole("button", { name: /Skills/i });
    expect(skillsBtn.getAttribute("aria-current")).toBe("page");

    const connectorsBtn = screen.getByRole("button", { name: /Connectors/i });
    expect(connectorsBtn.getAttribute("aria-current")).toBeNull();

    fireEvent.click(connectorsBtn);
    expect(onSelect).toHaveBeenCalledWith("integrations");
  });

  it("leaves Spaces and Mailbox out for a team", () => {
    render(
      <AppShell activeView="skills" onNavigate={vi.fn()} pendingApprovalCount={0} workspaceMenu={{ workspaces: [], selectedWorkspaceId: "workspace-1", onSelect: vi.fn(), onCreate: vi.fn() }}>
        <ExtensionsPanel scope="workspace" onScopeChange={vi.fn()} active="skills" onSelect={vi.fn()} />
      </AppShell>,
    );
    expect(
      screen.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent),
    ).toEqual(["Search extensions", "Connectors", "Skills", "MCP"]);
  });

  it("handles alias active states like 'integrations', 'agents', 'mcp', 'spaces'", () => {
    const onScopeChange = vi.fn();
    const onSelect = vi.fn();

    const { rerender } = render(
      <ExtensionsPanel
        scope="workspace"
        onScopeChange={onScopeChange}
        active="integrations"
        onSelect={onSelect}
      />
    );

    expect(screen.getByRole("button", { name: /Connectors/i }).getAttribute("aria-current")).toBe("page");

    rerender(
      <ExtensionsPanel
        scope="workspace"
        onScopeChange={onScopeChange}
        active="agents"
        onSelect={onSelect}
      />
    );
    expect(screen.getByRole("button", { name: /MCP/i }).getAttribute("aria-current")).toBe("page");

    rerender(
      <ExtensionsPanel
        scope="workspace"
        onScopeChange={onScopeChange}
        active="mcp"
        onSelect={onSelect}
      />
    );
    expect(screen.getByRole("button", { name: /MCP/i }).getAttribute("aria-current")).toBe("page");

    rerender(
      <ExtensionsPanel
        scope="workspace"
        onScopeChange={onScopeChange}
        active="spaces"
        onSelect={onSelect}
      />
    );
    expect(screen.getByRole("button", { name: /Spaces/i }).getAttribute("aria-current")).toBe("page");
  });

  it("allows searching/filtering extension sections", () => {
    render(
      <ExtensionsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active="skills"
        onSelect={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Search extensions" }));
    const input = screen.getByRole("searchbox", { name: "Filter extensions" });
    expect(input).toBeTruthy();

    fireEvent.change(input, { target: { value: "skill" } });
    expect(screen.getByRole("button", { name: /Skills/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Connectors/i })).toBeNull();
  });
});

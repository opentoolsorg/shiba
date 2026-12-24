// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { AppShell } from "../layouts/AppShell";
import { RAIL_PARTS } from "./rail-parts";
import { ShellStrip } from "./ShellStrip";

beforeAll(() => Promise.all(RAIL_PARTS.map((part) => part.preload())));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("closes and opens the list, and keeps the focus on the switch", () => {
  function Shell() {
    const [collapsed, setCollapsed] = useState(false);
    return <ShellStrip panel={{ id: "list", collapsed, onToggle: () => setCollapsed(!collapsed) }} scope="personal" onOpenSearch={vi.fn()} />;
  }
  render(<Shell />);
  const collapse = screen.getByRole("button", { name: "Collapse sidebar" });
  expect(collapse.getAttribute("aria-controls")).toBe("list");
  collapse.focus();
  fireEvent.click(collapse);
  const expand = screen.getByRole("button", { name: "Expand sidebar" });
  expect(expand.getAttribute("aria-controls")).toBeNull();
  expect(document.activeElement).toBe(expand);
});

it("has no switch on a page without a list", () => {
  render(<ShellStrip scope="personal" onOpenSearch={vi.fn()} />);
  expect(screen.queryByRole("button", { name: /sidebar/ })).toBeNull();
});

it("turns Back and Forward off at the ends of the history, and follows it", () => {
  const history = Object.assign(new EventTarget(), { canGoBack: false, canGoForward: true });
  vi.stubGlobal("navigation", history);
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  render(<ShellStrip scope="personal" onOpenSearch={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Back" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: "Forward" })).toHaveProperty("disabled", false);
  history.canGoBack = true;
  fireEvent(history as unknown as Window, new Event("currententrychange"));
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(back).toHaveBeenCalledOnce();
});

it("opens the workspace list from the name", () => {
  const onSelect = vi.fn();
  const id = `ws_${"a".repeat(24)}`;
  render(
    <AppShell workspaceMenu={{
      workspaces: [{ workspaceId: id, name: "Acme team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: "o@example.com", role: "owner", version: 1, joinedAt: 1 } }],
      selectedWorkspaceId: "", onSelect, onCreate: vi.fn(),
    }}>
      <ShellStrip scope="personal" onOpenSearch={vi.fn()} />
    </AppShell>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Switch workspace, current: Personal workspace" }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Acme team" }));
  expect(onSelect).toHaveBeenCalledWith(id);
});

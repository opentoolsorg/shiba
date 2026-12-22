// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { AppNavRail, workspaceLabel, navStatusDotClass } from "./AppNavRail";
import { APP_AREAS, APP_NAV_ITEMS, MORE_MENU_AREAS, PRIMARY_RAIL_AREAS, areaViewsForScope, navigationLabel, areaForView } from "../app-navigation";
import { AppShell } from "../layouts/AppShell";
import { ContextPanel } from "./ui/ContextPanel";
import { WorkLeftPanel } from "./WorkLeftPanel";

afterEach(cleanup);

// The rail button's name is its label plus the visually hidden pending count. The test DOM's
// name computation may insert a space between the two spans; a browser reads "Work, 3 pending approvals".
const WORK_WITH_COUNT = /^Work ?, 3 pending approvals$/;
const APPROVALS_WITH_COUNT = /^Approvals ?, 3 pending approvals$/;

it("does not invent an operator identity", () => {
  expect(workspaceLabel(null)).toEqual({ name: "Signed in", detail: "This workspace" });
  expect(workspaceLabel("ada@example.com")).toEqual({ name: "ada", detail: "ada@example.com" });
  expect(workspaceLabel("operator-7")).toEqual({ name: "operator-7", detail: "This workspace" });
});
it("keeps stored unknown and cancelled thread statuses distinct", () => {
  expect(navStatusDotClass("unknown")).toContain("attention");
  expect(navStatusDotClass("cancelled")).toContain("destructive");
  expect(navStatusDotClass("completed")).toContain("success");
});

describe("six-area desktop shell", () => {
  it.each(APP_NAV_ITEMS)("marks the area for $id and exposes its actual destinations", ({ id }) => {
    const onNavigate = vi.fn();
    render(
      <AppShell
        activeView={id}
        onNavigate={onNavigate}
        pendingApprovalCount={3}
        workspaceMenu={{ workspaces: [], selectedWorkspaceId: "", onSelect: vi.fn(), onCreate: vi.fn() }}
      >
        <AppNavRail activeView={id} onNavigate={onNavigate} />
        <ContextPanel title="Surface controls">
          <button type="button">Existing control</button>
        </ContextPanel>
      </AppShell>,
    );
    const rail = screen.getByRole("navigation", { name: "Workspace areas" });
    expect(within(rail).getAllByRole("button")).toHaveLength(4);
    const area = areaForView(id);
    // Settings has no rail icon (it is opened from the account menu), so nothing is current there.
    const owner = PRIMARY_RAIL_AREAS.includes(area.id) ? area.label : MORE_MENU_AREAS.includes(area.id) ? "More" : null;
    // The rail here gets no pending count, so each button's accessible name is its area label.
    expect(
      within(rail)
        .getAllByRole("button")
        .filter((button) => button.getAttribute("aria-current") === "page"),
    ).toEqual(owner ? [within(rail).getByRole("button", { name: owner })] : []);
    const destinations = screen.getByRole("navigation", { name: `${area.label} destinations` });
    // A one-view area (Automations) has no directory to expand; the rail icon is its only entry.
    if (area.views.length === 1) return;
    const directory = within(destinations).queryByRole("button", { name: `${area.label} directory` });
    if (directory) {
      // The directory starts open so its destinations and the pending count are visible.
      expect(directory.getAttribute("aria-expanded")).toBe("true");
    }
    const destinationName = (view: typeof id) =>
      view === "approvals" ? APPROVALS_WITH_COUNT : navigationLabel(view);
    expect(
      within(destinations)
        .getByRole("button", { name: destinationName(id) })
        .getAttribute("aria-current"),
    ).toBe("page");
    for (const view of areaViewsForScope(area, false)) {
      fireEvent.click(within(destinations).getByRole("button", { name: destinationName(view) }));
      expect(onNavigate).toHaveBeenLastCalledWith(view);
    }
    expect(screen.getByRole("button", { name: "Existing control" })).toBeTruthy();
  });
  it("keeps the Work sidebar controls and adds area destinations", () => {
    render(
      <AppShell activeView="work" onNavigate={vi.fn()} pendingApprovalCount={0}>
        <WorkLeftPanel
          scope="personal"
          onScopeChange={vi.fn()}
          view="list"
          onViewChange={vi.fn()}
          needsYou={[]}
          assignedToMe={[]}
          everything={[]}
          onOpenTask={vi.fn()}
        />
      </AppShell>,
    );
    expect(screen.getByRole("navigation", { name: "Work destinations" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Work pages" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Needs you" })).toBeTruthy();
  });
  it("navigates each primary area and reports real pending approvals", () => {
    const onNavigate = vi.fn();
    render(<AppNavRail activeView="approvals" onNavigate={onNavigate} pendingApprovalCount={3} />);
    const work = screen.getByRole("button", { name: WORK_WITH_COUNT });
    expect(within(work).getByText("3").getAttribute("aria-hidden")).toBe("true");
    for (const area of APP_AREAS.filter((item) => PRIMARY_RAIL_AREAS.includes(item.id))) {
      fireEvent.click(screen.getByRole("button", { name: area.id === "work" ? WORK_WITH_COUNT : area.label }));
      expect(onNavigate).toHaveBeenLastCalledWith(area.defaultView);
    }
  });
  it("opens More with Files, Extensions and Automations, marks the active one and navigates", async () => {
    const onNavigate = vi.fn();
    render(<AppNavRail activeView="skills" onNavigate={onNavigate} />);
    const more = screen.getByRole("button", { name: "More" });
    expect(more.getAttribute("aria-current")).toBe("page");
    more.focus();
    await act(async () => {
      fireEvent.keyDown(more, { key: "ArrowDown" });
    });
    const items = screen.getAllByRole("menuitem");
    // Each area is followed by its pin button; Customize rail closes the menu.
    expect(items.map((item) => item.getAttribute("aria-label") ?? item.textContent)).toEqual([
      "Files",
      "Pin Files to rail",
      "Extensions",
      "Pin Extensions to rail",
      "Automations",
      "Pin Automations to rail",
      "Customize rail…",
    ]);
    expect(screen.getByRole("menuitem", { name: "Extensions" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("menuitem", { name: "Files" }).getAttribute("aria-current")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Files" }));
    });
    expect(onNavigate).toHaveBeenLastCalledWith("files");
  });
  it("opens Customize rail from More and keeps the dialog after it closes", async () => {
    render(<AppNavRail activeView="work" onNavigate={vi.fn()} />);
    const openCustomize = async () => {
      const more = screen.getByRole("button", { name: "More" });
      more.focus();
      await act(async () => {
        fireEvent.keyDown(more, { key: "ArrowDown" });
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("menuitem", { name: "Customize rail…" }));
      });
    };
    await openCustomize();
    const dialog = await screen.findByRole("dialog", { name: "Customize rail" });
    fireEvent.click(within(dialog).getByRole("switch", { name: "Files" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Customize rail" })).toBeNull());
    expect(screen.getByRole("button", { name: "Files" })).toBeTruthy();
    await openCustomize();
    expect(await screen.findByRole("dialog", { name: "Customize rail" })).toBeTruthy();
    window.localStorage.clear();
  });
  it("leaves Automations out of a team's rail and More menu, even when it is pinned", async () => {
    const more = async () => {
      const button = screen.getByRole("button", { name: "More" });
      button.focus();
      await act(async () => {
        fireEvent.keyDown(button, { key: "ArrowDown" });
      });
    };
    render(<AppNavRail activeView="work" onNavigate={vi.fn()} selectedWorkspaceId="workspace-1" />);
    await more();
    expect(screen.getAllByRole("menuitem").map((item) => item.getAttribute("aria-label") ?? item.textContent)).toEqual([
      "Files", "Pin Files to rail", "Extensions", "Pin Extensions to rail", "Customize rail…",
    ]);
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Customize rail…" }));
    });
    expect(await screen.findByText("Shows in your personal workspace only.")).toBeTruthy();
    // Turning it on changes the personal rail; the team rail still leaves it out.
    fireEvent.click(screen.getByRole("switch", { name: "Automations" }));
    const rail = document.querySelector('[aria-label="Workspace areas"]');
    expect(rail?.querySelector('[data-rail-area="work"]')).toBeTruthy();
    expect(rail?.querySelector('[data-rail-area="automations"]')).toBeNull();
    localStorage.clear();
  });
  it("lists only pages that open for a team beside the page", () => {
    render(
      <AppShell
        activeView="work"
        onNavigate={vi.fn()}
        pendingApprovalCount={0}
        workspaceMenu={{ workspaces: [], selectedWorkspaceId: "workspace-1", onSelect: vi.fn(), onCreate: vi.fn() }}
      >
        <ContextPanel title="Surface controls">{null}</ContextPanel>
      </AppShell>,
    );
    const destinations = screen.getByRole("navigation", { name: "Work destinations" });
    expect(within(destinations).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Work directory", "Home", "Board & timeline", "Inbox",
    ]);
  });
  it("keeps Settings out of the rail and reachable from the account menu", async () => {
    const onNavigate = vi.fn();
    render(<AppNavRail activeView="work" onNavigate={onNavigate} accountEmail="ada@example.com" />);
    const rail = screen.getByRole("navigation", { name: "Workspace areas" });
    expect(within(rail).queryByRole("button", { name: "Settings" })).toBeNull();
    const account = screen.getByRole("button", { name: "ada@example.com · workspace" });
    account.focus();
    await act(async () => {
      fireEvent.keyDown(account, { key: "ArrowDown" });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Settings" }));
    });
    expect(onNavigate).toHaveBeenLastCalledWith("settings");
  });
  it("shows the pending-approvals badge on the Work icon, not on Home or another area", () => {
    render(<AppNavRail activeView="approvals" onNavigate={vi.fn()} pendingApprovalCount={3} />);
    const rail = screen.getByRole("navigation", { name: "Workspace areas" });
    expect(within(within(rail).getByRole("button", { name: WORK_WITH_COUNT })).getByText(", 3 pending approvals")).toBeTruthy();
    expect(within(rail).getAllByText(", 3 pending approvals")).toHaveLength(1);
    expect(within(rail).queryByRole("button", { name: "Home" })).toBeNull();
  });
  it("lists Employees, Chats and Work first, in that order", () => {
    render(<AppNavRail activeView="work" onNavigate={vi.fn()} />);
    const rail = screen.getByRole("navigation", { name: "Workspace areas" });
    expect(within(rail).getAllByRole("button")).toEqual(
      ["Employees", "Chats", "Work", "More"].map((name) => within(rail).getByRole("button", { name })),
    );
  });
  it("preserves collapse focus across shortcuts without stealing main-stage focus", () => {
    function Navigation() {
      const [collapsed, setCollapsed] = useState(false);
      return (
        <>
          <AppNavRail
            activeView="work"
            onNavigate={vi.fn()}
            sidebarPanelId="work-panel"
            collapsed={collapsed}
            onToggleCollapse={() => setCollapsed(!collapsed)}
          />
          <input aria-label="Task draft" />
        </>
      );
    }
    render(<Navigation />);
    const rail = screen.getByRole("complementary", { name: "Primary Left Rail" });
    expect(rail.className).toContain("hidden");
    expect(rail.className).toContain("lg:flex");
    const collapse = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(collapse.getAttribute("aria-controls")).toBe("work-panel");
    collapse.focus();
    fireEvent.click(collapse);
    const expand = screen.getByRole("button", { name: "Expand sidebar" });
    expect(expand.getAttribute("aria-controls")).toBeNull();
    expect(document.activeElement).toBe(expand);
    fireEvent.click(expand);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Collapse sidebar" }));
  });
  it("preserves account actions, theme, the get-started entry and Escape focus", () => {
    const onNavigate = vi.fn(),
      onToggleTheme = vi.fn(),
      onOpenSetup = vi.fn(),
      onSignOut = vi.fn();
    render(
      <AppNavRail
        activeView="tasks"
        onNavigate={onNavigate}
        theme="light"
        onToggleTheme={onToggleTheme}
        onOpenSetup={onOpenSetup}
        onSignOut={onSignOut}
        connectionLabel="Live connection lost"
        connectionTone="error"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Switch to dark theme" }));
    expect(onToggleTheme).toHaveBeenCalledOnce();
    const profile = screen.getByRole("button", { name: "Workspace profile" });
    fireEvent.click(profile);
    expect(screen.getByText("Live connection lost")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(profile);
    fireEvent.click(profile);
    expect(screen.queryByRole("menuitem", { name: /^Setup/ })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Get started" }));
    expect(onOpenSetup).toHaveBeenCalledOnce();
    fireEvent.click(profile);
    fireEvent.click(screen.getByRole("menuitem", { name: /Remote access/ }));
    expect(onNavigate).toHaveBeenCalledWith("remote");
    fireEvent.click(profile);
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });
});

describe("mobile navigation", () => {
  it("keeps a scrim strip visible beside the sheet on narrow phones", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../styles.css"), "utf8");
    expect(css).toMatch(/\.shiba-navigation-sheet \{[^}]*width:\s*min\(340px,\s*calc\(100vw - 1rem\)\)/);
  });
  it("makes every primary destination directly reachable and closes after selection", () => {
    const onNavigate = vi.fn(),
      onClose = vi.fn();
    render(
      <AppNavRail activeView="tasks" onNavigate={onNavigate} variant="sheet" onClose={onClose} />,
    );
    const areas = screen.getByRole("navigation", { name: "Workspace areas" });
    for (const item of APP_NAV_ITEMS) {
      fireEvent.click(within(areas).getAllByRole("button", { name: navigationLabel(item.id) })[0]!);
      expect(onNavigate).toHaveBeenLastCalledWith(item.id);
    }
    expect(onClose).toHaveBeenCalledTimes(APP_NAV_ITEMS.length);
  });
  it("leaves pages that do not open for a team out of the drawer", () => {
    render(<AppNavRail activeView="work" onNavigate={vi.fn()} variant="sheet" selectedWorkspaceId="workspace-1" />);
    const drawer = screen.getByRole("navigation", { name: "Workspace areas" });
    expect(within(drawer).getByRole("button", { name: "Memory" })).toBeTruthy();
    for (const name of ["Automations", "Approvals", "Tasks", "Outputs", "Mailbox", "Analytics"])
      expect(within(drawer).queryByRole("button", { name })).toBeNull();
  });
  it("filters real sessions and opens a selected thread", () => {
    const onSelectSession = vi.fn(),
      onClose = vi.fn();
    render(
      <AppNavRail
        activeView="threads"
        onNavigate={vi.fn()}
        variant="sheet"
        onClose={onClose}
        onSelectSession={onSelectSession}
        sessions={[
          {
            id: "run-1",
            title: "Fix checkout",
            repoName: "acme/shop",
            status: "completed",
            updatedAt: 1,
          },
          {
            id: "run-2",
            title: "Add audit",
            repoName: "acme/api",
            status: "running",
            updatedAt: 2,
          },
        ]}
      />,
    );
    const first = screen.getByRole("option", { name: /Fix checkout/ });
    const second = screen.getByRole("option", { name: /Add audit/ });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(second);
    expect(onSelectSession).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(second, { key: "Home" });
    expect(document.activeElement).toBe(first);
    fireEvent.change(screen.getByRole("textbox", { name: "Search threads" }), {
      target: { value: "acme/api" },
    });
    expect(screen.queryByRole("option", { name: /Fix checkout/ })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: /Add audit/ }));
    expect(onSelectSession).toHaveBeenCalledWith("run-2");
    expect(onClose).toHaveBeenCalledOnce();
  });
  it("reactivates the already selected thread and closes the sheet", () => {
    const onSelectSession = vi.fn(),
      onClose = vi.fn();
    render(
      <AppNavRail
        activeView="settings"
        onNavigate={vi.fn()}
        variant="sheet"
        onClose={onClose}
        onSelectSession={onSelectSession}
        selectedSessionId="run-2"
        sessions={[
          {
            id: "run-2",
            title: "Add audit",
            repoName: "acme/api",
            status: "running",
            updatedAt: 2,
          },
        ]}
      />,
    );
    const selected = screen.getByRole("option", { name: /Add audit/ });
    fireEvent.click(selected);
    expect(onSelectSession).toHaveBeenCalledWith("run-2");
    expect(onClose).toHaveBeenCalledOnce();
    onSelectSession.mockClear();
    onClose.mockClear();
    fireEvent.keyDown(selected, { key: "Enter" });
    expect(onSelectSession).toHaveBeenCalledWith("run-2");
    expect(onClose).toHaveBeenCalledOnce();
  });
  it("traps drawer focus and lets the account menu consume Escape first", async () => {
    const onClose = vi.fn();
    render(
      <AppNavRail activeView="tasks" onNavigate={vi.fn()} variant="sheet" onClose={onClose} />,
    );
    const drawer = screen.getByRole("dialog", { name: "Workspace navigation" });
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));
    for (const shiftKey of [false, false, true]) {
      fireEvent.keyDown(document.activeElement ?? drawer, { key: "Tab", shiftKey });
      await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));
    }
    const profile = within(drawer).getByRole("button", { name: "Workspace profile" });
    fireEvent.click(profile);
    fireEvent.keyDown(document.activeElement ?? profile, { key: "Escape" });
    await waitFor(() => expect(profile.getAttribute("aria-expanded")).toBe("false"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement ?? profile, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });
});

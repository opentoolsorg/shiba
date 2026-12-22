// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import type { EmployeeStatus } from "../agent-status";
import type { CustomAgentWire } from "./CustomAgentsView";
import { AppNavRail, workspaceLabel } from "./AppNavRail";
import { navStatusDotClass } from "./navigation-drawer";
import { RAIL_PARTS } from "./rail-parts";
import { APP_AREAS, APP_NAV_ITEMS, areaForView, areaViewsForScope, navigationLabel } from "../app-navigation";
import { AppShell } from "../layouts/AppShell";

beforeAll(() => Promise.all(RAIL_PARTS.map((part) => part.preload())));
afterEach(cleanup);

// The rail button's name is its label plus the visually hidden pending count. The test DOM's
// name computation may insert a space between the two spans; a browser reads "Needs you, 3 pending approvals".
const NEEDS_YOU_WITH_COUNT = /^Needs you ?, 3 pending approvals$/;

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

const employee = (id: string, name: string, archivedAt?: number) =>
  ({ id, slug: id, version: 1, archivedAt, config: { name } }) as CustomAgentWire;
const menu = () => screen.getByRole("navigation", { name: "Workspace areas" });
/** The menu's rows in reading order, by visible text. */
const rows = () => within(menu()).getAllByRole("button").map((button) => button.textContent);

describe("the desktop menu", () => {
  it("shows one list of words for a team: the five items, Employees, More and Settings", () => {
    render(<AppNavRail activeView="work" onNavigate={vi.fn()} selectedWorkspaceId="workspace-1" />);
    expect(rows()).toEqual(["Home", "Needs you", "Chats", "Work", "Apps", "Employees", "More", "Settings"]);
  });
  it("leaves Home out for a person, whose own chat is the first page", () => {
    render(<AppNavRail activeView="threads" onNavigate={vi.fn()} />);
    expect(rows()).toEqual(["Needs you", "Chats", "Activity", "Work", "Apps", "Employees", "More", "Settings"]);
  });
  it.each(APP_AREAS)("unfolds only the current area's pages for $id", ({ id, defaultView, views }) => {
    const onNavigate = vi.fn();
    const listed = areaViewsForScope({ views }, false);
    const page = listed.at(-1);
    if (!page) return;
    render(<AppNavRail activeView={page} onNavigate={onNavigate} />);
    const current = within(menu()).getAllByRole("button").filter((button) => button.getAttribute("aria-current") === "page");
    expect(current.map((button) => button.textContent)).toEqual([page === defaultView ? areaForView(page).label : navigationLabel(page)]);
    const destinations = within(menu()).queryAllByRole("navigation");
    expect(destinations).toHaveLength(listed.length > 1 ? 1 : 0);
    for (const view of listed.filter((item) => item !== defaultView)) {
      fireEvent.click(within(destinations[0]!).getByRole("button", { name: navigationLabel(view) }));
      expect(onNavigate).toHaveBeenLastCalledWith(view);
    }
    fireEvent.click(menu().querySelector(`[data-rail-area="${id}"]`)!);
    expect(onNavigate).toHaveBeenLastCalledWith(defaultView);
  });
  it("counts pending approvals on Needs you, and nowhere else", () => {
    const onNavigate = vi.fn();
    render(<AppNavRail activeView="threads" onNavigate={onNavigate} pendingApprovalCount={3} />);
    const needsYou = within(menu()).getByRole("button", { name: NEEDS_YOU_WITH_COUNT });
    expect(within(needsYou).getByText("3").getAttribute("aria-hidden")).toBe("true");
    expect(within(menu()).getAllByText(", 3 pending approvals")).toHaveLength(1);
    fireEvent.click(needsYou);
    expect(onNavigate).toHaveBeenLastCalledWith("approvals");
  });
  it("opens More in place, and keeps it open on one of its pages", () => {
    const onNavigate = vi.fn();
    const { rerender } = render(<AppNavRail activeView="work" onNavigate={onNavigate} />);
    const more = within(menu()).getByRole("button", { name: "More" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(rows().slice(rows().indexOf("More"))).toEqual(["More", "Files", "Skills", "Memory", "Automations", "Settings"]);
    fireEvent.click(within(menu()).getByRole("button", { name: "Skills" }));
    expect(onNavigate).toHaveBeenLastCalledWith("skills");
    fireEvent.click(more);
    rerender(<AppNavRail activeView="skills" onNavigate={onNavigate} />);
    // The reader closed it, so it stays closed and More itself marks where they are.
    expect(more.getAttribute("aria-current")).toBe("true");
    cleanup();
    render(<AppNavRail activeView="skills" onNavigate={onNavigate} />);
    expect(within(menu()).getByRole("button", { name: "Skills" }).getAttribute("aria-current")).toBe("page");
  });
  it.each([
    { companyBrainAvailable: true, listed: ["More", "Files", "Skills", "Company brain", "Settings"] },
    { companyBrainAvailable: false, listed: ["More", "Files", "Skills", "Settings"] },
  ])("offers a team Company brain only when the deployment has it: $companyBrainAvailable", ({ companyBrainAvailable, listed }) => {
    render(<AppNavRail activeView="work" onNavigate={vi.fn()} selectedWorkspaceId="workspace-1" companyBrainAvailable={companyBrainAvailable} />);
    fireEvent.click(within(menu()).getByRole("button", { name: "More" }));
    expect(rows().slice(rows().indexOf("More"))).toEqual(listed);
  });
  it("lists the employees with their latest work, and a word only when there is something to say", () => {
    const onOpenEmployee = vi.fn(), onHireEmployee = vi.fn();
    const people = [employee("a", "Ada"), employee("b", "Ben"), employee("c", "Cleo"), employee("old", "Olga", 1)];
    const status = { a: { kind: "needs-you", count: 1 }, b: { kind: "working", count: 2 }, c: { kind: "quiet", lastActiveAt: 1 } } as Record<string, EmployeeStatus>;
    const props = {
      activeView: "home" as const, onNavigate: vi.fn(), selectedWorkspaceId: "workspace-1", customAgentRecords: people,
      employeeStatusFor: ({ id }: CustomAgentWire) => status[id]!, latestWorkFor: (id: string) => (id === "a" ? "Q4 outreach list" : null),
      onOpenEmployee, onHireEmployee,
    };
    const { rerender } = render(<AppNavRail {...props} showEmployees />);
    const list = screen.getByRole("list", { name: "AI employees" });
    expect(within(list).getAllByRole("button").map((button) => button.textContent)).toEqual(["AdaNeeds you · Q4 outreach list", "BenWorking", "Cleo"]);
    fireEvent.click(within(list).getByRole("button", { name: /Ben/ }));
    expect(onOpenEmployee).toHaveBeenCalledWith("b");
    fireEvent.click(screen.getByRole("button", { name: "Hire an employee" }));
    expect(onHireEmployee).toHaveBeenCalledOnce();
    // Beside the Employees side panel the same people are not listed twice.
    rerender(<AppNavRail {...props} />);
    expect(screen.queryByRole("list", { name: "AI employees" })).toBeNull();
  });
  it("lists eight employees and links to the rest", () => {
    const onOpenRoster = vi.fn();
    render(
      <AppNavRail activeView="home" onNavigate={vi.fn()} selectedWorkspaceId="workspace-1" showEmployees onOpenEmployee={vi.fn()} onOpenRoster={onOpenRoster}
        customAgentRecords={Array.from({ length: 10 }, (_, index) => employee(`e${index}`, `Employee ${index}`))} />,
    );
    const list = screen.getByRole("list", { name: "AI employees" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(9);
    fireEvent.click(within(list).getByRole("button", { name: "All 10 employees" }));
    expect(onOpenRoster).toHaveBeenCalledOnce();
  });
  it("gives a person a link to all employees, because Employees opens the default employee's chat", () => {
    const onOpenRoster = vi.fn();
    render(<AppNavRail activeView="custom-agents" onNavigate={vi.fn()} onOpenRoster={onOpenRoster} rosterActive />);
    const all = within(menu()).getByRole("button", { name: "All employees" });
    expect(all.getAttribute("aria-current")).toBe("page");
    fireEvent.click(all);
    expect(onOpenRoster).toHaveBeenCalledOnce();
  });
  it("opens the workspace list from the name at the top", () => {
    const onSelect = vi.fn();
    const id = `ws_${"a".repeat(24)}`;
    render(
      <AppShell workspaceMenu={{
        workspaces: [{ workspaceId: id, name: "Acme team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: "o@example.com", role: "owner", version: 1, joinedAt: 1 } }],
        selectedWorkspaceId: "", onSelect, onCreate: vi.fn(),
      }}>
        <AppNavRail activeView="work" onNavigate={vi.fn()} />
      </AppShell>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Switch workspace, current: Personal workspace" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Acme team" }));
    expect(onSelect).toHaveBeenCalledWith(id);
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
      fireEvent.click(within(areas).getByRole("button", { name: item.label }));
      expect(onNavigate).toHaveBeenLastCalledWith(item.id);
    }
    expect(onClose).toHaveBeenCalledTimes(APP_NAV_ITEMS.length);
  });
  it("leaves pages that do not open for a team out of the drawer", () => {
    render(<AppNavRail activeView="work" onNavigate={vi.fn()} variant="sheet" selectedWorkspaceId="workspace-1" />);
    const drawer = screen.getByRole("navigation", { name: "Workspace areas" });
    expect(within(drawer).getByRole("button", { name: "Company brain" })).toBeTruthy();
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

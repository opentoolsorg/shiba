// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { EmployeeStatus } from "../agent-status";
import type { CustomAgentWire } from "./CustomAgentsView";
import { AppNavRail, workspaceLabel } from "./AppNavRail";
import { RAIL_PARTS } from "./rail-parts";
import { APP_AREAS, APP_NAV_ITEMS, MORE_MENU_AREAS } from "../app-navigation";

beforeAll(() => Promise.all(RAIL_PARTS.map((part) => part.preload())));
afterEach(cleanup);

it("does not invent an operator identity", () => {
  expect(workspaceLabel(null)).toEqual({ name: "Signed in", detail: "This workspace" });
  expect(workspaceLabel("ada@example.com")).toEqual({ name: "ada", detail: "ada@example.com" });
  expect(workspaceLabel("operator-7")).toEqual({ name: "operator-7", detail: "This workspace" });
});

const employee = (id: string, name: string, archivedAt?: number) =>
  ({ id, slug: id, version: 1, archivedAt, config: { name } }) as CustomAgentWire;
const menu = () => screen.getByRole("navigation", { name: "Workspace areas" });
/** The menu's rows in reading order, by visible text. */
const rows = () => within(menu()).getAllByRole("button").map((button) => button.textContent);

const openMore = () => fireEvent.click(within(menu()).getByRole("button", { name: "More" }));
const moreItems = () => screen.getAllByRole("menuitem").map((item) => item.textContent);

describe("the desktop bar", () => {
  it("shows a word for each main area, and Settings at the end", () => {
    render(<AppNavRail activeView="work" onNavigate={vi.fn()} />);
    expect(rows()).toEqual(["Agents", "Library", "Apps", "Automations", "More"]);
    expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy();
  });
  it("leaves Automations out for a team, where it does not open", () => {
    render(<AppNavRail activeView="work" onNavigate={vi.fn()} selectedWorkspaceId="workspace-1" />);
    expect(rows()).toEqual(["Agents", "Library", "Apps", "More"]);
  });
  it.each(APP_AREAS)("opens $id in one step or from More, and marks it", ({ id, label, defaultView }) => {
    const onNavigate = vi.fn();
    render(<AppNavRail activeView={defaultView} onNavigate={onNavigate} />);
    const rail = within(screen.getByRole("complementary", { name: "Primary Left Rail" }));
    if (MORE_MENU_AREAS.includes(id)) {
      expect(rail.getByRole("button", { name: "More" }).getAttribute("aria-current")).toBe("true");
      openMore();
      const item = screen.getByRole("menuitem", { name: label });
      expect(item.getAttribute("aria-current")).toBe("page");
      fireEvent.click(item);
    } else {
      const item = rail.getByRole("button", { name: label });
      expect(item.getAttribute("aria-current")).toBe("page");
      fireEvent.click(item);
    }
    expect(onNavigate).toHaveBeenLastCalledWith(defaultView);
    expect(rail.getAllByRole("button").filter((button) => button.hasAttribute("aria-current"))).toHaveLength(1);
  });
  it.each(["home", "operations", "threads", "jobs"] as const)("marks Agents on %s, which has no item of its own", (view) => {
    render(<AppNavRail activeView={view} onNavigate={vi.fn()} selectedWorkspaceId="workspace-1" />);
    expect(within(menu()).getByRole("button", { name: "Agents" }).getAttribute("aria-current")).toBe("true");
  });
  it("counts on Agents what waits for this person, and nowhere else", () => {
    render(<AppNavRail activeView="library" onNavigate={vi.fn()} pendingApprovalCount={3} />);
    // The test DOM may put a space between the two spans; a browser reads "Agents, 3 waiting".
    const agents = within(menu()).getByRole("button", { name: /^Agents ?, 3 waiting$/ });
    expect(within(agents).getByText("3").getAttribute("aria-hidden")).toBe("true");
    expect(within(menu()).getAllByText(", 3 waiting")).toHaveLength(1);
  });
  it.each([
    { who: "a person", team: false, brain: true, listed: ["All tasks", "Task queue", "Swarm", "Memory", "Skills", "Activity"] },
    { who: "a team", team: true, brain: true, listed: ["All tasks", "Company brain", "Skills"] },
    { who: "a team without the Company brain", team: true, brain: false, listed: ["All tasks", "Skills"] },
  ])("lists under More the pages that open for $who", ({ team, brain, listed }) => {
    render(<AppNavRail activeView="custom-agents" onNavigate={vi.fn()} selectedWorkspaceId={team ? "workspace-1" : ""} companyBrainAvailable={brain} />);
    openMore();
    expect(moreItems()).toEqual(listed);
  });
  it.each([["workspace-1", "home"], ["", "custom-agents"]])("opens the first page from the Shiba mark (workspace: '%s')", (selectedWorkspaceId, view) => {
    const onNavigate = vi.fn();
    render(<AppNavRail activeView="work" onNavigate={onNavigate} selectedWorkspaceId={selectedWorkspaceId} />);
    fireEvent.click(screen.getByRole("link", { name: "Shiba Home" }));
    expect(onNavigate).toHaveBeenCalledWith(view);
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
    // A person's chats open from Agents.
    const items = APP_NAV_ITEMS.filter((item) => item.id !== "threads");
    for (const item of items) {
      fireEvent.click(within(areas).getByRole("button", { name: item.label }));
      expect(onNavigate).toHaveBeenLastCalledWith(item.id);
    }
    expect(onClose).toHaveBeenCalledTimes(items.length);
  });
  it("leaves pages that do not open for a team out of the drawer", () => {
    render(<AppNavRail activeView="work" onNavigate={vi.fn()} variant="sheet" selectedWorkspaceId="workspace-1" />);
    const drawer = screen.getByRole("navigation", { name: "Workspace areas" });
    expect(within(drawer).getByRole("button", { name: "Company brain" })).toBeTruthy();
    for (const name of ["Automations", "Activity", "Approvals", "Task queue", "Outputs", "Mailbox", "Analytics"])
      expect(within(drawer).queryByRole("button", { name })).toBeNull();
  });
  it("lists the pages of the current area, with a link to all agents", () => {
    const onNavigate = vi.fn(), onOpenRoster = vi.fn();
    render(<AppNavRail activeView="threads" onNavigate={onNavigate} variant="sheet" selectedWorkspaceId="workspace-1" onOpenRoster={onOpenRoster} />);
    const pages = within(within(menu()).getByRole("navigation", { name: "Agents destinations" }));
    expect(pages.getAllByRole("button").map((button) => button.textContent)).toEqual(["All agents", "Group chats", "Jobs"]);
    expect(pages.getByRole("button", { name: "Group chats" }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(pages.getByRole("button", { name: "All agents" }));
    expect(onOpenRoster).toHaveBeenCalledOnce();
  });
  it("shows an employee's latest work, and a word only when there is something to say", () => {
    const people = [employee("a", "Ada"), employee("b", "Ben"), employee("c", "Cleo"), employee("old", "Olga", 1)];
    const status = { a: { kind: "needs-you", count: 1 }, b: { kind: "working", count: 2 }, c: { kind: "quiet", lastActiveAt: 1 } } as Record<string, EmployeeStatus>;
    const onHireEmployee = vi.fn();
    render(
      <AppNavRail activeView="home" onNavigate={vi.fn()} variant="sheet" selectedWorkspaceId="workspace-1" customAgentRecords={people} onOpenEmployee={vi.fn()} onHireEmployee={onHireEmployee}
        employeeStatusFor={({ id }: CustomAgentWire) => status[id]!} latestWorkFor={(id: string) => (id === "a" ? "Q4 outreach list" : null)} />,
    );
    const list = screen.getByRole("list", { name: "AI employees" });
    expect(within(list).getAllByRole("button").map((button) => button.textContent)).toEqual(["AdaNeeds you · Q4 outreach list", "BenWorking", "Cleo"]);
    fireEvent.click(screen.getByRole("button", { name: "Add an agent" }));
    expect(onHireEmployee).toHaveBeenCalledOnce();
  });
  it("lists eight employees and links to the rest", () => {
    const onOpenRoster = vi.fn();
    render(
      <AppNavRail activeView="work" onNavigate={vi.fn()} variant="sheet" selectedWorkspaceId="workspace-1" onOpenEmployee={vi.fn()} onOpenRoster={onOpenRoster}
        customAgentRecords={Array.from({ length: 10 }, (_, index) => employee(`e${index}`, `Employee ${index}`))} />,
    );
    const list = screen.getByRole("list", { name: "AI employees" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(9);
    fireEvent.click(within(list).getByRole("button", { name: "All 10 agents" }));
    expect(onOpenRoster).toHaveBeenCalledOnce();
  });
  it("shows every area of a team, with each employee once", () => {
    const onOpenEmployee = vi.fn(), onClose = vi.fn();
    render(
      <AppNavRail activeView="work" onNavigate={vi.fn()} variant="sheet" onClose={onClose} selectedWorkspaceId="workspace-1" companyBrainAvailable={false}
        customAgentRecords={[employee("a", "Ada"), employee("s", "Shiba")]} onOpenEmployee={onOpenEmployee} onOpenSearch={vi.fn()} />,
    );
    expect(rows()).toEqual(["Agents", "Ada", "Shiba", "Library", "Apps", "All tasks", "Skills", "Settings"]);
    expect(screen.getByRole("button", { name: "Search" })).toBeTruthy();
    fireEvent.click(within(menu()).getByRole("button", { name: "Shiba" }));
    expect(onOpenEmployee).toHaveBeenCalledWith("s");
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

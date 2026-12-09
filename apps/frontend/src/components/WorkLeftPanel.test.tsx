// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AppShell } from "../layouts/AppShell";
import { WorkLeftPanel, type WorkLeftPanelProps } from "./WorkLeftPanel";

afterEach(() => cleanup());

const setup = (overrides: Partial<WorkLeftPanelProps> = {}) => {
  const props: WorkLeftPanelProps = {
    scope: "workspace",
    onScopeChange: vi.fn(),
    view: "list",
    onViewChange: vi.fn(),
    needsYou: [],
    assignedToMe: [],
    everything: [],
    onOpenTask: vi.fn(),
    ...overrides,
  };
  render(<WorkLeftPanel {...props} />);
  return props;
};

describe("WorkLeftPanel", () => {
  it("keeps workspace switching global and lets the panel change views", () => {
    const props = setup();
    expect(screen.queryByRole("button", { name: "Workspace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Personal" })).toBeNull();
    expect(props.onScopeChange).not.toHaveBeenCalled();
    const nav = screen.getByRole("navigation", { name: "Work pages" });
    expect(within(nav).getByRole("button", { name: "List" }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(within(nav).getByRole("button", { name: "Organization" }));
    expect(props.onViewChange).toHaveBeenCalledWith("organization");
  });

  it("opens the shell's workspace list from the panel header", () => {
    const onSelect = vi.fn();
    render(
      <AppShell
        activeView="work"
        onNavigate={vi.fn()}
        pendingApprovalCount={0}
        workspaceMenu={{
          workspaces: [
            {
              workspaceId: `ws_${"a".repeat(24)}`,
              name: "Acme team",
              version: 1,
              createdAt: 1,
              membership: { workspaceId: `ws_${"a".repeat(24)}`, userId: "o@example.com", role: "owner", version: 1, joinedAt: 1 },
            },
          ],
          selectedWorkspaceId: "",
          onSelect,
          onCreate: vi.fn(),
        }}
      >
        <WorkLeftPanel scope="personal" onScopeChange={vi.fn()} view="list" onViewChange={vi.fn()} needsYou={[]} assignedToMe={[]} everything={[]} onOpenTask={vi.fn()} />
      </AppShell>,
    );
    const trigger = screen.getByRole("button", { name: "Switch workspace, current: Personal workspace" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Acme team" }));
    expect(onSelect).toHaveBeenCalledWith(`ws_${"a".repeat(24)}`);
  });

  it("shows real empty copy for each section", () => {
    setup();
    expect(screen.getByText("Nothing needs you")).toBeTruthy();
    expect(screen.getByText("Nothing assigned to you")).toBeTruthy();
    expect(screen.getByText("No open tasks")).toBeTruthy();
  });

  it("lists open tasks, highlights the selected row and opens a task", () => {
    const props = setup({
      everything: [
        { id: "a", title: "Write launch brief", status: "queued" },
        { id: "b", title: "Ship pricing page", status: "running" },
      ],
      selectedId: "b",
    });
    const everything = screen.getByRole("region", { name: "Everything" });
    expect(within(everything).getByRole("button", { name: "Ship pricing page" }).getAttribute("aria-current")).toBe("true");
    expect(within(everything).getByRole("button", { name: "Write launch brief" }).getAttribute("aria-current")).toBeNull();
    fireEvent.click(within(everything).getByRole("button", { name: "Write launch brief" }));
    expect(props.onOpenTask).toHaveBeenCalledWith("a");
  });

  it("collapses and expands a section", () => {
    setup({ needsYou: [{ id: "r", title: "Approve deploy", status: "needs-approval" }] });
    const toggle = screen.getByRole("button", { name: /Needs you/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Approve deploy" })).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Approve deploy" })).toBeTruthy();
  });

  it("lists pending approvals first in Needs you with a count and opens the approval", () => {
    const props = setup({ needsYou: [{ id: "approval:a1", title: "Approve tool: shell", status: "needs-approval" }] });
    const section = screen.getByRole("region", { name: "Needs you" });
    expect(within(section).getByRole("button", { name: /Needs you/ }).textContent).toContain("1");
    fireEvent.click(within(section).getByRole("button", { name: "Approve tool: shell" }));
    expect(props.onOpenTask).toHaveBeenCalledWith("approval:a1");
  });

  it("shows one Inbox row with its count in Needs you, after the approvals, and opens it", () => {
    const onOpen = vi.fn();
    setup({ needsYou: [{ id: "approval:a1", title: "Approve deploy", status: "needs-approval" }], inbox: { count: 3, onOpen } });
    const section = screen.getByRole("region", { name: "Needs you" });
    const rows = within(section).getAllByRole("listitem").map((item) => item.textContent);
    expect(rows).toEqual(["Approve deploy", "Inbox3"]);
    expect(within(section).getByRole("button", { name: /Needs you/ }).textContent).toContain("4");
    fireEvent.click(within(section).getByRole("button", { name: /Inbox/ }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("keeps Nothing needs you when the inbox is empty", () => {
    setup({ inbox: { count: 0, onOpen: vi.fn() } });
    expect(screen.getByText("Nothing needs you")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Inbox/ })).toBeNull();
  });

  it("offers search only when a handler is given", () => {
    const onSearch = vi.fn();
    setup({ onSearch });
    fireEvent.click(screen.getByRole("button", { name: "Search tasks" }));
    expect(onSearch).toHaveBeenCalledOnce();
  });

  it("labels why a task is in Needs you", () => {
    setup({ needsYou: [
      { id: "r", title: "Pricing page", status: "in-review", reason: "In review" },
      { id: "b", title: "Legal copy", status: "in-progress", reason: "Blocked" },
      { id: "a", title: "Approve launch", status: "needs-approval" },
    ] });
    const needsYou = screen.getByRole("region", { name: "Needs you" });
    expect(within(needsYou).getByRole("button", { name: "Pricing page In review" })).toBeDefined();
    expect(within(needsYou).getByRole("button", { name: "Legal copy Blocked" })).toBeDefined();
    expect(within(needsYou).getByRole("button", { name: "Approve launch" })).toBeDefined();
  });
});

// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebThread } from "../agent-threads";
import { AgentsPanel } from "./AgentsPanel";
import { AppShell } from "../layouts/AppShell";
import type { CustomAgentWire } from "./CustomAgentsView";

afterEach(() => {
  cleanup();
});

const mockAgents: CustomAgentWire[] = [
  {
    id: "agent-1",
    slug: "researcher",
    version: 1,
    config: {
      name: "Research Partner",
      instructions: "Find evidence and cite sources.",
      harness: "opencode",
      roleTemplateId: "research",
    },
  },
  {
    id: "agent-2",
    slug: "coder",
    version: 1,
    config: {
      name: "Engineering Lead",
      emoji: "💻",
      instructions: "Review code and write tests.",
      harness: "opencode",
    },
  },
];

const mockThreads: WebThread[] = [
  {
    id: "thread-1",
    name: "Competitor analysis",
    agentName: "web:user:1",
    updatedAt: 100,
    metadata: { customAgentId: "agent-1" },
  },
  {
    id: "thread-2",
    name: "Tech debt review",
    agentName: "web:user:2",
    updatedAt: 200,
    metadata: { customAgentId: "agent-2" },
  },
  {
    id: "thread-3",
    name: "Literature review",
    agentName: "web:user:3",
    updatedAt: 300,
    metadata: { customAgentId: "agent-1" },
  },
];

describe("AgentsPanel", () => {
  it("pins the chief tile first without static role group headings", () => {
    render(<AgentsPanel scope="personal" onScopeChange={vi.fn()} active="" onSelect={vi.fn()} agents={mockAgents} threads={mockThreads} />);
    const list = screen.getByRole("list", { name: "Employees" });
    expect(list.querySelector("h3")).toBeNull();
    expect(screen.getByRole("button", { name: /Shiba threads/ })).toBeTruthy();
    const content = list.textContent ?? "";
    expect(content.indexOf("Shiba")).toBeLessThan(content.indexOf("Research Partner"));
  });

  it("renders panel title and actions without duplicating the app-wide workspace picker", () => {
    const onScopeChange = vi.fn();
    const onNewAgent = vi.fn();
    const onNewChat = vi.fn();
    const onSearchAll = vi.fn();
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={onScopeChange}
        active="agent-1"
        onSelect={vi.fn()}
        onNewAgent={onNewAgent}
        onNewChat={onNewChat}
        onSearchAll={onSearchAll}
        agents={mockAgents}
        threads={mockThreads}
      />,
    );

    expect(screen.getByRole("heading", { name: "Employees" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Search employees" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(onNewChat).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Search all" }));
    expect(onSearchAll).toHaveBeenCalledOnce();
    const newBtn = screen.getByRole("button", { name: "New employee" });
    expect(newBtn).toBeTruthy();
    fireEvent.click(newBtn);
    expect(onNewAgent).toHaveBeenCalledOnce();

    expect(screen.queryByRole("button", { name: "Personal" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Workspace" })).toBeNull();
    expect(onScopeChange).not.toHaveBeenCalled();
  });

  it("renders real custom agents without static owner or workspace subtitles", () => {
    const { rerender } = render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active="agent-1"
        onSelect={vi.fn()}
        ownerName="Alice"
        agents={mockAgents}
        threads={mockThreads}
      />,
    );

    expect(screen.getByText("Research Partner")).toBeTruthy();
    expect(screen.getByText("Engineering Lead")).toBeTruthy();
    expect(document.querySelector(".agent-avatar[data-employee-role]")).toBeTruthy();
    expect(screen.queryByText("Alice · Personal chief of staff")).toBeNull();

    rerender(
      <AgentsPanel
        scope="workspace"
        onScopeChange={vi.fn()}
        active="agent-1"
        onSelect={vi.fn()}
        workspaceName="Acme Corp"
        agents={mockAgents}
        threads={mockThreads}
      />,
    );

    expect(screen.queryByText("Acme Corp · Workspace chief of staff")).toBeNull();
  });

  it("expands an agent with > and triggers onNewThread with the plus action", () => {
    const onSelectAgent = vi.fn();
    const onSelect = vi.fn();
    const onNewThread = vi.fn();

    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active=""
        onSelect={onSelect}
        onSelectAgent={onSelectAgent}
        onNewThread={onNewThread}
        agents={mockAgents}
        threads={mockThreads}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show Research Partner threads", expanded: false }));
    expect(screen.getByRole("button", { name: "Show Research Partner threads", expanded: true })).toBeTruthy();
    expect(onSelectAgent).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();

    const plusBtn = screen.getByRole("button", { name: "New thread with Research Partner" });
    fireEvent.click(plusBtn);
    expect(onNewThread).toHaveBeenCalledWith("agent-1");
  });

  it("opens the agent from the row body without expanding it; > is the only expander", () => {
    const onSelectAgent = vi.fn();
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active=""
        onSelect={vi.fn()}
        onSelectAgent={onSelectAgent}
        onNewThread={vi.fn()}
        agents={mockAgents}
        threads={mockThreads}
      />,
    );
    fireEvent.click(screen.getByText("Research Partner"));
    expect(onSelectAgent).toHaveBeenCalledWith("agent-1");
    expect(screen.getByRole("button", { name: "Show Research Partner threads", expanded: false })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show Research Partner threads" }));
    expect(onSelectAgent).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Show Research Partner threads", expanded: true })).toBeTruthy();
  });

  it("falls back to expanding the row when no open handler is supplied", () => {
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active=""
        onSelect={vi.fn()}
        agents={mockAgents}
        threads={mockThreads}
      />,
    );
    fireEvent.click(screen.getByText("Research Partner"));
    expect(screen.getByRole("button", { name: "Show Research Partner threads", expanded: true })).toBeTruthy();
  });

  it("shows thread matches when searching by employee role or thread title", () => {
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active=""
        onSelect={vi.fn()}
        agents={mockAgents}
        threads={mockThreads}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Search employees" }));
    const search = screen.getByPlaceholderText("Search employees…");
    fireEvent.change(search, { target: { value: "Research" } });
    expect(screen.getByText("Literature review")).toBeTruthy();
    expect(screen.getByText("Competitor analysis")).toBeTruthy();
    expect(screen.queryByText("Tech debt review")).toBeNull();

    fireEvent.change(search, { target: { value: "Tech debt" } });
    expect(screen.getByText("Tech debt review")).toBeTruthy();
    expect(screen.queryByText("Literature review")).toBeNull();
  });

  it("reveals a matching thread without overwriting the employee's collapsed state", () => {
    render(<AgentsPanel scope="personal" onScopeChange={vi.fn()} active="" onSelect={vi.fn()} agents={mockAgents} threads={mockThreads} />);
    const employee = screen.getByRole("button", { name: "Show Research Partner threads", expanded: false });
    fireEvent.click(employee);
    fireEvent.click(screen.getByRole("button", { name: "Show Research Partner threads", expanded: true }));
    expect(screen.queryByText("Competitor analysis")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Search employees" }));
    const search = screen.getByPlaceholderText("Search employees…");
    fireEvent.change(search, { target: { value: "Competitor analysis" } });
    expect(screen.getByText("Competitor analysis")).toBeTruthy();
    expect(screen.queryByText("Literature review")).toBeNull();

    fireEvent.change(search, { target: { value: "" } });
    expect(screen.queryByText("Competitor analysis")).toBeNull();
    expect(screen.getByRole("button", { name: "Show Research Partner threads", expanded: false })).toBeTruthy();
  });

  it("keeps the selected older run available and sorts recent runs by update time", () => {
    const onSelectRun = vi.fn();
    const onLoadMoreRuns = vi.fn();
    const runs = Array.from({ length: 10 }, (_, index) => ({
      id: `run-${index}`,
      title: index === 0 ? "Older selected run" : `Run ${index}`,
      repoName: "shiba",
      status: "completed",
      updatedAt: index,
    }));
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active="run-0"
        onSelect={vi.fn()}
        onSelectRun={onSelectRun}
        onLoadMoreRuns={onLoadMoreRuns}
        runs={runs}
        agents={mockAgents}
        threads={mockThreads}
      />,
    );
    const recent = screen.getByRole("region", { name: "Recent runs" });
    const allRuns = within(recent).getByRole("button", { name: /Open all runs/ });
    const olderRun = within(recent).getByRole("button", { name: /Older selected run/ });
    const runButtons = within(recent).getAllByRole("button").filter((button) => button !== allRuns && !button.hasAttribute("aria-expanded"));
    expect(runButtons).toHaveLength(8);
    expect(runButtons[0]).toBe(olderRun);
    expect(runButtons[1]?.textContent).toContain("Run 9");
    fireEvent.click(olderRun);
    expect(onSelectRun).toHaveBeenCalledWith("run-0");
    fireEvent.click(allRuns);
    expect(onLoadMoreRuns).toHaveBeenCalledOnce();
  });

  it("expands agent threads and selects a thread", () => {
    const onSelectThread = vi.fn();
    const onSelect = vi.fn();

    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active=""
        onSelect={onSelect}
        onSelectThread={onSelectThread}
        onOpenAgent={vi.fn()}
        agents={mockAgents}
        threads={mockThreads}
      />,
    );

    expect(screen.queryByText("Competitor analysis")).toBeNull();
    const expandBtn = screen.getByRole("button", { name: "Show Research Partner threads", expanded: false });
    expect(expandBtn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("button", { name: "Pin Research Partner" }).className).toContain("sm:opacity-0");
    expect(screen.getByRole("button", { name: "New thread with Research Partner" }).className).not.toContain("sm:opacity-0");
    fireEvent.click(expandBtn);
    expect(expandBtn.getAttribute("aria-expanded")).toBe("true");

    const group = screen.getByRole("group", { name: "Research Partner threads" });
    const buttons = group.querySelectorAll("button");
    expect(buttons[0]?.textContent).toContain("Literature review");
    expect(buttons[1]?.textContent).toContain("Competitor analysis");
    expect(screen.queryByText("Tech debt review")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Competitor analysis/ }));
    expect(onSelectThread).toHaveBeenCalledWith("thread-1");
    expect(onSelect).toHaveBeenCalledWith("thread-1");

    fireEvent.click(screen.getByRole("button", { name: "Show Research Partner threads", expanded: true }));
    expect(screen.queryByText("Competitor analysis")).toBeNull();
  });

  it("shows a loading state instead of an empty Shiba thread while sessions load", () => {
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active="default"
        onSelect={vi.fn()}
        threadsLoading
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("Loading threads");
    expect(screen.queryByRole("group", { name: "Shiba threads" })).toBeNull();
  });

  it("searches employee names and thread titles without hiding matching conversations", () => {
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active=""
        onSelect={vi.fn()}
        agents={mockAgents}
        threads={mockThreads}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Search employees" }));
    const search = screen.getByRole("searchbox", { name: "Filter employees" });
    fireEvent.change(search, { target: { value: "research" } });
    expect(screen.getByText("Literature review")).toBeTruthy();
    expect(screen.getByText("Competitor analysis")).toBeTruthy();
    expect(screen.queryByText("Tech debt review")).toBeNull();

    fireEvent.change(search, { target: { value: "Tech debt" } });
    expect(screen.getByText("Tech debt review")).toBeTruthy();
    expect(screen.queryByText("Literature review")).toBeNull();
  });

  it("always lists the default agent with the default session and unbound threads", () => {
    const onSelectThread = vi.fn();
    const onNewThread = vi.fn();
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active=""
        onSelect={vi.fn()}
        onSelectThread={onSelectThread}
        onNewThread={onNewThread}
        agents={mockAgents}
        threads={[
          ...mockThreads,
          { id: "loose", name: "Quick question", agentName: "web:user:4", updatedAt: 400 },
        ]}
      />,
    );

    const group = screen.getByRole("group", { name: "Shiba threads" });
    expect(group.textContent).toContain("Default session");
    expect(group.textContent).toContain("Quick question");
    expect(group.textContent).not.toContain("Competitor analysis");

    fireEvent.click(screen.getByRole("button", { name: /Quick question/ }));
    expect(onSelectThread).toHaveBeenCalledWith("loose");
    fireEvent.click(screen.getByText("Shiba"));
    expect(screen.getByRole("button", { name: "Expand Shiba threads" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New thread with Shiba" }));
    expect(onNewThread).toHaveBeenCalledWith(undefined);
  });

  it("shows only nonzero in-progress counts and live thread status", () => {
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active="thread-3"
        onSelect={vi.fn()}
        agents={mockAgents}
        threads={mockThreads}
        threadStates={{ "thread-3": "working" }}
      />,
    );

    expect(screen.getByText("1 working")).toBeTruthy();
    expect(screen.queryByText("Research · opencode")).toBeNull();
    expect(screen.queryByText("Custom · opencode")).toBeNull();
    // The row holding the active thread opens on its own.
    expect(screen.getByRole("button", { name: "Show Research Partner threads", expanded: true })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Literature review/ }).textContent).toContain(
      "Working",
    );
    expect(screen.getAllByRole("img", { name: "working" }).length).toBe(1);
  });

  it("shows the most urgent status as the row subtitle, amber for needs-you", () => {
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active="default"
        onSelect={vi.fn()}
        agents={mockAgents}
        threads={mockThreads}
        threadStates={{ "thread-1": "waiting", "thread-3": "working", "thread-2": "working" }}
      />,
    );

    const needsYou = screen.getByText("1 needs you");
    expect(needsYou.className).toContain("--warning-fg");
    expect(screen.queryByText("2 working")).toBeNull();
    expect(screen.getByText("1 working").className).toContain("--muted-foreground-2");
  });

  it("row actions start a thread and toggle the thread list", () => {
    const onNewThread = vi.fn();
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active="default"
        onSelect={vi.fn()}
        onNewThread={onNewThread}
        agents={mockAgents}
        threads={mockThreads}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "New thread with Engineering Lead" }));
    expect(onNewThread).toHaveBeenCalledWith("agent-2");

    const show = screen.getByRole("button", { name: "Show Engineering Lead threads" });
    expect(show.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(show);
    expect(show.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("group", { name: "Engineering Lead threads" })).toBeTruthy();
  });

  it("pins an agent to the top of the list and remembers it", () => {
    localStorage.removeItem("shiba.agents.pinned");
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active=""
        onSelect={vi.fn()}
        agents={mockAgents}
      />,
    );

    const names = () => screen.getAllByRole("listitem").map((item) => item.textContent ?? "");
    expect(names()[1]).toContain("Research Partner");
    const pin = screen.getByRole("button", { name: "Pin Engineering Lead" });
    fireEvent.click(pin);
    expect(
      screen.getByRole("button", { name: "Unpin Engineering Lead" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(names()[1]).toContain("Engineering Lead");
    expect(screen.queryByRole("heading", { name: "Pinned" })).toBeNull();
    expect(localStorage.getItem("shiba.agents.pinned")).toBe(JSON.stringify(["agent-2"]));
    localStorage.removeItem("shiba.agents.pinned");
  });

  it("always includes the built-in Shiba employee", () => {
    render(<AgentsPanel scope="personal" onScopeChange={vi.fn()} active="" onSelect={vi.fn()} />);
    expect(screen.getByText("Shiba")).toBeTruthy();
    expect(screen.queryByText("No agents yet")).toBeNull();
    expect(screen.queryByRole("button", { name: "Hire your first teammate" })).toBeNull();
  });

  it("shows a team only its own employees, and no link that the area already has", () => {
    render(<AgentsPanel scope="workspace" onScopeChange={vi.fn()} active="" onSelect={vi.fn()} showDefault={false} />);
    expect(screen.queryByText("Shiba")).toBeNull();
    expect(screen.queryByText("Default session")).toBeNull();
    expect(screen.queryByRole("button", { name: "Jobs" })).toBeNull();
    expect(screen.getByText("No employees yet")).toBeTruthy();
  });

  it("renders panel navigation items for Tool policy, Swarm, and Tasks", () => {
    const onSelect = vi.fn();
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active="employee-tools"
        onSelect={onSelect}
        agents={mockAgents}
      />,
    );

    const toolsBtn = screen.getByRole("button", { name: /Tool policy/ });
    const swarmBtn = screen.getByRole("button", { name: /Swarm/ });
    const tasksBtn = screen.getByRole("button", { name: /Tasks/ });

    expect(toolsBtn.getAttribute("aria-current")).toBe("page");
    expect(swarmBtn.getAttribute("aria-current")).toBeNull();
    expect(tasksBtn.getAttribute("aria-current")).toBeNull();

    fireEvent.click(swarmBtn);
    expect(onSelect).toHaveBeenCalledWith("swarm");

    fireEvent.click(tasksBtn);
    expect(onSelect).toHaveBeenCalledWith("tasks");
  });

  it("leaves the Tool policy, Swarm and Tasks links out for a team", () => {
    render(
      <AppShell activeView="custom-agents" onNavigate={vi.fn()} pendingApprovalCount={0} workspaceMenu={{ workspaces: [], selectedWorkspaceId: "workspace-1", onSelect: vi.fn(), onCreate: vi.fn() }}>
        <AgentsPanel scope="workspace" onScopeChange={vi.fn()} active="" onSelect={vi.fn()} agents={mockAgents} showDefault={false} />
      </AppShell>,
    );
    for (const name of ["Tool policy", "Swarm", "Tasks"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("filters agents using the search input", () => {
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active=""
        onSelect={vi.fn()}
        agents={mockAgents}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Search employees" }));
    const input = screen.getByPlaceholderText("Search employees…");
    fireEvent.change(input, { target: { value: "Lead" } });

    expect(screen.getByText("Engineering Lead")).toBeTruthy();
    expect(screen.queryByText("Research Partner")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(screen.getByText("Research Partner")).toBeTruthy();
  });

  it("groups archived employee threads without a Shiba new-thread action", () => {
    const onSelectThread = vi.fn();
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active=""
        onSelect={onSelectThread}
        onSelectThread={onSelectThread}
        agents={mockAgents}
        threads={[{ id: "orphan", name: "Archived employee thread", agentName: "web:user:orphan", updatedAt: 500, metadata: { customAgentId: "archived-agent" } }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show Unavailable employee threads", expanded: false }));
    const orphanGroup = screen.getByRole("group", { name: "Unavailable employee threads" });
    expect(orphanGroup.textContent).toContain("Archived employee thread");
    expect(screen.queryByRole("button", { name: "New thread with Unavailable employee" })).toBeNull();
    expect(screen.getByRole("group", { name: "Shiba threads" }).textContent).not.toContain("Archived employee thread");
    fireEvent.click(screen.getByRole("button", { name: /Archived employee thread/ }));
    expect(onSelectThread).toHaveBeenCalledWith("orphan");
  });

  it("orders the chief first without exposing role group chrome", () => {
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active=""
        onSelect={vi.fn()}
        agents={mockAgents}
      />,
    );

    const content = document.body.textContent ?? "";
    expect(content.indexOf("Shiba")).toBeLessThan(content.indexOf("Research Partner"));
    expect(screen.queryByRole("heading", { name: "Research" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Custom" })).toBeNull();
    expect(screen.queryByText("You · Personal chief of staff")).toBeNull();
  });

  it("reports no matches when the search excludes every agent", () => {
    render(
      <AgentsPanel
        scope="personal"
        onScopeChange={vi.fn()}
        active=""
        onSelect={vi.fn()}
        agents={mockAgents}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Search employees" }));
    fireEvent.change(screen.getByPlaceholderText("Search employees…"), { target: { value: "zzz" } });
    expect(screen.getByText("No matching employees")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hire your first teammate" })).toBeNull();
  });
});

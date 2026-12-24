// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebThread } from "../agent-threads";
import { hireInstructions } from "../employee-hire";
import type { EmployeeStatus } from "../agent-status";
import { AgentsPanel, type AgentsPanelProps } from "./AgentsPanel";
import { AppShell } from "../layouts/AppShell";
import type { CustomAgentWire } from "./CustomAgentsView";

afterEach(() => {
  cleanup();
  localStorage.clear();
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
    render(<AgentsPanel active="" agents={mockAgents} threads={mockThreads} />);
    const list = screen.getByRole("list", { name: "Agents" });
    expect(list.querySelector("h3")).toBeNull();
    expect(screen.getByRole("button", { name: /Shiba threads/ })).toBeTruthy();
    const content = list.textContent ?? "";
    expect(content.indexOf("Shiba")).toBeLessThan(content.indexOf("Research Partner"));
  });

  it("renders panel title and actions without duplicating the app-wide workspace picker", () => {
    const onScopeChange = vi.fn();
    const onNewAgent = vi.fn();
    const onNewChat = vi.fn();
    render(
      <AgentsPanel
        active="agent-1"
        onNewAgent={onNewAgent}
        onNewChat={onNewChat}
        agents={mockAgents}
        threads={mockThreads}
      />,
    );

    expect(screen.getByRole("heading", { name: "Agents" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Search agents" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(onNewChat).toHaveBeenCalledOnce();
    const newBtn = screen.getByRole("button", { name: "Add an agent" });
    expect(newBtn).toBeTruthy();
    fireEvent.click(newBtn);
    expect(onNewAgent).toHaveBeenCalledOnce();

    expect(screen.queryByRole("button", { name: "Personal" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Workspace" })).toBeNull();
    expect(onScopeChange).not.toHaveBeenCalled();
  });

  it("opens Needs you from above the agents, with a count only while something waits", () => {
    const onOpen = vi.fn();
    const { rerender } = render(<AgentsPanel active="" agents={mockAgents} waiting={{ count: 2, active: false, onOpen }} />);
    fireEvent.click(screen.getByRole("button", { name: /^Needs you ?2$/ }));
    expect(onOpen).toHaveBeenCalledOnce();
    rerender(<AgentsPanel active="" agents={mockAgents} waiting={{ count: 0, active: false, onOpen }} />);
    expect(screen.getByRole("button", { name: "Needs you" })).toBeTruthy();
  });

  it("links the area's other pages under the agents, and marks the open one", () => {
    const onOpen = vi.fn();
    render(<AgentsPanel active="" agents={mockAgents} pages={[{ label: "All agents", active: true, onOpen: vi.fn() }, { label: "Group chats", active: false, onOpen }]} />);
    const pages = within(screen.getByRole("navigation", { name: "Agents pages" }));
    expect(pages.getByRole("button", { name: "All agents" }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(pages.getByRole("button", { name: "Group chats" }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("renders real custom agents without static owner or workspace subtitles", () => {
    const { rerender } = render(
      <AgentsPanel
        active="agent-1"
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
        active="agent-1"
        workspaceName="Acme Corp"
        agents={mockAgents}
        threads={mockThreads}
      />,
    );

    expect(screen.queryByText("Acme Corp · Workspace chief of staff")).toBeNull();
  });

  it("expands an agent with > and triggers onNewThread with the plus action", () => {
    const onSelectAgent = vi.fn();
    const onNewThread = vi.fn();

    render(
      <AgentsPanel
        active=""
        onSelectAgent={onSelectAgent}
        onNewThread={onNewThread}
        agents={mockAgents}
        threads={mockThreads}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show Research Partner threads", expanded: false }));
    expect(screen.getByRole("button", { name: "Show Research Partner threads", expanded: true })).toBeTruthy();
    expect(onSelectAgent).not.toHaveBeenCalled();

    const plusBtn = screen.getByRole("button", { name: "New chat with Research Partner" });
    fireEvent.click(plusBtn);
    expect(onNewThread).toHaveBeenCalledWith("agent-1");
  });

  it("opens the agent from the row body without expanding it; > is the only expander", () => {
    const onSelectAgent = vi.fn();
    render(
      <AgentsPanel
        active=""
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
        active=""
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
        active=""
        agents={mockAgents}
        threads={mockThreads}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Search agents" }));
    const search = screen.getByPlaceholderText("Search agents…");
    fireEvent.change(search, { target: { value: "Research" } });
    expect(screen.getByText("Literature review")).toBeTruthy();
    expect(screen.getByText("Competitor analysis")).toBeTruthy();
    expect(screen.queryByText("Tech debt review")).toBeNull();

    fireEvent.change(search, { target: { value: "Tech debt" } });
    expect(screen.getByText("Tech debt review")).toBeTruthy();
    expect(screen.queryByText("Literature review")).toBeNull();
  });

  it("reveals a matching thread without overwriting the employee's collapsed state", () => {
    render(<AgentsPanel active="" agents={mockAgents} threads={mockThreads} />);
    const employee = screen.getByRole("button", { name: "Show Research Partner threads", expanded: false });
    fireEvent.click(employee);
    fireEvent.click(screen.getByRole("button", { name: "Show Research Partner threads", expanded: true }));
    expect(screen.queryByText("Competitor analysis")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Search agents" }));
    const search = screen.getByPlaceholderText("Search agents…");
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
        active="run-0"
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

    render(
      <AgentsPanel
        active=""
        onSelectThread={onSelectThread}
        onOpenAgent={vi.fn()}
        agents={mockAgents}
        threads={mockThreads}
      />,
    );

    // A closed row shows the title of the last thread as its last work.
    expect(screen.getByRole("button", { name: /Research Partner Literature review$/ })).toBeTruthy();
    expect(screen.queryByText("Competitor analysis")).toBeNull();
    const expandBtn = screen.getByRole("button", { name: "Show Research Partner threads", expanded: false });
    expect(expandBtn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("button", { name: "Pin Research Partner" }).className).toContain("sm:opacity-0");
    expect(screen.getByRole("button", { name: "New chat with Research Partner" }).className).not.toContain("sm:opacity-0");
    fireEvent.click(expandBtn);
    expect(expandBtn.getAttribute("aria-expanded")).toBe("true");

    const group = screen.getByRole("group", { name: "Research Partner threads" });
    const buttons = group.querySelectorAll("button");
    expect(buttons[0]?.textContent).toContain("Literature review");
    expect(buttons[1]?.textContent).toContain("Competitor analysis");
    expect(group.textContent).not.toContain("Tech debt review");

    fireEvent.click(screen.getByRole("button", { name: /Competitor analysis/ }));
    expect(onSelectThread).toHaveBeenCalledWith("thread-1");

    fireEvent.click(screen.getByRole("button", { name: "Show Research Partner threads", expanded: true }));
    expect(screen.queryByText("Competitor analysis")).toBeNull();
  });

  it("shows a loading state instead of an empty Shiba thread while sessions load", () => {
    render(
      <AgentsPanel
        active="default"
        threadsLoading
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("Loading chats");
    expect(screen.queryByRole("group", { name: "Shiba threads" })).toBeNull();
  });

  it("searches employee names and thread titles without hiding matching conversations", () => {
    render(
      <AgentsPanel
        active=""
        agents={mockAgents}
        threads={mockThreads}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Search agents" }));
    const search = screen.getByRole("searchbox", { name: "Filter agents" });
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
        active=""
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
    fireEvent.click(screen.getByRole("button", { name: "New chat with Shiba" }));
    expect(onNewThread).toHaveBeenCalledWith(undefined);
  });

  it("shows working only for an employee that works, and the live thread status", () => {
    render(
      <AgentsPanel
        active="thread-3"
        agents={mockAgents}
        threads={mockThreads}
        threadStates={{ "thread-3": "working" }}
      />,
    );

    expect(screen.getByRole("button", { name: /Research Partner Working$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Engineering Lead Tech debt review$/ })).toBeTruthy();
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
        active="default"
        agents={mockAgents}
        threads={mockThreads}
        threadStates={{ "thread-1": "waiting", "thread-3": "working", "thread-2": "working" }}
      />,
    );

    expect(screen.getByText("Needs you").className).toContain("--warning-fg");
    expect(screen.getByText("Working").className).toContain("--success-fg");
    const rows = within(screen.getByRole("list", { name: "General" })).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual(["Research Partner Needs you · Literature review", "Engineering Lead Working · Tech debt review"]);
  });

  it("row actions start a thread and toggle the thread list", () => {
    const onNewThread = vi.fn();
    render(
      <AgentsPanel
        active="default"
        onNewThread={onNewThread}
        agents={mockAgents}
        threads={mockThreads}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "New chat with Engineering Lead" }));
    expect(onNewThread).toHaveBeenCalledWith("agent-2");

    const show = screen.getByRole("button", { name: "Show Engineering Lead threads" });
    expect(show.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(show);
    expect(show.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("group", { name: "Engineering Lead threads" })).toBeTruthy();
  });

  it("pins an agent to the top of its department and remembers it", () => {
    localStorage.removeItem("shiba.agents.pinned");
    render(
      <AgentsPanel
        active=""
        agents={mockAgents}
      />,
    );

    const names = () => within(screen.getByRole("list", { name: "General" })).getAllByRole("listitem").map((item) => item.textContent ?? "");
    expect(names()[0]).toContain("Engineering Lead");
    const pin = screen.getByRole("button", { name: "Pin Research Partner" });
    fireEvent.click(pin);
    expect(
      screen.getByRole("button", { name: "Unpin Research Partner" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(names()[0]).toContain("Research Partner");
    expect(screen.queryByRole("heading", { name: "Pinned" })).toBeNull();
    expect(localStorage.getItem("shiba.agents.pinned")).toBe(JSON.stringify(["agent-1"]));
    localStorage.removeItem("shiba.agents.pinned");
  });

  it("always includes the built-in Shiba employee", () => {
    render(<AgentsPanel active="" />);
    expect(screen.getByText("Shiba")).toBeTruthy();
    expect(screen.queryByText("No agents yet")).toBeNull();
    expect(screen.queryByRole("button", { name: "Hire your first teammate" })).toBeNull();
  });

  it("shows a team only its own employees, and no link that the menu already has", () => {
    render(<AgentsPanel active="" showDefault={false} />);
    expect(screen.queryByText("Shiba")).toBeNull();
    expect(screen.queryByText("Default session")).toBeNull();
    expect(screen.queryByRole("button", { name: "Jobs" })).toBeNull();
    expect(screen.getByText("No agents yet")).toBeTruthy();
  });

  it("filters agents using the search input", () => {
    render(
      <AgentsPanel
        active=""
        agents={mockAgents}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Search agents" }));
    const input = screen.getByPlaceholderText("Search agents…");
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
        active=""
        onSelectThread={onSelectThread}
        agents={mockAgents}
        threads={[{ id: "orphan", name: "Archived employee thread", agentName: "web:user:orphan", updatedAt: 500, metadata: { customAgentId: "archived-agent" } }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show Unavailable agent threads", expanded: false }));
    const orphanGroup = screen.getByRole("group", { name: "Unavailable agent threads" });
    expect(orphanGroup.textContent).toContain("Archived employee thread");
    expect(screen.queryByRole("button", { name: "New chat with Unavailable employee" })).toBeNull();
    expect(screen.getByRole("group", { name: "Shiba threads" }).textContent).not.toContain("Archived employee thread");
    fireEvent.click(screen.getByRole("button", { name: /Archived employee thread/ }));
    expect(onSelectThread).toHaveBeenCalledWith("orphan");
  });

  it("orders the chief first without exposing role group chrome", () => {
    render(
      <AgentsPanel
        active=""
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
        active=""
        agents={mockAgents}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Search agents" }));
    fireEvent.change(screen.getByPlaceholderText("Search agents…"), { target: { value: "zzz" } });
    expect(screen.getByText("No matching agents")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hire your first teammate" })).toBeNull();
  });

  describe("departments", () => {
    const person = (id: string, name: string, config: Partial<CustomAgentWire["config"]> = {}, archivedAt?: number): CustomAgentWire =>
      ({ id, slug: id, version: 1, ...(archivedAt === undefined ? {} : { archivedAt }), config: { name, instructions: "Help.", ...config } });
    const team = [
      person("gen", "Atlas"),
      person("eng", "Build", { roleTemplateId: "engineering" }),
      person("sales-1", "Pip", { roleTemplateId: "sales" }),
      person("sales-2", "Milo", { roleTemplateId: "sales", title: "Lead finder" }),
      person("sales-3", "Zed", { roleTemplateId: "sales" }),
      person("fin", "Kepler", { roleTemplateId: "finance", department: "support" }),
      person("old", "Retired", { roleTemplateId: "marketing" }, 5),
    ];
    const statusFor = (employee: CustomAgentWire): EmployeeStatus =>
      employee.id === "sales-3" ? { kind: "needs-you", count: 1 }
        : employee.id === "sales-2" ? { kind: "working", count: 1 }
          : { kind: "quiet", lastActiveAt: null };
    const panel = (props: Partial<AgentsPanelProps> = {}) =>
      render(<AgentsPanel active="" showDefault={false} agents={team} statusFor={statusFor} latestWorkFor={(id) => id === "sales-3" ? "Acme proposal" : null} {...props} />);
    const names = (department: string) => within(screen.getByRole("list", { name: department })).getAllByRole("button", { name: /^(?!Pin)/ }).map((row) => row.textContent);

    it("lists each active employee once, by department, with needs-you and working first", () => {
      panel({ activeAgentId: "sales-2" });
      const headings = [...document.querySelectorAll("[data-department] > button")].map((button) => button.textContent);
      expect(headings).toEqual(["Sales", "Support", "Engineering", "General"]);
      expect(names("Sales")).toEqual(["Zed Needs you · Acme proposal", "Milo Working", "Pip Sales"]);
      expect(names("Support")).toEqual(["Kepler Finance"]);
      expect(screen.queryByText("Retired")).toBeNull();
      expect(screen.getByRole("button", { name: /Milo Working$/ }).getAttribute("aria-current")).toBe("page");
      // A team has no private threads, so a row has no thread buttons.
      expect(screen.queryByRole("button", { name: /threads$|^New chat with/ })).toBeNull();
    });

    it("shows the job from the hire answer when the role names another department", () => {
      const instructions = hireInstructions("I answer customer tickets about late orders and refunds every day.", "support");
      panel({ agents: [
        person("moved", "Lou", { roleTemplateId: "support", department: "operations", instructions }),
        person("same", "Ada", { roleTemplateId: "support", department: "support", instructions }),
      ] });
      expect(names("Operations")).toEqual(["Lou I answer customer tickets about late orders and…"]);
      expect(names("Support")).toEqual(["Ada Support"]);
    });

    it("closes a department, remembers it, and still finds its people in a search by name, job or department", () => {
      const first = panel();
      fireEvent.click(screen.getByRole("button", { name: "Sales", expanded: true }));
      expect(screen.queryByText("Pip")).toBeNull();
      first.unmount();
      panel();
      expect(screen.getByRole("button", { name: /^Sales/, expanded: false }).textContent).toBe("Sales3");
      fireEvent.click(screen.getByRole("button", { name: "Search agents" }));
      const search = screen.getByRole("searchbox", { name: "Filter agents" });
      fireEvent.change(search, { target: { value: "lead finder" } });
      expect(names("Sales")).toEqual(["Milo Working"]);
      fireEvent.change(search, { target: { value: "SUPPORT" } });
      expect(names("Support")).toEqual(["Kepler Finance"]);
      expect(screen.queryByRole("list", { name: "Sales" })).toBeNull();
      fireEvent.change(search, { target: { value: "" } });
      expect(screen.getByRole("button", { name: /^Sales/, expanded: false })).toBeTruthy();
    });
  });
});

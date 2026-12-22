// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultLookFor, SHIBA_MASCOT_LOOK } from "@shiba/shared";
import type { WebThread } from "./agent-threads";
import { AgentsPanel } from "./components/AgentsPanel";
import type { CustomAgentWire } from "./components/CustomAgentsView";
import { WorkOrganizationView } from "./components/WorkOrganizationView";
import { WorkView, type WorkViewMode } from "./components/WorkView";
import type { TeamWorkItem } from "./team-work-items";
import { useWorkTasks } from "./work-mutations";

const WS = `ws_${"a".repeat(24)}`;
const TASK = `task_${"1".padStart(24, "0")}`;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

/** In-memory stand-in for the work routes, so the real client hook drives the UI end to end. */
function fakeWorkBackend() {
  const store = new Map<string, TeamWorkItem>();
  let clock = 10;
  let seq = 0;
  const reply = (task: TeamWorkItem) => Response.json({ task });
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const base = `/api/workspaces/${WS}/work`;
    if (path === base && method === "GET")
      return Response.json({
        workspaceId: WS,
        tasks: [...store.values()].filter((t) => !t.archived),
        reviewerCandidates: [{ id: "human:reviewer@example.test", name: "reviewer@example.test" }],
        truncated: false,
      });
    if (path === base && method === "POST") {
      const task: TeamWorkItem = {
        id: `task_${String(++seq).padStart(24, "0")}`,
        workspaceId: WS,
        roomId: "",
        roomTitle: "",
        title: body.title,
        assigneeKind: "human",
        status: body.status ?? "todo",
        priority: body.priority ?? "medium",
        ownerId: body.ownerId,
        reviewerId: body.reviewerId,
        startDate: body.startDate,
        endDate: body.endDate,
        parentId: body.parentId,
        objective: body.objective,
        waitingOn: body.waitingOn,
        context: body.context,
        updatedAt: ++clock,
        activity: [{ id: `a-${seq}`, at: Date.now(), kind: "created", text: "created this task" }],
      };
      store.set(task.id, task);
      return reply(task);
    }
    const match = path.match(new RegExp(`^${base}/([^/]+)(/archive)?$`));
    const current = match ? store.get(decodeURIComponent(match[1] ?? "")) : undefined;
    if (current && match?.[2] && method === "POST") {
      const task = { ...current, archived: true, updatedAt: ++clock };
      store.set(task.id, task);
      return reply(task);
    }
    if (current && method === "PATCH") {
      const task = { ...current, ...body.patch, updatedAt: ++clock };
      store.set(task.id, task);
      return reply(task);
    }
    return Response.json({ error: `Unexpected ${method} ${path}` }, { status: 404 });
  });
  vi.stubGlobal("fetch", fetcher);
  return { store, fetcher };
}

/** Mirrors the app.tsx wiring: the writable work hook feeds the workspace Work view. */
function WorkHarness() {
  const work = useWorkTasks("me", WS, true);
  const [view, setView] = useState<WorkViewMode>("list");
  return (
    <WorkView
      workspaceId={WS}
      workspaceName="Acme"
      currentActorId="human:me"
      sharedTasks={work.tasks}
      sharedTasksLoading={work.loading}
      sharedTasksError={work.error ?? undefined}
      sharedTaskMutationError={work.mutationError ?? undefined}
      onDismissTaskMutationError={work.dismissError}
      workspaceHumanReviewers={work.reviewerCandidates}
      view={view}
      onViewChange={setView}
      onScopeChange={vi.fn()}
      onCreateTask={work.create}
      onUpdateTask={(id, patch) => void work.update(id, patch)}
      onArchiveTask={(id) => work.archive(id)}
      onCommentTask={(id, text) => work.comment(id, text)}
      agents={[{ id: "agent-1", name: "Coder", role: "engineering" }]}
    />
  );
}

async function renderWorkWithTask(title: string) {
  const backend = fakeWorkBackend();
  render(<WorkHarness />);
  const input = await screen.findByRole("textbox", { name: "Describe a task" });
  input.focus();
  fireEvent.change(input, { target: { value: title } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(backend.store.size).toBe(1));
  await screen.findByRole("list", { name: "Todo" });
  return { ...backend, input };
}

const everything = () => within(screen.getByRole("region", { name: "Everything" }));
const leftNav = () => within(screen.getByRole("navigation", { name: "Work pages" }));
const detail = () => within(screen.getByRole("complementary", { name: "Task details" }));

describe("Work flow", () => {
  beforeEach(() => window.history.replaceState(null, "", "/"));

  it("shows a real empty state before any task exists", async () => {
    fakeWorkBackend();
    render(<WorkHarness />);
    expect(await screen.findByText("No tasks yet")).toBeTruthy();
    expect(screen.getByText("Tasks added to the workspace are shared with its members.")).toBeTruthy();
    fireEvent.keyDown(document, { key: "c" });
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Describe a task" }));
    expect(everything().getByText("No open tasks")).toBeTruthy();
  });

  it("quick-add creates the task in Todo and keeps focus in the bar", async () => {
    const { store, fetcher, input } = await renderWorkWithTask("Write launch notes");
    const create = fetcher.mock.calls.find(
      ([url, init]) => url === `/api/workspaces/${WS}/work` && init?.method === "POST",
    );
    expect(JSON.parse(String(create?.[1]?.body))).toEqual({ title: "Write launch notes", status: "todo", priority: "medium" });
    expect(store.get(TASK)?.status).toBe("todo");
    expect((input as HTMLInputElement).value).toBe("");
    expect(document.activeElement).toBe(input);
    expect(
      within(screen.getByRole("list", { name: "Todo" })).getByText("Write launch notes"),
    ).toBeTruthy();
  });

  it("lists the new task in the sidebar's Everything section", async () => {
    await renderWorkWithTask("Write launch notes");
    expect(everything().getByText("Write launch notes")).toBeTruthy();
    expect(everything().queryByText("No open tasks")).toBeNull();
  });

  it("opens the detail panel with every property row and section", async () => {
    await renderWorkWithTask("Write launch notes");
    fireEvent.click(
      within(screen.getByRole("list", { name: "Todo" })).getByRole("button", {
        name: /^Write launch notes/,
      }),
    );
    const panel = detail();
    expect((panel.getByRole("textbox", { name: "Task title" }) as HTMLTextAreaElement).value).toBe(
      "Write launch notes",
    );
    expect((panel.getByLabelText("Status") as HTMLSelectElement).value).toBe("todo");
    for (const row of ["Owner", "Reviewer", "Priority", "Dates", "Inside", "Blocked"])
      expect(panel.getByText(row)).toBeTruthy();
    expect(panel.getByLabelText("Start date")).toBeTruthy();
    expect(panel.getByLabelText("End date")).toBeTruthy();
    expect(panel.getByRole("switch")).toBeTruthy();
    for (const section of ["Objective", "Waiting on", "Context", "Done when"])
      expect(panel.getAllByText(section).length).toBeGreaterThan(0);
    expect(new URLSearchParams(window.location.search).get("task")).toBe(TASK);
  });

  it("changing status in the detail panel moves the card across Board columns", async () => {
    const { store } = await renderWorkWithTask("Write launch notes");
    fireEvent.click(leftNav().getByRole("button", { name: /Board/ }));
    expect(
      within(screen.getByTestId("board-column-todo")).getByText("Write launch notes"),
    ).toBeTruthy();
    fireEvent.click(
      within(screen.getByTestId("board-column-todo")).getByRole("button", {
        name: "Write launch notes",
      }),
    );
    fireEvent.change(detail().getByLabelText("Status"), { target: { value: "in-progress" } });
    await waitFor(() => expect(store.get(TASK)?.status).toBe("in-progress"));
    await waitFor(() =>
      expect(
        within(screen.getByTestId("board-column-in_progress")).getByText("Write launch notes"),
      ).toBeTruthy(),
    );
    expect(
      within(screen.getByTestId("board-column-todo")).queryByText("Write launch notes"),
    ).toBeNull();
  });

  it("moving a card from its Board status picker updates the task", async () => {
    const { store } = await renderWorkWithTask("Write launch notes");
    fireEvent.click(leftNav().getByRole("button", { name: /Board/ }));
    fireEvent.click(screen.getByRole("button", { name: "Status of Write launch notes: Todo" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "In review" }));
    await waitFor(() => expect(store.get(TASK)?.status).toBe("in-review"));
    expect(
      within(screen.getByTestId("board-column-in_review")).getByText("Write launch notes"),
    ).toBeTruthy();
  });

  it("offers human and employee reviewers in quick-add and sends null when clearing", async () => {
    const { store, fetcher } = fakeWorkBackend();
    render(<WorkHarness />);
    await screen.findByText("No tasks yet");
    fireEvent.click(screen.getByRole("button", { name: "Task settings" }));
    const quickReviewer = screen.getByLabelText("Reviewer");
    expect(within(quickReviewer).getByRole("option", { name: "Coder" })).toBeTruthy();
    fireEvent.change(quickReviewer, { target: { value: "human:reviewer@example.test" } });
    const input = screen.getByRole("textbox", { name: "Describe a task" });
    fireEvent.change(input, { target: { value: "Launch notes" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(store.get(TASK)?.reviewerId).toBe("human:reviewer@example.test"));
    store.set(TASK, { ...store.get(TASK)!, viewerIsAdmin: true });
    cleanup();
    render(<WorkHarness />);
    const list = await screen.findByRole("list", { name: "Todo" });
    fireEvent.click(within(list).getByRole("button", { name: /^Launch notes/ }));
    const reviewer = detail().getByLabelText("Reviewer") as HTMLSelectElement;
    expect(reviewer.selectedOptions[0]?.textContent).toBe("reviewer@example.test");
    fireEvent.change(reviewer, { target: { value: "" } });
    await waitFor(() => expect(fetcher.mock.calls.find(([, init]) => init?.method === "PATCH")?.[1]?.body).toBe('{"patch":{"reviewerId":null}}'));
    expect(reviewer.value).toBe("");
  });

  it("offers workspace humans as owners in quick-add and the detail panel", async () => {
    const { store } = fakeWorkBackend();
    render(<WorkHarness />);
    await screen.findByText("No tasks yet");
    fireEvent.click(screen.getByRole("button", { name: "Assignee" }));
    expect(screen.getByRole("button", { name: "Coder" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "reviewer@example.test" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "reviewer@example.test" }));
    const input = screen.getByRole("textbox", { name: "Describe a task" });
    fireEvent.change(input, { target: { value: "Launch owner" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(store.get(TASK)?.ownerId).toBe("human:reviewer@example.test"));
    const list = await screen.findByRole("list", { name: "Todo" });
    fireEvent.click(within(list).getByRole("button", { name: /^Launch owner/ }));
    const owner = detail().getByLabelText("Owner") as HTMLSelectElement;
    expect(owner.selectedOptions[0]?.textContent).toBe("reviewer@example.test");
    expect(within(owner).getByRole("option", { name: "reviewer@example.test" })).toBeTruthy();
    fireEvent.change(owner, { target: { value: "agent-1" } });
    await waitFor(() => expect(store.get(TASK)?.ownerId).toBe("agent-1"));
  });

  it("rolls back a stale-permission 403 without blanking Work or closing the selected task", async () => {
    const { store, fetcher } = fakeWorkBackend();
    const task: TeamWorkItem = {
      id: TASK, workspaceId: WS, roomId: "", roomTitle: "", title: "Review launch notes",
      status: "in-review", reviewerId: "human:me", assigneeKind: "human", updatedAt: 10,
    };
    store.set(TASK, task);
    store.set("other", { ...task, id: "other", title: "Unrelated task", reviewerId: undefined });
    render(<WorkHarness />);
    const list = await screen.findByRole("list", { name: "In review" });
    fireEvent.click(within(list).getByRole("button", { name: /^Review launch notes/ }));
    store.set(TASK, { ...task, reviewerId: "human:other" });
    const refusal = "Only the reviewer or a workspace admin can mark a reviewed task done.";
    fetcher.mockResolvedValueOnce(Response.json({ error: refusal }, { status: 403 }));
    const status = detail().getByLabelText("Status") as HTMLSelectElement;
    expect(within(status).getByRole("option", { name: "Done" })).toBeTruthy();
    fireEvent.change(status, { target: { value: "done" } });
    expect((await detail().findByRole("alert")).textContent).toBe(refusal);
    expect(status.value).toBe("in-review");
    expect(store.get(TASK)?.status).toBe("in-review");
    expect(store.get(TASK)?.activity).toBeUndefined();
    fireEvent.click(detail().getByRole("button", { name: "Dismiss task error" }));
    expect(detail().queryByRole("alert")).toBeNull();
    fireEvent.click(detail().getByRole("button", { name: "Close task" }));
    expect(within(screen.getByRole("list", { name: "In review" })).getByText("Unrelated task")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "In review" })).getByText("Review launch notes")).toBeTruthy();
  });

  it("archiving removes the task from the list, sidebar and board", async () => {
    const { store } = await renderWorkWithTask("Write launch notes");
    fireEvent.click(
      within(screen.getByRole("list", { name: "Todo" })).getByRole("button", {
        name: /^Write launch notes/,
      }),
    );
    fireEvent.click(detail().getByRole("button", { name: "Archive task" }));
    await waitFor(() => expect(store.get(TASK)?.archived).toBe(true));
    expect(screen.queryByRole("complementary", { name: "Task details" })).toBeNull();
    expect(screen.queryByText("Write launch notes")).toBeNull();
    expect(everything().getByText("No open tasks")).toBeTruthy();
    fireEvent.click(leftNav().getByRole("button", { name: /Board/ }));
    expect(screen.queryByText("Write launch notes")).toBeNull();
    expect(new URLSearchParams(window.location.search).get("task")).toBeNull();
  });
});

const agent = (id: string, name: string, slug = id): CustomAgentWire =>
  ({ id, slug, version: 1, config: { name } }) as CustomAgentWire;
const thread = (id: string, name: string, agentId: string, updatedAt = 1): WebThread => ({
  id,
  name,
  agentName: "orchestrator",
  updatedAt,
  metadata: { customAgentId: agentId },
});

describe("Organization", () => {
  it("is reachable from the Work pages nav", async () => {
    fakeWorkBackend();
    render(<WorkHarness />);
    fireEvent.click(leftNav().getByRole("button", { name: /Organization/ }));
    const chief = await screen.findByTestId("organization-chief-card");
    expect(within(chief).getByText("Workspace chief of staff")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Member chiefs of staff" })).toBeTruthy();
  });

  it("renders the workspace and personal chiefs of staff with Shiba mascots", () => {
    render(<WorkOrganizationView employees={[]} user={{ id: "u1", name: "Prince" }} />);
    const chief = screen.getByTestId("organization-chief-card");
    expect(within(chief).getByRole("heading", { name: "Shiba" })).toBeTruthy();
    expect(within(chief).getByText("Workspace chief of staff")).toBeTruthy();
    expect(within(chief).getByRole("img", { name: "Shiba" }).getAttribute("data-color")).toBe(SHIBA_MASCOT_LOOK.color);
    const members = screen.getByRole("list", { name: "Member chiefs of staff" });
    expect(within(members).getByText("Personal chief of staff")).toBeTruthy();
    expect(within(members).getAllByRole("img")[0]?.classList.contains("shiba-agent-mascot")).toBe(true);
    expect(screen.getByText("Personal agents are private")).toBeTruthy();
    expect(screen.getByText(/Lines show grouping and ownership, not access permissions/)).toBeTruthy();
  });
});

describe("Agents page", () => {
  const panel = (agents: CustomAgentWire[], threads: WebThread[] = [], extra = {}) =>
    render(
      <AgentsPanel
        active=""
        agents={agents}
        threads={threads}
        {...extra}
      />,
    );

  beforeEach(() => localStorage.clear());

  it("lists the Shiba chief of staff and every custom agent with a mascot avatar", () => {
    panel([
      agent("a1", "Coder", "coding-coworker"),
      agent("a2", "Reviewer", "pr-reviewer"),
      agent("a3", "Triage", "support-triage"),
    ]);
    const list = screen.getByRole("list", { name: "Employees" });
    // Shiba, then one department with the three others.
    expect(list.children).toHaveLength(2);
    expect(within(within(list).getByRole("list", { name: "General" })).getAllByRole("listitem")).toHaveLength(3);
    for (const name of ["Shiba", "Coder", "Reviewer", "Triage"])
      expect(within(list).getByText(name)).toBeTruthy();
    const faces = [...list.querySelectorAll(".shiba-agent-mascot")];
    expect(faces).toHaveLength(4);
    expect(new Set(faces.map((face) => `${face.getAttribute("data-shape") ?? ""}|${face.getAttribute("data-acc") ?? ""}`)).size).toBeGreaterThan(1);
  });

  it("keys automatic custom avatars by stable agent ID, like task and directory avatars", () => {
    panel([agent("agent-uuid-123", "Custom teammate", "my-custom-slug")]);
    const row = screen.getByText("Custom teammate").closest("li")!;
    const face = row.querySelector("svg.shiba-agent-mascot")!;
    const expected = defaultLookFor("agent-uuid-123");
    expect(face.getAttribute("data-shape")).toBe(expected.shape);
    expect(face.getAttribute("data-color")).toBe(expected.color);
    expect(face.getAttribute("data-eyes")).toBe(expected.eyes);
    expect(face.getAttribute("data-acc")).toBe(expected.acc);
  });

  it("expands and collapses an agent's threads", () => {
    const onSelectThread = vi.fn();
    panel(
      [agent("a1", "Coder")],
      [thread("t1", "Fix login", "a1", 2), thread("t2", "Other agent", "a2")],
      { onSelectThread },
    );
    fireEvent.click(screen.getByRole("button", { name: "Show Coder threads" }));
    const threads = screen.getByRole("group", { name: "Coder threads" });
    expect(within(threads).getByText("Fix login")).toBeTruthy();
    expect(within(threads).queryByText("Other agent")).toBeNull();
    fireEvent.click(within(threads).getByRole("button", { name: /Fix login/ }));
    expect(onSelectThread).toHaveBeenCalledWith("t1");
    const toggle = screen.getByRole("button", { name: "Show Coder threads" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(screen.queryByRole("group", { name: "Coder threads" })).toBeNull();
  });

  it("starts a new thread with a specific agent", () => {
    const onNewThread = vi.fn();
    panel([agent("a1", "Coder")], [], { onNewThread });
    fireEvent.click(screen.getByRole("button", { name: "New thread with Coder" }));
    expect(onNewThread).toHaveBeenCalledWith("a1");
  });

  it("keeps built-in Shiba available without saved agents and supports hiring", () => {
    const onNewAgent = vi.fn();
    panel([], [], { onNewAgent });
    const list = screen.getByRole("list", { name: "Employees" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("Shiba")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New employee" }));
    expect(onNewAgent).toHaveBeenCalledOnce();
  });
});

// @vitest-environment happy-dom
import type { EmployeeSurfacesOverview, TeamRoutineResult, TeamStartStatus } from "@shiba/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildNeedsYouItems, type NeedsYouInput } from "../state/needs-you";
import type { TeamWorkItem } from "../team-work-items";
import { DashboardView, type DashboardViewProps } from "./DashboardView";

const WORKSPACE = `ws_${"a".repeat(24)}`;
const START: TeamStartStatus = { aiReady: false, firstResult: false, appConnected: false, hasEmployee: true, employeeAnswered: false, invited: false, managers: [], guidance: { instructions: false, voice: false }, starterEmployees: {} };
/** What the Worker says. Each test may change it before it renders. */
let overview: EmployeeSurfacesOverview;
let started: TeamStartStatus;
let results: TeamRoutineResult[];
beforeEach(() => {
  overview = { days: 7, employees: [], incomplete: false };
  started = START;
  results = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string) =>
    path === "/api/custom-agents/surfaces" ? Response.json(overview)
      : path === "/api/custom-agents/team-routine-results" ? Response.json({ results })
      : path.endsWith("/start") ? Response.json({ start: started })
        : Response.json({}, { status: 404 })));
});
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const items = (input: Partial<NeedsYouInput>) => buildNeedsYouItems({
  actorId: "human:owner@example.test", toolApprovals: [], toolDecisions: {}, storedApprovals: [], storedDecisions: {}, tasks: [],
  sources: { requests: [], questions: [], problems: [] }, ...input,
});
const task = (id: string, extra: Partial<TeamWorkItem> = {}): TeamWorkItem => ({
  id, workspaceId: WORKSPACE, roomId: "room-1", roomTitle: "Launch", title: `Task ${id}`, assigneeKind: "agent", assigneeName: "Rex",
  status: "needs-approval", approvalRequired: true, viewerCanApprove: true, updatedAt: Number(id), ...extra,
});
const PEOPLE = [{ id: "a", name: "Rex", role: "Researcher" }, { id: "b", name: "Mia", role: "Writer" }];
const setupSteps = { workspaceId: WORKSPACE, workspaceName: "Acme", actorId: "owner@example.test", viewerRole: "owner" as const, onOpenAiSettings: vi.fn(), onOpenJob: vi.fn(), onOpenApps: vi.fn(), onHireEmployee: vi.fn(), onOpenInvitations: vi.fn(), onOpenGroupChats: vi.fn(), onEmployeesAdded: vi.fn(), onChatWithEmployee: vi.fn() };

function show(props: Partial<DashboardViewProps> = {}) {
  const handlers = { onNavigate: vi.fn(), onOpenEmployee: vi.fn(), onChatWithEmployee: vi.fn(), onAskEmployee: vi.fn(), onStartJob: vi.fn(), onHireEmployee: vi.fn() };
  const needs = { onRefresh: vi.fn(), onOpenProblem: vi.fn(), onOpenTask: vi.fn(), onOpenRun: vi.fn(), approvals: { decisions: {}, onDecide: vi.fn(), stored: { decisions: {}, conflicts: {}, receipts: {}, decide: vi.fn() }, decided: [] } };
  render(<DashboardView needsYou={{ items: [], actions: needs }} employees={PEOPLE} {...handlers} {...props} {...(props.needsYou ? { needsYou: { ...props.needsYou, actions: { ...needs, ...props.needsYou.actions } } } : {})} />);
  return { ...handlers, needs };
}
const needsYou = (input: Partial<NeedsYouInput>, failed = false) => ({ items: items(input), failed, actions: {} as DashboardViewProps["needsYou"]["actions"] });
const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "What do you need done?" });
const send = () => screen.getByRole<HTMLButtonElement>("button", { name: /^(Send|Open the chat with this message)$/ });
const isMain = (button: HTMLElement) => button.className.includes("bg-(--primary)");

describe("Home", () => {
  it("has one title, a greeting from the clock of the device", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const [hour, words] of [[4, "Good evening"], [5, "Good morning"], [12, "Good afternoon"], [18, "Good evening"]] as const) {
      vi.setSystemTime(new Date(2026, 11, 22, hour));
      show();
      expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual([words]);
      cleanup();
    }
  });

  it("shows what the employees finished by themselves, and opens their tasks", async () => {
    const run = { id: "rrn_1", status: "ready" as const, scheduledFor: 1, finishedAt: Date.now(), result: "**Idea 1**\nA post about returns.", error: null };
    results = [
      { run, routineName: "Post ideas", employeeId: "b", employeeName: "Mia" },
      { run: { ...run, id: "rrn_2", status: "failed", result: null, error: "The daily limit is reached." }, routineName: "Leads", employeeId: "a", employeeName: "Rex" },
    ];
    const onOpenEmployeeTasks = vi.fn();
    show({ workspaceId: WORKSPACE, onOpenEmployeeTasks });
    const list = await screen.findByRole("list", { name: "From routines" });
    expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Mia: Post ideasIdea 1 A post about returns.just now", "Rex: LeadsNo result. The daily limit is reached.just now"]);
    fireEvent.click(within(list).getByRole("button", { name: /Post ideas/ }));
    expect(onOpenEmployeeTasks).toHaveBeenCalledWith("b");
  });

  it("shows no block for something that is empty", () => {
    show();
    expect(screen.queryByRole("heading", { name: "Needs you" })).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(/%|—/)).toBeNull();
  });

  it("decides a personal approval on the card and counts the rest", () => {
    const { needs, onNavigate } = show({ needsYou: needsYou({
      toolApprovals: [{ approvalId: "t", messageId: "m", toolCallId: "c", tool: "deploy", input: {} }],
      sources: { requests: [], questions: [], problems: ["1", "2", "3", "4"].map((id) => ({ id, kind: "orphaned-run", target: { surface: "work", runId: id }, severity: "critical", state: "no-progress", title: `Problem ${id}`, detail: "", createdAt: Number(id), updatedAt: Number(id) })) },
    }) });
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(needs.approvals.onDecide).toHaveBeenCalledWith("t", false);
    expect(screen.getAllByText(/^Problem \d$/).map((title) => title.textContent)).toEqual(["Problem 4", "Problem 3"]);
    fireEvent.click(screen.getByRole("button", { name: "2 more in Needs you" }));
    expect(onNavigate).toHaveBeenCalledWith("operations");
  });

  it("offers no approve for a team task before its content is open", () => {
    const review = task("2", { approvalRequired: false, viewerCanApprove: false, status: "in-review", reviewerId: "human:owner@example.test" });
    const { needs } = show({ workspaceId: WORKSPACE, needsYou: needsYou({ tasks: [task("1"), review] }) });
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Review: Task 1" }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Open task: Task 2" }));
    expect(needs.onOpenTask).toHaveBeenCalledWith(review);
  });

  it("does not stay silent when the requests cannot be read", () => {
    const { onNavigate } = show({ needsYou: needsYou({}, true) });
    expect(screen.getByRole("status").textContent).toBe("Some requests did not load.");
    fireEvent.click(screen.getByRole("button", { name: "Open Needs you" }));
    expect(onNavigate).toHaveBeenCalledWith("operations");
  });

  it("gives the text to the chosen employee, and remembers the employee", async () => {
    const { onAskEmployee } = show({ workspaceId: WORKSPACE });
    expect(send().disabled).toBe(true);
    // A team's box sends. A person's own box opens the chat, where the model and the computer are chosen.
    expect(send().getAttribute("aria-label")).toBe("Send");
    fireEvent.click(screen.getByRole("button", { name: "To: Rex. Choose an AI employee" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Mia" }));
    fireEvent.change(box(), { target: { value: "  Write a reply " } });
    fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });
    fireEvent.keyDown(box(), { key: "Enter", isComposing: true });
    expect(onAskEmployee).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(onAskEmployee).toHaveBeenCalledWith("b", "Write a reply"));
    cleanup();
    show({ workspaceId: WORKSPACE });
    expect(screen.getByRole("button", { name: /^To: Mia/ })).toBeTruthy();
    cleanup();
    show();
    expect(screen.getByRole("button", { name: /^To: Rex/ })).toBeTruthy();
    expect(send().getAttribute("aria-label")).toBe("Open the chat with this message");
  });

  it("opens one chat for a double press", async () => {
    let done = () => {};
    const onAskEmployee = vi.fn(() => new Promise<void>((resolve) => { done = resolve; }));
    show({ onAskEmployee });
    fireEvent.change(box(), { target: { value: "Go" } });
    fireEvent.click(send());
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onAskEmployee).toHaveBeenCalledOnce();
    await act(async () => done());
    // The chat did not open: the text is still here to try again.
    expect(box().value).toBe("Go");
    expect(send().disabled).toBe(false);
  });

  it("asks for a hire when there is no employee, and tells a member who can hire", () => {
    const { onHireEmployee } = show({ employees: [] });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("heading", { name: "AI employees" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Hire an employee" }));
    expect(onHireEmployee).toHaveBeenCalledOnce();
    cleanup();
    show({ employees: [], onHireEmployee: undefined });
    expect(screen.getByText(/Ask an owner or admin of this workspace to hire one/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Hire/ })).toBeNull();
  });

  it("writes only to employees that this person may chat with", async () => {
    overview.employees = [{ employeeId: "a", access: "view", places: [], lastAnswerAt: null, recentThreads: 0 }];
    show({ workspaceId: WORKSPACE });
    expect(await screen.findByRole("button", { name: /^To: Mia/ })).toBeTruthy();
    cleanup();
    show({ workspaceId: WORKSPACE, employees: PEOPLE.slice(0, 1) });
    expect(await screen.findByText(/not chat with them/)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("opens a ready-made job, the first jobs of the business first", async () => {
    const chips = () => within(screen.getByRole("region", { name: "Ready-made jobs" })).getAllByRole("button").map((chip) => chip.textContent);
    const { onStartJob } = show();
    expect(chips()).toEqual(["Follow up after a call", "Ask a spreadsheet", "Write a post", "Read ad results"]);
    fireEvent.click(screen.getByRole("button", { name: "Ask a spreadsheet" }));
    expect(onStartJob).toHaveBeenCalledWith("data_question");
    cleanup();
    started = { ...START, aiReady: true, business: { type: "local-business", website: "", firstWork: "content_draft" } };
    show({ workspaceId: WORKSPACE, teamStart: setupSteps });
    await screen.findByRole("heading", { name: "Set up Acme" });
    expect(chips()).toEqual(["Write a post", "Improve a web page", "Ask a spreadsheet", "Follow up after a call"]);
    // The business stays known after the card is hidden.
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
    expect(chips()?.[0]).toBe("Write a post");
  });

  it("does not offer a call to a business that must keep private data out", async () => {
    started = { ...START, aiReady: true, business: { type: "health-practices", website: "", firstWork: "chat" } };
    show({ workspaceId: WORKSPACE, teamStart: setupSteps });
    await screen.findByRole("heading", { name: "Set up Acme" });
    expect(within(screen.getByRole("region", { name: "Ready-made jobs" })).getAllByRole("button").map((chip) => chip.textContent))
      .toEqual(["Write a post", "Improve a web page", "Ask a spreadsheet", "Read ad results"]);
  });

  it("has one main button: the open setup step, or the message box once it has text", async () => {
    show({ workspaceId: WORKSPACE, teamStart: setupSteps });
    const step = await screen.findByRole("button", { name: "Connect a key" });
    expect([isMain(step), isMain(send())]).toEqual([true, false]);
    fireEvent.change(box(), { target: { value: "Hello" } });
    expect([isMain(step), isMain(send())]).toEqual([false, true]);
    fireEvent.change(box(), { target: { value: "" } });
    expect([isMain(step), isMain(send())]).toEqual([true, false]);
  });

  describe("while the setup card has no answer yet", () => {
    let answer!: (response: Response) => void;
    beforeEach(() => vi.stubGlobal("fetch", vi.fn((path: string) => path.endsWith("/start")
      ? new Promise<Response>((resolve) => { answer = resolve; })
      : Promise.resolve(Response.json(overview)))));
    const openTeamHome = () => show({ workspaceId: WORKSPACE, teamStart: setupSteps });

    it("keeps the message box back, so the card does not push it down", async () => {
      openTeamHome();
      expect(screen.getByRole("status", { name: "Loading Home" })).toBeTruthy();
      expect(screen.queryByRole("textbox")).toBeNull();
      answer(Response.json({ start: START }));
      await screen.findByRole("heading", { name: "Set up Acme" });
      expect(box()).toBeTruthy();
      expect(screen.queryByRole("status", { name: "Loading Home" })).toBeNull();
    });

    it("shows the message box when the answer fails or takes too long", async () => {
      vi.useFakeTimers();
      openTeamHome();
      await act(async () => { answer(new Response(null, { status: 500 })); await vi.advanceTimersByTimeAsync(0); });
      expect(box()).toBeTruthy();
      cleanup();
      openTeamHome();
      expect(screen.queryByRole("textbox")).toBeNull();
      act(() => { vi.advanceTimersByTime(2_000); });
      expect(box()).toBeTruthy();
    });

    it("does not wait in a workspace that finished its setup", async () => {
      openTeamHome();
      answer(Response.json({ start: { ...START, aiReady: true, firstResult: true, appConnected: true, employeeAnswered: true, invited: true } }));
      await screen.findByRole("textbox");
      cleanup();
      openTeamHome();
      expect(box()).toBeTruthy();
    });
  });

  it("hides the starters under the first question, and keeps one main button in each state of the setup", async () => {
    const main = () => screen.getAllByRole("button").filter(isMain).map((button) => button.textContent);
    const jobs = () => screen.queryByRole("region", { name: "Ready-made jobs" });
    const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    started = { ...START, business: null };
    show({ workspaceId: WORKSPACE, teamStart: setupSteps });
    await screen.findByText("What kind of business is it?");
    expect(jobs()).toBeNull();
    expect(main()).toEqual(["Continue"]);
    fireEvent.click(screen.getByRole("radio", { name: /^Clinic/ }));
    press("Continue");
    await screen.findByRole("heading", { name: "Check this before you save" });
    expect(main()).toEqual(["Save and add 3 employees"]);
    press("Back");
    press("Not now");
    expect(jobs()).toBeTruthy();
    expect(main()).toEqual(["Connect a key"]);
    press("See an example first");
    await screen.findByRole("region", { name: "Example" });
    expect(main()).toEqual(["Connect a key"]);
    for (const [step, action] of [["Connect one app", "Open apps"], ["Invite your team", "Invite people"]] as const) {
      press("Show all 6 steps");
      press(step);
      expect(main()).toEqual([action]);
    }
    // The skipped step leaves, and the key is the next one again.
    press("Not for me");
    expect(main()).toEqual(["Connect a key"]);
    cleanup();
    localStorage.clear();

    started = { ...START, aiReady: true, business: { type: "restaurants", website: "", firstWork: "chat" } };
    show({ workspaceId: WORKSPACE, teamStart: setupSteps });
    await screen.findByRole("button", { name: "Chat with an employee" });
    expect(main()).toEqual(["Chat with an employee"]);
    // The answers to the question are quiet, so the message box has the main button.
    press("Change");
    expect(isMain(send())).toBe(true);
    expect(main()).toHaveLength(1);
    cleanup();
    show({ workspaceId: WORKSPACE, teamStart: { ...setupSteps, viewerRole: "member" } });
    await screen.findByRole("heading", { name: "Welcome to Acme" });
    expect(isMain(send())).toBe(true);
    expect(main()).toHaveLength(1);
  });

  it("hides the starters while the setup asks for the first job", async () => {
    started = { ...START, aiReady: true };
    show({ workspaceId: WORKSPACE, teamStart: setupSteps });
    fireEvent.click(await screen.findByRole("button", { name: "Write posts and newsletters" }));
    expect(screen.getByRole("region", { name: "Ready-made jobs" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.queryByRole("region", { name: "Ready-made jobs" })).toBeNull();
  });

  it("says that the personal connection fails, or that no provider is connected", () => {
    const { onNavigate } = show({ launchBlocked: true });
    fireEvent.click(screen.getByRole("button", { name: "Connect a provider" }));
    expect(onNavigate).toHaveBeenCalledWith("providers");
    cleanup();
    show({ connectionError: "Connection error: offline", launchBlocked: true });
    expect(screen.getByRole("status").textContent).toBe("Connection error: offline");
  });
});

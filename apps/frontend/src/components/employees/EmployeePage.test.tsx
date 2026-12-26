// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EmployeePage, type EmployeePageProps } from "./EmployeePage";
import type { CustomAgentWire } from "../CustomAgentsView";
import { TeamSetupProvider } from "../NextSetupStep";
import { ConfirmHost } from "../ui/ConfirmDialog";
import { queueRuntimeMessage, runtimeDrafts } from "../../runtime-drafts";

afterEach(() => { cleanup(); runtimeDrafts.clear(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const teamWorkspace = `ws_${"c".repeat(24)}`;

const boss: CustomAgentWire = { id: "boss-1", slug: "boss", version: 1, config: { name: "Boss", instructions: "Lead.", harness: "opencode" } };
const agent: CustomAgentWire = { id: "fin-1", slug: "finance-clerk", version: 2, config: { name: "Ledger", title: "AP Clerk", instructions: "Review approved invoices.", harness: "opencode", roleTemplateId: "finance", department: "finance", codingModel: "gpt-review", expectedDeliverables: ["report.pdf"], reportsTo: { kind: "agent", agentId: "boss-1" } } };

/** An address needs an ID that the server makes. */
const linked: CustomAgentWire = { ...agent, id: `cag-${"1".repeat(24)}` };

function stubPolicy() {
  const fetchMock = vi.fn(async () => Response.json({ toolScopes: ["mcp:shiba:gmail"], grants: [{ capabilityId: "mcp:shiba:gmail", resourceId: "inbox", lifecycle: "active" }, { capabilityId: "mcp:shiba:gmail", resourceId: "old", lifecycle: "revoked" }] }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function Page(props: Partial<EmployeePageProps> & Pick<EmployeePageProps, "employee">) {
  return <EmployeePage onBack={vi.fn()} onSelectSection={vi.fn()} {...props} />;
}

/** The ⋯ menu in the header holds the actions that change the employee. */
async function openActions(name = "Ledger") {
  const trigger = screen.getByRole("button", { name: `More actions for ${name}` });
  trigger.focus();
  await act(async () => { fireEvent.keyDown(trigger, { key: "ArrowDown" }); });
}
const action = (name: string) => screen.getByRole("menuitem", { name });
const choose = async (name: string) => { await openActions(); await act(async () => { fireEvent.click(action(name)); }); };
const openRow = (name: string) => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`), expanded: false }));
/** happy-dom has no layout, so a test gives the page its width. */
const pageWidth = (width: number) => vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);

describe("EmployeePage", () => {
  it("shows one title and one link per tab, marking the current one", () => {
    const onSelectSection = vi.fn();
    render(<Page employee={linked} employees={[boss, linked]} onSelectSection={onSelectSection} section="work" />);
    expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["Ledger"]);
    const nav = screen.getByRole("navigation", { name: "Ledger sections" });
    const links = within(nav).getAllByRole("link");
    // No finished work, so there is no Result tab.
    expect(links.map((link) => link.textContent)).toEqual(["Chat", "Tasks", "Computer", "Setup"]);
    const base = `/custom-agents/?employee=${linked.id}`;
    expect(links.map((link) => link.getAttribute("href"))).toEqual([`${base}&section=chat`, `${base}&section=work`, `${base}&section=browser`, `${base}&section=profile`]);
    expect(within(nav).getByRole("link", { name: "Tasks" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "Setup" }).getAttribute("aria-current")).toBeNull();
    fireEvent.click(within(nav).getByRole("link", { name: "Setup" }));
    expect(onSelectSection).toHaveBeenCalledWith("profile");
    onSelectSection.mockClear();
    fireEvent.click(within(nav).getByRole("link", { name: "Setup" }), { ctrlKey: true });
    expect(onSelectSection).not.toHaveBeenCalled();
  });

  it.each([["profile", "Setup", "Instructions"], ["tools", "Setup", "Apps"], ["slack", "Setup", "Slack"], ["access", "Setup", "Who can use it"], ["goals", "Tasks", "Goals"]] as const)(
    "opens the right place for an address with section=%s",
    async (section, tab, row) => {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Unavailable" }, { status: 503 })));
      render(<Page employee={linked} section={section} />);
      expect(screen.getByRole("link", { name: tab }).getAttribute("aria-current")).toBe("page");
      expect(screen.getAllByRole("button", { expanded: true }).map((button) => button.textContent)).toEqual([row]);
      await act(async () => { await Promise.resolve(); });
    },
  );

  it("shows the browser, the running desktop and the saved files in Computer, and leads to every computer", async () => {
    const calls: string[] = [];
    vi.stubGlobal("EventSource", undefined);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/browser")) return Response.json({ state: "live", url: "https://a.example/", image: "iVBORw0KGgo=", width: 1000, height: 700 });
      if (url.includes("/screen")) return Response.json({ ok: true, control: "agent", screenshotBase64: "iVBORw0KGgo=" });
      if (url.endsWith("/files")) return Response.json({ files: [{ path: "march.csv", bytes: 12 }], updatedAt: 1 });
      return Response.json({ level: "chat", toolScopes: [], grants: [] });
    }));
    const run = { runId: "run-9", customAgentId: linked.id, task: "Fill the form", status: "running", computer: true, updatedAt: 1 };
    const onOpenComputers = vi.fn();
    const props = { employee: linked, section: "browser", runs: [{ ...run, runId: "other", customAgentId: "other" }, run] as never, runsSessionId: "s1", onOpenComputers } as const;
    const personal = render(<Page {...props} />);
    expect(screen.getByRole("link", { name: "Computer" }).getAttribute("aria-current")).toBe("page");
    expect(await screen.findByRole("img", { name: "Browser viewport" })).toBeTruthy();
    expect(await screen.findByRole("link", { name: "march.csv" })).toBeTruthy();
    expect(calls.filter((url) => url.includes("/screen"))[0]).toBe("/api/runs/run-9/screen?session=s1");
    fireEvent.click(screen.getByRole("button", { name: "See all computers" }));
    expect(onOpenComputers).toHaveBeenCalledOnce();
    personal.unmount();
    calls.length = 0;
    // A team member without manage access does not see the browser, and team files end with their run.
    const team = render(<Page {...props} workspaceId={teamWorkspace} />);
    expect(await screen.findByText(/Only people who manage this employee/)).toBeTruthy();
    expect(calls.some((url) => /\/(browser|files|screen)/.test(url))).toBe(false);
    team.unmount();
    render(<Page {...props} employee={{ ...linked, archivedAt: 1 }} />);
    expect(screen.queryByRole("link", { name: "Computer" })).toBeNull();
    expect(screen.getByRole("link", { name: "Setup" }).getAttribute("aria-current")).toBe("page");
    await act(async () => { await Promise.resolve(); });
  });

  it("names the tool authority only in the personal workspace", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ level: "manage", grants: [], toolScopes: [] })));
    const view = render(<Page employee={agent} section="access" />);
    expect(await screen.findByText("Tool authority")).toBeTruthy();
    view.unmount();
    render(<Page employee={agent} section="access" workspaceId={teamWorkspace} />);
    expect(await screen.findByText("Acts as")).toBeTruthy();
    expect(screen.queryByText("Tool authority")).toBeNull();
  });

  it("shows the panel instead of the chat on a phone, beside it from a button on a narrow computer, and open on a wide one until the person hides it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ toolScopes: [], grants: [] })));
    const onSelectSection = vi.fn();
    const shown = () => ["Chat", "Tasks", "Setup"].filter((name) => screen.queryByRole("region", { name }));
    const view = render(<Page employee={linked} onSelectSection={onSelectSection} />);
    expect(shown()).toEqual(["Chat"]);
    view.rerender(<Page employee={linked} section="profile" onSelectSection={onSelectSection} />);
    expect(shown()).toEqual(["Setup"]);
    view.unmount();
    pageWidth(780);
    const narrow = render(<Page employee={linked} onSelectSection={onSelectSection} />);
    expect(shown()).toEqual(["Chat"]);
    fireEvent.click(screen.getByRole("button", { name: "Show details", expanded: false }));
    expect(onSelectSection).toHaveBeenLastCalledWith("work");
    narrow.rerender(<Page employee={linked} section="work" onSelectSection={onSelectSection} />);
    expect(shown()).toEqual(["Chat", "Tasks"]);
    fireEvent.click(screen.getByRole("button", { name: "Hide details", expanded: true }));
    expect(onSelectSection).toHaveBeenLastCalledWith("chat");
    narrow.unmount();
    pageWidth(1000);
    const wide = render(<Page employee={linked} onSelectSection={onSelectSection} />);
    expect(shown()).toEqual(["Chat", "Tasks"]);
    expect(screen.queryByRole("link", { name: "Chat" })).toBeNull();
    expect(screen.getByRole("link", { name: "Tasks" }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: "Hide details", expanded: true }));
    expect(shown()).toEqual(["Chat"]);
    wide.unmount();
    // The choice stays after a reload. A link to a section still opens the panel.
    const again = render(<Page employee={linked} onSelectSection={onSelectSection} />);
    expect(shown()).toEqual(["Chat"]);
    again.rerender(<Page employee={linked} section="profile" onSelectSection={onSelectSection} />);
    expect(shown()).toEqual(["Chat", "Setup"]);
    again.rerender(<Page employee={linked} onSelectSection={onSelectSection} />);
    fireEvent.click(screen.getByRole("button", { name: "Show details", expanded: false }));
    expect(shown()).toEqual(["Chat", "Tasks"]);
    expect(localStorage.getItem("shiba:employee-panel-hidden")).toBe("false");
  });

  it("shows the last real result first, and no Result tab for work without one", () => {
    pageWidth(1000);
    const onInspectRun = vi.fn();
    const made = { runId: "run-2", customAgentId: "fin-1", task: "Close the March books", status: "completed", summary: "All 12 accounts match.", deliverables: [{ path: "report.pdf" }], updatedAt: 200 };
    const runs = [made, { ...made, runId: "run-3", task: "Failed work", status: "error", updatedAt: 300 }, { ...made, runId: "run-4", customAgentId: "other", updatedAt: 400 }] as never;
    const view = render(<Page employee={agent} runs={runs} onInspectRun={onInspectRun} />);
    const result = within(screen.getByRole("region", { name: "Result" }));
    expect(result.getByText("Close the March books")).toBeTruthy();
    expect(result.getByText("All 12 accounts match.")).toBeTruthy();
    expect(within(result.getByRole("list", { name: "Files" })).getByText("report.pdf")).toBeTruthy();
    fireEvent.click(result.getByRole("button", { name: "Open result" }));
    expect(onInspectRun).toHaveBeenCalledWith("run-2");
    view.unmount();
    // A task that a person only marked as done has no result to show.
    render(<Page employee={agent} section="result" sharedTasks={[{ id: "task_1", title: "Marked done", status: "done", updatedAt: 1, assigneeKind: "agent", ownerId: "agent:fin-1" } as never]} />);
    expect(screen.queryByRole("link", { name: "Result" })).toBeNull();
    expect(screen.getByRole("region", { name: "Tasks" })).toBeTruthy();
  });

  it("saves a new department and keeps the other settings", async () => {
    const saved = { ...agent, version: 3, config: { ...agent.config, department: "sales" as const } };
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => Response.json(init?.method === "PATCH" ? { agent: saved } : { toolScopes: [], grants: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const onChanged = vi.fn();
    render(<Page employee={agent} section="profile" onChanged={onChanged} />);
    openRow("Department");
    const picker = screen.getByRole("combobox", { name: "Department" }) as HTMLSelectElement;
    expect([...picker.options].map((option) => option.textContent)).toEqual(["Sales", "Marketing", "Support", "Operations", "Finance", "Engineering", "Tech", "General"]);
    expect(picker.value).toBe("finance");
    fireEvent.change(picker, { target: { value: "sales" } });
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(saved));
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ config: { ...agent.config, department: "sales" }, expectedVersion: 2 });
  });

  it("archives an employee, and asks before it deletes one", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json({ agent }));
    vi.stubGlobal("fetch", fetchMock);
    const onRemoved = vi.fn();
    render(<><Page employee={agent} onRemoved={onRemoved} /><ConfirmHost /></>);
    await choose("Archive employee");
    await waitFor(() => expect(onRemoved).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith("/api/custom-agents/fin-1/archive", expect.objectContaining({ method: "POST" }));
    await choose("Delete employee");
    const question = await screen.findByRole("alertdialog");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    fireEvent.click(within(question).getByRole("button", { name: "Delete employee" }));
    await waitFor(() => expect(onRemoved).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenCalledWith("/api/custom-agents/fin-1", expect.objectContaining({ method: "DELETE" }));
  });

  it("shows the instructions first, and the slug, model and deliverables only in Advanced", () => {
    render(<Page employee={agent} employees={[boss, agent]} section="profile" />);
    expect(screen.getByText("Review approved invoices.")).toBeTruthy();
    for (const hidden of ["report.pdf", "gpt-review", "finance-clerk"]) expect(screen.queryByText(hidden)).toBeNull();
    openRow("Advanced");
    for (const shown of ["report.pdf", "gpt-review", "finance-clerk"]) expect(screen.getByText(shown)).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Boundaries" })).toBeTruthy();
    openRow("Department");
    expect(screen.getByText("Boss")).toBeTruthy();
  });

  it("shows a human manager's directory name beside their verified account id", () => {
    const managerId = "private-account@example.test";
    const props = {
      employee: { ...agent, config: { ...agent.config, reportsTo: { kind: "user" as const, userId: managerId } } },
      workspaceId: teamWorkspace,
      workspaceName: "Finance team",
      workspaceMembers: [{ workspaceId: teamWorkspace, userId: managerId, role: "member" as const, version: 1, joinedAt: 1, displayName: "Sam Chen" }],
    };
    const view = render(<Page {...props} section="profile" />);
    openRow("Department");
    expect(within(screen.getByRole("region", { name: "Reporting" })).getByText(`Sam Chen (${managerId})`)).toBeTruthy();
    view.rerender(<Page {...props} section="access" />);
    expect(within(screen.getByRole("region", { name: "Ownership" })).getByText("Finance team")).toBeTruthy();
  });

  it.each([["archived", [{ ...boss, archivedAt: 5 }]], ["not in the visible roster", []]] as const)(
    "keeps the saved manager row when the manager is %s, without exposing a name",
    (_reason, employees) => {
      render(<Page employee={agent} employees={employees} section="profile" />);
      openRow("Department");
      const reporting = within(screen.getByRole("region", { name: "Reporting" }));
      expect(reporting.getByText("Reports to")).toBeTruthy();
      expect(reporting.getByText(/Manager unavailable/)).toBeTruthy();
      expect(reporting.queryByText("Boss")).toBeNull();
      expect(reporting.queryByText("Not set")).toBeNull();
    },
  );

  it("links only visible active direct reports in the same workspace", () => {
    const lead = { ...boss, id: `cag-${"1".repeat(24)}` };
    const report = { ...agent, id: `cag-${"2".repeat(24)}`, config: { ...agent.config, reportsTo: { kind: "agent" as const, agentId: lead.id } } };
    const archived = { ...report, id: `cag-${"3".repeat(24)}`, archivedAt: 5, config: { ...report.config, name: "Archived report" } };
    const indirect = { ...report, id: `cag-${"4".repeat(24)}`, config: { ...report.config, name: "Indirect report", reportsTo: { kind: "agent" as const, agentId: report.id } } };
    render(<Page employee={lead} employees={[lead, report, archived, indirect]} workspaceId={teamWorkspace} section="profile" />);
    openRow("Department");
    const reports = within(screen.getByRole("list", { name: "Direct reports" }));
    expect(reports.getAllByRole("link")).toHaveLength(1);
    expect(reports.getByRole("link", { name: "Ledger" }).getAttribute("href")).toBe(`/custom-agents/?employee=${report.id}&workspace=${teamWorkspace}`);
    expect(reports.queryByText("Archived report")).toBeNull();
    expect(reports.queryByText("Indirect report")).toBeNull();
  });

  it("shows explicit grants only to managers and drops them after an authoritative access re-read", async () => {
    const oldGrants = [
      { principalKind: "group", principalId: "group-1", name: "Release leads", level: "manage" },
      { principalKind: "group", principalId: "group-2", name: "View readers", level: "view" },
    ];
    let demoted = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.endsWith("/access")) {
        if (init?.method === "PUT") {
          demoted = true;
          return Response.json({ level: "manage", grants: oldGrants });
        }
        return Response.json({ level: demoted ? "view" : "manage", grants: oldGrants });
      }
      if (path.endsWith("/groups")) return Response.json({ groups: [] });
      return Response.json({ workspace: { members: [] } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const props = { employee: agent, workspaceId: teamWorkspace } as const;
    render(<Page {...props} section="access" />);
    const ownership = within(screen.getByRole("region", { name: "Ownership" }));
    await ownership.findByText("Release leads");
    expect(ownership.queryByText("View readers")).toBeNull();
    fireEvent.change(await screen.findByRole("combobox", { name: "Everyone access" }), { target: { value: "view" } });
    await screen.findByText("Access updated and recorded in the audit log.");
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/access") && init?.method !== "PUT")).toHaveLength(3));
    await waitFor(() => expect(ownership.queryByText("Release leads")).toBeNull());
    expect(ownership.getByText("Workspace admins and granted managers")).toBeTruthy();
  });

  it("opens a personal conversation with one blue button, and reports a failed start", async () => {
    const onChat = vi.fn(async () => undefined);
    const { unmount } = render(<Page employee={agent} onChat={onChat} />);
    fireEvent.click(screen.getByRole("button", { name: "Chat with Ledger" }));
    expect(onChat).toHaveBeenCalledWith(agent);
    await waitFor(() => expect((screen.getByRole("button", { name: "Chat with Ledger" }) as HTMLButtonElement).disabled).toBe(false));
    unmount();
    render(<Page employee={agent} onChat={vi.fn(async () => { throw new Error("Pick a workspace first."); })} />);
    fireEvent.click(screen.getByRole("button", { name: "Chat with Ledger" }));
    await screen.findByText("Pick a workspace first.");
  });

  describe("team chat section", () => {
    const owner = { workspaceId: teamWorkspace, userId: "owner@example.test", role: "owner" as const, version: 1, joinedAt: 1, displayName: "Sam Chen" };
    const connected = { configured: true, provider: "anthropic", model: "claude-sonnet-5-6", backgroundModel: "claude-haiku-5-5", dailyReplyLimit: 5, repliesToday: 1 };
    const noKey = { ...connected, configured: false, provider: null, model: null, backgroundModel: null };
    /** `ai` is read on every request, so a test can change the answer; null fails the read. */
    function team(ai: { settings: object | null }, level = "chat") {
      const sent: string[] = [];
      vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path.endsWith("/access")) return Response.json({ level });
        expect(new Headers(init?.headers).get("X-Shiba-Workspace")).toBe(teamWorkspace);
        if (path === "/api/org/model-keys/settings") return ai.settings ? Response.json({ ok: true, settings: ai.settings }) : Response.json({}, { status: 500 });
        if (path.includes("/runtime/state")) return Response.json({ conversationId: "default", messages: [], memories: [], executions: [] });
        if (path === "/api/employee-tools/approvals") return Response.json({ approvals: [] });
        sent.push(path);
        ai.settings = { ...connected, repliesToday: 5 };
        return Response.json({ error: "Your company reached its daily limit of AI replies. An owner or admin can change it.", code: "daily_limit" }, { status: 429 });
      }));
      return sent;
    }
    const chat = (props: Partial<EmployeePageProps> = {}) => render(<Page employee={linked} workspaceId={teamWorkspace} workspaceMembers={[owner]} section="chat" onChat={vi.fn()} {...props} />);
    const type = async (text: string) => {
      fireEvent.change(await screen.findByLabelText(/Runtime message/), { target: { value: text } });
      fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
    };

    it("is private, belongs to a team only, and hides controls that a team cannot use", async () => {
      team({ settings: connected });
      const view = chat();
      expect(await screen.findByText("This chat is for questions and drafts. Only you can see it, and your company's AI key pays for the replies.")).toBeTruthy();
      expect(screen.getByRole("link", { name: "Chat" }).getAttribute("aria-current")).toBe("page");
      // The team chat is in the page, so there is no second way to open it.
      expect(screen.queryByRole("button", { name: "Chat with Ledger" })).toBeNull();
      expect(await screen.findByRole("button", { name: "Clear chat" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Turn into task" })).toBeNull();
      view.unmount();
      stubPolicy();
      render(<Page employee={linked} section="chat" onOpenThread={vi.fn()} />);
      expect(screen.getByText("No chats yet.")).toBeTruthy();
      expect(screen.queryByLabelText(/Runtime message/)).toBeNull();
    });

    it("tells an owner to connect a key and opens the setting, and keeps the typed text", async () => {
      const sent = team({ settings: { ...noKey, keys: [] } }, "manage");
      const onOpenAiSettings = vi.fn();
      chat({ onOpenAiSettings });
      expect((await screen.findByText("Connect an AI key to chat with employees.")).getAttribute("role")).toBe("status");
      await type("hello");
      expect((screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement).value).toBe("hello");
      expect(sent).toEqual([]);
      fireEvent.click(screen.getByRole("button", { name: "Connect an AI key" }));
      expect(onOpenAiSettings).toHaveBeenCalledOnce();
    });

    it.each([
      [["owner@example.test"], "Ask Sam Chen to connect an AI key."],
      [["new@example.test"], "Ask new@example.test to connect an AI key."],
      [undefined, "Ask an owner or admin of your workspace to connect an AI key."],
    ])("tells a member to ask the person that the server names, with no button", async (managers, sentence) => {
      team({ settings: { ...noKey, managers } });
      const first = { ...owner, userId: "first@example.test", joinedAt: 0, displayName: "Fran" };
      chat({ workspaceMembers: [first, owner], onOpenAiSettings: vi.fn() });
      expect(await screen.findByText(sentence)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Connect an AI key" })).toBeNull();
    });

    it("lets a message go while the key status is unknown, and shows the limit after the server names it", async () => {
      const sent = team({ settings: null });
      chat({ onOpenAiSettings: vi.fn() });
      await type("hello");
      expect((await screen.findByRole("alert")).textContent).toContain("daily limit of AI replies");
      expect(sent).toHaveLength(1);
      await waitFor(() => expect(screen.getByTestId("composer-model-notice").textContent).toContain("daily limit of AI replies"));
      expect((screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement).value).toBe("hello");
    });

    describe("the next step of the setup", () => {
      const line = "Next step: Connect one app";
      const start = { aiReady: true, firstResult: true, appConnected: false, hasEmployee: true, employeeAnswered: true, invited: false, managers: [], guidance: { instructions: false, voice: false }, starterEmployees: {} };
      /** `answers` says for each message whether the AI answers it. The chat already has an older answer. */
      function openChat(answers: boolean[], manages = true, code = "busy") {
        const messages = [{ id: "m1", conversationId: "default", role: "user", content: "Earlier", createdAt: 1 }, { id: "m2", conversationId: "default", role: "assistant", content: "Earlier answer", createdAt: 2 }];
        const execution = { id: "run_1", conversationId: "default", mode: "chat", status: "completed", checkpoint: "terminal", createdAt: 1, updatedAt: 1 };
        const starts: string[] = [];
        vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const path = String(input);
          if (path.endsWith("/access")) return Response.json({ level: "chat" });
          if (path === "/api/org/model-keys/settings") return Response.json({ ok: true, settings: connected });
          if (path.includes("/runtime/state")) return Response.json({ conversationId: "default", messages, memories: [], executions: [execution] });
          if (path === "/api/employee-tools/approvals") return Response.json({ approvals: [] });
          if (path.endsWith("/start")) { starts.push(path); return Response.json({ start }); }
          if (!answers.shift()) return Response.json({ error: "The AI provider is busy.", code }, { status: 503 });
          const content = (JSON.parse(String(init?.body)) as { message: string }).message;
          const answer = { id: `a${messages.length}`, conversationId: "default", role: "assistant", content: `Answer to ${content}`, createdAt: 4 };
          messages.push({ id: `u${messages.length}`, conversationId: "default", role: "user", content, createdAt: 3 }, answer);
          return new Response(`data: ${JSON.stringify({ type: "done", execution, message: answer, answer: answer.content })}\n\n`, { headers: { "content-type": "text/event-stream" } });
        }));
        const setup = manages ? { workspaceId: teamWorkspace, actorId: "owner@example.test", onOpenHome: vi.fn() } : null;
        render(<TeamSetupProvider value={setup}><Page employee={linked} workspaceId={teamWorkspace} workspaceMembers={[owner]} section="chat" onChat={vi.fn()} onOpenAiSettings={vi.fn()} /></TeamSetupProvider>);
        return starts;
      }

      it("shows above the message box after an answer, and asks the server for it once", async () => {
        const starts = openChat([true, true]);
        expect(await screen.findByText("Earlier answer")).toBeTruthy();
        expect(screen.queryByText(line)).toBeNull();
        await type("One");
        const shown = await screen.findByText(line);
        expect(shown.compareDocumentPosition(screen.getByLabelText(/Runtime message/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        await type("Two");
        expect(await screen.findByText("Answer to Two")).toBeTruthy();
        expect(screen.getAllByText(line)).toHaveLength(1);
        expect(starts).toHaveLength(1);
      });

      it("waits while the AI refuses, and shows after the answer that follows", async () => {
        const starts = openChat([false, true]);
        await type("One");
        await screen.findByText(/The AI provider is busy/);
        await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
        expect(starts).toEqual([]);
        await type("Two");
        expect(await screen.findByText(line)).toBeTruthy();
      });

      it.each([["an owner or admin", true, 1], ["a member", false, 0]] as const)("leads %s to the AI settings after a refused key", async (_name, manages, buttons) => {
        openChat([false], manages, "bad_key");
        await type("One");
        await screen.findByRole("alert");
        expect(screen.queryAllByRole("button", { name: "Open AI settings" })).toHaveLength(buttons);
      });

      it("never shows to a member", async () => {
        const starts = openChat([true], false);
        await type("One");
        expect(await screen.findByText("Answer to One")).toBeTruthy();
        await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
        expect(starts).toEqual([]);
        expect(screen.queryByText(line)).toBeNull();
      });
    });

    it("sends a message from Home once, when the server has said that the AI answers", async () => {
      const sent = team({ settings: connected });
      queueRuntimeMessage(teamWorkspace, linked.id, "Write a reply");
      chat();
      expect(sent).toEqual([]);
      // The refused message is not lost: the text is in the box, with the reason.
      expect((await screen.findByRole("alert")).textContent).toContain("daily limit of AI replies");
      expect(sent).toHaveLength(1);
      expect((screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement).value).toBe("Write a reply");
    });

    it.each([["there is no AI key", noKey, 0], ["it waited too long", connected, 31_000]])("leaves a message from Home in the box when %s", async (_reason, settings, waited) => {
      const sent = team({ settings });
      const now = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(now - waited);
      queueRuntimeMessage(teamWorkspace, linked.id, "Write a reply");
      clock.mockRestore();
      runtimeDrafts.set(`${teamWorkspace}:${linked.id}:default`, "Not finished");
      chat();
      await waitFor(() => expect((screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement).value).toBe("Not finished\n\nWrite a reply"));
      expect(sent).toEqual([]);
    });

    it("keeps the typed text when a person looks at another tab", async () => {
      team({ settings: connected });
      const props = { employee: linked, workspaceId: teamWorkspace, workspaceMembers: [owner] };
      const view = render(<Page {...props} />);
      fireEvent.change(await screen.findByLabelText(/Runtime message/), { target: { value: "Half a thought" } });
      view.rerender(<Page {...props} section="work" />);
      expect(screen.queryByRole("region", { name: "Chat" })).toBeNull();
      view.rerender(<Page {...props} section="chat" />);
      expect((screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement).value).toBe("Half a thought");
    });

    it("stays closed to a member who may only view", async () => {
      const sent = team({ settings: connected }, "view");
      chat();
      expect(await screen.findByText(/You can view Ledger, but not chat/)).toBeTruthy();
      expect(screen.queryByLabelText(/Runtime message/)).toBeNull();
      expect(sent).toEqual([]);
    });
  });

  it("shows the status once, in the header, and nothing for a quiet employee", () => {
    const view = render(<Page employee={agent} status={{ kind: "working", count: 1 }} section="work" />);
    expect(screen.getAllByText("Working · 1")).toHaveLength(1);
    view.rerender(<Page employee={agent} status={{ kind: "quiet", lastActiveAt: null }} section="work" />);
    expect(document.querySelector("[data-employee-status]")).toBeNull();
  });

  it("offers Edit instructions in Setup only to a person who may manage an active employee", async () => {
    const onEdit = vi.fn();
    const { unmount } = render(<Page section="profile" employee={agent} onEdit={onEdit} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit instructions" }));
    expect(onEdit).toHaveBeenCalledWith(agent);
    unmount();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ level: "chat", grants: [] })));
    const team = render(<Page section="profile" employee={agent} workspaceId={teamWorkspace} onEdit={onEdit} />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole("button", { name: "Edit instructions" })).toBeNull();
    expect(screen.getByText("Review approved invoices.")).toBeTruthy();
    team.unmount();
    render(<Page section="profile" employee={{ ...agent, archivedAt: 5 }} onEdit={onEdit} />);
    expect(screen.queryByRole("button", { name: "Edit instructions" })).toBeNull();
  });

  it("opens the editor from the header menu", async () => {
    const onEdit = vi.fn();
    render(<Page employee={agent} onEdit={onEdit} />);
    await choose("Edit profile");
    expect(onEdit).toHaveBeenCalledWith(agent);
  });

  it("shows an archived employee read-only and restores it only for a manager", async () => {
    const archived = { ...agent, archivedAt: 5 };
    const restored = { ...agent };
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json({ agent: restored }));
    vi.stubGlobal("fetch", fetchMock);
    const onRestored = vi.fn();
    render(<Page employee={archived} onChat={vi.fn()} onEdit={vi.fn()} onRestored={onRestored} />);
    expect(screen.getByText(/Archived, read-only/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Chat with Ledger" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^More actions/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Restore employee" }));
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith(restored));
    expect(fetchMock).toHaveBeenCalledWith("/api/custom-agents/fin-1/restore", expect.objectContaining({ method: "POST" }));
  });

  it.each([["none", false], ["view", false], ["chat", false], ["error", false], ["manage", true]] as const)("offers Restore on an archived team employee only at manage access (%s)", async (level, shown) => {
    const fetchMock = vi.fn(async () => level === "error" ? Response.json({ error: "Unavailable" }, { status: 503 }) : Response.json({ level, grants: [] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Page employee={{ ...agent, archivedAt: 5 }} workspaceId={teamWorkspace} onRestored={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Restore employee" })).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    if (shown) await screen.findByRole("button", { name: "Restore employee" });
    expect(Boolean(screen.queryByRole("button", { name: "Restore employee" }))).toBe(shown);
    expect(screen.getByText(/Archived, read-only/)).toBeTruthy();
  });

  it.each(["view", "chat", "manage", "error"])("gates the header actions with the access endpoint's %s level", async (level) => {
    const fetchMock = vi.fn(async () => level === "error" ? Response.json({ error: "Unavailable" }, { status: 503 }) : Response.json({ level, grants: [] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Page section="work" employee={agent} workspaceId={teamWorkspace} onStartRoom={vi.fn()} onEdit={vi.fn()} onChanged={vi.fn()} onRemoved={vi.fn()} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    await openActions();
    const open = (name: string) => !action(name).hasAttribute("data-disabled");
    for (const name of ["Edit profile", "Edit avatar", "Archive employee", "Delete employee"]) expect(open(name)).toBe(level === "manage");
    expect(open("New chat")).toBe(level === "manage" || level === "chat");
  });

  it("shows the harness, repository and version in Advanced", () => {
    const detailed = { ...agent, version: 3, config: { ...agent.config, harness: "codex", defaultRepoUrl: "https://github.com/example/release" } };
    render(<Page section="profile" employee={detailed} />);
    openRow("Advanced");
    expect(screen.getByText("Coding harness").nextElementSibling?.textContent).toBe("codex");
    expect(screen.getByText("https://github.com/example/release")).toBeTruthy();
    expect(screen.getByText("v3")).toBeTruthy();
  });

  it("states the interactive and automation approval boundaries without granting anything", () => {
    const request = vi.fn(async () => Response.json({ toolScopes: [], grants: [] }));
    vi.stubGlobal("fetch", request);
    const onOpenToolPolicy = vi.fn();
    render(<Page section="profile" employee={agent} onOpenToolPolicy={onOpenToolPolicy} />);
    openRow("Advanced");
    const boundaries = within(screen.getByRole("complementary", { name: "Boundaries" }));
    expect(boundaries.getByText(/need your approval of the exact task before anything runs/)).toBeTruthy();
    expect(boundaries.getByText(/Automated runs also require human approval\./)).toBeTruthy();
    expect(boundaries.getByText(/grants no tool or app access/)).toBeTruthy();
    fireEvent.click(boundaries.getByRole("button", { name: "See what it may do" }));
    expect(onOpenToolPolicy).toHaveBeenCalledWith("fin-1");
    expect(request.mock.calls.every((call) => !(call as unknown as [unknown, RequestInit?])[1]?.method)).toBe(true);
  });

  it("offers no tool-policy link for a team employee", () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ level: "manage" })));
    render(<Page section="profile" employee={agent} workspaceId={teamWorkspace} onOpenToolPolicy={vi.fn()} />);
    openRow("Advanced");
    const boundaries = screen.getByRole("complementary", { name: "Boundaries" });
    expect(within(boundaries).getByText(/A team can change only the app actions of an employee/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /what it may do/ })).toBeNull();
  });

  it("shows only this employee's named chats and opens the selected conversation", () => {
    const onOpenThread = vi.fn();
    render(<Page employee={agent} onOpenThread={onOpenThread} threads={[
      { id: "a", name: "Review authentication", agentName: "web:user:a", updatedAt: 1, metadata: { customAgentId: "fin-1" } },
      { id: "b", name: "Build another project", agentName: "web:user:b", updatedAt: 2, metadata: { customAgentId: "ag-2" } },
      { id: "c", name: "Generic conversation", agentName: "web:user:c", updatedAt: 3 },
    ]} />);
    const thread = within(screen.getByRole("list", { name: "Ledger chats" })).getByRole("button", { name: /Review authentication/ });
    expect(screen.queryByText("Build another project")).toBeNull();
    expect(screen.queryByText("Generic conversation")).toBeNull();
    fireEvent.click(thread);
    expect(onOpenThread).toHaveBeenCalledWith("a");
  });

  it("distinguishes chats that did not load from an employee without chats", () => {
    const { rerender } = render(<Page employee={agent} onOpenThread={vi.fn()} threadsUnavailable />);
    expect(screen.getByText(/Your chats did not load/)).toBeTruthy();
    expect(screen.queryByText("No chats yet.")).toBeNull();
    rerender(<Page employee={agent} onOpenThread={vi.fn()} threads={[]} />);
    expect(screen.getByText("No chats yet.")).toBeTruthy();
  });

  it("keeps the avatar editor open across a version conflict so the same draft can be saved again", async () => {
    let version = 2;
    let patches = 0;
    let avatar: unknown;
    const current = (): CustomAgentWire => ({ ...agent, version, config: { ...agent.config, ...(avatar ? { avatar } : {}) } as CustomAgentWire["config"] });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/policy")) return Response.json({ toolScopes: [], grants: [] });
      if (url.endsWith("/fin-1") && (init?.method ?? "GET") === "PATCH") {
        patches += 1;
        if (patches === 1) { version += 1; return Response.json({ error: "version_conflict" }, { status: 409 }); }
        avatar = (JSON.parse(String(init?.body)) as { config: { avatar: unknown } }).config.avatar;
        version += 1;
        return Response.json({ agent: current() });
      }
      if (url.endsWith("/fin-1")) return Response.json({ agent: current() });
      throw new Error(`Unexpected request: ${url}`);
    }));
    const onChanged = vi.fn();
    render(<Page employee={agent} onChanged={onChanged} />);
    await choose("Edit avatar");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Sand" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save avatar" }));
    const alert = await within(await screen.findByRole("dialog")).findByRole("alert");
    expect(alert.textContent).toContain("This employee changed since you opened it");
    expect(alert.textContent).toContain("save again");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save avatar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(patches).toBe(2);
    expect(avatar).toMatchObject({ kind: "variant" });
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ id: "fin-1", version: 4 }));
  });

  it("shows the employee's active queue oldest-first and cancels board tasks", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ level: "manage", grants: [] })));
    const reviewer: CustomAgentWire = { id: "eng-2", slug: "reviewer", version: 1, config: { name: "Reviewer", instructions: "Review.", harness: "opencode" } };
    const base = { workspaceId: teamWorkspace, roomId: "", roomTitle: "", assigneeKind: "agent" as const, assigneeActorId: "agent:fin-1" };
    const handoff = { ...base, id: "handoff-1", roomId: "room-1", roomTitle: "Launch room", title: "Approval handoff", status: "unknown" as const, updatedAt: 300 };
    const newer = { ...base, id: `task_${"a".repeat(24)}`, title: "Second board task", status: "todo" as const, updatedAt: 200 };
    const older = { ...newer, id: `task_${"b".repeat(24)}`, title: "First board task", updatedAt: 100 };
    const review = { ...newer, id: `task_${"d".repeat(24)}`, title: "Review board task", status: "in-review" as const, updatedAt: 400 };
    const done = { ...newer, id: `task_${"c".repeat(24)}`, title: "Finished board task", status: "done" as const, updatedAt: 50 };
    const onCreateSharedTask = vi.fn(async () => null);
    const onUpdateSharedTask = vi.fn();
    const onOpenSharedTask = vi.fn();
    render(<Page section="work" employee={agent} employees={[agent, reviewer]} workspaceId={teamWorkspace} sharedTasks={[newer, handoff, older, review, done]}
      onCreateSharedTask={onCreateSharedTask} onUpdateSharedTask={onUpdateSharedTask} onOpenSharedTask={onOpenSharedTask} />);
    const queue = await screen.findByRole("region", { name: "Tasks assigned to Ledger" });
    expect(within(queue).getByText("4 open")).toBeTruthy();
    expect(within(queue).queryByText("Finished board task")).toBeNull();
    expect(within(queue).getByText("Review board task")).toBeTruthy();
    expect(queue.textContent!.indexOf("First board task")).toBeLessThan(queue.textContent!.indexOf("Second board task"));
    fireEvent.click(within(queue).getAllByRole("button", { name: "Cancel" })[0]!);
    expect(onUpdateSharedTask).toHaveBeenCalledWith(older.id, { status: "cancelled" });
    fireEvent.change(within(queue).getByLabelText("Reassign First board task"), { target: { value: "eng-2" } });
    expect(onUpdateSharedTask).toHaveBeenCalledWith(older.id, { ownerId: "agent:eng-2" });
    fireEvent.click(within(queue).getByRole("button", { name: "Approval handoff" }));
    expect(onOpenSharedTask).toHaveBeenCalledWith(handoff);
    fireEvent.change(within(queue).getByLabelText("Add a task for Ledger"), { target: { value: "Draft launch notes" } });
    fireEvent.click(within(queue).getByRole("button", { name: "Add task" }));
    await waitFor(() => expect(onCreateSharedTask).toHaveBeenCalledWith("Draft launch notes", { ownerId: "agent:fin-1", status: "todo" }));
    cleanup();
    render(<Page section="work" employee={agent} employees={[agent, reviewer]} workspaceId={teamWorkspace} sharedTasks={[done]} />);
    const empty = await screen.findByRole("region", { name: "Tasks assigned to Ledger" });
    expect(within(empty).getByText("No open tasks.")).toBeTruthy();
    expect(within(empty).queryByText("0 open")).toBeNull();
  });

  it("gives an archived employee's queue no controls, even to a manager, but still lists its work", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ level: "manage", grants: [] })));
    const archived = { ...agent, archivedAt: 5 };
    const reviewer: CustomAgentWire = { id: "eng-2", slug: "reviewer", version: 1, config: { name: "Reviewer", instructions: "Review.", harness: "opencode" } };
    const task = { id: `task_${"e".repeat(24)}`, workspaceId: teamWorkspace, roomId: "", roomTitle: "", title: "Archived queue task", assigneeKind: "agent" as const, assigneeActorId: "agent:fin-1", status: "todo" as const, updatedAt: 100 };
    render(<Page section="work" employee={archived} employees={[reviewer]} workspaceId={teamWorkspace} sharedTasks={[task]} onCreateSharedTask={vi.fn()} onUpdateSharedTask={vi.fn()} onRestored={vi.fn()} />);
    await screen.findByRole("button", { name: "Restore employee" });
    await waitFor(() => expect((screen.getByRole("button", { name: "Restore employee" }) as HTMLButtonElement).disabled).toBe(false));
    const queue = screen.getByRole("region", { name: "Tasks assigned to Ledger" });
    expect(within(queue).getByText("Archived queue task")).toBeTruthy();
    expect(within(queue).queryByLabelText("Add a task for Ledger")).toBeNull();
    expect(within(queue).queryByLabelText("Reassign Archived queue task")).toBeNull();
    expect(within(queue).queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it.each([["none", false], ["view", false], ["chat", true], ["manage", true]] as const)("shows queue create, reassign and cancel at %s access only when allowed", async (level, allowed) => {
    const fetchMock = vi.fn(async () => Response.json({ level, grants: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const reviewer: CustomAgentWire = { id: "eng-2", slug: "reviewer", version: 1, config: { name: "Reviewer", instructions: "Review.", harness: "opencode" } };
    const task = { id: `task_${"f".repeat(24)}`, workspaceId: teamWorkspace, roomId: "", roomTitle: "", title: "Gated task", assigneeKind: "agent" as const, assigneeActorId: "agent:fin-1", status: "todo" as const, updatedAt: 100 };
    render(<Page section="work" employee={agent} employees={[agent, reviewer]} workspaceId={teamWorkspace} sharedTasks={[task]} onCreateSharedTask={vi.fn()} onUpdateSharedTask={vi.fn()} />);
    const queue = screen.getByRole("region", { name: "Tasks assigned to Ledger" });
    expect(within(queue).queryByLabelText("Add a task for Ledger")).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(within(queue).getByText("Gated task")).toBeTruthy();
    expect(Boolean(within(queue).queryByLabelText("Add a task for Ledger"))).toBe(allowed);
    expect(Boolean(within(queue).queryByLabelText("Reassign Gated task"))).toBe(allowed);
    expect(Boolean(within(queue).queryByRole("button", { name: "Cancel" }))).toBe(allowed);
  });

  it("ignores an access answer that arrives after the page moved to another employee", async () => {
    const other: CustomAgentWire = { id: "eng-2", slug: "reviewer", version: 1, config: { name: "Reviewer", instructions: "Review.", harness: "opencode" } };
    let answerFirst: (response: Response) => void = () => undefined;
    const fetchMock = vi.fn((url: RequestInfo | URL) => String(url).includes(`/employees/${agent.id}/access`)
      ? new Promise<Response>((resolve) => { answerFirst = resolve; })
      : Promise.resolve(Response.json({ level: "view", grants: [] })));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<Page section="profile" employee={agent} workspaceId={teamWorkspace} onEdit={vi.fn()} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    view.rerender(<Page section="profile" employee={other} workspaceId={teamWorkspace} onEdit={vi.fn()} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole("button", { name: "Edit instructions" })).toBeNull();
    await act(async () => { answerFirst(Response.json({ level: "manage", grants: [] })); await Promise.resolve(); });
    expect(screen.getByRole("heading", { name: "Reviewer" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit instructions" })).toBeNull();
  });

  it("lists finished work apart from the queue, and shows no empty list", () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ level: "manage", grants: [] })));
    const task = { id: "task_1", title: "Close the books", status: "done", updatedAt: Date.now(), assigneeKind: "agent", ownerId: "agent:fin-1" } as never;
    const open = { id: "task_2", title: "Open the books", status: "todo", updatedAt: Date.now(), assigneeKind: "agent", ownerId: "agent:fin-1" } as never;
    const view = render(<Page employee={agent} section="work" workspaceId={teamWorkspace} sharedTasks={[task, open]} />);
    const recent = within(screen.getByRole("list", { name: "Recent work" }));
    expect(recent.getByText("Close the books")).toBeTruthy();
    expect(recent.queryByText("Open the books")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Runs" })).toBeNull();
    view.rerender(<Page employee={agent} section="work" workspaceId={teamWorkspace} sharedTasks={[]} />);
    expect(screen.queryByRole("heading", { name: "Recent work" })).toBeNull();
  });

  it("lists only active tool grants and offers Tool policy when the callback exists", async () => {
    const fetchMock = stubPolicy();
    const onOpenToolPolicy = vi.fn();
    render(<Page section="tools" employee={agent} onOpenToolPolicy={onOpenToolPolicy} />);
    await screen.findByText("gmail · inbox");
    expect(screen.queryByText("gmail · old")).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("/api/employee-tools/fin-1/policy", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Change what it may do" }));
    expect(onOpenToolPolicy).toHaveBeenCalledWith("fin-1");
  });

  it("hides Tool policy and explains where grants live when the callback is absent or in a team workspace", async () => {
    const fetchMock = stubPolicy();
    const { unmount } = render(<Page section="tools" employee={agent} />);
    await screen.findByText("gmail · inbox");
    expect(screen.queryByRole("button", { name: "Change what it may do" })).toBeNull();
    expect(screen.getByText("You cannot change what it may do from here.")).toBeTruthy();
    unmount();
    fetchMock.mockClear();
    render(<Page section="tools" employee={agent} workspaceId="ws-1" onOpenToolPolicy={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Change what it may do" })).toBeNull();
    expect(screen.queryByText(/personal workspace/)).toBeNull();
    await waitFor(() => expect((fetchMock.mock.calls as unknown as [RequestInfo][]).map(([url]) => String(url)).filter((url) => url.startsWith("/api/employee-tools"))).toEqual([]));
    expect(screen.queryByRole("link", { name: "Assign MCP tools" })).toBeNull();
  });

  it.each([["view", false], ["manage", true]] as const)("shows a team member with %s access the app action level, with controls: %s", async (level, controls) => {
    vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL) => Response.json(String(url).endsWith("/policy") ? { levels: [{ capabilityId: "mcp:shiba:integrations.execute", level: "auto" }] } : { level, grants: [] })));
    render(<Page section="tools" employee={agent} workspaceId={teamWorkspace} />);
    expect(await screen.findByText(/Eligible actions can run without separate approval/)).toBeTruthy();
    expect(screen.queryAllByRole("radio")).toHaveLength(controls ? 3 : 0);
  });

  it("labels tools that are Off, unreviewed or on an unhealthy server", async () => {
    const cap = (letter: string) => `mcp:shiba:ext_${letter.repeat(12)}_${letter.repeat(16)}`;
    const [unreviewed, unhealthy, off] = [cap("a"), cap("b"), cap("c")];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      toolScopes: ["mcp:shiba:gmail", unreviewed, unhealthy, off],
      grants: [{ capabilityId: "mcp:shiba:gmail", resourceId: "inbox", lifecycle: "active" }, { capabilityId: unreviewed, resourceId: "r1", lifecycle: "active" },
        { capabilityId: unhealthy, resourceId: "r2", lifecycle: "active" }, { capabilityId: off, resourceId: "r3", lifecycle: "active" }],
      levels: [{ capabilityId: "mcp:shiba:gmail", level: "off" }],
      externalCapabilities: [], externalGaps: { [unreviewed]: "tool_unreviewed", [unhealthy]: "server_unhealthy", [off]: "tool_off" },
    })));
    render(<Page section="tools" employee={agent} onOpenToolPolicy={vi.fn()} />);
    expect((await screen.findByRole("list", { name: "Active tools" })).textContent).toBe("gmail · inbox · Off");
    const list = await screen.findByRole("list", { name: "MCP tool assignments" });
    for (const label of ["Tool unreviewed", "Server unhealthy", "Off"]) expect(within(list).getAllByText(label).length).toBeGreaterThan(0);
  });

  it("never pairs an opened employee with another workspace after a switch while Tools is open", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json({ ok: true, workspaceId: "ws-1", employeeId: agent.id, employeeVersion: 1, actorId: "me", truncated: false, grants: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<Page section="tools" employee={agent} workspaceId="ws-1" />);
    await screen.findByText("No shared app account is granted to you for this employee.");
    fetchMock.mockClear();
    view.rerender(<Page section="tools" employee={agent} workspaceId="ws-2" />);
    expect(screen.getByRole("status").textContent).toContain("workspace changed");
    await act(async () => { await Promise.resolve(); });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lists granted MCP tools with state and resource, and links Assign to the employee's Tool policy", async () => {
    const ready = `mcp:shiba:ext_${"a".repeat(12)}_${"b".repeat(16)}`;
    const gone = `mcp:shiba:ext_${"c".repeat(12)}_${"d".repeat(16)}`;
    const stale = `mcp:shiba:ext_${"e".repeat(12)}_${"f".repeat(16)}`;
    const unscoped = `mcp:shiba:ext_${"1".repeat(12)}_${"2".repeat(16)}`;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      toolScopes: ["mcp:shiba:gmail", ready, gone, stale],
      grants: [{ capabilityId: "mcp:shiba:gmail", resourceId: "inbox", lifecycle: "active" }, { capabilityId: ready, resourceId: "repo-a", lifecycle: "active" }, { capabilityId: ready, resourceId: "old", lifecycle: "revoked" }, { capabilityId: gone, resourceId: "repo-z", lifecycle: "active" },
        { capabilityId: stale, resourceId: "stale-1", lifecycle: "active" }, { capabilityId: unscoped, resourceId: "unscoped-1", lifecycle: "active" }],
      externalCapabilities: [{ capabilityId: ready, label: "Docs · search", effect: "approval_required", resourceArguments: ["repo"] }, { capabilityId: stale, label: "Docs · stale", effect: "read", resourceArguments: ["repo"] },
        { capabilityId: unscoped, label: "Docs · unscoped", effect: "read", resourceArguments: ["repo"] }],
      externalResourceArguments: { [ready]: "repo", [unscoped]: "repo" },
    })));
    const onOpenToolPolicy = vi.fn();
    render(<Page section="tools" employee={agent} onOpenToolPolicy={onOpenToolPolicy} />);
    const list = await screen.findByRole("list", { name: "MCP tool assignments" });
    expect(list.textContent).toContain("Docs · search");
    expect(list.textContent).toContain("Ready");
    expect(list.textContent).toContain("repo-a");
    expect(list.textContent).not.toContain("old");
    expect(list.textContent).toContain("Unavailable");
    const row = (label: string) => within(screen.getAllByRole("listitem").find((item) => item.textContent?.includes(label)) as HTMLElement);
    expect(row("Docs · stale").getByText("Needs review")).toBeTruthy();
    expect(row("Docs · unscoped").getByText("Not in profile")).toBeTruthy();
    expect(row("Docs · search").getByText("Ready")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Active tools" }).textContent).toBe("gmail · inbox");
    expect(screen.getByText(/A connected server is not a permission/)).toBeTruthy();
    const assign = screen.getByRole("link", { name: "Assign MCP tools" });
    expect(assign.getAttribute("href")).toBe("/custom-agents/?tab=employee-tools&employee=fin-1");
    fireEvent.click(assign, { ctrlKey: true });
    fireEvent.click(assign, { metaKey: true });
    fireEvent.click(assign, { button: 1 });
    expect(onOpenToolPolicy).not.toHaveBeenCalled();
    fireEvent.click(assign);
    expect(onOpenToolPolicy).toHaveBeenCalledTimes(1);
    expect(onOpenToolPolicy).toHaveBeenCalledWith("fin-1");
  });

  it("counts distinct tools when one tool is stored once per actor, role and workspace", async () => {
    const subjects = ["actor", "role", "workspace"];
    const grants = ["mcp:shiba:gmail", "mcp:shiba:read_file", "mcp:shiba:run_status"].flatMap((capabilityId) => subjects.map((subjectType) => ({ subjectType, subjectId: subjectType, capabilityId, resourceId: "r1", lifecycle: "active" })));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ toolScopes: ["mcp:shiba:gmail", "mcp:shiba:read_file", "mcp:shiba:run_status"], grants })));
    const view = render(<Page section="access" employee={agent} />);
    await screen.findByText(/3 granted, ungranted tools require approval/);
    view.rerender(<Page section="tools" employee={agent} />);
    expect(within(await screen.findByRole("list", { name: "Active tools" })).getAllByRole("listitem")).toHaveLength(3);
  });

  it("counts MCP and app grants in the access summary and does not call a page with only those grants empty", async () => {
    const ready = `mcp:shiba:ext_${"a".repeat(12)}_${"b".repeat(16)}`;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      toolScopes: [ready],
      grants: [{ capabilityId: ready, resourceId: "repo-a", lifecycle: "active" }],
      externalCapabilities: [{ capabilityId: ready, label: "Docs · search", effect: "approval_required", resourceArguments: ["repo"] }],
      externalResourceArguments: { [ready]: "repo" },
    })));
    const view = render(<Page section="access" employee={agent} />);
    await screen.findByText(/1 granted, ungranted tools require approval/);
    view.rerender(<Page section="tools" employee={agent} />);
    await screen.findByRole("list", { name: "MCP tool assignments" });
    expect(screen.queryByText("No active tool grants are configured.")).toBeNull();
  });

  it("says no MCP tool is granted or assignable, and keeps the link usable without a callback", async () => {
    stubPolicy();
    render(<Page section="tools" employee={agent} />);
    await screen.findByText("No MCP tools are granted to this employee.");
    expect(screen.getByText(/No tool can be assigned yet/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Assign MCP tools" }).getAttribute("href")).toContain("employee=fin-1");
  });

  it("states an unavailable policy without implying access", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 500 })));
    render(<Page section="tools" employee={agent} />);
    await screen.findByText("What it may do is unavailable; no tool access is implied.");
  });

  it("offers the Outputs link-out only when wired", () => {
    const onOpenOutputs = vi.fn();
    const { rerender } = render(<Page section="work" employee={agent} onOpenOutputs={onOpenOutputs} />);
    fireEvent.click(screen.getByRole("button", { name: "Open outputs" }));
    expect(onOpenOutputs).toHaveBeenCalledWith("fin-1");
    rerender(<Page section="work" employee={agent} />);
    expect(screen.queryByRole("button", { name: "Open outputs" })).toBeNull();
  });
});

// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EmployeePage, type EmployeePageProps } from "./EmployeePage";
import type { CustomAgentWire } from "../CustomAgentsView";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const teamWorkspace = `ws_${"c".repeat(24)}`;

const boss: CustomAgentWire = { id: "boss-1", slug: "boss", version: 1, config: { name: "Boss", instructions: "Lead.", harness: "opencode" } };
const agent: CustomAgentWire = { id: "fin-1", slug: "finance-clerk", version: 2, config: { name: "Ledger", title: "AP Clerk", instructions: "Review approved invoices.", harness: "opencode", roleTemplateId: "finance", department: "finance", codingModel: "gpt-review", expectedDeliverables: ["report.pdf"], reportsTo: { kind: "agent", agentId: "boss-1" } } };

function stubPolicy() {
  const fetchMock = vi.fn(async () => Response.json({ toolScopes: ["mcp:shiba:gmail"], grants: [{ capabilityId: "mcp:shiba:gmail", resourceId: "inbox", lifecycle: "active" }, { capabilityId: "mcp:shiba:gmail", resourceId: "old", lifecycle: "revoked" }] }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function Page(props: Partial<EmployeePageProps> & Pick<EmployeePageProps, "employee">) {
  return <EmployeePage onBack={vi.fn()} onSelectSection={vi.fn()} {...props} />;
}

describe("EmployeePage", () => {
  it("shows the header and one link per section, marking the current one", () => {
    const onSelectSection = vi.fn();
    const linked = { ...agent, id: `cag-${"1".repeat(24)}` };
    render(<Page employee={linked} employees={[boss, linked]} onSelectSection={onSelectSection} section="work" />);
    expect(screen.getByRole("heading", { name: "Ledger" })).toBeTruthy();
    // Department matches the role label here, so it is not repeated.
    expect(screen.queryByText("finance department")).toBeNull();
    const nav = screen.getByRole("navigation", { name: "Ledger sections" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["Profile", "Work", "Goals", "Tools", "Slack", "Access"]);
    const base = `/custom-agents/?employee=${linked.id}`;
    expect(links.map((link) => link.getAttribute("href"))).toEqual([base, `${base}&section=work`, `${base}&section=goals`, `${base}&section=tools`, `${base}&section=slack`, `${base}&section=access`]);
    expect(within(nav).getByRole("link", { name: "Work" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "Profile" }).getAttribute("aria-current")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    fireEvent.click(within(nav).getByRole("link", { name: "Goals" }));
    expect(onSelectSection).toHaveBeenCalledWith("goals");
    onSelectSection.mockClear();
    fireEvent.click(within(nav).getByRole("link", { name: "Tools" }), { ctrlKey: true });
    expect(onSelectSection).not.toHaveBeenCalled();
  });

  it("shows identity, instructions, deliverables, model and manager on Profile", () => {
    render(<Page employee={agent} employees={[boss, agent]} />);
    expect(screen.getByText("Review approved invoices.")).toBeTruthy();
    expect(screen.getByText("report.pdf")).toBeTruthy();
    expect(screen.getByText("gpt-review")).toBeTruthy();
    expect(screen.getByText("Boss")).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Boundaries" })).toBeTruthy();
  });

  it("shows a human manager's directory name beside their verified account id", () => {
    const managerId = "private-account@example.test";
    render(<Page
      employee={{ ...agent, config: { ...agent.config, reportsTo: { kind: "user", userId: managerId } } }}
      workspaceId={teamWorkspace}
      workspaceName="Finance team"
      workspaceMembers={[{ workspaceId: teamWorkspace, userId: managerId, role: "member", version: 1, joinedAt: 1, displayName: "Sam Chen" }]}
    />);
    expect(within(screen.getByRole("region", { name: "Reporting" })).getByText(`Sam Chen (${managerId})`)).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Ownership" })).getByText("Finance team")).toBeTruthy();
  });

  it.each([["archived", [{ ...boss, archivedAt: 5 }]], ["not in the visible roster", []]] as const)(
    "keeps the saved manager row when the manager is %s, without exposing a name",
    (_reason, employees) => {
      render(<Page employee={agent} employees={employees} />);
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
    render(<Page employee={lead} employees={[lead, report, archived, indirect]} workspaceId={teamWorkspace} />);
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
    const view = render(<Page {...props} section="profile" />);
    const ownership = within(screen.getByRole("region", { name: "Ownership" }));
    await ownership.findByText("Release leads");
    expect(ownership.queryByText("View readers")).toBeNull();
    view.rerender(<Page {...props} section="access" />);
    fireEvent.change(await screen.findByRole("combobox", { name: "Everyone access" }), { target: { value: "view" } });
    await screen.findByText("Access updated and recorded in the audit log.");
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/access") && init?.method !== "PUT")).toHaveLength(3));
    view.rerender(<Page {...props} section="profile" />);
    expect(screen.queryByText("Release leads")).toBeNull();
    expect(screen.getByText("Workspace admins and granted managers")).toBeTruthy();
  });

  it("opens the conversation through the header action, in personal and team scope", async () => {
    const onChat = vi.fn(async () => undefined);
    const { unmount } = render(<Page employee={agent} onChat={onChat} />);
    fireEvent.click(screen.getByRole("button", { name: "Chat with Ledger" }));
    expect(onChat).toHaveBeenCalledWith(agent);
    await waitFor(() => expect((screen.getByRole("button", { name: "Chat with Ledger" }) as HTMLButtonElement).disabled).toBe(false));
    unmount();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ level: "chat" })));
    render(<Page employee={agent} workspaceId="ws-1" onChat={onChat} />);
    await waitFor(() => expect((screen.getByRole("button", { name: "Chat with Ledger" }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByText("Conversations are not available from here.")).toBeNull();
  });

  it("keeps Chat and Edit off for a team member without that level, and reports a failed chat start", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ level: "view" })));
    const { unmount } = render(<Page employee={agent} workspaceId="ws-1" onChat={vi.fn()} onEdit={vi.fn()} />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect((screen.getByRole("button", { name: "Chat with Ledger" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Edit profile" }) as HTMLButtonElement).disabled).toBe(true);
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
    const linked = { ...agent, id: `cag-${"1".repeat(24)}` };
    const chat = (props: Partial<EmployeePageProps> = {}) => render(<Page employee={linked} workspaceId={teamWorkspace} workspaceMembers={[owner]} section="chat" onChat={vi.fn()} {...props} />);
    const type = async (text: string) => {
      fireEvent.change(await screen.findByLabelText(/Runtime message/), { target: { value: text } });
      fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
    };

    it("is private, belongs to a team only, and hides controls that a team cannot use", async () => {
      team({ settings: connected });
      const view = chat();
      expect(await screen.findByText("Only you can see this chat. Your company's AI key pays for the replies.")).toBeTruthy();
      expect(screen.getByRole("link", { name: "Chat" }).getAttribute("aria-current")).toBe("page");
      expect(await screen.findByRole("button", { name: "Clear chat" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Turn into task" })).toBeNull();
      view.unmount();
      stubPolicy();
      render(<Page employee={linked} section="chat" />);
      expect(screen.queryByRole("link", { name: "Chat" })).toBeNull();
      expect(screen.getByRole("link", { name: "Profile" }).getAttribute("aria-current")).toBe("page");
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

    it.each([[[owner], "Ask Sam Chen to connect an AI key."], [[], "Ask a workspace owner to connect an AI key."]])("tells a member who to ask, with no button", async (workspaceMembers, sentence) => {
      team({ settings: noKey });
      chat({ workspaceMembers, onOpenAiSettings: vi.fn() });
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

    it("stays closed to a member who may only view", async () => {
      const sent = team({ settings: connected }, "view");
      chat();
      expect(await screen.findByText(/You can view Ledger, but not chat/)).toBeTruthy();
      expect(screen.queryByLabelText(/Runtime message/)).toBeNull();
      expect(sent).toEqual([]);
    });
  });

  it("shows the status chip in the header and a plain explanation on Work", () => {
    const status = { kind: "working" as const, count: 1 };
    const view = render(<Page employee={agent} status={status} section="work" workspaceId={undefined} />);
    expect(within(screen.getByRole("heading", { name: "Ledger" }).parentElement!).getAllByText("Working · 1")).toHaveLength(1);
    const work = screen.getByRole("region", { name: "Work" });
    expect(within(work).getByText("Working · 1")).toBeTruthy();
    expect(work.textContent).toContain("It says what is in progress, not whether the employee is available.");
    view.unmount();
    render(<Page employee={agent} />);
    expect(document.querySelector("[data-employee-status]")).toBeNull();
  });

  it("offers Edit instructions on Profile only to a person who may manage an active employee", async () => {
    const onEdit = vi.fn();
    const { unmount } = render(<Page employee={agent} onEdit={onEdit} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit instructions" }));
    expect(onEdit).toHaveBeenCalledWith(agent);
    unmount();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ level: "chat", grants: [] })));
    const team = render(<Page employee={agent} workspaceId={teamWorkspace} onEdit={onEdit} />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole("button", { name: "Edit instructions" })).toBeNull();
    expect(screen.getByText("Review approved invoices.")).toBeTruthy();
    team.unmount();
    render(<Page employee={{ ...agent, archivedAt: 5 }} onEdit={onEdit} />);
    expect(screen.queryByRole("button", { name: "Edit instructions" })).toBeNull();
  });

  it("opens the editor only for a person who may manage the employee", async () => {
    const onEdit = vi.fn();
    render(<Page employee={agent} onEdit={onEdit} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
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
    expect(screen.queryByRole("button", { name: "Edit profile" })).toBeNull();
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

  it.each(["view", "chat", "manage", "error"])("gates Edit, Edit avatar and Chat with the access endpoint's %s level", async (level) => {
    vi.stubGlobal("fetch", vi.fn(async () => level === "error" ? Response.json({ error: "Unavailable" }, { status: 503 }) : Response.json({ level, grants: [] })));
    render(<Page employee={agent} workspaceId={teamWorkspace} onChat={vi.fn()} onEdit={vi.fn()} onChanged={vi.fn()} />);
    const edit = screen.getByRole("button", { name: "Edit profile" }) as HTMLButtonElement;
    await waitFor(() => expect(edit.disabled).toBe(level !== "manage"));
    expect((screen.getByRole("button", { name: "Edit avatar" }) as HTMLButtonElement).disabled).toBe(level !== "manage");
    expect((screen.getByRole("button", { name: "Chat with Ledger" }) as HTMLButtonElement).disabled).toBe(level !== "manage" && level !== "chat");
  });

  it("shows the harness, repository and version on Profile", () => {
    const detailed = { ...agent, version: 3, config: { ...agent.config, harness: "codex", defaultRepoUrl: "https://github.com/example/release" } };
    render(<Page employee={detailed} />);
    expect(screen.getByText("Coding harness").nextElementSibling?.textContent).toBe("codex");
    expect(screen.getByText("https://github.com/example/release")).toBeTruthy();
    expect(screen.getByText("v3")).toBeTruthy();
  });

  it("states the interactive and automation approval boundaries on a personal profile without granting anything", () => {
    const request = vi.fn(async () => Response.json({ toolScopes: [], grants: [] }));
    vi.stubGlobal("fetch", request);
    const onOpenToolPolicy = vi.fn();
    render(<Page employee={agent} onOpenToolPolicy={onOpenToolPolicy} />);
    expect(screen.getByRole("heading", { name: "How this employee works" })).toBeTruthy();
    expect(screen.getByText("Task brief and context explicitly supplied for the approved request.")).toBeTruthy();
    expect(screen.getAllByText(/need your approval of the exact task before anything runs/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/Automated runs also require human approval\./).length).toBeGreaterThanOrEqual(1);
    const boundaries = screen.getByRole("complementary", { name: "Boundaries" });
    expect(within(boundaries).getByText(/grants no tool or app access/)).toBeTruthy();
    fireEvent.click(within(boundaries).getByRole("button", { name: "Review employee tool policy" }));
    expect(onOpenToolPolicy).toHaveBeenCalledWith("fin-1");
    expect(request.mock.calls.every((call) => !(call as unknown as [unknown, RequestInit?])[1]?.method)).toBe(true);
  });

  it("offers no tool-policy link on a team profile", () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ level: "manage" })));
    render(<Page employee={agent} workspaceId={teamWorkspace} onOpenToolPolicy={vi.fn()} />);
    const boundaries = screen.getByRole("complementary", { name: "Boundaries" });
    expect(within(boundaries).getByText(/available for personal employee profiles only/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /employee tool policy/ })).toBeNull();
  });

  it("shows only this employee's named threads and opens the selected conversation", () => {
    const onOpenThread = vi.fn();
    render(<Page section="work" employee={agent} onOpenThread={onOpenThread} threads={[
      { id: "a", name: "Review authentication", agentName: "web:user:a", updatedAt: 1, metadata: { customAgentId: "fin-1" } },
      { id: "b", name: "Build another project", agentName: "web:user:b", updatedAt: 2, metadata: { customAgentId: "ag-2" } },
      { id: "c", name: "Generic conversation", agentName: "web:user:c", updatedAt: 3 },
    ]} />);
    const thread = within(screen.getByRole("list", { name: "Ledger threads" })).getByRole("button", { name: /Review authentication/ });
    expect(screen.queryByText("Build another project")).toBeNull();
    expect(screen.queryByText("Generic conversation")).toBeNull();
    fireEvent.click(thread);
    expect(onOpenThread).toHaveBeenCalledWith("a");
  });

  it("distinguishes unavailable thread history from an empty employee", () => {
    const { rerender } = render(<Page section="work" employee={agent} onOpenThread={vi.fn()} threadsUnavailable />);
    expect(screen.getByText(/Thread history is unavailable/)).toBeTruthy();
    expect(screen.queryByText("No threads yet.")).toBeNull();
    rerender(<Page section="work" employee={agent} onOpenThread={vi.fn()} threads={[]} />);
    expect(screen.getByText("No threads yet.")).toBeTruthy();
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
    fireEvent.click(screen.getByRole("button", { name: "Edit avatar" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Shell 3" }));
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
    const queue = await screen.findByRole("region", { name: "Ledger task queue" });
    expect(within(queue).getByText("4 active")).toBeTruthy();
    expect(within(queue).queryByText("Finished board task")).toBeNull();
    expect(within(queue).getByText("Review board task")).toBeTruthy();
    expect(queue.textContent!.indexOf("First board task")).toBeLessThan(queue.textContent!.indexOf("Second board task"));
    fireEvent.click(within(queue).getAllByRole("button", { name: "Cancel" })[0]!);
    expect(onUpdateSharedTask).toHaveBeenCalledWith(older.id, { status: "cancelled" });
    fireEvent.change(within(queue).getByLabelText("Reassign First board task"), { target: { value: "eng-2" } });
    expect(onUpdateSharedTask).toHaveBeenCalledWith(older.id, { ownerId: "agent:eng-2" });
    fireEvent.click(within(queue).getByRole("button", { name: "Approval handoff" }));
    expect(onOpenSharedTask).toHaveBeenCalledWith(handoff);
    fireEvent.change(within(queue).getByLabelText("Queue work for Ledger"), { target: { value: "Draft launch notes" } });
    fireEvent.click(within(queue).getByRole("button", { name: "Queue" }));
    await waitFor(() => expect(onCreateSharedTask).toHaveBeenCalledWith("Draft launch notes", { ownerId: "agent:fin-1", status: "todo" }));
  });

  it("gives an archived employee's queue no controls, even to a manager, but still lists its work", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ level: "manage", grants: [] })));
    const archived = { ...agent, archivedAt: 5 };
    const reviewer: CustomAgentWire = { id: "eng-2", slug: "reviewer", version: 1, config: { name: "Reviewer", instructions: "Review.", harness: "opencode" } };
    const task = { id: `task_${"e".repeat(24)}`, workspaceId: teamWorkspace, roomId: "", roomTitle: "", title: "Archived queue task", assigneeKind: "agent" as const, assigneeActorId: "agent:fin-1", status: "todo" as const, updatedAt: 100 };
    render(<Page section="work" employee={archived} employees={[reviewer]} workspaceId={teamWorkspace} sharedTasks={[task]} onCreateSharedTask={vi.fn()} onUpdateSharedTask={vi.fn()} onRestored={vi.fn()} />);
    await screen.findByRole("button", { name: "Restore employee" });
    await waitFor(() => expect((screen.getByRole("button", { name: "Restore employee" }) as HTMLButtonElement).disabled).toBe(false));
    const queue = screen.getByRole("region", { name: "Ledger task queue" });
    expect(within(queue).getByText("Archived queue task")).toBeTruthy();
    expect(within(queue).queryByLabelText("Queue work for Ledger")).toBeNull();
    expect(within(queue).queryByLabelText("Reassign Archived queue task")).toBeNull();
    expect(within(queue).queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it.each([["none", false], ["view", false], ["chat", true], ["manage", true]] as const)("shows queue create, reassign and cancel at %s access only when allowed", async (level, allowed) => {
    const fetchMock = vi.fn(async () => Response.json({ level, grants: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const reviewer: CustomAgentWire = { id: "eng-2", slug: "reviewer", version: 1, config: { name: "Reviewer", instructions: "Review.", harness: "opencode" } };
    const task = { id: `task_${"f".repeat(24)}`, workspaceId: teamWorkspace, roomId: "", roomTitle: "", title: "Gated task", assigneeKind: "agent" as const, assigneeActorId: "agent:fin-1", status: "todo" as const, updatedAt: 100 };
    render(<Page section="work" employee={agent} employees={[agent, reviewer]} workspaceId={teamWorkspace} sharedTasks={[task]} onCreateSharedTask={vi.fn()} onUpdateSharedTask={vi.fn()} />);
    const queue = screen.getByRole("region", { name: "Ledger task queue" });
    expect(within(queue).queryByLabelText("Queue work for Ledger")).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(within(queue).getByText("Gated task")).toBeTruthy();
    expect(Boolean(within(queue).queryByLabelText("Queue work for Ledger"))).toBe(allowed);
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
    const view = render(<Page employee={agent} workspaceId={teamWorkspace} onEdit={vi.fn()} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    view.rerender(<Page employee={other} workspaceId={teamWorkspace} onEdit={vi.fn()} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => { await Promise.resolve(); });
    expect((screen.getByRole("button", { name: "Edit profile" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { answerFirst(Response.json({ level: "manage", grants: [] })); await Promise.resolve(); });
    expect(screen.getByRole("heading", { name: "Reviewer" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Edit profile" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("lists recent assigned work and runs on Work", () => {
    const task = { id: "task_1", title: "Close the books", status: "todo", updatedAt: Date.now(), ownerId: "agent:fin-1" } as never;
    render(<Page employee={agent} section="work" sharedTasks={[task]} />);
    expect(within(screen.getByRole("list", { name: "Recent work" })).getByText("Close the books")).toBeTruthy();
    expect(screen.getByText("No runs are visible for this employee in the current scope.")).toBeTruthy();
  });

  it("lists only active tool grants and offers Tool policy when the callback exists", async () => {
    const fetchMock = stubPolicy();
    const onOpenToolPolicy = vi.fn();
    render(<Page section="tools" employee={agent} onOpenToolPolicy={onOpenToolPolicy} />);
    await screen.findByText("gmail · inbox");
    expect(screen.queryByText("gmail · old")).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("/api/employee-tools/fin-1/policy", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Manage in Tool policy" }));
    expect(onOpenToolPolicy).toHaveBeenCalledWith("fin-1");
  });

  it("hides Tool policy and explains where grants live when the callback is absent or in a team workspace", async () => {
    const fetchMock = stubPolicy();
    const { unmount } = render(<Page section="tools" employee={agent} />);
    await screen.findByText("gmail · inbox");
    expect(screen.queryByRole("button", { name: "Manage in Tool policy" })).toBeNull();
    expect(screen.getByText("Tool grants are managed in a personal workspace.")).toBeTruthy();
    unmount();
    fetchMock.mockClear();
    render(<Page section="tools" employee={agent} workspaceId="ws-1" onOpenToolPolicy={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Manage in Tool policy" })).toBeNull();
    expect(screen.getByText("Tool grants are managed in a personal workspace.")).toBeTruthy();
    await waitFor(() => expect((fetchMock.mock.calls as unknown as [RequestInfo][]).map(([url]) => String(url)).filter((url) => url.startsWith("/api/employee-tools"))).toEqual([]));
    expect(screen.queryByRole("link", { name: "Assign MCP tools" })).toBeNull();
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
    await screen.findByText("Tool policy is unavailable; no tool access is implied.");
  });

  it("offers the Outputs link-out only when wired", () => {
    const onOpenOutputs = vi.fn();
    const { rerender } = render(<Page section="work" employee={agent} onOpenOutputs={onOpenOutputs} />);
    expect(screen.getByText(/Outputs and handoffs are listed in the Outputs page\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open outputs" }));
    expect(onOpenOutputs).toHaveBeenCalledWith("fin-1");
    rerender(<Page section="work" employee={agent} />);
    expect(screen.queryByRole("button", { name: "Open outputs" })).toBeNull();
  });
});

// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen, fireEvent, waitFor, within } from "@testing-library/react";

afterEach(() => {
  cleanup();
  localStorage.removeItem("shiba.employees.closed-departments");
  vi.unstubAllGlobals();
});

import { useCustomAgentOptions } from "../custom-agent-options";
import { CustomAgentsView, type CustomAgentWire } from "./CustomAgentsView";
import { ConfirmHost } from "./ui/ConfirmDialog";
import { createAgentThread } from "../agent-threads";

/** The full hire form is one step behind the short one. */
const hire = () => {
  fireEvent.click(screen.getByRole("button", { name: "Hire employee" }));
  fireEvent.click(screen.getByRole("button", { name: /^(More options|Continue your saved draft)$/ }));
};
/** Opens a card's ⋯ menu, where Edit, Archive/Restore and Delete live. */
async function openCardMenu(employeeName: string) {
  const trigger = await screen.findByRole("button", { name: `More actions for ${employeeName}` });
  trigger.focus();
  await act(async () => { fireEvent.keyDown(trigger, { key: "ArrowDown" }); });
}
async function chooseCardAction(employeeName: string, action: string) {
  await openCardMenu(employeeName);
  await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: action })); });
}
/** The names in the open list, by department. */
const listed = () => Object.fromEntries([...screen.getByRole("list", { name: "Saved employees" }).querySelectorAll("[data-department]")]
  .map((group) => [group.querySelector("button")?.textContent, [...group.querySelectorAll(":scope > ul .font-medium")].map((name) => name.textContent)]));
async function closeCardMenu() {
  await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); });
}

describe("CustomAgentsView", () => {
  it("lists employees by department, with the default of the role, and searches name, job and department", async () => {
    const agents: CustomAgentWire[] = [
      { id: "eng", slug: "engineer", version: 1, config: { name: "Build reviewer", instructions: "Review.", harness: "opencode", roleTemplateId: "engineering" } },
      { id: "ops", slug: "release-reviewer", version: 1, config: { name: "Release reviewer", title: "Launch lead", instructions: "Review.", harness: "opencode", roleTemplateId: "engineering", department: "operations" } },
      { id: "fin", slug: "auditor", version: 1, config: { name: "Finance auditor", instructions: "Review.", harness: "opencode", roleTemplateId: "finance" } },
    ];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ agents })));
    render(<CustomAgentsView />);
    await screen.findByRole("list", { name: "Saved employees" });
    expect(listed()).toEqual({ Operations: ["Release reviewer"], Finance: ["Finance auditor"], Engineering: ["Build reviewer"] });
    const search = screen.getByRole("searchbox", { name: "Search employees" });
    fireEvent.change(search, { target: { value: "operations" } });
    expect(listed()).toEqual({ Operations: ["Release reviewer"] });
    fireEvent.change(search, { target: { value: "launch lead" } });
    expect(listed()).toEqual({ Operations: ["Release reviewer"] });
    fireEvent.change(search, { target: { value: "nobody" } });
    expect(screen.queryByRole("list", { name: "Saved employees" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear employee search" }));
    expect(Object.keys(listed())).toHaveLength(3);
  });

  it("leaves the list to the panel beside it on a computer, and shows it when that panel is closed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ agents: [{ id: "a", slug: "a", version: 1, config: { name: "Atlas", instructions: "Help." } }] })));
    const view = render(<CustomAgentsView listBeside />);
    expect((await screen.findByRole("list", { name: "Saved employees" })).className).toContain("lg:hidden");
    expect(screen.getByText(/Pick an agent in the list/)).toBeTruthy();
    view.rerender(<CustomAgentsView />);
    expect(screen.getByRole("list", { name: "Saved employees" }).className).not.toContain("lg:hidden");
    expect(screen.queryByText(/Pick an agent in the list/)).toBeNull();
  });

  it.each(["view", "chat", "manage", "error"])("gates card actions with the access endpoint's %s level", async (level) => {
    const agent: CustomAgentWire = { id: "finance", slug: "finance", version: 1, config: { name: "Finance", instructions: "Finance tasks", harness: "opencode" } };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/access")) return level === "error" ? Response.json({ error: "Unavailable" }, { status: 503 }) : Response.json({ level, grants: [] });
      if (url.endsWith("/groups")) return Response.json({ groups: [] });
      if (url.endsWith("/primary-bot")) return Response.json({ actorId: null });
      if (url.startsWith("/api/workspaces/")) return Response.json({ workspace: { members: [] } });
      return Response.json({ agents: [agent] });
    }));
    render(<CustomAgentsView workspaceId={`ws_${"a".repeat(24)}`} onStartThread={vi.fn()} />);
    await screen.findByRole("list", { name: "Saved employees" });
    await waitFor(async () => {
      await openCardMenu("Finance");
      expect(screen.getByRole("menuitem", { name: "Edit employee" }).hasAttribute("data-disabled")).toBe(level !== "manage");
      await closeCardMenu();
    });
    await openCardMenu("Finance");
    const edit = screen.getByRole("menuitem", { name: "Edit employee" });
    expect(edit.hasAttribute("data-disabled")).toBe(level !== "manage");
    expect(screen.getByRole("menuitem", { name: "Archive employee" }).hasAttribute("data-disabled")).toBe(level !== "manage");
    expect(screen.getByRole("menuitem", { name: "Delete employee" }).hasAttribute("data-disabled")).toBe(level !== "manage");
    await act(async () => { fireEvent.click(edit); });
    if (level === "manage") expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Finance");
    else expect(screen.queryByLabelText("Name")).toBeNull();
  });
  it("shows each row's status from the owner and nothing it derives itself", async () => {
    const agents: CustomAgentWire[] = [
      { id: "reviewer-1", slug: "reviewer", version: 3, config: { name: "Release reviewer", instructions: "Inspect.", harness: "codex" } },
      { id: "writer-1", slug: "writer", version: 1, config: { name: "Docs writer", instructions: "Write.", harness: "opencode" } },
    ];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ agents })));
    const statusFor = vi.fn((employee: CustomAgentWire) => employee.id === "reviewer-1" ? { kind: "working" as const, count: 2 } : { kind: "unavailable" as const });
    render(<CustomAgentsView onOpenEmployee={vi.fn()} statusFor={statusFor} />);
    const roster = await screen.findByRole("list", { name: "Saved employees" });
    expect(within(roster).getByRole("button", { name: "Release reviewer Working" })).toBeTruthy();
    // An unknown state says nothing in a list; the employee's page says that it could not be read.
    expect(within(roster).getByRole("button", { name: "Docs writer" })).toBeTruthy();
  });
  it("searches the roster and opens the employee page without mutating it", async () => {
    const agents: CustomAgentWire[] = [
      { id: "reviewer-1", slug: "reviewer", version: 3, config: { name: "Release reviewer", instructions: "Inspect changes before publication.", harness: "codex", codingModel: "gpt-review", defaultRepoUrl: "https://github.com/example/release" } },
      { id: "writer-1", slug: "writer", version: 1, config: { name: "Docs writer", instructions: "Write project docs.", harness: "opencode" } },
    ];
    const request = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json({ agents }));
    vi.stubGlobal("fetch", request);
    const onOpenEmployee = vi.fn();
    render(<CustomAgentsView onOpenEmployee={onOpenEmployee} />);
    const roster = await screen.findByRole("list", { name: "Saved employees" });
    expect(listed()).toEqual({ General: ["Docs writer", "Release reviewer"] });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search employees" }), { target: { value: "RELEASE" } });
    expect(listed()).toEqual({ General: ["Release reviewer"] });
    fireEvent.click(within(roster).getByRole("button", { name: "Release reviewer" }));
    expect(onOpenEmployee).toHaveBeenCalledWith(agents[0]);
    expect(screen.queryByRole("region", { name: "Release reviewer overview" })).toBeNull();
    expect(request.mock.calls.every((call) => !call[1]?.method)).toBe(true);
    expect(listed()).toEqual({ General: ["Release reviewer"] });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search employees" }), { target: { value: "unknown" } });
    expect(screen.getByText("No employees match your search.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear employee search" }));
    expect(listed()).toEqual({ General: ["Docs writer", "Release reviewer"] });
  });

  it("explains an empty personal workspace only there, never for a team workspace or the archived tab", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ agents: [] })));
    const notice = () => screen.queryByRole("complementary", { name: "Empty personal workspace" });
    const personal = render(<CustomAgentsView />);
    await screen.findByText("No employees");
    expect(notice()).toBeTruthy();
    personal.unmount();
    const team = render(<CustomAgentsView workspaceId={`ws_${"a".repeat(24)}`} />);
    await screen.findByText("No employees");
    expect(notice()).toBeNull();
    team.unmount();
    render(<CustomAgentsView />);
    await screen.findByText("No employees");
    fireEvent.click(screen.getByRole("tab", { name: "Archived" }));
    await screen.findByText("No archived employees");
    expect(notice()).toBeNull();
  });

  const pageEditorFixture = () => {
    const employee: CustomAgentWire = { id: "page-1", slug: "page-editor", version: 1, config: { name: "Page editor", instructions: "Edit me.", harness: "opencode" } };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ agents: [employee] })));
    return employee;
  };

  it("hands a clean editor's hire request straight to the page", async () => {
    const employee = pageEditorFixture();
    const onCancel = vi.fn();
    const onHire = vi.fn();
    const view = render(<><CustomAgentsView pageEditor={{ employeeId: employee.id, onCancel, onSave: vi.fn(), onHire }} /><ConfirmHost /></>);
    await screen.findByRole("textbox", { name: "Name" });
    view.rerender(<><CustomAgentsView pageEditor={{ employeeId: employee.id, onCancel, onSave: vi.fn(), onHire }} newAgentRequest={1} /><ConfirmHost /></>);
    await waitFor(() => expect(onHire).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("keeps an edit typed the moment the editor appears", async () => {
    const employee = pageEditorFixture();
    render(<CustomAgentsView pageEditor={{ employeeId: employee.id, onCancel: vi.fn(), onSave: vi.fn(), onHire: vi.fn() }} />);
    // waitFor retries on each page change, so this types before React has finished showing the form.
    const name = await waitFor(() => {
      const field = screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
      fireEvent.change(field, { target: { value: "Unsaved name" } });
      return field;
    });
    expect(name.value).toBe("Unsaved name");
  });

  it("asks before discarding an unsaved draft and keeps editing when the reader declines", async () => {
    const employee = pageEditorFixture();
    const onHire = vi.fn();
    const props = { employeeId: employee.id, onCancel: vi.fn(), onSave: vi.fn(), onHire };
    const view = render(<><CustomAgentsView pageEditor={props} /><ConfirmHost /></>);
    const name = await screen.findByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "Unsaved name" } });
    view.rerender(<><CustomAgentsView pageEditor={props} newAgentRequest={1} /><ConfirmHost /></>);
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("Discard unsaved changes?")).toBeTruthy();
    fireEvent.click(within(confirm).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onHire).not.toHaveBeenCalled();
    expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Unsaved name");
  }, 10_000);

  it("opens the hire form once the reader confirms discarding the draft", async () => {
    const employee = pageEditorFixture();
    const onHire = vi.fn();
    const props = { employeeId: employee.id, onCancel: vi.fn(), onSave: vi.fn(), onHire };
    const view = render(<><CustomAgentsView pageEditor={props} /><ConfirmHost /></>);
    const name = await screen.findByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "Unsaved name" } });
    view.rerender(<><CustomAgentsView pageEditor={props} newAgentRequest={1} /><ConfirmHost /></>);
    const confirm = await screen.findByRole("alertdialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "Discard and open hire form" }));
    await waitFor(() => expect(onHire).toHaveBeenCalledTimes(1));
  });

  it("does not stack a second prompt when the rail is pressed again while it is open", async () => {
    const employee = pageEditorFixture();
    const props = { employeeId: employee.id, onCancel: vi.fn(), onSave: vi.fn(), onHire: vi.fn() };
    const view = render(<><CustomAgentsView pageEditor={props} /><ConfirmHost /></>);
    const name = await screen.findByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "Unsaved name" } });
    view.rerender(<><CustomAgentsView pageEditor={props} newAgentRequest={1} /><ConfirmHost /></>);
    await screen.findByRole("alertdialog");
    view.rerender(<><CustomAgentsView pageEditor={props} newAgentRequest={2} /><ConfirmHost /></>);
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
  }, 10_000);

  it("opens the hire form on mount when the page hands it a pending hire", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ agents: [] })));
    const onInitialHireApplied = vi.fn();
    render(<CustomAgentsView initialHire onInitialHireApplied={onInitialHireApplied} />);
    expect(await screen.findByLabelText("What takes your time every week?")).toBeTruthy();
    expect(onInitialHireApplied).toHaveBeenCalledTimes(1);
  });

  it("brings the name field into focus for the full form and look starters", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ agents: [] })));
    render(<CustomAgentsView />);
    await screen.findByText("No employees");
    hire();
    expect(document.activeElement).toBe(screen.getByLabelText("Name"));
    fireEvent.click(screen.getByRole("button", { name: "Sleepy" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Name"));
  });

  it("saves mascot and supplied Gemini model, hydrates edits, preserves failed drafts, and clears automatic presets", async () => {
    let saved: CustomAgentWire | undefined;
    let failSave = false;
    const request = vi.fn(async (_url: string, init?: RequestInit) => {
      if (!init?.method) return Response.json({ agents: saved ? [saved] : [] });
      if (failSave) return Response.json({ error: "Try again" }, { status: 503 });
      const payload = JSON.parse(String(init.body));
      saved = { id: "dog-1", slug: payload.slug ?? "my-dog", version: (saved?.version ?? 0) + 1, config: payload.config };
      return Response.json({ agent: saved });
    });
    vi.stubGlobal("fetch", request);
    render(<CustomAgentsView modelSuggestions={["google/gemini-2.5-pro"]} />);
    await screen.findByText("No employees");
    hire();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "My dog" } });
    fireEvent.change(screen.getByLabelText("Instructions"), { target: { value: "Review project notes." } });
    fireEvent.change(screen.getByLabelText("Coding model"), { target: { value: "google/gemini-2.5-pro" } });
    fireEvent.change(screen.getByLabelText("Conversation model"), { target: { value: "@cf/test/chat-model" } });
    fireEvent.change(screen.getByLabelText("Default repository"), { target: { value: "https://github.com/example/project" } });
    fireEvent.click(screen.getByRole("button", { name: "Sleepy" }));
    fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    await waitFor(() => expect(saved?.config).toMatchObject({ look: { eyes: "sleepy" }, codingModel: "google/gemini-2.5-pro", model: "@cf/test/chat-model", defaultRepoUrl: "https://github.com/example/project" }));
    expect(saved?.config).not.toHaveProperty("mascotPreset");
    await chooseCardAction("My dog", "Edit employee");
    expect(screen.getByRole("button", { name: "Sleepy" }).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByLabelText("Coding model") as HTMLInputElement).value).toBe("google/gemini-2.5-pro");
    expect((screen.getByLabelText("Conversation model") as HTMLInputElement).value).toBe("@cf/test/chat-model");
    fireEvent.click(screen.getByRole("button", { name: "Blue beanie" }));
    failSave = true;
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Try again");
    expect(screen.getByRole("button", { name: "Blue beanie" }).getAttribute("aria-pressed")).toBe("true");
    failSave = false;
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(saved?.config.look).toMatchObject({ eyes: "sleepy", acc: "wrench" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull());
    await chooseCardAction("My dog", "Edit employee");
    fireEvent.click(screen.getByRole("button", { name: "Automatic" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(saved?.config).not.toHaveProperty("look"));
    expect(saved?.config.codingModel).toBe("google/gemini-2.5-pro");
    const patch = request.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body)).expectedVersion).toBe(1);
  });
  const self = { kind: "user", userId: "owner@example.test" } as const;
  const otherUser = { kind: "user", userId: "manager@example.test" } as const;
  const employee = { kind: "agent", agentId: "lead" } as const;
  const unavailable = { kind: "agent", agentId: "missing" } as const;
  const otherUserLabel = "Keep saved manager (a workspace member)";
  const unavailableLabel = "Keep saved manager (unavailable employee)";
  const employeeLabel = "Support lead (support)";

  it.each([
    ["chooses an employee from no manager", undefined, "No manager", employeeLabel, employee],
    ["recognizes the current person", self, "Directly to you", undefined, self],
    ["keeps another human manager", otherUser, otherUserLabel, undefined, otherUser],
    ["replaces another human manager with the current person", otherUser, otherUserLabel, "Directly to you", self],
    ["clears another human manager", otherUser, otherUserLabel, "No manager", undefined],
    ["replaces a listed employee manager with the current person", employee, employeeLabel, "Directly to you", self],
    ["keeps an unavailable employee manager", unavailable, unavailableLabel, undefined, unavailable],
    ["clears an unavailable employee manager", unavailable, unavailableLabel, "No manager", undefined],
  ] as const)("%s", async (_name, before, initialLabel, choice, after) => {
    let saved: CustomAgentWire = {
      id: "assistant", slug: "assistant", version: 1,
      config: { name: "Support assistant", instructions: "Answer customer questions.", harness: "opencode", reportsTo: before },
    };
    const lead: CustomAgentWire = {
      id: "lead", slug: "lead", version: 1,
      config: { name: "Support lead", instructions: "Oversee support.", harness: "opencode", roleTemplateId: "support" },
    };
    const request = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/custom-agents/assistant" && init?.method === "PATCH") {
        const { config } = JSON.parse(String(init.body)) as { config: CustomAgentWire["config"] };
        saved = { ...saved, version: 2, config };
        return Response.json({ agent: saved });
      }
      return Response.json({ agents: [saved, lead] });
    });
    vi.stubGlobal("fetch", request);
    render(<CustomAgentsView actorId={self.userId} />);
    await chooseCardAction("Support assistant", "Edit employee");
    const picker = screen.getByRole("combobox", { name: "Reports to" });
    expect(within(picker).getByRole("option", { selected: true }).textContent).toBe(initialLabel);
    expect(within(picker).queryByRole("option", { name: "Support assistant (general)" })).toBeNull();
    if (choice) {
      const option = within(picker).getByRole("option", { name: choice }) as HTMLOptionElement;
      fireEvent.change(picker, { target: { value: option.value } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Employee updated.");
    if (after) expect(saved.config.reportsTo).toEqual(after);
    else expect(saved.config).not.toHaveProperty("reportsTo");
  });

  it("does not offer assignment to yourself without a current person", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ agents: [] })));
    render(<CustomAgentsView />);
    await screen.findByText("No employees");
    hire();
    const picker = screen.getByRole("combobox", { name: "Reports to" });
    expect(within(picker).getByRole("option", { name: "No manager", selected: true })).toBeTruthy();
    expect(within(picker).queryByRole("option", { name: "Directly to you" })).toBeNull();
  });

  it("does not offer assignment to yourself for the unauthenticated fallback identity", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ agents: [] })));
    render(<CustomAgentsView actorId="default" />);
    await screen.findByText("No employees");
    hire();
    const picker = screen.getByRole("combobox", { name: "Reports to" });
    expect(within(picker).queryByRole("option", { name: "Directly to you" })).toBeNull();
  });

  it("creates an employee with the manager from a previously saved draft", async () => {
    const scope = "manager-draft";
    const key = `shiba-role-draft-v1:${scope}`;
    localStorage.setItem(key, JSON.stringify({
      name: "Draft assistant", instructions: "Answer questions.", reportsToAgentId: employee.agentId,
    }));
    try {
      const request = vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "/api/custom-agents" && init?.method === "POST") {
          const body = JSON.parse(String(init.body));
          return Response.json({ agent: { ...body, id: "draft-assistant", version: 1 } });
        }
        return Response.json({ agents: [{
          id: employee.agentId, slug: "lead", version: 1,
          config: { name: "Support lead", instructions: "Oversee support.", harness: "opencode", roleTemplateId: "support" },
        }] });
      });
      vi.stubGlobal("fetch", request);
      render(<CustomAgentsView actorId={self.userId} draftScope={scope} />);
      hire();
      const picker = screen.getByRole("combobox", { name: "Reports to" });
      await within(picker).findByRole("option", { name: employeeLabel, selected: true });
      fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
      await screen.findByText("Employee created.");
      const post = request.mock.calls.find(([, init]) => init?.method === "POST");
      expect(JSON.parse(String(post?.[1]?.body)).config.reportsTo).toEqual(employee);
    } finally {
      localStorage.removeItem(key);
    }
  });

  it("skips fetching when disabled and loads bots when enabled", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        agents: [
          {
            id: "ag-1",
            slug: "reviewer",
            version: 1,
            config: { name: "Reviewer", instructions: "Review PRs", harness: "opencode" },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { result, rerender } = renderHook(({ enabled }) => useCustomAgentOptions(enabled), {
      initialProps: { enabled: false },
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.agents).toEqual([]);
    expect(result.current.loading).toBe(false);

    rerender({ enabled: true });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(result.current.agents).toHaveLength(1);
    expect(result.current.agents[0]?.id).toBe("ag-1");
  });

  it("joins a view-entry reload behind the load that just started, but never a reload after a write", async () => {
    const fetchMock = vi.fn(async () => Response.json({ agents: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useCustomAgentOptions(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.revalidate());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    act(() => result.current.refresh());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 600)); });
    act(() => result.current.revalidate());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  });

  it("does not resurrect a removed bot from a stale directory request", async () => {
    let finishFirst!: (response: Response) => void;
    const request = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { finishFirst = resolve; }))
      .mockResolvedValueOnce(Response.json({ agents: [] }));
    vi.stubGlobal("fetch", request);
    const { result } = renderHook(() => useCustomAgentOptions());
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => finishFirst(Response.json({ agents: [{
      id: "removed-bot", slug: "removed", version: 1,
      config: { name: "Removed", instructions: "Old", harness: "opencode" },
    }] })));
    expect(result.current.agents).toEqual([]);
  });

  it("starts one new chat from the menu of an employee, without submitting a run", async () => {
    const agent = {
      id: "ag-1", slug: "reviewer", version: 1,
      config: { name: "Reviewer", instructions: "Review carefully.", harness: "codex" },
    };
    const request = vi.fn().mockResolvedValue(Response.json({ agents: [agent] }));
    vi.stubGlobal("fetch", request);
    let finish!: () => void;
    const onStartThread = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<CustomAgentsView onStartThread={onStartThread} />);
    await chooseCardAction("Reviewer", "New chat");
    expect(onStartThread).toHaveBeenCalledExactlyOnceWith(agent);
    // A second start waits until the first one ends.
    await openCardMenu("Reviewer");
    expect(screen.getByRole("menuitem", { name: "New chat" }).hasAttribute("data-disabled")).toBe(true);
    await closeCardMenu();
    // The two reads of this page: the employees, and where they work in Slack.
    expect(request.mock.calls.map(([url]) => url)).toEqual(["/api/custom-agents", "/api/custom-agents/surfaces"]);
    await act(async () => { finish(); });
    await openCardMenu("Reviewer");
    expect(screen.getByRole("menuitem", { name: "New chat" }).hasAttribute("data-disabled")).toBe(false);
  });

  it("shows where an employee works in Slack, and no badge for the others", async () => {
    const agents = ["Reviewer", "Writer"].map((name) => ({ id: `ag-${name}`, slug: name.toLowerCase(), version: 1, config: { name, instructions: "Help." } }));
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === "/api/custom-agents/surfaces"
      ? { days: 7, incomplete: false, employees: [{ employeeId: "ag-Reviewer", access: "manage", lastAnswerAt: null, recentThreads: 0, places: [{ surface: "slack", kind: "channel", workspaceName: "Acme", channelName: null, problem: null }] }] }
      : { agents })));
    render(<CustomAgentsView />);
    expect((await screen.findByText("Works in Slack: a channel that is private or not checked")).closest("li")?.textContent).toContain("Reviewer");
    expect(screen.getAllByText(/^Slack · /)).toHaveLength(1);
  });

  it("shows thread creation errors and lets the user retry", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ agents: [{
      id: "ag-1", slug: "reviewer", version: 1,
      config: { name: "Reviewer", instructions: "Review carefully.", harness: "codex" },
    }] })));
    const onStartThread = vi.fn().mockRejectedValueOnce(new Error("Session limit reached")).mockResolvedValue(undefined);
    render(<CustomAgentsView onStartThread={onStartThread} />);
    await chooseCardAction("Reviewer", "New chat");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Session limit reached"));
    await chooseCardAction("Reviewer", "New chat");
    await waitFor(() => expect(onStartThread).toHaveBeenCalledTimes(2));
  });

  it("lists agents from the API and opens the create form", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/custom-agents") {
        return {
          ok: true,
          json: async () => ({
            agents: [
              {
                id: "ag-1",
                slug: "reviewer",
                version: 1,
                config: {
                  name: "Reviewer",
                  instructions: "Review PRs carefully.",
                  harness: "opencode",
                },
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<CustomAgentsView />);

    await waitFor(() => {
      expect(screen.getByText("Reviewer")).toBeTruthy();
    });
    hire();
    expect(screen.getByRole("button", { name: "Create employee" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to Agents" }));

    await chooseCardAction("Reviewer", "Edit employee");
    expect(screen.getByDisplayValue("Reviewer")).toBeTruthy();
  });

  it("loads an onboarding role, saves it, and launches a conversation", async () => {
    let savedAgent: { id: string; slug: string; version: number; config: { name: string; instructions: string; harness: string; expectedDeliverables: string[] } } | null = null;
    let savedSession: { id: string; name: string; agentName: string; updatedAt: number; metadata: { customAgentId: string } } | null = null;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/custom-agents" && init?.method === "POST") {
        savedAgent = {
          id: "research-1", slug: "research-bot", version: 1,
          config: { name: "Research bot", instructions: JSON.parse(String(init.body)).config.instructions, harness: "opencode", expectedDeliverables: ["research/report.md", "research/sources.json"] },
        };
        return Response.json({ agent: savedAgent });
      }
      if (url === "/api/sessions" && init?.method === "POST") {
        const requestBody = JSON.parse(String(init.body)) as { metadata: { customAgentId: string } };
        savedSession = { id: "research-session", name: "Research bot", agentName: "web:owner:research-session", updatedAt: 8, metadata: requestBody.metadata };
        return Response.json({ session: savedSession }, { status: 201 });
      }
      return Response.json({ agents: savedAgent ? [savedAgent] : [] });
    });
    const onApplied = vi.fn();
    const onStartThread = vi.fn(async (profile: CustomAgentWire) => { await createAgentThread(profile); });
    vi.stubGlobal("fetch", fetchMock);

    const props = { initialTemplateId: "research" as const, onInitialTemplateApplied: onApplied, onStartThread };
    render(<CustomAgentsView {...props} />);

    await waitFor(() => expect(screen.getByDisplayValue("Research bot")).toBeTruthy());
    expect(screen.getByDisplayValue("research-bot")).toBeTruthy();
    expect(screen.getByDisplayValue(/Create research\/report\.md/)).toBeTruthy();
    expect(onApplied).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    await waitFor(() => expect(onStartThread).toHaveBeenCalledOnce());
    const createCall = fetchMock.mock.calls.find((call) => call[0] === "/api/custom-agents" && call[1]?.method === "POST");
    expect(createCall).toBeTruthy();
    const body = JSON.parse(String(createCall?.[1]?.body)) as { slug: string; config: { expectedDeliverables: string[]; instructions: string } };
    expect(body.slug).toBe("research-bot");
    expect(body.config.expectedDeliverables).toEqual(["research/report.md", "research/sources.json"]);
    expect(body.config.instructions).toContain("Answer the user's research question");

    expect(onStartThread).toHaveBeenCalledWith(savedAgent);
    expect(savedSession).toMatchObject({ metadata: { customAgentId: "research-1" }, id: "research-session" });
  });

  it("shows a skeleton, then an error with retry", async () => {
    const fetchMock = vi.fn(
      () => new Promise(() => {}) as Promise<Response>,
    );
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<CustomAgentsView />);
    expect(screen.getByLabelText("Loading employees")).toBeTruthy();

    const failed = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }));
    vi.stubGlobal("fetch", failed);
    rerender(<CustomAgentsView />);
    // The first mount already started a hanging fetch. Render a fresh tree.
    cleanup();
    render(<CustomAgentsView />);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("503");
    });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(failed).toHaveBeenCalledTimes(2);
  });

  it("requires name and instructions before creating", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({ agents: [] }) })),
    );
    render(<CustomAgentsView />);
    await waitFor(() => {
      expect(screen.getByText("No employees")).toBeTruthy();
    });
    hire();
    const createBtn = screen.getByRole("button", { name: "Create employee" });
    expect(createBtn.hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Reviewer" } });
    expect(createBtn.hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: /instructions|description/i }), { target: { value: "Do review" } });
    expect(createBtn.hasAttribute("disabled")).toBe(false);
  });

  it("asks before deleting and removes the row after the server accepts", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return { ok: true, json: async () => ({ ok: true }) };
      return {
        ok: true,
        json: async () => ({
          agents: [
            {
              id: "ag-1",
              slug: "reviewer",
              version: 1,
              config: { name: "Reviewer", instructions: "Review PRs carefully.", harness: "opencode" },
            },
          ],
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<><CustomAgentsView /><ConfirmHost /></>);
    await waitFor(() => expect(screen.getByText("Reviewer")).toBeTruthy());
    await chooseCardAction("Reviewer", "Delete employee");
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("Delete Reviewer?")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete employee" }));
    await waitFor(() => {
      expect(screen.getByText("Employee deleted.")).toBeTruthy();
    });
  });
});

const scopeWorkspace = `ws_${"a".repeat(24)}`;
const scopedAgent = (name: string): CustomAgentWire => ({
  id: name.toLowerCase().replaceAll(" ", "-"), slug: name.toLowerCase().replaceAll(" ", "-"), version: 1,
  config: { name, instructions: `${name} private instructions`, harness: "opencode" },
});
function pendingAgentResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((finish) => { resolve = finish; });
  return { promise, resolve };
}

describe("account-scoped employee directory", () => {
  it("hides the previous actor's records immediately in the same workspace and ignores their late response", async () => {
    const lateA = pendingAgentResponse();
    const currentB = pendingAgentResponse();
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ agents: [scopedAgent("Account A employee")] }))
      .mockImplementationOnce(() => lateA.promise)
      .mockImplementationOnce(() => currentB.promise);
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(({ actorId }) => useCustomAgentOptions(true, scopeWorkspace, actorId), { initialProps: { actorId: "a@example.test" } });
    await waitFor(() => expect(hook.result.current.agents[0]?.config.name).toBe("Account A employee"));
    act(() => hook.result.current.refresh());
    hook.rerender({ actorId: "b@example.test" });
    expect(hook.result.current.agents).toEqual([]);
    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.loading).toBe(true);
    await act(async () => { lateA.resolve(Response.json({ agents: [scopedAgent("Late account A employee")] })); });
    expect(hook.result.current.agents).toEqual([]);
    await act(async () => { currentB.resolve(Response.json({ agents: [scopedAgent("Account B employee")] })); });
    expect(hook.result.current.agents[0]?.config.name).toBe("Account B employee");
    const oldRequest = fetcher.mock.calls[1]?.[1] as RequestInit | undefined;
    expect(oldRequest?.signal?.aborted).toBe(true);
    expect(new Headers(fetcher.mock.calls[2]?.[1]?.headers).get("X-Shiba-Workspace")).toBe(scopeWorkspace);
  });

  it("does not repaint an old A cache during A to B to A navigation", async () => {
    const pendingB = pendingAgentResponse();
    const nextA = pendingAgentResponse();
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ agents: [scopedAgent("Old A employee")] }))
      .mockImplementationOnce(() => pendingB.promise)
      .mockImplementationOnce(() => nextA.promise);
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(({ actorId }) => useCustomAgentOptions(true, undefined, actorId), { initialProps: { actorId: "a@example.test" } });
    await waitFor(() => expect(hook.result.current.agents).toHaveLength(1));
    hook.rerender({ actorId: "b@example.test" });
    hook.rerender({ actorId: "a@example.test" });
    expect(hook.result.current.agents).toEqual([]);
    expect(hook.result.current.loading).toBe(true);
    await act(async () => { pendingB.resolve(Response.json({ agents: [scopedAgent("B employee")] })); });
    expect(hook.result.current.agents).toEqual([]);
    await act(async () => { nextA.resolve(Response.json({ agents: [scopedAgent("Fresh A employee")] })); });
    expect(hook.result.current.agents[0]?.config.name).toBe("Fresh A employee");
  });

  it("hides previous actor errors and clears records synchronously when disabled", async () => {
    const pendingB = pendingAgentResponse();
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: "No access" }, { status: 403 }))
      .mockImplementationOnce(() => pendingB.promise);
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(({ actorId, enabled }) => useCustomAgentOptions(enabled, scopeWorkspace, actorId), { initialProps: { actorId: "a@example.test", enabled: true } });
    await waitFor(() => expect(hook.result.current.error).toBe("unavailable"));
    hook.rerender({ actorId: "b@example.test", enabled: true });
    expect(hook.result.current.error).toBeNull();
    await act(async () => { pendingB.resolve(Response.json({ agents: [scopedAgent("B employee")] })); });
    expect(hook.result.current.agents).toHaveLength(1);
    hook.rerender({ actorId: "b@example.test", enabled: false });
    expect(hook.result.current.agents).toEqual([]);
    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.loading).toBe(false);
  });

  it("keeps the employees when one refresh fails in the network or on the server", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ agents: [scopedAgent("Team employee")] }))
      .mockResolvedValueOnce(Response.json({}, { status: 500 }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(() => useCustomAgentOptions(true, scopeWorkspace, "a@example.test"));
    await waitFor(() => expect(hook.result.current.agents).toHaveLength(1));
    for (let failed = 0; failed < 2; failed++) {
      act(() => hook.result.current.refresh());
      await waitFor(() => expect(hook.result.current.error).toBe("unavailable"));
      expect(hook.result.current.agents[0]?.config.name).toBe("Team employee");
    }
  });

  it("removes cached profiles when a current refresh loses authorization", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ agents: [scopedAgent("Team employee")] }))
      .mockResolvedValueOnce(Response.json({ error: "Workspace removed" }, { status: 404 }));
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(() => useCustomAgentOptions(true, scopeWorkspace, "a@example.test"));
    await waitFor(() => expect(hook.result.current.agents).toHaveLength(1));
    act(() => hook.result.current.refresh());
    await waitFor(() => expect(hook.result.current.error).toBe("unavailable"));
    expect(hook.result.current.agents).toEqual([]);
  });

  it("drops a deferred view directory response after changing actors without requiring an outer key", async () => {
    const old = pendingAgentResponse();
    let directoryRequests = 0;
    const fetcher = vi.fn(async (path: RequestInfo | URL) => {
      if (String(path).endsWith("/primary-bot")) return Response.json({ actorId: null, source: "default" });
      if (path === "/api/custom-agents") {
        directoryRequests++;
        return directoryRequests === 1 ? old.promise : Response.json({ agents: [scopedAgent("Current employee")] });
      }
      throw new Error(`Unexpected request: ${String(path)}`);
    });
    vi.stubGlobal("fetch", fetcher);
    const view = render(<CustomAgentsView actorId="a@example.test" workspaceId={scopeWorkspace} />);
    view.rerender(<CustomAgentsView actorId="b@example.test" workspaceId={scopeWorkspace} />);
    await screen.findByText("Current employee");
    await act(async () => { old.resolve(Response.json({ agents: [scopedAgent("Private old employee")] })); });
    expect(screen.queryByText("Private old employee")).toBeNull();
    expect(screen.getByText("Current employee")).toBeTruthy();
  });

  it.each(["create", "save", "archive", "delete"])("ignores a delayed %s result after the actor changes and does not refetch the previous scope", async (operation) => {
    const old = scopedAgent("Old employee");
    const fresh = scopedAgent("Current account employee");
    const pending = pendingAgentResponse();
    let currentActor = "a";
    const fetcher = vi.fn(async (path: RequestInfo | URL, init?: RequestInit) => {
      if (String(path).endsWith("/primary-bot")) return Response.json({ actorId: null, source: "default" });
      if (String(path).endsWith("/access")) return Response.json({ level: "manage", grants: [] });
      if (String(path).startsWith("/api/custom-agents")) {
        if (init?.method) return pending.promise;
        return Response.json({ agents: [currentActor === "a" ? old : fresh] });
      }
      throw new Error(`Unexpected request: ${String(path)}`);
    });
    vi.stubGlobal("fetch", fetcher);
    const view = render(<><CustomAgentsView actorId="a@example.test" workspaceId={scopeWorkspace} /><ConfirmHost /></>);
    await screen.findByText("Old employee");
    await openCardMenu("Old employee");
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Edit employee" }).hasAttribute("data-disabled")).toBe(false));
    await closeCardMenu();
    if (operation === "create") {
      hire();
      fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Old saved employee" } });
      fireEvent.change(screen.getByRole("textbox", { name: /instructions|description/i }), { target: { value: "Old private draft" } });
      fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    } else if (operation === "save") {
      await chooseCardAction("Old employee", "Edit employee");
      fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Old saved employee" } });
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    } else if (operation === "archive") {
      await chooseCardAction("Old employee", "Archive employee");
    } else {
      await chooseCardAction("Old employee", "Delete employee");
      fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete employee" }));
      await waitFor(() => expect(fetcher.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true));
    }
    currentActor = "b";
    view.rerender(<><CustomAgentsView actorId="b@example.test" workspaceId={scopeWorkspace} /><ConfirmHost /></>);
    expect(screen.queryByText("Old employee")).toBeNull();
    expect(screen.queryByDisplayValue("Old private draft")).toBeNull();
    await screen.findByText("Current account employee");
    // Wait until the fresh scope's own requests stop arriving: counting while a
    // refresh is still in flight makes the final "no extra request" assertion
    // flaky in both directions.
    let observed = 0;
    await waitFor(() => {
      const calls = fetcher.mock.calls.length;
      const grew = calls !== observed;
      observed = calls;
      expect(grew).toBe(false);
    });
    const count = fetcher.mock.calls.length;
    await act(async () => { pending.resolve(Response.json({ agent: scopedAgent("Old saved employee"), ok: true })); });
    expect(screen.queryByText("Old saved employee")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/Bot (created|updated|archived|deleted)\./)).toBeNull();
    expect(screen.getByText("Current account employee")).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(count);
    const mutation = fetcher.mock.calls.find(([, init]) => init?.method);
    expect(new Headers(mutation?.[1]?.headers).get("X-Shiba-Workspace")).toBe(scopeWorkspace);
  });

});

const designWorkspace = `ws_${"c".repeat(24)}`;

/** A workspace directory: every endpoint the profile panels read answers, and writes are reported to the caller. */
function stubWorkspaceDirectory(agents: CustomAgentWire[]) {
  const directory = agents.map((agent) => ({ ...agent }));
  const writes: Array<{ url: string; init: RequestInit }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const lifecycle = /^\/api\/custom-agents\/([^/]+)\/(archive|restore)$/.exec(url);
    if (init?.method === "POST" && lifecycle) {
      writes.push({ url, init });
      const index = directory.findIndex((agent) => agent.id === lifecycle[1]);
      if (index < 0) return Response.json({ error: "missing" }, { status: 404 });
      const updated = { ...directory[index]!, archivedAt: lifecycle[2] === "archive" ? Date.now() : undefined };
      directory[index] = updated;
      return Response.json({ agent: updated });
    }
    if (init?.method && init.method !== "GET") { writes.push({ url, init }); return Response.json({ error: "unexpected write" }, { status: 500 }); }
    if (url.endsWith("/access")) return Response.json({ level: "manage", grants: [] });
    if (url.endsWith("/groups")) return Response.json({ groups: [] });
    if (url.endsWith("/primary-bot")) return Response.json({ actorId: null });
    if (url.startsWith("/api/workspaces/")) return Response.json({ workspace: { members: [] } });
    if (url.startsWith("/api/custom-agents")) {
      const archived = url.includes("archived=true");
      return Response.json({ agents: directory.filter((agent) => archived ? agent.archivedAt : !agent.archivedAt) });
    }
    return Response.json({ agents: directory });
  }));
  return writes;
}

/** The small avatar beside the New employee / Edit employee heading. */
function formPreview(): Element | null {
  const heading = screen.getByRole("heading", { name: /^(New|Edit) employee$/ });
  return heading.parentElement?.parentElement?.querySelector("svg.shiba-agent-mascot") ?? null;
}

describe("the short hire form", () => {
  const memberOf = (userId: string, role: "owner" | "admin" | "member", displayName?: string) => ({ workspaceId: designWorkspace, userId, role, version: 1, joinedAt: 1, ...(displayName ? { displayName } : {}) });
  const open = async () => {
    await screen.findByText("No employees");
    fireEvent.click(screen.getByRole("button", { name: "Hire employee" }));
  };
  const answer = (value: string) => fireEvent.change(screen.getByLabelText("What takes your time every week?"), { target: { value } });
  const role = () => (screen.getByRole("combobox", { name: "Role" }) as HTMLSelectElement).value;
  /** Answers a POST with the saved record, or with the errors given first. */
  function stubHire(errors: string[] = []) {
    const bodies: { slug: string; config: CustomAgentWire["config"] }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ agents: [] });
      const body = JSON.parse(String(init.body));
      bodies.push(body);
      const error = errors.shift();
      return error ? Response.json({ error }, { status: 400 }) : Response.json({ agent: { ...body, id: "new-1", version: 1 } }, { status: 201 });
    }));
    return bodies;
  }

  it("hires from one answer and a name, and opens the chat", async () => {
    const bodies = stubHire();
    const onStartThread = vi.fn(async () => undefined);
    const onRosterChanged = vi.fn();
    render(<CustomAgentsView workspaceId={designWorkspace} workspaceRole="owner" onStartThread={onStartThread} onRosterChanged={onRosterChanged} />);
    await open();
    expect(document.activeElement).toBe(screen.getByLabelText("What takes your time every week?"));
    // Only the question and the name are there until the answer points to a role.
    expect(screen.getAllByRole("textbox")).toHaveLength(2);
    expect(screen.queryByLabelText("Role")).toBeNull();
    const create = screen.getByRole("button", { name: "Create employee" }) as HTMLButtonElement;
    answer("I follow up with leads after each demo.");
    expect(role()).toBe("sales");
    // Without a name the button stays usable and shows what is missing.
    expect(create.disabled).toBe(false);
    fireEvent.click(create);
    expect(screen.getByRole("alert").textContent).toBe("Give the employee a name.");
    expect(document.activeElement).toBe(screen.getByLabelText("Name"));
    expect(bodies).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Pip" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(create);
    await waitFor(() => expect(onStartThread).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "new-1" })));
    expect(onRosterChanged).toHaveBeenCalled();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.slug).toBe("pip");
    expect(bodies[0]?.config).toMatchObject({ name: "Pip", roleTemplateId: "sales", department: "sales" });
    expect(bodies[0]?.config.instructions).toMatch(/^Your main job is this work, which takes time every week:\nI follow up with leads after each demo\.\n/);
    // A hire gives words and a label, never a tool, a model, an app or access.
    for (const key of ["toolScopes", "connectionId", "model", "harness", "defaultRepoUrl", "approvalPolicy"]) expect(bodies[0]?.config).not.toHaveProperty(key);
  });

  it("keeps the role that a person picks, and saves none for General", async () => {
    const bodies = stubHire();
    render(<CustomAgentsView />);
    await open();
    answer("I send invoices.");
    expect(role()).toBe("finance");
    fireEvent.change(screen.getByRole("combobox", { name: "Role" }), { target: { value: "" } });
    answer("I send invoices and check the budget.");
    expect(role()).toBe("");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Pip" } });
    fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    await screen.findByText("Employee created.");
    expect(bodies[0]?.config).not.toHaveProperty("roleTemplateId");
    expect(bodies[0]?.config).not.toHaveProperty("department");
    expect(bodies[0]?.config.instructions).toContain("I send invoices and check the budget.");
  });

  it("takes a free short name when the name is in use, and keeps the words after another failure", async () => {
    const bodies = stubHire(["An agent with this slug already exists.", "Try again later."]);
    render(<CustomAgentsView />);
    await open();
    answer("Weekly report");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Pip" } });
    fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    await screen.findByText("Try again later.");
    expect(bodies.map((body) => body.slug)).toEqual(["pip", expect.stringMatching(/^pip-[0-9a-f]{8}$/)]);
    expect((screen.getByLabelText("What takes your time every week?") as HTMLTextAreaElement).value).toBe("Weekly report");
    fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    await screen.findByText("Employee created.");
  });

  it("carries the answer, the role and the name to the full form", async () => {
    stubHire();
    render(<CustomAgentsView />);
    await open();
    answer("I answer customer tickets.");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Lou" } });
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Lou");
    expect((screen.getByLabelText("Role") as HTMLSelectElement).value).toBe("support");
    expect((screen.getByLabelText("Instructions") as HTMLTextAreaElement).value).toContain("I answer customer tickets.");
  });

  it("keeps a saved draft of the full form when a person leaves the short one", async () => {
    const key = "shiba-role-draft-v1:owner-a";
    localStorage.setItem(key, JSON.stringify({ name: "Half done", instructions: "Keep me." }));
    try {
      stubHire();
      render(<CustomAgentsView draftScope="owner-a" />);
      await open();
      fireEvent.click(screen.getByRole("button", { name: "Back to Agents" }));
      fireEvent.click(await screen.findByRole("button", { name: "Hire employee" }));
      fireEvent.click(screen.getByRole("button", { name: "Continue your saved draft" }));
      expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Half done");
      expect((screen.getByLabelText("Instructions") as HTMLTextAreaElement).value).toBe("Keep me.");
    } finally { localStorage.removeItem(key); }
  });

  it("tells a team member who can hire, and saves nothing", async () => {
    const bodies = stubHire();
    render(<CustomAgentsView workspaceId={designWorkspace} workspaceRole="member" workspaceMembers={[memberOf("m@example.test", "member", "Mia"), memberOf("a@example.test", "admin", "Ana"), memberOf("o@example.test", "owner", "Olu")]} />);
    await open();
    expect(screen.getByRole("status").textContent).toBe("Only an owner or admin of this workspace can hire an employee.Ask Olu or Ana.");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Create employee" })).toBeNull();
    expect(bodies).toEqual([]);
  });
});

describe("employee directory and hire design", () => {
  it("offers no tool-policy link inside a team workspace hire form", async () => {
    stubWorkspaceDirectory([{ id: "fin-1", slug: "auditor", version: 1, config: { name: "Auditor", instructions: "Audit.", harness: "opencode" } }]);
    render(<CustomAgentsView workspaceId={designWorkspace} />);
    await screen.findByRole("list", { name: "Saved employees" });
    hire();
    const stage = screen.getByRole("heading", { name: "Set boundaries" }).closest("section") as HTMLElement;
    expect(within(stage).getAllByText(/A team can change only the app actions of an employee/)).toHaveLength(1);
    expect(screen.getAllByText(/A team can change only the app actions of an employee/)).toHaveLength(1);
    expect(screen.queryByRole("link", { name: /what it may do/ })).toBeNull();
  });

  it("shows the personal tool-access setup CTA after hiring without granting access", async () => {
    let created: CustomAgentWire | undefined;
    const onOpenToolPolicy = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        const payload = JSON.parse(String(init.body));
        created = { id: "personal-1", slug: payload.slug, version: 1, config: payload.config };
        return Response.json({ agent: created }, { status: 201 });
      }
      return Response.json({ agents: created ? [created] : [] });
    }));
    render(<CustomAgentsView onOpenToolPolicy={onOpenToolPolicy} />);
    await screen.findByText("No employees");
    hire();
    expect(screen.getByRole("list", { name: "Hire steps" }).textContent).toContain("Define the role");
    expect(screen.getByRole("list", { name: "Hire steps" }).textContent).toContain("Set boundaries");
    expect(screen.getByRole("list", { name: "Hire steps" }).textContent).toContain("Review the hire");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Finance helper" } });
    fireEvent.change(screen.getByLabelText("Instructions"), { target: { value: "Review supplied data." } });
    fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    const button = await screen.findByRole("button", { name: "Set up tool access" });
    expect(screen.getByText("Tool access is a separate decision; this profile granted nothing.")).toBeTruthy();
    expect(onOpenToolPolicy).not.toHaveBeenCalled();
    fireEvent.click(button);
    // The new employee is preselected in Tool policy; nothing is granted by opening it.
    expect(onOpenToolPolicy).toHaveBeenCalledExactlyOnceWith("personal-1");
    expect(created).toBeTruthy();
  });

  it("links the tool policy from the hire stage in personal scope", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ agents: [] })));
    render(<CustomAgentsView />);
    await screen.findByText("No employees");
    hire();
    const stage = screen.getByRole("heading", { name: "Set boundaries" }).closest("section") as HTMLElement;
    expect(within(stage).getByText(/need your approval of the exact task before anything runs/)).toBeTruthy();
    expect(within(stage).getByRole("link", { name: /See what it may do/ }).getAttribute("href")).toBe("/custom-agents/?tab=employee-tools");
  });

  it("opens the editor's tool policy in a new tab instead of leaving an unsaved edit", async () => {
    const agent = { id: "fin-1", slug: "auditor", version: 1, config: { name: "Auditor", instructions: "Audit.", harness: "opencode" } };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ agents: [agent] })));
    const onOpenToolPolicy = vi.fn();
    render(<CustomAgentsView onOpenToolPolicy={onOpenToolPolicy} />);
    await chooseCardAction("Auditor", "Edit employee");
    const name = screen.getByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "Unsaved Auditor" } });

    const stage = screen.getByRole("heading", { name: "Set boundaries" }).closest("section") as HTMLElement;
    const link = within(stage).getByRole("link", { name: /See what it may do/ });
    expect(link).toHaveProperty("target", "_blank");
    expect(link.getAttribute("href")).toBe("/custom-agents/?tab=employee-tools");
    fireEvent.click(link);
    expect(onOpenToolPolicy).not.toHaveBeenCalled();
    expect(name).toHaveProperty("value", "Unsaved Auditor");
  });

  it("walks the hire stages, reviews the real settings, and saves only real fields", async () => {
    let body: { slug?: string; config: Record<string, unknown> } | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ agents: [] });
      body = JSON.parse(String(init.body));
      return Response.json({ agent: { id: "new-1", slug: body?.slug ?? "", version: 1, config: body?.config } }, { status: 201 });
    }));
    render(<CustomAgentsView workspaceId={designWorkspace} connections={[{ id: "conn-1", label: "Team OpenAI", status: "ready" } as never]} />);
    await screen.findByText("No employees");
    expect(screen.queryByRole("heading", { name: "Define the role" })).toBeNull();

    hire();
    expect(document.activeElement).toBe(screen.getByLabelText("Name"));
    expect(screen.getByRole("heading", { name: "Define the role" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Set boundaries" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Review the hire" })).toBeTruthy();
    expect(screen.getByText("Step 1 of 3")).toBeTruthy();
    expect(screen.getByText("Step 3 of 3")).toBeTruthy();
    const review = screen.getByRole("heading", { name: "Review the hire" }).closest("section") as HTMLElement;
    expect(within(review).getByText("Not named yet · AI employee")).toBeTruthy();
    expect(within(review).getByText("None required")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create employee" }).hasAttribute("disabled")).toBe(true);

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Finance Auditor" } });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "finance" } });
    fireEvent.change(screen.getByLabelText("Instructions"), { target: { value: "Review approved invoices." } });
    fireEvent.change(screen.getByLabelText("Coding model"), { target: { value: "gpt-review" } });
    fireEvent.change(screen.getByLabelText("Model connection"), { target: { value: "conn-1" } });
    fireEvent.change(screen.getByLabelText("Default repository"), { target: { value: "https://github.com/example/books" } });
    fireEvent.change(screen.getByLabelText(/^Required deliverables/), { target: { value: "reports/a.md\nreports/b.md" } });
    expect(screen.queryByRole("radiogroup", { name: "Agent access" })).toBeNull();

    expect(within(review).getByText("Finance Auditor · Finance")).toBeTruthy();
    expect(within(review).getByText("workspace default · gpt-review · chat deployment default")).toBeTruthy();
    expect(within(review).getByText("Team OpenAI")).toBeTruthy();
    expect(within(review).getByText("https://github.com/example/books")).toBeTruthy();
    expect(within(review).getByText("2 required paths")).toBeTruthy();
    expect(within(review).getByText("Interactive tasks and automated runs require human approval.")).toBeTruthy();
    expect(within(review).getByText(/opens its first conversation; it does not start a computer or run/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    await screen.findByText("Employee created.");
    expect(body?.config).toEqual({
      name: "Finance Auditor", instructions: "Review approved invoices.", roleTemplateId: "finance", department: "finance",
      codingModel: "gpt-review", connectionId: "conn-1", defaultRepoUrl: "https://github.com/example/books", expectedDeliverables: ["reports/a.md", "reports/b.md"],
    });
    expect(body?.config).not.toHaveProperty("access");
    expect(body?.config).not.toHaveProperty("approvalPolicy");
    expect(body?.config).not.toHaveProperty("toolScopes");
    expect(body?.config).not.toHaveProperty("avatar");
  });

  it("previews the look being chosen for a new hire and saves it as look fields only", async () => {
    let body: { config: Record<string, unknown> } | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ agents: [] });
      body = JSON.parse(String(init.body));
      return Response.json({ agent: { id: "new-1", slug: "scout", version: 1, config: body?.config } }, { status: 201 });
    }));
    render(<CustomAgentsView />);
    await screen.findByText("No employees");
    hire();
    const customize = screen.getByText("Customize").closest("details") as HTMLDetailsElement;
    expect(customize.open).toBe(false);
    fireEvent.click(screen.getByText("Customize"));
    expect(customize.open).toBe(true);
    const picker = within(customize).getByRole("group", { name: "Avatar" });
    fireEvent.click(screen.getByRole("button", { name: "Sleepy" }));
    expect(picker.querySelector('svg.shiba-agent-mascot[data-eyes="sleepy"]')).toBeTruthy();
    expect(formPreview()?.getAttribute("data-eyes")).toBe("sleepy");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Scout" } });
    fireEvent.change(screen.getByLabelText("Instructions"), { target: { value: "Look around." } });
    fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    await screen.findByText("Employee created.");
    expect(body?.config).toMatchObject({ look: { eyes: "sleepy" } });
    expect(body?.config).not.toHaveProperty("avatar");
  });

  it("shows a saved avatar choice on the card and the edit preview, and keeps it through an edit", async () => {
    const avatar = { kind: "variant", variant: "coder", color: "#2c3e6b" } as const;
    const agent: CustomAgentWire = { id: "eng-1", slug: "builder", version: 4, config: {
      name: "Builder", instructions: "Build.", harness: "opencode", roleTemplateId: "engineering", avatar,
      // A stale look must not win over the saved avatar.
      look: { shape: "round", color: "#f4e2c4", eyes: "sleepy", acc: "none" } } };
    let patched: { config: Record<string, unknown>; expectedVersion: number } | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        patched = JSON.parse(String(init.body));
        return Response.json({ agent: { ...agent, version: 5, config: patched?.config } });
      }
      return Response.json({ agents: [agent] });
    }));
    render(<CustomAgentsView />);
    const list = await screen.findByRole("list", { name: "Saved employees" });
    const drawn = (root: Element) => root.querySelector("svg.shiba-agent-mascot");
    // Variant "coder" draws its own eyes and glyph at the chosen coat, not the stale look.
    for (const root of [within(list).getByRole("list", { name: "Engineering" })]) {
      expect(drawn(root)?.getAttribute("data-eyes")).toBe("code");
      expect(drawn(root)?.getAttribute("data-color")).toBe("#2c3e6b");
      expect(drawn(root)?.getAttribute("data-acc")).toBe("wrench");
    }
    await chooseCardAction("Builder", "Edit employee");
    expect(formPreview()?.getAttribute("data-eyes")).toBe("code");
    expect(formPreview()?.getAttribute("data-color")).toBe("#2c3e6b");
    fireEvent.click(screen.getByText("Customize"));
    expect(within(screen.getByText("Customize").closest("details") as HTMLElement).getByText(/saved avatar, which takes precedence over this look/)).toBeTruthy();
    // Picking a look while a saved avatar exists does not repaint the preview...
    fireEvent.click(screen.getByRole("button", { name: "Sleepy" }));
    expect(formPreview()?.getAttribute("data-eyes")).toBe("code");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Builder Prime" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Employee updated.");
    // ...and the save carries the avatar forward untouched.
    expect(patched?.expectedVersion).toBe(4);
    expect(patched?.config.avatar).toEqual(avatar);
    expect(patched?.config.name).toBe("Builder Prime");
  });

  it("does not show the saved-avatar note for a new hire or an employee without a saved avatar", async () => {
    const plain: CustomAgentWire = { id: "w-1", slug: "writer", version: 1, config: { name: "Writer", instructions: "Write.", harness: "opencode" } };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ agents: [plain] })));
    render(<CustomAgentsView />);
    await screen.findByRole("list", { name: "Saved employees" });
    expect(screen.queryByText(/saved avatar, which takes precedence/)).toBeNull();
    await chooseCardAction("Writer", "Edit employee");
    expect(screen.queryByText(/saved avatar, which takes precedence/)).toBeNull();
  });

  it("shows a row as text when nothing can open it", async () => {
    stubWorkspaceDirectory([scopedAgent("Solo")]);
    render(<CustomAgentsView />);
    await screen.findByText("Solo");
    expect(screen.queryByRole("button", { name: /^Solo/ })).toBeNull();
  });

  it("opens an employee found by department, and never while an edit is in progress", async () => {
    const mk = (id: string, name: string, department: "finance" | "engineering"): CustomAgentWire => ({ id, slug: id, version: 1, config: { name, instructions: "Work.", harness: "opencode", department } });
    stubWorkspaceDirectory([mk("a", "Ledger", "finance"), mk("b", "Tally", "finance"), mk("c", "Builder", "engineering")]);
    const onOpenEmployee = vi.fn();
    render(<CustomAgentsView onOpenEmployee={onOpenEmployee} />);
    await screen.findByText("Ledger");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search employees" }), { target: { value: "engineering" } });
    fireEvent.click(screen.getByRole("button", { name: "Builder" }));
    expect(onOpenEmployee).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "c" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search employees" }), { target: { value: "" } });
    expect(listed()).toEqual({ Finance: ["Ledger", "Tally"], Engineering: ["Builder"] });
    await chooseCardAction("Ledger", "Edit employee");
    // The edit form replaces the list, so no employee can be opened in the middle of an edit.
    expect(screen.getByRole("heading", { name: "Edit employee" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ledger" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to Agents" }));
    expect((screen.getByRole("button", { name: "Ledger" }) as HTMLButtonElement).disabled).toBe(false);
    expect(onOpenEmployee).toHaveBeenCalledTimes(1);
  });
});

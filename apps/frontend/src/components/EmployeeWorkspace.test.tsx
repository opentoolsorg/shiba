// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EmployeeWorkspace } from "./EmployeeWorkspace";
import type { CustomAgentWire } from "./CustomAgentsView";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const boss: CustomAgentWire = { id: "boss-1", slug: "boss", version: 1, config: { name: "Boss", instructions: "Lead.", harness: "opencode" } };
const agent: CustomAgentWire = { id: "fin-1", slug: "finance-clerk", version: 2, config: { name: "Ledger", title: "AP Clerk", instructions: "Review approved invoices.", harness: "opencode", roleTemplateId: "finance", department: "finance", codingModel: "gpt-review", expectedDeliverables: ["report.pdf"], reportsTo: { kind: "agent", agentId: "boss-1" } } };

function stubPolicy() {
  const fetchMock = vi.fn(async () => Response.json({ toolScopes: ["mcp:shiba:gmail"], grants: [{ capabilityId: "mcp:shiba:gmail", resourceId: "inbox", lifecycle: "active" }, { capabilityId: "mcp:shiba:gmail", resourceId: "old", lifecycle: "revoked" }] }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("EmployeeWorkspace", () => {
  it("shows the header and switches tabs with proper tab semantics", () => {
    render(<EmployeeWorkspace employee={agent} employees={[boss, agent]} onOpenConversation={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Ledger" })).toBeTruthy();
    // Department matches the role label here, so it is not repeated.
    expect(screen.queryByText("finance department")).toBeNull();
    expect(screen.getAllByRole("tab")).toHaveLength(9);
    expect(screen.getByRole("tab", { name: "Conversation" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "Role & workflow" }));
    expect(screen.getByRole("tab", { name: "Role & workflow" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Review approved invoices.")).toBeTruthy();
    expect(screen.getByText("report.pdf")).toBeTruthy();
    expect(screen.getByText("gpt-review")).toBeTruthy();
    expect(screen.getByText("Boss")).toBeTruthy();
    const selected = screen.getByRole("tab", { name: "Role & workflow" });
    selected.focus();
    fireEvent.keyDown(selected, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Recent work" }).getAttribute("aria-selected")).toBe("true");
  });

  it("opens the conversation through the callback", () => {
    const onOpenConversation = vi.fn();
    render(<EmployeeWorkspace employee={agent} onOpenConversation={onOpenConversation} />);
    fireEvent.click(screen.getByRole("button", { name: "Open conversation" }));
    expect(onOpenConversation).toHaveBeenCalledWith("fin-1");
  });

  it("lists only active tool grants and offers Tool policy when the callback exists", async () => {
    const fetchMock = stubPolicy();
    const onOpenToolPolicy = vi.fn();
    render(<EmployeeWorkspace employee={agent} onOpenToolPolicy={onOpenToolPolicy} />);
    fireEvent.click(screen.getByRole("tab", { name: "Tools" }));
    await screen.findByText("gmail · inbox");
    expect(screen.queryByText("gmail · old")).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("/api/employee-tools/fin-1/policy", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Manage in Tool policy" }));
    expect(onOpenToolPolicy).toHaveBeenCalledWith("fin-1");
  });

  it("hides Tool policy and explains where grants live when the callback is absent or in a team workspace", async () => {
    const fetchMock = stubPolicy();
    const { unmount } = render(<EmployeeWorkspace employee={agent} />);
    fireEvent.click(screen.getByRole("tab", { name: "Tools" }));
    await screen.findByText("gmail · inbox");
    expect(screen.queryByRole("button", { name: "Manage in Tool policy" })).toBeNull();
    expect(screen.getByText("Tool grants are managed in a personal workspace.")).toBeTruthy();
    unmount();
    fetchMock.mockClear();
    render(<EmployeeWorkspace employee={agent} workspaceId="ws-1" onOpenToolPolicy={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Tools" }));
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
    render(<EmployeeWorkspace employee={agent} onOpenToolPolicy={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Tools" }));
    expect((await screen.findByRole("list", { name: "Active tools" })).textContent).toBe("gmail · inbox · Off");
    const list = await screen.findByRole("list", { name: "MCP tool assignments" });
    for (const label of ["Tool unreviewed", "Server unhealthy", "Off"]) expect(within(list).getAllByText(label).length).toBeGreaterThan(0);
  });

  it("never pairs an opened employee with another workspace after a switch while Tools is open", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json({ ok: true, workspaceId: "ws-1", employeeId: agent.id, employeeVersion: 1, actorId: "me", truncated: false, grants: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<EmployeeWorkspace employee={agent} workspaceId="ws-1" />);
    fireEvent.click(screen.getByRole("tab", { name: "Tools" }));
    await screen.findByText("No shared app account is granted to you for this employee.");
    fetchMock.mockClear();
    view.rerender(<EmployeeWorkspace employee={agent} workspaceId="ws-2" />);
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
    render(<EmployeeWorkspace employee={agent} onOpenToolPolicy={onOpenToolPolicy} />);
    fireEvent.click(screen.getByRole("tab", { name: "Tools" }));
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
    render(<EmployeeWorkspace employee={agent} />);
    await screen.findByText(/3 granted, ungranted tools require approval/);
    fireEvent.click(screen.getByRole("tab", { name: "Tools" }));
    expect(within(await screen.findByRole("list", { name: "Active tools" })).getAllByRole("listitem")).toHaveLength(3);
  });

  it("counts MCP and app grants in the header and does not call a page with only those grants empty", async () => {
    const ready = `mcp:shiba:ext_${"a".repeat(12)}_${"b".repeat(16)}`;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      toolScopes: [ready],
      grants: [{ capabilityId: ready, resourceId: "repo-a", lifecycle: "active" }],
      externalCapabilities: [{ capabilityId: ready, label: "Docs · search", effect: "approval_required", resourceArguments: ["repo"] }],
      externalResourceArguments: { [ready]: "repo" },
    })));
    render(<EmployeeWorkspace employee={agent} />);
    await screen.findByText(/1 granted, ungranted tools require approval/);
    fireEvent.click(screen.getByRole("tab", { name: "Tools" }));
    await screen.findByRole("list", { name: "MCP tool assignments" });
    expect(screen.queryByText("No active tool grants are configured.")).toBeNull();
  });

  it("says no MCP tool is granted or assignable, and keeps the link usable without a callback", async () => {
    stubPolicy();
    render(<EmployeeWorkspace employee={agent} />);
    fireEvent.click(screen.getByRole("tab", { name: "Tools" }));
    await screen.findByText("No MCP tools are granted to this employee.");
    expect(screen.getByText(/No tool can be assigned yet/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Assign MCP tools" }).getAttribute("href")).toContain("employee=fin-1");
  });

  it("states an unavailable policy without implying access", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 500 })));
    render(<EmployeeWorkspace employee={agent} />);
    fireEvent.click(screen.getByRole("tab", { name: "Tools" }));
    await screen.findByText("Tool policy is unavailable; no tool access is implied.");
  });

  it("offers the Outputs link-out only when wired", () => {
    const onOpenOutputs = vi.fn();
    const { rerender } = render(<EmployeeWorkspace employee={agent} onOpenOutputs={onOpenOutputs} />);
    fireEvent.click(screen.getByRole("tab", { name: "Outputs" }));
    expect(screen.getByText("Outputs and handoffs are listed in the Outputs page.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open outputs" }));
    expect(onOpenOutputs).toHaveBeenCalledWith("fin-1");
    rerender(<EmployeeWorkspace employee={agent} />);
    expect(screen.queryByRole("button", { name: "Open outputs" })).toBeNull();
  });
});

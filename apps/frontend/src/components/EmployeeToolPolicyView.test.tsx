// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EMPLOYEE_TOOL_NAMES } from "@shiba/shared";
import { EmployeeToolPolicyView } from "./EmployeeToolPolicyView";

const json = (body: unknown, status = 200) => Response.json(body, { status });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("EmployeeToolPolicyView", () => {
  it("grants registered app actions only for selected owned connections, preserving versioned policy", async () => {
    const writes: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/v1/employees") return json({ agents: [{ id: "employee-1", slug: "sales", version: 3, config: { name: "Sales" } }] });
      if (url === "/api/agents") return json({ principals: [] });
      if (url === "/api/whoami") return json({ agent: "owner@example.test" });
      if (url === "/api/employee-tools/approvals") return json({ approvals: [] });
      if (url.startsWith("/api/integrations/provider/connections")) return json({ ok: true, provider: "openconnector", connections: [{ id: "owned-hubspot", providerKey: "hubspot", provider: "openconnector", identityLabel: "Sales account", executionReady: true }, { id: "owned-github", providerKey: "github", provider: "openconnector", executionReady: true }] });
      if (url.endsWith("/policy") && init?.method === "PUT") { writes.push(JSON.parse(String(init.body))); return json({ ok: true }); }
      if (url.endsWith("/policy")) return json({ employeeVersion: 3, toolScopes: [], grants: [] });
      return json({ error: "unexpected" }, 500);
    }));
    render(<EmployeeToolPolicyView />);
    fireEvent.click(await screen.findByLabelText(/Discover actions in selected apps/));
    fireEvent.click(await screen.findByLabelText(/hubspot · Sales account/));
    expect(screen.queryByRole("textbox", { name: /connected app/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save grants" }));
    await screen.findByText(/Policy saved/);
    expect(writes).toEqual([{ expectedVersion: 3, actorId: "owner@example.test", role: "member", resourcesByCapability: { "mcp:shiba:integrations.search_actions": ["hubspot"] }, integrationConnectionIds: { hubspot: "owned-hubspot" } }]);
    expect(screen.getByText(/Unsupported schemas and transports fail closed/)).toBeTruthy();
  });

  it.each(["missing", "ambiguous", "unready"])("refuses a %s app connection while allowing revocation", async (state) => {
    const writes: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/v1/employees") return json({ agents: [{ id: "employee-1", slug: "sales", version: 1, config: { name: "Sales" } }] });
      if (url === "/api/agents") return json({ principals: [] });
      if (url === "/api/whoami") return json({ agent: "owner@example.test" });
      if (url === "/api/employee-tools/approvals") return json({ approvals: [] });
      if (url.startsWith("/api/integrations/provider/connections")) return json({ ok: true, provider: "openconnector", connections: state === "ambiguous" ? [{ id: "one", providerKey: "former-app", provider: "openconnector", executionReady: true }, { id: "two", providerKey: "former-app", provider: "openconnector", executionReady: true }] : state === "unready" ? [{ id: "old-consent", providerKey: "former-app", provider: "openconnector", executionReady: false, unavailableReason: "Consent generation unavailable" }] : [] });
      if (url.endsWith("/policy") && init?.method === "PUT") { writes.push(JSON.parse(String(init.body))); return json({ ok: true }); }
      if (url.endsWith("/policy")) return json({ employeeVersion: 1, toolScopes: ["mcp:shiba:integrations.execute"], grants: [{ subjectType: "actor", subjectId: "owner@example.test", capabilityId: "mcp:shiba:integrations.execute", resourceId: "former-app", lifecycle: "active" }] });
      return json({ error: "unexpected" }, 500);
    }));
    render(<EmployeeToolPolicyView />);
    expect(await screen.findByText(/Saved connection unavailable: former-app/)).toBeTruthy();
    if (state === "ambiguous") expect(screen.getByText(/Multiple accounts for one app cannot be selected/)).toBeTruthy();
    if (state === "unready") { expect((screen.getByLabelText("former-app · Employee actions unavailable") as HTMLInputElement).disabled).toBe(true); expect(screen.getByText("Consent generation unavailable")).toBeTruthy(); }
    fireEvent.click(screen.getByRole("button", { name: "Save grants" }));
    expect(await screen.findByText(/No catalog-only app can be granted/)).toBeTruthy();
    expect(writes).toHaveLength(0);
    fireEvent.click(screen.getByLabelText(/Run actions in selected apps/));
    fireEvent.click(screen.getByRole("button", { name: "Revoke all grants" }));
    await screen.findByText(/All tool grants revoked/);
    expect(writes[0]?.resourcesByCapability).toEqual({});
  });
  it("saves reviewed MCP resource grants and routes external consent through the owner dispatch action", async () => {
    const capabilityId = `mcp:shiba:ext_${"a".repeat(12)}_${"b".repeat(16)}`;
    let version = 1;
    const writes: Array<{ url: string; body: Record<string, unknown> }> = [];
    let approvals = [{ approvalId: "external-approval", employeeId: "server-1", employeeVersion: 1, actorId: "owner@example.test", action: "write_record",
      payload: { record: "record-1", text: "Frozen write" }, status: "pending", createdAt: 1, expiresAt: 99_999_999_999,
      employeeContext: { employeeId: "employee-1", employeeVersion: 2, executionContextId: "web:owner:session", resourceIds: ["record-1"] } }];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input); const method = init?.method ?? "GET";
      if (url === "/api/v1/employees") return json({ agents: [{ id: "employee-1", slug: "crm", version, config: { name: "CRM reader" } }] });
      if (url === "/api/agents") return json({ principals: [] });
      if (url === "/api/whoami") return json({ agent: "owner@example.test", auth: "better-auth" });
      if (url === "/api/employee-tools/approvals") return json({ approvals });
      if (url.endsWith("/policy") && method === "GET") return json({ employeeVersion: version, toolScopes: [], grants: [], externalCapabilities: [{
        capabilityId, tool: capabilityId.slice("mcp:shiba:".length), label: "Fixture CRM · read_record", schemaVersion: "c".repeat(64), resourceArguments: ["record"], effect: "read",
      }] });
      if (url.endsWith("/policy") && method === "PUT") { writes.push({ url, body: JSON.parse(String(init?.body)) }); version++; return json({ ok: true }); }
      if (url === "/api/v1/mcp/servers/server-1/approvals/external-approval" && method === "POST") {
        writes.push({ url, body: JSON.parse(String(init?.body)) }); approvals = []; return json({ dispatch: { status: "succeeded" } });
      }
      return json({ error: `Unexpected ${method} ${url}` }, 500);
    }));
    render(<EmployeeToolPolicyView />);
    fireEvent.click(await screen.findByLabelText("Fixture CRM · read_record · read"));
    fireEvent.change(screen.getByLabelText("Exact resource values for Fixture CRM · read_record"), { target: { value: "record-1\nrecord-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save grants" }));
    await screen.findByText(/Policy saved/);
    expect(writes[0]?.body).toMatchObject({ actorId: "owner@example.test", role: "member", resourcesByCapability: { [capabilityId]: ["record-1", "record-2"] }, externalResourceArguments: { [capabilityId]: "record" }, externalSchemaVersions: { [capabilityId]: "c".repeat(64) } });
    fireEvent.click(screen.getByRole("button", { name: "Approve exact payload" }));
    await screen.findByText(/Exact MCP payload approved and dispatched/);
    expect(writes[1]).toEqual({ url: "/api/v1/mcp/servers/server-1/approvals/external-approval", body: { approved: true } });
    expect(screen.queryByText(/Frozen write/)).toBeNull();
  });

  describe("employee intent link", () => {
    const stubTwoEmployees = (calls: { method: string; url: string }[]) => vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/v1/employees") return json({ agents: [{ id: "employee-1", slug: "sales", version: 1, config: { name: "Sales" } }, { id: "employee-2", slug: "ops", version: 1, config: { name: "Ops" } }] });
      if (url === "/api/agents") return json({ principals: [] });
      if (url === "/api/whoami") return json({ agent: "owner@example.test" });
      if (url === "/api/employee-tools/approvals") return json({ approvals: [] });
      if (url.startsWith("/api/integrations/provider/connections")) return json({ ok: true, provider: "openconnector", connections: [] });
      if (url.endsWith("/policy")) { calls.push({ method: init?.method ?? "GET", url }); return json(init?.method === "PUT" ? { ok: true } : { employeeVersion: 1, toolScopes: [], grants: [] }); }
      return json({ error: "unexpected" }, 500);
    }));
    const selected = () => (screen.getByLabelText("Employee") as HTMLSelectElement).value;
    const waitForSelected = (id: string) => waitFor(() => expect(selected()).toBe(id));
    const goTo = async (search: string) => { window.history.replaceState(null, "", `/custom-agents/${search}`); await act(async () => { window.dispatchEvent(new PopStateEvent("popstate")); }); };
    const saveTarget = async (calls: { method: string; url: string }[]) => {
      fireEvent.click(await screen.findByRole("button", { name: "Revoke all grants" }));
      await screen.findByText(/All tool grants revoked/);
      return calls.filter((call) => call.method === "PUT").map((call) => call.url);
    };
    afterEach(() => window.history.replaceState(null, "", "/"));

    it("preselects the employee named by ?employee=", async () => {
      const calls: { method: string; url: string }[] = [];
      stubTwoEmployees(calls);
      window.history.replaceState(null, "", "/custom-agents/?tab=employee-tools&employee=employee-2");
      render(<EmployeeToolPolicyView />);
      await waitForSelected("employee-2");
      expect(calls.map((call) => call.url)).toEqual(["/api/employee-tools/employee-2/policy"]);
      expect(screen.queryByText(/not available to you/)).toBeNull();
    });

    it("keeps an unknown ?employee= from selecting anyone, leaves the address alone and keeps Save disabled until an employee is chosen", async () => {
      const calls: { method: string; url: string }[] = [];
      stubTwoEmployees(calls);
      window.history.replaceState(null, "", "/custom-agents/?tab=employee-tools&employee=cag-other-workspace");
      render(<EmployeeToolPolicyView />);
      await screen.findByText(/not available to you/);
      expect(calls).toEqual([]);
      expect(selected()).toBe("");
      expect(new URLSearchParams(window.location.search).get("employee")).toBe("cag-other-workspace");
      expect((screen.getByRole("button", { name: "Revoke all grants" }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(screen.getByLabelText("Employee"), { target: { value: "employee-2" } });
      await waitForSelected("employee-2");
      expect(calls.map((call) => call.url)).toEqual(["/api/employee-tools/employee-2/policy"]);
      expect(new URLSearchParams(window.location.search).get("employee")).toBe("employee-2");
    });

    it.each([["?tab=employee-tools&employee=employee-1&employee=employee-2"], ["?tab=employee-tools&employee="]])("an ambiguous or empty employee request %s selects no one and keeps Save disabled", async (search) => {
      const calls: { method: string; url: string }[] = [];
      stubTwoEmployees(calls);
      window.history.replaceState(null, "", `/custom-agents/${search}`);
      render(<EmployeeToolPolicyView />);
      await screen.findByText(/not available to you/);
      expect(calls).toEqual([]);
      expect(selected()).toBe("");
      expect(window.location.search).toBe(search);
      expect((screen.getByRole("button", { name: "Revoke all grants" }) as HTMLButtonElement).disabled).toBe(true);
    });

    it("lets the in-app request win over the URL", async () => {
      stubTwoEmployees([]);
      window.history.replaceState(null, "", "/custom-agents/?tab=employee-tools&employee=employee-2");
      render(<EmployeeToolPolicyView initialEmployeeId="employee-1" />);
      await waitForSelected("employee-1");
      expect(new URLSearchParams(window.location.search).get("employee")).toBe("employee-1");
    });

    it("carries an in-app request into the address so a reload saves to the same employee", async () => {
      const calls: { method: string; url: string }[] = [];
      stubTwoEmployees(calls);
      window.history.replaceState(null, "", "/custom-agents/?tab=employee-tools");
      const first = render(<EmployeeToolPolicyView initialEmployeeId="employee-2" />);
      await waitForSelected("employee-2");
      expect(window.location.pathname + window.location.search).toBe("/custom-agents/?tab=employee-tools&employee=employee-2");
      first.unmount();
      calls.length = 0;
      render(<EmployeeToolPolicyView />);
      await waitForSelected("employee-2");
      expect(await saveTarget(calls)).toEqual(["/api/employee-tools/employee-2/policy"]);
    });

    it("writes the chosen employee to the address and follows Back and Forward, saving to the one shown", async () => {
      const calls: { method: string; url: string }[] = [];
      stubTwoEmployees(calls);
      window.history.replaceState(null, "", "/custom-agents/?tab=employee-tools");
      render(<EmployeeToolPolicyView />);
      await waitForSelected("employee-1");
      expect(new URLSearchParams(window.location.search).get("employee")).toBe("employee-1");
      fireEvent.change(screen.getByLabelText("Employee"), { target: { value: "employee-2" } });
      await waitFor(() => expect(calls.at(-1)?.url).toBe("/api/employee-tools/employee-2/policy"));
      expect(new URLSearchParams(window.location.search).get("employee")).toBe("employee-2");
      await goTo("?tab=employee-tools&employee=employee-1");
      await waitForSelected("employee-1");
      await waitFor(() => expect(calls.at(-1)?.url).toBe("/api/employee-tools/employee-1/policy"));
      expect(await saveTarget(calls)).toEqual(["/api/employee-tools/employee-1/policy"]);
      await goTo("?tab=employee-tools&employee=employee-2");
      await waitForSelected("employee-2");
      await waitFor(() => expect(calls.at(-1)?.url).toBe("/api/employee-tools/employee-2/policy"));
      calls.length = 0;
      expect(await saveTarget(calls)).toEqual(["/api/employee-tools/employee-2/policy"]);
    });

    it("ignores a history entry that names an employee outside the directory", async () => {
      stubTwoEmployees([]);
      window.history.replaceState(null, "", "/custom-agents/?tab=employee-tools&employee=employee-2");
      render(<EmployeeToolPolicyView />);
      await waitForSelected("employee-2");
      await goTo("?tab=employee-tools&employee=cag-elsewhere");
      expect(selected()).toBe("employee-2");
    });
  });

  it("refreshes action rules from level responses after a delayed rule save and an Off transition", async () => {
    const capabilityId = "mcp:shiba:integrations.execute";
    let level = "auto", rule = "ask";
    let finishRule!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { finishRule = resolve; });
    const levels = () => [{ capabilityId, tool: "integrations.execute", level, allowedLevels: ["ask", "auto", "off"], defaultLevel: "ask", recentApprovals: 0, suggestStanding: false }];
    const appRules = () => [{ kind: "money", level: rule, locked: false }];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/v1/employees") return json({ agents: [{ id: "employee-1", slug: "sales", version: 1, config: { name: "Sales" } }] });
      if (url === "/api/agents") return json({ principals: [] });
      if (url === "/api/whoami") return json({ agent: "owner@example.test" });
      if (url.startsWith("/api/employee-tools/approvals")) return json({ approvals: [] });
      if (url.startsWith("/api/integrations/provider/connections")) return json({ ok: true, provider: "openconnector", connections: [] });
      if (url.endsWith("/policy")) return json({ employeeVersion: 1, toolScopes: [], grants: [], levels: levels(), appRules: appRules() });
      if (url.endsWith("/levels")) {
        const body = JSON.parse(String(init?.body));
        if (body.capabilityId.endsWith(":money")) { rule = body.level; return pending; }
        level = body.level;
        return json({ levels: levels(), appRules: appRules() });
      }
      return json({ error: "unexpected" }, 500);
    }));
    render(<EmployeeToolPolicyView />);
    const money = await screen.findByRole("switch", { name: /Ask first:.*money/i });
    expect(money.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(money);
    await waitFor(() => expect(rule).toBe("auto"));
    const group = screen.getByRole("radiogroup", { name: "Approval level for Run actions in selected apps" });
    fireEvent.click([...group.querySelectorAll("button")].find((button) => button.textContent === "Off")!);
    await screen.findByText("Run actions in selected apps is now Off.");
    await act(async () => { finishRule(json({ appRules: appRules() })); });
    fireEvent.click([...group.querySelectorAll("button")].find((button) => button.textContent === "Auto")!);
    expect((await screen.findByRole("switch", { name: /Ask first:.*money/i })).getAttribute("aria-checked")).toBe("false");
  });

  it("sets per-tool levels, offers the standing-approval suggestion and Always allow, and lists approval history", async () => {
    const writes: Array<{ url: string; body: Record<string, unknown> }> = [];
    const level = (tool: string, current: string, allowedLevels: string[], extra: Record<string, unknown> = {}) => ({ capabilityId: `mcp:shiba:${tool}`, tool, level: current, allowedLevels, defaultLevel: current, recentApprovals: 0, suggestStanding: false, ...extra });
    let levels = [level("run_status", "ask", ["ask", "auto", "off"], { defaultLevel: "auto", recentApprovals: 2, suggestStanding: true }), level("queue_run", "ask", ["ask", "off"])];
    let approvals = [{ approvalId: "eap-1", employeeId: "employee-1", employeeVersion: 2, actorId: "agent-a", action: "run_status", resourceId: "run-1", payload: { runId: "run-1" }, status: "pending", createdAt: 1, expiresAt: 99_999_999_999 },
      { approvalId: "eap-2", employeeId: "employee-1", employeeVersion: 2, actorId: "agent-a", action: "queue_run", resourceId: "https://github.com/acme/demo", payload: { task: "x" }, status: "pending", createdAt: 1, expiresAt: 99_999_999_999 }];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input); const method = init?.method ?? "GET";
      if (url === "/api/v1/employees") return json({ agents: [{ id: "employee-1", slug: "scout", version: 2, config: { name: "Scout" } }] });
      if (url === "/api/agents") return json({ principals: [] });
      if (url === "/api/whoami") return json({ agent: "owner@example.test" });
      if (url === "/api/employee-tools/approvals") return json({ approvals });
      if (url === "/api/employee-tools/approvals?view=history") return json({ approvals: [{ approvalId: "eap-0", employeeId: "employee-1", employeeVersion: 2, actorId: "agent-a", action: "send_email", payload: { mailbox: "ops" }, status: "approved", createdAt: 1, expiresAt: 2, decidedBy: "owner@example.test", decidedAt: 1, levelAtDecision: "ask", levelAtExecution: "auto" }] });
      if (url.startsWith("/api/integrations/provider/connections")) return json({ ok: true, provider: "openconnector", connections: [] });
      if (url.endsWith("/policy") && method === "GET") return json({ employeeVersion: 2, toolScopes: [], grants: [], levels });
      if (url.endsWith("/levels") && method === "PUT") {
        const body = JSON.parse(String(init?.body)); writes.push({ url, body });
        levels = levels.map((item) => item.capabilityId === body.capabilityId ? { ...item, level: body.level, suggestStanding: false } : item);
        return json({ ok: true, levels });
      }
      if (url.startsWith("/api/employee-tools/approvals/") && method === "POST") {
        writes.push({ url, body: JSON.parse(String(init?.body)) }); approvals = approvals.filter((item) => !url.endsWith(item.approvalId)); return json({ ok: true, status: "approved", level: "auto" });
      }
      return json({ error: `Unexpected ${method} ${url}` }, 500);
    }));
    render(<EmployeeToolPolicyView />);
    const queueGroup = await screen.findByRole("radiogroup", { name: "Approval level for Queue a coding run" });
    expect((queueGroup.querySelector("[aria-checked='true']") as HTMLButtonElement).textContent).toBe("Ask");
    expect(([...queueGroup.querySelectorAll("button")].find((button) => button.textContent === "Auto") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/approved this 2 times in the last 14 days/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Switch to Auto" }));
    await screen.findByText("Read run status is now Auto.");
    expect(writes[0]).toEqual({ url: "/api/employee-tools/employee-1/levels", body: { capabilityId: "mcp:shiba:run_status", level: "auto" } });
    expect(screen.queryByText(/approved this 2 times/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve and always allow" })).toBeNull();
    const readGroup = screen.getByRole("radiogroup", { name: "Approval level for Read run status" });
    fireEvent.click(readGroup.querySelector("button")!);
    await screen.findByText("Read run status is now Ask.");
    expect(screen.getAllByRole("button", { name: "Approve and always allow" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Approve and always allow" }));
    await screen.findByText(/run_status now runs on Auto/);
    expect(writes[2]).toEqual({ url: "/api/employee-tools/approvals/eap-1", body: { employeeId: "employee-1", approved: true, alwaysApprove: true } });
    expect(screen.getByText("Approval history")).toBeTruthy();
    expect(screen.getByText("Ask → Auto")).toBeTruthy();
  });

  it("sets the level for asking other employees from its own row", async () => {
    const writes: Array<{ url: string; body: Record<string, unknown> }> = [];
    let levels = [{ capabilityId: "mcp:shiba:delegate_agent", tool: "delegate_agent", level: "auto", allowedLevels: ["ask", "auto", "off"], defaultLevel: "auto", recentApprovals: 0, suggestStanding: false }];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input); const method = init?.method ?? "GET";
      if (url === "/api/v1/employees") return json({ agents: [{ id: "employee-1", slug: "scout", version: 2, config: { name: "Scout" } }] });
      if (url === "/api/agents") return json({ principals: [] });
      if (url === "/api/whoami") return json({ agent: "owner@example.test" });
      if (url === "/api/employee-tools/approvals") return json({ approvals: [{ approvalId: "eap-delegation", employeeId: "employee-1", employeeVersion: 2, actorId: "owner@example.test", action: "delegate_agent", resourceId: "employee-2", payload: { kind: "employee_delegation" }, status: "pending", createdAt: 1, expiresAt: 99_999_999_999 }] });
      if (url === "/api/employee-tools/approvals?view=history") return json({ approvals: [] });
      if (url.startsWith("/api/integrations/provider/connections")) return json({ ok: true, provider: "openconnector", connections: [] });
      if (url.endsWith("/policy") && method === "GET") return json({ employeeVersion: 2, toolScopes: [], grants: [], levels });
      if (url.endsWith("/levels") && method === "PUT") {
        const body = JSON.parse(String(init?.body)); writes.push({ url, body });
        levels = levels.map((item) => item.capabilityId === body.capabilityId ? { ...item, level: body.level } : item);
        return json({ ok: true, levels });
      }
      return json({ error: `Unexpected ${method} ${url}` }, 500);
    }));
    render(<EmployeeToolPolicyView />);
    const group = await screen.findByRole("radiogroup", { name: "Approval level for asking other employees" });
    expect((group.querySelector("[aria-checked='true']") as HTMLButtonElement).textContent).toBe("Auto");
    fireEvent.click([...group.querySelectorAll("button")].find((button) => button.textContent === "Ask")!);
    await screen.findByText("Ask other employees is now Ask.");
    expect(writes).toEqual([{ url: "/api/employee-tools/employee-1/levels", body: { capabilityId: "mcp:shiba:delegate_agent", level: "ask" } }]);
    await screen.findByText("delegate_agent · owner@example.test");
    expect(screen.getByRole("button", { name: "Approve exact payload" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve and always allow" })).toBeNull();
  });

  it("selects Gmail resources from owner-discovered metadata and submits only checked message IDs", async () => {
    let version = 1;
    const writes: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input); const method = init?.method ?? "GET";
      if (url === "/api/v1/employees") return json({ agents: [{ id: "employee-1", slug: "researcher", version, config: { name: "Researcher" } }] });
      if (url === "/api/agents") return json({ principals: [{ principal: "owner@example.test", scopes: [], created: 1, live: true }] });
      if (url === "/api/whoami") return json({ agent: "owner@example.test", auth: "better-auth" });
      if (url === "/api/employee-tools/approvals") return json({ approvals: [] });
      if (url.startsWith("/api/connections/gmail/resources?")) return json({ results: [{ messageId: "msg_selected", threadId: "thread_context", from: "sender@example.test", subject: "Quarterly plan", date: "Wed, 1 Oct 2026 12:00:00 +0000" }] });
      if (url.endsWith("/policy") && method === "GET") return json({ employeeVersion: version, toolScopes: [], grants: [] });
      if (url.endsWith("/policy") && method === "PUT") { writes.push(JSON.parse(String(init?.body)) as Record<string, unknown>); version++; return json({ ok: true, employeeVersion: version }); }
      return json({ error: `Unexpected ${method} ${url}` }, 500);
    }));

    render(<EmployeeToolPolicyView />);
    fireEvent.click(await screen.findByLabelText(/Read selected Gmail messages/));
    fireEvent.change(screen.getByLabelText("Search connected Gmail"), { target: { value: "from:sender@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Search Gmail" }));
    fireEvent.click(await screen.findByLabelText(/Quarterly plan/));
    expect(screen.getByText(/Selected:/).textContent).toContain("msg_selected");
    fireEvent.click(screen.getByRole("button", { name: "Save grants" }));
    await screen.findByText(/Policy saved/);
    expect(writes[0]?.resourcesByCapability).toEqual({ "mcp:shiba:gmail_read": ["msg_selected"] });
    expect(screen.getByText(/Gmail grants select exact messages/)).toBeTruthy();
  });

  it("loads real API state, configures exact resources, and decides a pending exact-payload approval", async () => {
    let policyVersion = 1;
    let grants: Array<{ subjectType: string; subjectId: string; capabilityId: string; resourceId: string; lifecycle: string }> = [];
    let approvals = [{ approvalId: "approval-1", employeeId: "employee-1", employeeVersion: 1, actorId: "researcher", action: "queue_run", resourceId: "https://github.com/acme/app", payload: { repoUrl: "https://github.com/acme/app", task: "Review dependency updates" }, status: "pending", createdAt: 10, expiresAt: 99_999_999_999 }];
    const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input); const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined;
      requests.push({ url, method, body });
      if (url === "/api/v1/employees") return json({ agents: [{ id: "employee-1", slug: "researcher", version: policyVersion, config: { name: "Researcher" } }] });
      if (url === "/api/agents") return json({ principals: [{ principal: "researcher", scopes: ["sandbox:exec"], created: 1, live: true }] });
      if (url === "/api/whoami") return json({ agent: "owner@example.test", auth: "better-auth" });
      if (url === "/api/employee-tools/approvals" && method === "GET") return json({ approvals });
      if (url === "/api/employee-tools/approvals/approval-1" && method === "POST") { approvals = []; return json({ ok: true, status: body?.approved ? "approved" : "denied" }); }
      if (url.endsWith("/policy") && method === "GET") return json({ employeeVersion: policyVersion, toolScopes: grants.map((grant) => grant.capabilityId), grants });
      if (url.endsWith("/policy") && method === "PUT") {
        expect(body).toMatchObject({ actorId: "owner@example.test", role: "member", expectedVersion: policyVersion });
        const resourceMap = body?.resourcesByCapability as Record<string, string[]>;
        grants = Object.entries(resourceMap).flatMap(([capabilityId, values]) => values.flatMap((resourceId) => [
          { subjectType: "workspace", subjectId: "workspace", capabilityId, resourceId, lifecycle: "active" },
          { subjectType: "actor", subjectId: "owner@example.test", capabilityId, resourceId, lifecycle: "active" },
          { subjectType: "role", subjectId: "member", capabilityId, resourceId, lifecycle: "active" },
        ]));
        policyVersion += 1;
        return json({ ok: true, employeeVersion: policyVersion });
      }
      return json({ error: `Unexpected ${method} ${url}` }, 500);
    }));

    render(<EmployeeToolPolicyView />);
    expect(await screen.findByText(/Review dependency updates/)).toBeTruthy();
    expect((screen.getByLabelText("Actor identity") as HTMLSelectElement).value).toBe("owner@example.test");
    fireEvent.click(screen.getByLabelText(/Queue a coding run/));
    fireEvent.change(screen.getByLabelText(/Allowed repository url values/), { target: { value: "https://github.com/acme/app" } });
    fireEvent.click(screen.getByRole("button", { name: "Save grants" }));
    await screen.findByText(/Policy saved/);
    expect(requests.find((request) => request.method === "PUT")?.body?.resourcesByCapability).toEqual({ "mcp:shiba:queue_run": ["https://github.com/acme/app"] });

    fireEvent.click(screen.getByRole("button", { name: "Approve exact payload" }));
    await waitFor(() => expect(screen.queryByText(/Review dependency updates/)).toBeNull());
    expect(requests.find((request) => request.url.endsWith("/approval-1"))?.body).toEqual({ employeeId: "employee-1", approved: true });
    expect(screen.getByText(/can retry the same call/)).toBeTruthy();
    expect(screen.getByText(/do not constrain shell\/CLI tools/)).toBeTruthy();
  });

  it("offers every tool that the Worker registers for an employee, so a save keeps each one", async () => {
    const writes: Array<{ resourcesByCapability: Record<string, string[]> }> = [];
    const all = EMPLOYEE_TOOL_NAMES.map((name) => `mcp:shiba:${name}`).sort();
    const resourceFor = (id: string) => id.includes("integrations.") ? "github" : "one";
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/v1/employees") return json({ agents: [{ id: "employee-1", slug: "all", version: 1, config: { name: "All" } }] });
      if (url === "/api/agents") return json({ principals: [] });
      if (url === "/api/whoami") return json({ agent: "owner@example.test" });
      if (url.startsWith("/api/employee-tools/approvals")) return json({ approvals: [] });
      if (url.startsWith("/api/integrations/provider/connections")) return json({ ok: true, provider: "openconnector", connections: [{ id: "owned-github", providerKey: "github", provider: "openconnector", executionReady: true }] });
      if (url.endsWith("/policy") && init?.method === "PUT") { writes.push(JSON.parse(String(init.body))); return json({ ok: true }); }
      if (url.endsWith("/policy")) return json({ employeeVersion: 1, toolScopes: all, grants: all.map((capabilityId) => ({ subjectType: "actor", subjectId: "owner@example.test", capabilityId, resourceId: resourceFor(capabilityId), lifecycle: "active" })) });
      return json({ error: "unexpected" }, 500);
    }));
    render(<EmployeeToolPolicyView />);
    await screen.findAllByLabelText(/^github/);
    fireEvent.click(await screen.findByRole("button", { name: "Save grants" }));
    await screen.findByText(/Policy saved/);
    expect(Object.keys(writes[0]!.resourcesByCapability).sort()).toEqual(all);
  });

  it("grants the notes and task tools with the workspace resource and their own scopes", async () => {
    const writes: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/v1/employees") return json({ agents: [{ id: "employee-1", slug: "writer", version: 1, config: { name: "Writer" } }] });
      if (url === "/api/agents") return json({ principals: [] });
      if (url === "/api/whoami") return json({ agent: "owner@example.test" });
      if (url === "/api/employee-tools/approvals") return json({ approvals: [] });
      if (url.startsWith("/api/integrations/provider/connections")) return json({ ok: true, provider: "openconnector", connections: [] });
      if (url.endsWith("/policy") && init?.method === "PUT") { writes.push(JSON.parse(String(init.body))); return json({ ok: true }); }
      if (url.endsWith("/policy")) return json({ employeeVersion: 1, toolScopes: [], grants: [], levels: [
        { capabilityId: "mcp:shiba:notes_write", tool: "notes_write", level: "ask", allowedLevels: ["ask", "auto", "off"], defaultLevel: "ask", recentApprovals: 0, suggestStanding: false },
      ] });
      return json({ error: "unexpected" }, 500);
    }));
    render(<EmployeeToolPolicyView />);
    expect(await screen.findByRole("checkbox", { name: /List workspace notes/ })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /Read workspace notes/ })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /Comment on workspace tasks/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /Read workspace notes/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Edit workspace notes/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Create workspace tasks/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save grants" }));
    await screen.findByText(/Policy saved/);
    expect(writes).toEqual([{
      expectedVersion: 1, actorId: "owner@example.test", role: "member",
      resourcesByCapability: { "mcp:shiba:notes_read": ["workspace"], "mcp:shiba:notes_write": ["workspace"], "mcp:shiba:tasks_create": ["workspace"] },
    }]);
  });
});

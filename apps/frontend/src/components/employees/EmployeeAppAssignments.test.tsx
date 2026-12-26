// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PersonalEmployeeApps, TeamEmployeeAppLevel, TeamEmployeeApps } from "./EmployeeAppAssignments";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const grant = (capabilityId: string, resourceId: string) => ({ capabilityId, resourceId, lifecycle: "active" });
const connection = (providerKey: string, extra: Record<string, unknown> = {}) => ({ id: `${providerKey}-1`, providerKey, provider: "openconnector", executionReady: true, ...extra });

describe("PersonalEmployeeApps", () => {
  it("shows each granted app with its permissions and connection state, and says connected is not permitted", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, provider: "openconnector", connections: [connection("hubspot"), connection("github", { executionReady: false, unavailableReason: "Reconnect GitHub." })] })));
    const policy = { toolScopes: ["mcp:shiba:integrations.search_actions", "mcp:shiba:integrations.execute"], grants: [grant("mcp:shiba:integrations.execute", "hubspot"), grant("mcp:shiba:integrations.search_actions", "github"), grant("mcp:shiba:integrations.execute", "slack")] };
    render(<PersonalEmployeeApps employeeId="emp-1" policy={policy} />);
    const list = await screen.findByRole("list", { name: "App assignments" });
    const row = (name: string) => within(within(list).getAllByRole("listitem").find((item) => item.textContent?.startsWith(name)) as HTMLElement);
    expect(row("hubspot").getByText("Connected")).toBeTruthy();
    expect(row("hubspot").getByText(/Run actions/)).toBeTruthy();
    expect(row("github").getByText("Needs reconnecting")).toBeTruthy();
    expect(row("github").getByText(/Reconnect GitHub\./)).toBeTruthy();
    expect(row("slack").getByText("Not connected")).toBeTruthy();
    expect(screen.getAllByText(/Connected is not permitted/).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Manage app grants" }).getAttribute("href")).toBe("/custom-agents/?tab=employee-tools&employee=emp-1");
  });

  it("takes over only an unmodified primary click on Manage app grants", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, provider: "openconnector", connections: [] })));
    const open = vi.fn();
    render(<PersonalEmployeeApps employeeId="emp-1" policy={{ toolScopes: [], grants: [] }} onOpenToolPolicy={open} />);
    const link = await screen.findByRole("link", { name: "Manage app grants" });
    fireEvent.click(link, { ctrlKey: true });
    fireEvent.click(link, { metaKey: true });
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(link);
    expect(open).toHaveBeenCalledWith("emp-1");
  });

  it("states that connections could not be read instead of implying access", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 500 })));
    render(<PersonalEmployeeApps employeeId="emp-1" policy={{ toolScopes: ["mcp:shiba:integrations.execute"], grants: [grant("mcp:shiba:integrations.execute", "hubspot")] }} />);
    expect((await screen.findByText("Unknown")).textContent).toBe("Unknown");
    expect(screen.getByText(/No access is implied/)).toBeTruthy();
  });

  it("says no app grants exist", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, provider: "openconnector", connections: [connection("hubspot")] })));
    render(<PersonalEmployeeApps employeeId="emp-1" policy={{ toolScopes: [], grants: [] }} />);
    await screen.findByText("No app grants are configured for this employee.");
  });
});

describe("TeamEmployeeApps", () => {
  const listed = (grants: unknown[]) => ({ ok: true, workspaceId: "tw_1", employeeId: "emp-1", employeeVersion: 2, actorId: "me@example.test", truncated: false, grants });
  const one = (status: string, extra: Record<string, unknown> = {}) => ({ id: "wcg_1", version: 1, providerKey: "github", employeeId: "emp-1", employeeVersion: 2, actorId: "me@example.test", actorMembershipVersion: 1, permissions: ["discover", "execute"], status, ...extra });

  it("lists only the grants the route returns for the viewing actor, sends the workspace header, and shows readiness", async () => {
    const fetchMock = vi.fn(async () => Response.json(listed([one("ready")])));
    vi.stubGlobal("fetch", fetchMock);
    render(<TeamEmployeeApps employeeId="emp-1" workspaceId="tw_1" />);
    const list = await screen.findByRole("list", { name: "Shared app grants" });
    expect(list.textContent).toContain("github");
    expect(list.textContent).not.toContain("Team GitHub");
    expect(list.textContent).toContain("Ready");
    expect(list.textContent).toContain("Discover actions, Run actions");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/workspace-integrations/employees/emp-1/grants");
    expect(new Headers(init.headers).get("X-Shiba-Workspace")).toBe("tw_1");
    expect(screen.getByRole("link", { name: "Open shared accounts" }).getAttribute("href")).toBe("/settings/?tab=integrations");
  });

  it.each([["connection_unavailable", "Needs reconnecting"], ["connection_replaced", "Connection replaced"], ["employee_changed", "Employee changed"], ["authority_changed", "Authority changed"]])("shows %s as %s", async (status, label) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(listed([one(status)]))));
    render(<TeamEmployeeApps employeeId="emp-1" workspaceId="tw_1" />);
    expect((await screen.findByRole("list", { name: "Shared app grants" })).textContent).toContain(label);
  });

  it("says when nothing is granted, and when the route refuses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(listed([]))));
    const first = render(<TeamEmployeeApps employeeId="emp-1" workspaceId="tw_1" />);
    await screen.findByText("No shared app account is granted to you for this employee.");
    first.unmount();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Not found." }, { status: 404 })));
    render(<TeamEmployeeApps employeeId="emp-1" workspaceId="tw_1" />);
    await screen.findByText("Shared app grants are unavailable; no access is implied.");
  });

  it("refuses a response for another workspace or employee", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...listed([one("ready")]), workspaceId: "tw_other" })));
    render(<TeamEmployeeApps employeeId="emp-1" workspaceId="tw_1" />);
    await screen.findByText("Shared app grants are unavailable; no access is implied.");
  });

  it("says when the list was cut short", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...listed([one("ready")]), truncated: true })));
    render(<TeamEmployeeApps employeeId="emp-1" workspaceId="tw_1" />);
    await screen.findByText(/Only the first 1 grants are shown/);
  });

  describe("revoke", () => {
    const withRevoke = (grants: unknown[], canRevoke = true) => ({ ...listed(grants), canRevoke });
    const stub = (responses: Array<() => Response>) => {
      const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => (responses.shift() ?? (() => Response.json(withRevoke([]))))());
      vi.stubGlobal("fetch", fetchMock);
      return fetchMock;
    };

    it("asks for confirmation, revokes by grant id and version, then refreshes the list", async () => {
      const fetchMock = stub([() => Response.json(withRevoke([one("ready")])), () => Response.json({ ok: true, workspaceId: "tw_1", grantId: "wcg_1", version: 2 }), () => Response.json(withRevoke([]))]);
      render(<TeamEmployeeApps employeeId="emp-1" workspaceId="tw_1" />);
      fireEvent.click(await screen.findByRole("button", { name: "Revoke github grant" }));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      fireEvent.click(within(screen.getByRole("group", { name: "Confirm revoking github" })).getByRole("button", { name: "Confirm revoke" }));
      await screen.findByText("No shared app account is granted to you for this employee.");
      const [url, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
      expect(url).toBe("/api/workspace-integrations/grants/wcg_1/revoke");
      expect(init.method).toBe("POST");
      expect(JSON.parse(String(init.body))).toEqual({ expectedGrantVersion: 1 });
      expect(new Headers(init.headers).get("X-Shiba-Workspace")).toBe("tw_1");
      expect(screen.getByRole("status").textContent).toContain("Revoked github access");
    });

    it("cancel revokes nothing, and a changed grant answers 409 and refreshes without claiming success", async () => {
      const fetchMock = stub([() => Response.json(withRevoke([one("ready")])), () => Response.json({ error: "workspace_grant_changed" }, { status: 409 }), () => Response.json(withRevoke([one("ready", { version: 2 })]))]);
      render(<TeamEmployeeApps employeeId="emp-1" workspaceId="tw_1" />);
      fireEvent.click(await screen.findByRole("button", { name: "Revoke github grant" }));
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole("button", { name: "Revoke github grant" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
      expect((await screen.findByRole("alert")).textContent).toContain("nothing was revoked");
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
      expect(screen.queryByText(/Revoked github access/)).toBeNull();
      expect(screen.getByRole("list", { name: "Shared app grants" })).toBeTruthy();
    });

    it("shows no revoke control to someone who could not revoke in the grant editor", async () => {
      stub([() => Response.json(withRevoke([one("ready")], false))]);
      render(<TeamEmployeeApps employeeId="emp-1" workspaceId="tw_1" />);
      await screen.findByRole("list", { name: "Shared app grants" });
      expect(screen.queryByRole("button", { name: /Revoke/ })).toBeNull();
    });
  });
});

describe("TeamEmployeeAppLevel", () => {
  const levels = (level: string) => Response.json({ ok: true, levels: [{ capabilityId: "mcp:shiba:run_status", level: "ask" }, { capabilityId: "mcp:shiba:integrations.execute", level }] });
  const stub = (...replies: Response[]) => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => replies.shift() ?? new Response("no", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  const show = (canManage = true) => render(<TeamEmployeeAppLevel employeeId="emp-1" workspaceId="tw_1" canManage={canManage} />);
  const checked = async () => (await screen.findByRole("radio", { checked: true })).textContent;

  it("shows the saved level, and saves another one in this workspace", async () => {
    const fetchMock = stub(levels("auto"), levels("ask"));
    show();
    expect(await checked()).toContain("Auto");
    fireEvent.click(screen.getByRole("radio", { name: /^Ask/ }));
    expect(screen.getByRole("status").textContent).toBe("Saving…");
    await screen.findByText("Saved.");
    expect(await checked()).toContain("Ask");
    const calls = fetchMock.mock.calls.map(([url, init]) => [init?.method ?? "GET", url, new Headers(init?.headers).get("X-Shiba-Workspace")]);
    expect(calls).toEqual([["GET", "/api/employee-tools/emp-1/policy", "tw_1"], ["PUT", "/api/employee-tools/emp-1/levels", "tw_1"]]);
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1]!.body))).toEqual({ capabilityId: "mcp:shiba:integrations.execute", level: "ask" });
  });

  it("saves one kind of action that waits on Auto, and shows the saved value when the save fails", async () => {
    const rules = (money: string) => ({ appRules: [{ kind: "money", level: money, locked: false }, { kind: "delete", level: "ask", locked: true }] });
    const fetchMock = stub(Response.json({ ok: true, levels: [{ capabilityId: "mcp:shiba:integrations.execute", level: "auto" }], ...rules("ask") }),
      Response.json({ ok: true, ...rules("auto") }), Response.json({ error: "employee_tool_level_changed" }, { status: 409 }), Response.json({ ok: true, ...rules("auto") }));
    show();
    const money = await screen.findByRole("switch", { name: "Ask first: Money" });
    expect(money.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("switch", { name: "Ask first: Delete and cancel" }).matches(":disabled,[aria-disabled=true]")).toBe(true);
    expect(screen.getByText("Only a workspace owner or admin can turn off the approvals that are on by default.")).toBeTruthy();
    fireEvent.click(money);
    await waitFor(() => expect(money.getAttribute("aria-checked")).toBe("false"));
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1]!.body))).toEqual({ capabilityId: "mcp:shiba:integrations.execute:money", level: "auto" });
    await waitFor(() => expect(money.matches(":disabled,[aria-disabled=true]")).toBe(false));
    fireEvent.click(money);
    expect((await screen.findByRole("alert")).textContent).toContain("The change was not confirmed");
    expect(money.getAttribute("aria-checked")).toBe("false");
  });

  it.each([true, false])("only offers Auto when the current policy allows it (owner: %s)", async (owner) => {
    const fetchMock = stub(Response.json({ ok: true, levels: [{ capabilityId: "mcp:shiba:integrations.execute", level: "ask", allowedLevels: owner ? ["ask", "auto", "off"] : ["ask", "off"] }] }), levels("auto"));
    show();
    const auto = await screen.findByRole("radio", { name: /^Auto/ });
    expect(auto.matches(":disabled,[aria-disabled=true]")).toBe(!owner);
    if (owner) {
      fireEvent.click(auto);
      await screen.findByText("Saved.");
      expect(await checked()).toContain("Auto");
    } else {
      expect(await checked()).toContain("Ask");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it("does not crash or adopt a malformed rule save or recovery response", async () => {
    const rules = { appRules: [{ kind: "money", level: "ask", locked: false }] };
    const fetchMock = stub(Response.json({ ok: true, levels: [{ capabilityId: "mcp:shiba:integrations.execute", level: "auto" }], ...rules }),
      new Response('{"appRules":[', { status: 200 }), Response.json({ appRules: [{ kind: "money", level: "invalid", locked: false }] }));
    show();
    const money = await screen.findByRole("switch", { name: "Ask first: Money" });
    fireEvent.click(money);
    await screen.findByText(/change was not confirmed/);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(money.getAttribute("aria-checked")).toBe("true");
    expect(await checked()).toContain("Auto");
  });

  it("does not let a delayed recovery read overwrite a newer saved Off level", async () => {
    let release!: (value: Response) => void;
    const stale = new Promise<Response>((resolve) => { release = resolve; });
    const replies = [Promise.resolve(levels("auto")), Promise.resolve(Response.json({ error: "failed" }, { status: 409 })), stale, Promise.resolve(levels("off"))];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => replies.shift() ?? new Response("no", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    show();
    fireEvent.click(await screen.findByRole("radio", { name: /^Ask/ }));
    await screen.findByRole("alert");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    fireEvent.click(screen.getByRole("radio", { name: /^Off/ }));
    await screen.findByText("Saved.");
    expect(await checked()).toContain("Off");
    expect(fetchMock.mock.calls[2]?.[1]?.signal?.aborted).toBe(true);
    await act(async () => { release(levels("auto")); await stale; });
    expect(await checked()).toContain("Off");
  });

  it.each(["save", "recovery"])("ignores a delayed rule %s response after switching to Off", async (stage) => {
    const rules = { appRules: [{ kind: "money", level: "ask", locked: false }] };
    const auto = Response.json({ ok: true, levels: [{ capabilityId: "mcp:shiba:integrations.execute", level: "auto" }], ...rules });
    let release!: (value: Response) => void;
    const stale = new Promise<Response>((resolve) => { release = resolve; });
    const replies = [Promise.resolve(auto), ...(stage === "recovery" ? [Promise.resolve(Response.json({ error: "failed" }, { status: 409 }))] : []), stale, Promise.resolve(levels("off"))];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => replies.shift() ?? new Response("no", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    show();
    fireEvent.click(await screen.findByRole("switch", { name: "Ask first: Money" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(stage === "save" ? 2 : 3));
    fireEvent.click(screen.getByRole("radio", { name: /^Off/ }));
    await screen.findByText("Saved.");
    expect(await checked()).toContain("Off");
    await waitFor(() => expect(fetchMock.mock.calls[stage === "save" ? 1 : 2]?.[1]?.signal?.aborted).toBe(true));
    await act(async () => { release(Response.json(rules)); await stale; });
    expect(await checked()).toContain("Off");
    expect(screen.queryByRole("switch", { name: "Ask first: Money" })).toBeNull();
  });

  it("only shows the level to a person who cannot manage the employee", async () => {
    stub(levels("off"));
    show(false);
    expect(await screen.findByText("Only a person who can manage this employee can change this.")).toBeTruthy();
    expect(screen.getByText(/cannot use connected apps/)).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("reads the saved level again when a save fails", async () => {
    stub(levels("auto"), Response.json({ error: "employee_tool_level_changed" }, { status: 409 }), levels("off"));
    show();
    fireEvent.click(await screen.findByRole("radio", { name: /^Ask/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("The change was not confirmed");
    await waitFor(async () => expect(await checked()).toContain("Off"));
  });

  it("does not guess a level that it cannot read, and reads it again on request", async () => {
    stub(Response.json({ ok: true, levels: [] }), levels("ask"));
    show();
    expect(await screen.findByText(/level is not available/)).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await checked()).toContain("Ask");
  });
});

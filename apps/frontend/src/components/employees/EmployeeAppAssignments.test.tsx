// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { PersonalEmployeeApps, TeamEmployeeApps } from "./EmployeeAppAssignments";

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
    expect(row("hubspot").getByText(/Execute with approval/)).toBeTruthy();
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
    expect(list.textContent).toContain("Discover actions, Execute with approval");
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
});

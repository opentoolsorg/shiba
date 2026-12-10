// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ConnectedComputer } from "@shiba/shared";
import { COMPUTER_FIXTURE_SCOPE, sharedComputerFixture } from "../shared-computer-fixtures";
import { RemoteAccessView } from "./RemoteAccessView";

type Call = { url: string; init?: RequestInit };

const paired: ConnectedComputer = {
  machineId: "m_1",
  hostname: "studio-mac",
  platform: "darwin-arm64",
  daemonVersion: "1.2.3",
  harnesses: ["claude"],
  status: "idle",
  lastHeartbeat: Date.now() - 90_000,
};

function stub(
  routes: Partial<{
    computers: () => Response;
    agents: () => Response;
    profiles: () => Response;
    rooms: () => Response;
    state: () => Response;
  }> = {},
) {
  const calls: Call[] = [];
  const shared = sharedComputerFixture();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.startsWith("/api/whoami")) return Response.json({ agent: "owner" });
      if (url === "/api/computers/revoke") return Response.json({ ok: true });
      if (url.startsWith("/api/computers")) return routes.computers?.() ?? Response.json({ computers: [paired] });
      if (url === "/api/custom-agents") return routes.agents?.() ?? Response.json({ agents: [{ id: "agent_1", name: "Ada" }] });
      if (url.includes("/browser-profiles")) {
        if (init?.method === "DELETE") return Response.json({ ok: true, revoked: 1 });
        return (
          routes.profiles?.() ??
          Response.json({ ok: true, profiles: [{ origin: "https://portal.example.com", revision: 2, updatedAt: Date.now() - 3_600_000 }] })
        );
      }
      if (url === "/api/collaboration/rooms") return routes.rooms?.() ?? Response.json({ rooms: [{ roomId: COMPUTER_FIXTURE_SCOPE.roomId, title: "Ops room" }] });
      if (url.includes("/api/shared-computers/state")) return routes.state?.() ?? Response.json(shared.state);
      if (url.endsWith("/stop")) return Response.json({ ok: true, stopped: true });
      return new Response(null, { status: 404 });
    }),
  );
  return calls;
}

const scoped = { workspaceId: COMPUTER_FIXTURE_SCOPE.workspaceId, actorId: COMPUTER_FIXTURE_SCOPE.actorId };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Computers list", () => {
  it("lists paired machines, shared computers and browser profiles in one list with state and last seen", async () => {
    stub();
    render(<RemoteAccessView {...scoped} />);
    const list = await screen.findByRole("list");
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(3));
    const text = list.textContent ?? "";
    expect(text).toContain("studio-mac");
    expect(text).toMatch(/seen 1m ago/);
    expect(text).toContain("Ops room");
    expect(text).toMatch(/draft/i);
    expect(text).toContain("https://portal.example.com");
    expect(text).toMatch(/updated 1h ago/);
    expect(text).toContain("Ada");
  });

  it("revokes a paired machine through the existing revoke route", async () => {
    const calls = stub();
    render(<RemoteAccessView />);
    const row = await screen.findByLabelText("Paired computer studio-mac");
    fireEvent.click(within(row).getByRole("button", { name: "Revoke" }));
    fireEvent.click(within(row).getByRole("button", { name: "Confirm revoke" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/computers/revoke")).toBe(true));
    const call = calls.find((c) => c.url === "/api/computers/revoke")!;
    expect(call.init?.method).toBe("POST");
    expect(JSON.parse(String(call.init?.body))).toEqual({ machineId: "m_1" });
  });

  it("revokes one browser profile origin through the existing employee route", async () => {
    const calls = stub({ computers: () => Response.json({ computers: [] }) });
    render(<RemoteAccessView workspaceId={scoped.workspaceId} />);
    const row = await screen.findByLabelText("Browser profile https://portal.example.com for Ada");
    fireEvent.click(within(row).getByRole("button", { name: "Revoke" }));
    fireEvent.click(within(row).getByRole("button", { name: "Confirm revoke" }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === "DELETE")).toBe(true));
    const del = calls.find((c) => c.init?.method === "DELETE")!;
    expect(del.url).toBe("/api/custom-agents/agent_1/browser-profiles?origin=https%3A%2F%2Fportal.example.com");
    expect((del.init?.headers as Record<string, string>)["X-Shiba-Workspace"]).toBe(scoped.workspaceId);
  });

  it("stops a shared computer through the existing stop route and never calls a start, fund, lease, input or capture route", async () => {
    const calls = stub({ computers: () => Response.json({ computers: [] }), agents: () => Response.json({ agents: [] }) });
    render(<RemoteAccessView {...scoped} />);
    const row = await screen.findByLabelText("Shared computer in Ops room");
    fireEvent.click(within(row).getByRole("button", { name: "Stop" }));
    fireEvent.click(within(row).getByRole("button", { name: "Confirm stop" }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/stop"))).toBe(true));
    const stop = calls.find((c) => c.url.endsWith("/stop"))!;
    expect(stop.url).toMatch(/^\/api\/shared-computers\/sessions\/scs_[a-f0-9]{32}\/stop$/);
    expect(JSON.parse(String(stop.init?.body))).toEqual({ expectedVersion: 1 });
    expect((stop.init?.headers as Record<string, string>)["X-Shiba-Workspace"]).toBe(scoped.workspaceId);
    expect(calls.some((c) => /\/(prepare|fund|start|lease|input|capture|frame)$/.test(c.url))).toBe(false);
    expect(calls.some((c) => c.url === "/api/computers/pairing-token")).toBe(false);
  });

  it("offers no stop action when the viewer cannot stop the session", async () => {
    const shared = sharedComputerFixture();
    shared.state.sessions[0] = { ...shared.session, canStop: false };
    stub({ computers: () => Response.json({ computers: [] }), agents: () => Response.json({ agents: [] }), state: () => Response.json(shared.state) });
    render(<RemoteAccessView {...scoped} />);
    const row = await screen.findByLabelText("Shared computer in Ops room");
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it("does not list shared computers for a workspace the response does not belong to", async () => {
    const other = sharedComputerFixture();
    other.state.workspaceId = `ws_${"9".repeat(24)}`;
    stub({ computers: () => Response.json({ computers: [] }), agents: () => Response.json({ agents: [] }), state: () => Response.json(other.state) });
    render(<RemoteAccessView {...scoped} />);
    await waitFor(() => expect(screen.getByText(/Shared computers: None of the lookups succeeded/)).toBeTruthy());
    expect(screen.queryByLabelText("Shared computer in Ops room")).toBeNull();
  });

  it("sends the active workspace header on every workspace-scoped read", async () => {
    const calls = stub();
    render(<RemoteAccessView {...scoped} />);
    await screen.findByLabelText("Shared computer in Ops room");
    const scopedCalls = calls.filter((c) => /^\/api\/(collaboration|custom-agents|shared-computers)/.test(c.url));
    expect(scopedCalls.length).toBeGreaterThan(2);
    for (const call of scopedCalls) {
      expect((call.init?.headers as Record<string, string>)["X-Shiba-Workspace"]).toBe(scoped.workspaceId);
    }
  });

  it("skips the shared-computer lookup outside a team workspace", async () => {
    const calls = stub();
    render(<RemoteAccessView />);
    await screen.findByLabelText("Browser profile https://portal.example.com for Ada");
    expect(calls.some((c) => c.url.startsWith("/api/collaboration") || c.url.startsWith("/api/shared-computers"))).toBe(false);
  });

  it("shows the empty state when nothing is paired, shared or stored", async () => {
    stub({ computers: () => Response.json({ computers: [] }), agents: () => Response.json({ agents: [] }), rooms: () => Response.json({ rooms: [] }) });
    render(<RemoteAccessView {...scoped} />);
    await waitFor(() => expect(screen.getByText(/No computers paired/i)).toBeTruthy());
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("shows a loading state before the first reads settle", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<RemoteAccessView {...scoped} />);
    expect(screen.getByText("Loading fleet…")).toBeTruthy();
    expect(screen.queryByText(/No computers paired/i)).toBeNull();
  });

  it("reports a failed source without hiding the others, and retries", async () => {
    let failing = true;
    stub({ agents: () => (failing ? new Response(null, { status: 500 }) : Response.json({ agents: [] })) });
    render(<RemoteAccessView />);
    await screen.findByText(/Browser profiles: GET \/api\/custom-agents failed with 500/);
    expect(screen.getByText("studio-mac")).toBeTruthy();
    failing = false;
    const alert = screen.getByText(/Browser profiles:/).closest("[role=alert]") as HTMLElement;
    fireEvent.click(within(alert).getByRole("button"));
    await waitFor(() => expect(screen.queryByText(/Browser profiles:/)).toBeNull());
  });

  it("shows a failed state when the paired fleet cannot be read", async () => {
    stub({ computers: () => new Response(null, { status: 500 }), agents: () => Response.json({ agents: [] }) });
    render(<RemoteAccessView />);
    await screen.findByText(/GET \/api\/computers failed with 500/);
    expect(screen.queryByText(/No computers paired/i)).toBeNull();
  });
});

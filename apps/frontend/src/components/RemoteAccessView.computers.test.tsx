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
    state: (url: string) => Response;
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
      if (url === "/api/custom-agents") return routes.agents?.() ?? Response.json({ agents: [{ id: "agent_1", slug: "ada", config: { name: "Ada" } }] });
      if (url.includes("/browser-profiles")) {
        if (init?.method === "DELETE") return Response.json({ ok: true, revoked: 1 });
        return (
          routes.profiles?.() ??
          Response.json({ ok: true, profiles: [{ origin: "https://portal.example.com", revision: 2, updatedAt: Date.now() - 3_600_000 }] })
        );
      }
      if (url === "/api/collaboration/rooms") return routes.rooms?.() ?? Response.json({ rooms: [{ roomId: COMPUTER_FIXTURE_SCOPE.roomId, title: "Ops room" }] });
      if (url.includes("/api/shared-computers/state")) return routes.state?.(url) ?? Response.json(shared.state);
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

  it("keeps the other rooms and says how many lookups failed when one room is rejected", async () => {
    const roomB = `room_${"b".repeat(24)}`;
    stub({
      computers: () => Response.json({ computers: [] }),
      agents: () => Response.json({ agents: [] }),
      rooms: () =>
        Response.json({
          rooms: [
            { roomId: COMPUTER_FIXTURE_SCOPE.roomId, title: "Ops room" },
            { roomId: roomB, title: "Broken room" },
          ],
        }),
    });
    const base = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes(`roomId=${roomB}`)) return new Response(null, { status: 500 });
        return base(input, init);
      }),
    );
    render(<RemoteAccessView {...scoped} />);
    await screen.findByLabelText("Shared computer in Ops room");
    expect(await screen.findByText(/1 lookup failed, so some items may be missing/)).toBeTruthy();
    expect(screen.queryByText(/No computers paired/i)).toBeNull();
  });

  it("lists at most 25 rooms and 50 employees and says what it left out", async () => {
    const calls = stub({
      computers: () => Response.json({ computers: [] }),
      rooms: () =>
        Response.json({
          rooms: Array.from({ length: 30 }, (_, i) => ({ roomId: `room_${String(i).padStart(24, "0")}`, title: `Room ${i}` })),
        }),
      agents: () => Response.json({ agents: Array.from({ length: 55 }, (_, i) => ({ id: `agent_${i}`, slug: `emp-${i}`, config: { name: `Emp ${i}` } })) }),
      state: (url) => {
        const roomId = new URL(url, "http://local").searchParams.get("roomId")!;
        const base = sharedComputerFixture();
        base.state.roomId = roomId;
        base.state.sessions = [{ ...base.session, roomId, contract: { ...base.session.contract, roomId } }];
        return Response.json(base.state);
      },
    });
    render(<RemoteAccessView {...scoped} />);
    expect(await screen.findByText("Showing the first 25 of 30 rooms; the rest are not listed here.")).toBeTruthy();
    expect(await screen.findByText("Showing the first 50 of 55 employees; the rest are not listed here.")).toBeTruthy();
    expect(calls.filter((c) => c.url.includes("/api/shared-computers/state"))).toHaveLength(25);
    expect(calls.filter((c) => c.url.endsWith("/browser-profiles") && c.init?.method !== "DELETE")).toHaveLength(50);
  });

  it("drops the previous workspace's rows and actions when the scope changes", async () => {
    const calls = stub({ computers: () => Response.json({ computers: [] }) });
    const view = render(<RemoteAccessView {...scoped} />);
    await screen.findByLabelText("Shared computer in Ops room");
    const otherWorkspace = `ws_${"1".repeat(24)}`;
    const before = calls.length;
    view.rerender(<RemoteAccessView workspaceId={otherWorkspace} actorId={scoped.actorId} />);
    expect(screen.queryByLabelText("Shared computer in Ops room")).toBeNull();
    expect(screen.queryByLabelText("Browser profile https://portal.example.com for Ada")).toBeNull();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    await waitFor(() => expect(calls.length).toBeGreaterThan(before));
    const reads = calls.slice(before).filter((c) => /^\/api\/(collaboration|custom-agents|shared-computers)/.test(c.url));
    expect(reads.length).toBeGreaterThan(0);
    for (const read of reads) expect((read.init?.headers as Record<string, string>)["X-Shiba-Workspace"]).toBe(otherWorkspace);
  });

  it("does not reload under a new scope when a stop finishes after the switch", async () => {
    const calls = stub({ computers: () => Response.json({ computers: [] }), agents: () => Response.json({ agents: [] }) });
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const base = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith("/stop")) await gate;
        return base(input, init);
      }),
    );
    const view = render(<RemoteAccessView {...scoped} />);
    const row = await screen.findByLabelText("Shared computer in Ops room");
    fireEvent.click(within(row).getByRole("button", { name: "Stop" }));
    fireEvent.click(within(row).getByRole("button", { name: "Confirm stop" }));
    const otherWorkspace = `ws_${"2".repeat(24)}`;
    view.rerender(<RemoteAccessView workspaceId={otherWorkspace} actorId={scoped.actorId} />);
    await waitFor(() => expect(calls.some((c) => (c.init?.headers as Record<string, string> | undefined)?.["X-Shiba-Workspace"] === otherWorkspace)).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const settled = calls.length;
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls.slice(settled).filter((c) => !c.url.endsWith("/stop"))).toEqual([]);
  });

  it("drops a revoked profile from the list even when the follow-up reload fails", async () => {
    let failing = false;
    stub({
      computers: () => Response.json({ computers: [] }),
      agents: () => (failing ? new Response(null, { status: 500 }) : Response.json({ agents: [{ id: "agent_1", slug: "ada", config: { name: "Ada" } }] })),
    });
    render(<RemoteAccessView workspaceId={scoped.workspaceId} />);
    const row = await screen.findByLabelText("Browser profile https://portal.example.com for Ada");
    failing = true;
    fireEvent.click(within(row).getByRole("button", { name: "Revoke" }));
    fireEvent.click(within(row).getByRole("button", { name: "Confirm revoke" }));
    await screen.findByText(/Browser profiles: GET \/api\/custom-agents failed with 500/);
    expect(screen.queryByLabelText("Browser profile https://portal.example.com for Ada")).toBeNull();
  });

  it("keeps the remaining rows under an error banner when a same-scope reload fails after ready", async () => {
    let failing = false;
    stub({
      computers: () => Response.json({ computers: [] }),
      agents: () => (failing ? new Response(null, { status: 500 }) : Response.json({ agents: [{ id: "agent_1", slug: "ada", config: { name: "Ada" } }] })),
      profiles: () =>
        Response.json({
          ok: true,
          profiles: [
            { origin: "https://portal.example.com", revision: 2, updatedAt: Date.now() },
            { origin: "https://other.example.com", revision: 1, updatedAt: Date.now() },
          ],
        }),
    });
    render(<RemoteAccessView workspaceId={scoped.workspaceId} />);
    const row = await screen.findByLabelText("Browser profile https://portal.example.com for Ada");
    failing = true;
    fireEvent.click(within(row).getByRole("button", { name: "Revoke" }));
    fireEvent.click(within(row).getByRole("button", { name: "Confirm revoke" }));
    await screen.findByText(/Browser profiles: GET \/api\/custom-agents failed with 500/);
    expect(screen.getByLabelText("Browser profile https://other.example.com for Ada")).toBeTruthy();
    expect(screen.queryByText(/No computers paired/i)).toBeNull();
  });

  it("shows a restricted note, not an error, when the deployment fleet is operator-only, and still lists workspace items", async () => {
    const calls = stub({ computers: () => new Response(JSON.stringify({ error: "Deployment operator required." }), { status: 403 }) });
    render(<RemoteAccessView {...scoped} />);
    await screen.findByLabelText("Shared computer in Ops room");
    expect(screen.getByLabelText("Browser profile https://portal.example.com for Ada")).toBeTruthy();
    expect(screen.getByText(/Paired computers are managed by deployment operators/)).toBeTruthy();
    expect(screen.queryByText(/GET \/api\/computers failed/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Add computer" })).toBeNull();
    expect(calls.some((c) => c.url === "/api/computers/pairing-token")).toBe(false);
  });

  it("shows a restricted empty state when nothing is listed for an operator-only member", async () => {
    stub({
      computers: () => Response.json({ code: "deployment_operator_required", error: "This feature requires a deployment operator." }, { status: 403 }),
      agents: () => Response.json({ agents: [] }),
      rooms: () => Response.json({ rooms: [] }),
    });
    render(<RemoteAccessView {...scoped} />);
    await screen.findByText("No shared computers or browser profiles");
    expect(screen.queryByText(/No computers paired/i)).toBeNull();
  });

  it("keeps the paired machines under the banner when a later fleet poll fails", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let failing = false;
      stub({ computers: () => (failing ? new Response(null, { status: 500 }) : Response.json({ computers: [paired] })), agents: () => Response.json({ agents: [] }) });
      render(<RemoteAccessView />);
      await screen.findByLabelText("Paired computer studio-mac");
      failing = true;
      await vi.advanceTimersByTimeAsync(10_500);
      await screen.findByText(/GET \/api\/computers failed with 500/);
      expect(screen.getByLabelText("Paired computer studio-mac")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("removes a revoked paired machine locally even when the follow-up reload fails", async () => {
    let failing = false;
    stub({ computers: () => (failing ? new Response(null, { status: 500 }) : Response.json({ computers: [paired] })), agents: () => Response.json({ agents: [] }) });
    render(<RemoteAccessView />);
    const row = await screen.findByLabelText("Paired computer studio-mac");
    failing = true;
    fireEvent.click(within(row).getByRole("button", { name: "Revoke" }));
    fireEvent.click(within(row).getByRole("button", { name: "Confirm revoke" }));
    await screen.findByText(/GET \/api\/computers failed with 500/);
    expect(screen.queryByLabelText("Paired computer studio-mac")).toBeNull();
  });

  it("names browser-profile rows from the real response shape (config.name), falling back to the slug", async () => {
    stub({
      computers: () => Response.json({ computers: [] }),
      agents: () => Response.json({ agents: [{ id: "cag_1", slug: "ada-slug", config: { name: "Ada Lovelace" } }, { id: "cag_2", slug: "grace-slug" }] }),
      profiles: () => Response.json({ ok: true, profiles: [{ origin: "https://a.example.com", revision: 1, updatedAt: Date.now() }] }),
    });
    render(<RemoteAccessView workspaceId={scoped.workspaceId} />);
    expect(await screen.findByLabelText("Browser profile https://a.example.com for Ada Lovelace")).toBeTruthy();
    expect(screen.getByLabelText("Browser profile https://a.example.com for grace-slug")).toBeTruthy();
  });

  it("shows an error, not the operator-only note, for a 403 that is not the app's operator denial", async () => {
    stub({ computers: () => new Response("<html>Access denied</html>", { status: 403 }), agents: () => Response.json({ agents: [] }), rooms: () => Response.json({ rooms: [] }) });
    render(<RemoteAccessView {...scoped} />);
    await screen.findByText(/GET \/api\/computers failed with 403/);
    expect(screen.queryByText(/managed by deployment operators/)).toBeNull();
  });

  it("labels paired machines as deployment-level when a workspace is selected, and not otherwise", async () => {
    stub();
    const scopedView = render(<RemoteAccessView {...scoped} />);
    const row = await screen.findByLabelText("Paired computer studio-mac");
    expect(within(row).getByText("deployment")).toBeTruthy();
    expect(screen.getByText("Deployment computers")).toBeTruthy();
    scopedView.unmount();
    stub();
    render(<RemoteAccessView />);
    const personal = await screen.findByLabelText("Paired computer studio-mac");
    expect(within(personal).queryByText("deployment")).toBeNull();
    expect(screen.queryByText("Deployment computers")).toBeNull();
  });
});

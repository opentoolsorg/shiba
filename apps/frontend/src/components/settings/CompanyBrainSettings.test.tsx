// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CompanyBrainSettings } from "./CompanyBrainSettings";

const WS = `ws_${"a".repeat(24)}`;
const SWITCH = /Let Shiba learn facts from this workspace's files, notes and synced chats/;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("CompanyBrainSettings", () => {
  it("renders nothing when the deployment has the company brain off", async () => {
    const fetcher = vi.fn(async () => Response.json({ error: "The company brain is off on this deployment." }, { status: 404 }));
    vi.stubGlobal("fetch", fetcher);
    const { container } = render(<CompanyBrainSettings workspaceId={WS} />);
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    await waitFor(() => expect(container.innerHTML).toBe(""));
  });

  it("shows members the switch read-only", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ enabled: false, canEdit: false })));
    render(<CompanyBrainSettings workspaceId={WS} />);
    const toggle = (await screen.findByRole("checkbox", { name: SWITCH })) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(toggle.disabled).toBe(true);
    expect(screen.getByText(/Only workspace owners and admins can change this/)).toBeTruthy();
  });

  it("saves an owner's change with the workspace selector", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ enabled: false, canEdit: true }))
      .mockResolvedValueOnce(Response.json({ enabled: true, canEdit: true }));
    vi.stubGlobal("fetch", fetcher);
    render(<CompanyBrainSettings workspaceId={WS} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: SWITCH }));
    await screen.findByText(/Company brain is on for this workspace. Review the facts it finds in Memory/);
    const [path, init] = fetcher.mock.calls[1] as [string, RequestInit];
    expect(path).toBe("/api/brain/settings");
    expect(init).toMatchObject({ method: "PUT", headers: { "Content-Type": "application/json", "X-Shiba-Workspace": WS } });
    expect(JSON.parse(String(init.body))).toEqual({ enabled: true });
    expect((screen.getByRole("checkbox", { name: SWITCH }) as HTMLInputElement).checked).toBe(true);
  });

  it("lets an owner add and remove a trusted source", async () => {
    const room = { kind: "room", id: "room_1", name: "#ops" };
    const listed = (sources: unknown[], candidates: unknown[]) => Response.json({ sources, candidates, canEdit: true });
    const calls: Array<{ path: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      if (path === "/api/brain/settings") return Response.json({ enabled: true, canEdit: true });
      if (init?.method !== "PUT") return listed([], [room]);
      const { trusted } = JSON.parse(String(init.body)) as { trusted: boolean };
      return trusted ? listed([{ ...room, addedBy: "ada", addedAt: 1 }], []) : listed([], [room]);
    }));
    render(<CompanyBrainSettings workspaceId={WS} />);
    expect(await screen.findByText("Facts from these sources are accepted without review. You can undo any of them.")).toBeTruthy();
    fireEvent.change(await screen.findByRole("combobox", { name: "Source to trust" }), { target: { value: "room:room_1" } });
    fireEvent.click(screen.getByRole("button", { name: "Trust" }));
    expect(await screen.findByText("Chat: #ops")).toBeTruthy();
    const added = calls.find((call) => call.init?.method === "PUT");
    expect(added?.path).toBe("/api/brain/settings/trusted");
    expect(added?.init?.headers).toMatchObject({ "X-Shiba-Workspace": WS });
    expect(JSON.parse(String(added?.init?.body))).toEqual({ kind: "room", id: "room_1", trusted: true });
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("No trusted sources. Every fact waits for review.")).toBeTruthy();
    expect(JSON.parse(String(calls.at(-1)?.init?.body))).toEqual({ kind: "room", id: "room_1", trusted: false });
  });

  it("offers Retry when the setting cannot be read right now", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: "The setting could not be read. Try again." }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ enabled: false, canEdit: true }));
    vi.stubGlobal("fetch", fetcher);
    render(<CompanyBrainSettings workspaceId={WS} />);
    expect(await screen.findByText(/The setting could not be read right now/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("checkbox", { name: SWITCH })).toBeTruthy();
  });

  it("says plainly when a save cannot reach Shiba", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ enabled: false, canEdit: true }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetcher);
    render(<CompanyBrainSettings workspaceId={WS} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: SWITCH }));
    expect((await screen.findByRole("alert")).textContent).toBe("Could not reach Shiba. Check your connection, then try again.");
    expect((screen.getByRole("checkbox", { name: SWITCH }) as HTMLInputElement).checked).toBe(false);
  });
});

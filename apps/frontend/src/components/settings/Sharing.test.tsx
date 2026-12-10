// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SharingSettings } from "./Sharing";

const WS = `ws_${"a".repeat(24)}`;
const basePolicy = { workspaceId: WS, publicLinksAllowed: true, guestInvitesAllowed: true, membersCanShare: true, defaultResourceAccess: null, version: 3 };
const label = "Members can share skills, MCP servers and connectors";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SharingSettings", () => {
  it("lets an owner or admin turn member sharing off with the current version", async () => {
    const patches: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        patches.push(JSON.parse(String(init.body)));
        return Response.json({ policy: { ...basePolicy, membersCanShare: false, version: 4 }, canManage: true });
      }
      return Response.json({ policy: basePolicy, canManage: true });
    }));
    render(<SharingSettings workspaceId={WS} />);
    const toggle = await screen.findByRole("switch", { name: label });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(/Sharing never moves credentials/)).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.getByRole("switch", { name: label }).getAttribute("aria-checked")).toBe("false"));
    expect(patches).toEqual([{ expectedVersion: 3, membersCanShare: false }]);
  });

  it("shows a member the policy without any control to change it", async () => {
    const fetchMock = vi.fn(async () => Response.json({ policy: { ...basePolicy, membersCanShare: false }, canManage: false }));
    vi.stubGlobal("fetch", fetchMock);
    render(<SharingSettings workspaceId={WS} />);
    expect(await screen.findByText(label)).toBeTruthy();
    expect(screen.queryAllByRole("switch")).toEqual([]);
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.getByText("Only workspace owners and admins can change sharing policy.")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

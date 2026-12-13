// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceBehaviourSettings } from "./WorkspaceBehaviour";

const WS = `ws_${"a".repeat(24)}`;
const settings = (overrides: Record<string, unknown> = {}) => ({
  instructions: "Use British spelling.", responseStyle: "balanced", brand: { primaryColor: "#112233" },
  version: 2, updatedAt: 1, updatedBy: "owner@example.test", ...overrides,
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("WorkspaceBehaviourSettings", () => {
  it("shows members the settings read-only, without save or logo controls", async () => {
    const fetcher = vi.fn(async () => Response.json({ settings: settings(), canEdit: false }));
    vi.stubGlobal("fetch", fetcher);
    render(<WorkspaceBehaviourSettings workspaceId={WS} />);
    const instructions = await screen.findByLabelText("Instructions every employee receives");
    expect((instructions as HTMLTextAreaElement).value).toBe("Use British spelling.");
    expect((instructions as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.getByText(/Only workspace owners and admins can change these settings/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save behaviour settings" })).toBeNull();
    expect(screen.queryByText("Upload logo")).toBeNull();
    expect(fetcher).toHaveBeenCalledWith("/api/workspace-behaviour", expect.objectContaining({ headers: { "X-Shiba-Workspace": WS } }));
  });

  it("saves an owner's edit with the version it read and the workspace selector", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ settings: settings(), canEdit: true }))
      .mockResolvedValueOnce(Response.json({ settings: settings({ responseStyle: "direct", version: 3 }), canEdit: true }));
    vi.stubGlobal("fetch", fetcher);
    render(<WorkspaceBehaviourSettings workspaceId={WS} />);
    fireEvent.click(await screen.findByRole("radio", { name: /Direct/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save behaviour settings" }));
    await screen.findByText(/Employees use these settings from their next reply/);
    const [path, init] = fetcher.mock.calls[1] as [string, RequestInit];
    expect(path).toBe("/api/workspace-behaviour");
    expect(init).toMatchObject({ method: "PUT", headers: { "Content-Type": "application/json", "X-Shiba-Workspace": WS } });
    expect(JSON.parse(String(init.body))).toEqual({
      expectedVersion: 2, instructions: "Use British spelling.", responseStyle: "direct",
      brand: { primaryColor: "#112233", accentColor: "", fontFamily: "", voice: "" },
    });
    await waitFor(() => expect((screen.getByRole("button", { name: "Save behaviour settings" }) as HTMLButtonElement).disabled).toBe(true));
  });
});

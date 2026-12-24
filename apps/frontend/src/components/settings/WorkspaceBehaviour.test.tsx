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

  it("keeps a person's text when someone else saved first, and the next save works", async () => {
    let stored = settings({ version: 3, responseStyle: "friendly" });
    const sent: Array<Record<string, unknown>> = [];
    let first = true;
    vi.stubGlobal("fetch", vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        sent.push(body);
        if (body.expectedVersion !== stored.version) return Response.json({ error: "Workspace settings changed since you opened them. Reload and try again." }, { status: 409 });
        stored = settings({ ...body, version: 4 });
      } else if (first) {
        first = false;
        return Response.json({ settings: settings(), canEdit: true });
      }
      return Response.json({ settings: stored, canEdit: true });
    }));
    render(<WorkspaceBehaviourSettings workspaceId={`ws_${"b".repeat(24)}`} />);
    const instructions = await screen.findByLabelText("Instructions every employee receives") as HTMLTextAreaElement;
    fireEvent.change(instructions, { target: { value: "My new text." } });
    const save = screen.getByRole("button", { name: "Save behaviour settings" });
    fireEvent.click(save);
    expect((await screen.findByRole("alert")).textContent).toContain("Your own changes are still here");
    expect(instructions.value).toBe("My new text.");
    fireEvent.click(save);
    await screen.findByText(/Employees use these settings from their next reply/);
    // The second save keeps the style that the other person chose.
    expect(sent.map(({ expectedVersion, instructions: text, responseStyle }) => [expectedVersion, text, responseStyle]))
      .toEqual([[2, "My new text.", "balanced"], [3, "My new text.", "friendly"]]);
  });
});

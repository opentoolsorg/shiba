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
    await screen.findByText("Company brain is on for this workspace.");
    const [path, init] = fetcher.mock.calls[1] as [string, RequestInit];
    expect(path).toBe("/api/brain/settings");
    expect(init).toMatchObject({ method: "PUT", headers: { "Content-Type": "application/json", "X-Shiba-Workspace": WS } });
    expect(JSON.parse(String(init.body))).toEqual({ enabled: true });
    expect((screen.getByRole("checkbox", { name: SWITCH }) as HTMLInputElement).checked).toBe(true);
  });
});

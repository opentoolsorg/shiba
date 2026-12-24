// @vitest-environment happy-dom
import type { TeamStartStatus } from "@shiba/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { teamStartKey } from "../team-start-saved";
import { NextSetupStep, nextSetupStep, type TeamSetup, TeamSetupProvider } from "./NextSetupStep";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const fresh: TeamStartStatus = {
  aiReady: false, firstResult: false, appConnected: false, hasEmployee: false, employeeAnswered: false, invited: false,
  managers: [], guidance: { instructions: false, voice: false }, starterEmployees: {},
};
const complete: TeamStartStatus = { ...fresh, aiReady: true, firstResult: true, appConnected: true, hasEmployee: true, employeeAnswered: true, invited: true };

describe("nextSetupStep", () => {
  it.each<[string, Partial<TeamStartStatus>, Parameters<typeof nextSetupStep>[1], string | undefined]>([
    ["the business comes first", { business: null, aiReady: false }, {}, "Tell Shiba about your business"],
    ["the person answers it later", { business: null, aiReady: false }, { later: true }, "Connect your company's AI key"],
    ["only the business is open", { business: null }, {}, undefined],
    ["no result", { firstResult: false, employeeAnswered: false }, {}, "Get your first result"],
    ["a chat is the first result", { firstResult: false, appConnected: false }, { first: "chat" }, "Connect one app"],
    ["no app", { appConnected: false }, {}, "Connect one app"],
    ["no app is needed", { appConnected: false, invited: false }, { skipped: ["app"] }, "Invite your team"],
    ["no employee answered", { employeeAnswered: false }, {}, "Test an AI employee"],
    ["nobody is invited", { invited: false }, {}, "Invite your team"],
    ["the person works alone", { invited: false }, { skipped: ["invite"] }, undefined],
    ["all steps are done", {}, {}, undefined],
  ])("when %s", (_name, open, choices, title) => {
    expect(nextSetupStep({ ...complete, ...open }, choices)).toBe(title);
  });
});

describe("NextSetupStep", () => {
  const setup: TeamSetup = { workspaceId: `ws_${"a".repeat(24)}`, actorId: "ana@example.com", onOpenHome: vi.fn() };
  const show = (answer: () => Response, value: TeamSetup | null = setup) => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => answer());
    vi.stubGlobal("fetch", fetchMock);
    render(<TeamSetupProvider value={value}><NextSetupStep /></TeamSetupProvider>);
    return fetchMock;
  };

  it("names the next step of an owner or admin, and opens Home", async () => {
    const fetchMock = show(() => Response.json({ start: { ...complete, invited: false } }));
    expect(await screen.findByText("Next step: Invite your team")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Go on at Home" }));
    expect(setup.onOpenHome).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([`/api/workspaces/${setup.workspaceId}/start`]);
  });

  it.each([
    ["the setup is complete", () => Response.json({ start: complete })],
    ["the server gives no answer", () => Response.json({ error: "Down" }, { status: 503 })],
  ])("shows nothing when %s", async (_name, answer) => {
    const fetchMock = show(answer);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve));
    expect(screen.queryByText(/Next step/)).toBeNull();
  });

  it("asks nothing and shows nothing for a member, or when the person hid the card", () => {
    const start = () => Response.json({ start: fresh });
    expect(show(start, null)).not.toHaveBeenCalled();
    cleanup();
    localStorage.setItem(teamStartKey(setup.workspaceId, setup.actorId), JSON.stringify({ hidden: true }));
    expect(show(start)).not.toHaveBeenCalled();
    expect(screen.queryByText(/Next step/)).toBeNull();
  });
});

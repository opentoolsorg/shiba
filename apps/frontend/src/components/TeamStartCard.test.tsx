// @vitest-environment happy-dom
import type { TeamStartStatus } from "@shiba/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TeamStartCard, type TeamStartCardProps } from "./TeamStartCard";

const EMPTY: TeamStartStatus = { aiReady: false, firstResult: false, appConnected: false, hasEmployee: false, employeeAnswered: false, invited: false, managers: ["ana@example.com"] };
const DONE: TeamStartStatus = { ...EMPTY, aiReady: true, firstResult: true, appConnected: true, hasEmployee: true, employeeAnswered: true, invited: true };

function open(start: TeamStartStatus | null, props: Partial<TeamStartCardProps> = {}) {
  vi.stubGlobal("fetch", vi.fn(async () => start ? Response.json({ start }) : new Response(null, { status: 500 })));
  const actions = { onOpenAiSettings: vi.fn(), onOpenJob: vi.fn(), onOpenApps: vi.fn(), onOpenEmployees: vi.fn(), onOpenInvitations: vi.fn(), onOpenGroupChats: vi.fn(), onChatWithEmployee: vi.fn() };
  render(<TeamStartCard workspaceId={`ws_${"a".repeat(24)}`} workspaceName="Acme" actorId="ana@example.com" viewerRole="owner" {...actions} {...props} />);
  return actions;
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

describe("the first steps of a workspace", () => {
  it("asks an owner one question, waits for the key, then opens the chosen job", async () => {
    const waiting = open(EMPTY);
    await screen.findByRole("heading", { name: "Set up Acme" });
    screen.getByText("0 of 5 steps done");
    press("Write posts and newsletters");
    screen.getByText("Give a short brief. Get a draft in your voice.");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Set up Acme" }));
    // Without a key each job is refused, so the page offers the key and not the job.
    expect(screen.queryByRole("button", { name: "Start the job" })).toBeNull();
    press("Connect a key");
    expect(waiting.onOpenAiSettings).toHaveBeenCalledOnce();
    cleanup();

    // The answer stays for the next visit.
    const ready = open({ ...EMPTY, aiReady: true });
    await screen.findByText("1 of 5 steps done");
    expect(screen.queryByText("What should Shiba do first?")).toBeNull();
    press("Start the job");
    expect(ready.onOpenJob).toHaveBeenCalledWith("content_draft");
    press("Change");
    screen.getByText("What should Shiba do first?");
  });

  it("offers a new employee when the workspace has none", async () => {
    const actions = open({ ...EMPTY, aiReady: true }, { onChatWithEmployee: undefined });
    await screen.findByText("Test an AI employee");
    press("Add an employee");
    expect(actions.onOpenEmployees).toHaveBeenCalledOnce();
  });

  it("goes away when each step is done, when a person hides it, and when the read fails", async () => {
    for (const start of [DONE, null]) {
      open(start);
      await waitFor(() => expect(fetch).toHaveBeenCalled());
      await Promise.resolve();
      expect(screen.queryByRole("heading")).toBeNull();
      cleanup();
    }
    open(EMPTY);
    fireEvent.click(await screen.findByRole("button", { name: "Hide" }));
    expect(screen.queryByRole("heading")).toBeNull();
    cleanup();
    open(EMPTY);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows a member where to begin, and who can connect the AI key", async () => {
    const actions = open(EMPTY, { viewerRole: "member" });
    await screen.findByRole("heading", { name: "Welcome to Acme" });
    screen.getByText(/Ask ana@example\.com to connect the company's AI key/);
    expect(screen.queryByText("Invite your team")).toBeNull();
    press("Start a chat");
    press("Open group chats");
    expect(actions.onChatWithEmployee).toHaveBeenCalledOnce();
    expect(actions.onOpenGroupChats).toHaveBeenCalledOnce();
  });
});

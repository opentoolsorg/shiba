// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EmployeeSurfaceConversation, EmployeeSurfaceTranscript } from "@shiba/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmployeeSlackConversations } from "./EmployeeSlackConversations";

const WORKSPACE = `ws_${"c".repeat(24)}`;
const LIST = "/api/custom-agents/cag-1/surfaces/slack/conversations";
const conversation: EmployeeSurfaceConversation = {
  id: "slack:sla_1:CSUPPORT:1.1", surface: "slack", placeName: "#support", startedBy: "Asha", opening: "How long is a refund?", messageCount: 2, lastAt: Date.now() - 60_000,
};
const transcript: EmployeeSurfaceTranscript = {
  id: conversation.id, surface: "slack", placeName: "#support", truncated: false,
  messages: [
    { id: "1", from: "person", name: "Asha", text: "How long is a refund?", at: 1_800_000_000_000 },
    { id: "2", from: "employee", name: null, text: "It takes **5 days**.", at: 1_800_000_060_000 },
  ],
};

let list: unknown;
let opened: unknown;
let calls: string[];
beforeEach(() => {
  list = { conversations: [conversation], hidden: { count: 0, lastAt: null } };
  opened = transcript;
  calls = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    expect(new Headers(init.headers).get("X-Shiba-Workspace")).toBe(WORKSPACE);
    calls.push(path);
    const answer = path === LIST ? list : opened;
    return answer instanceof Response ? answer.clone() : Response.json(answer);
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const show = () => render(<EmployeeSlackConversations employeeId="cag-1" employeeName="Mia" workspaceId={WORKSPACE} />);
const error = (status: number) => Response.json({ error: "x" }, { status });

describe("EmployeeSlackConversations", () => {
  it("says who can see it, opens a conversation, and returns to the same line", async () => {
    show();
    expect(screen.getByText("Only people who manage Mia can see this. Direct messages and private channels are never shown.")).toBeTruthy();
    const line = await screen.findByRole("button", { name: /How long is a refund\?.*#support · Asha · 2 messages · 1m ago/ });
    fireEvent.click(line);
    expect((await screen.findByText("5 days")).tagName).toBe("STRONG");
    expect(document.activeElement?.textContent).toBe("Conversation in #support");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([expect.stringMatching(/^Asha.*refund\?$/), expect.stringMatching(/^Mia/)]);
    expect(calls.at(-1)).toBe(`${LIST}/${encodeURIComponent(conversation.id)}`);
    fireEvent.click(screen.getByRole("button", { name: "Back to conversations" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /How long is a refund/ }));
  });

  it("gives only a number and a time for channels that are private or not checked", async () => {
    list = { conversations: [], hidden: { count: 3, lastAt: Date.now() - 7_200_000 } };
    show();
    expect(await screen.findByText("3 conversations are in private channels, or in channels that Shiba could not check, the last one 2h ago. You cannot open them here.")).toBeTruthy();
    expect(screen.getByText(/No conversations in public channels yet/)).toBeTruthy();
  });

  it("explains a failed read and tries again", async () => {
    list = error(503);
    show();
    expect((await screen.findByRole("alert")).textContent).toContain("did not load");
    list = { conversations: [conversation], hidden: { count: 0, lastAt: null } };
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /How long is a refund/ })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reads again while it is open, and removes the words when the channel turns private", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    show();
    fireEvent.click(await screen.findByRole("button", { name: /How long is a refund/ }));
    await screen.findByText("5 days");
    opened = { ...transcript, messages: [...transcript.messages, { id: "3", from: "person", name: "Ben", text: "Thanks!", at: 1_800_000_120_000 }] };
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(await screen.findByText("Thanks!")).toBeTruthy();
    // A read that fails for another reason keeps what is on the screen.
    opened = error(503);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect((await screen.findByRole("alert")).textContent).toContain("New messages did not load.");
    expect(screen.getByText("Thanks!")).toBeTruthy();
    opened = error(404);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(await screen.findByText(/You cannot see this conversation now/)).toBeTruthy();
    expect(screen.queryByText("Thanks!")).toBeNull();
  });

  it("does not read while the page is hidden", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    show();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(calls).toEqual([]);
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(calls).toEqual([LIST]));
    visibility.mockRestore();
  });
});

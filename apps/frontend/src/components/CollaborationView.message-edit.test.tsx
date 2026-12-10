// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CollaborationView } from "./CollaborationView";
import { ConfirmHost } from "./ui/ConfirmDialog";

beforeEach(() => vi.stubGlobal("WebSocket", undefined));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const json = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const room = { roomId: "room-1", title: "Delivery team", visibility: "private" };
const me = "owner@example.test";
const human = (userId: string) => ({ senderUserId: userId, senderActorId: `human:${userId}`, senderKind: "human" });
const members = [
  { actorId: `human:${me}`, userId: me, role: "owner", actorKind: "human", displayName: "Owner" },
  { actorId: "human:peer@example.test", userId: "peer@example.test", role: "member", actorKind: "human", displayName: "Peer" },
];

function mount(overrides: { messages: unknown[]; change?: (method: string) => ReturnType<typeof json> }) {
  const detail = { room, currentUserId: me, members, messages: overrides.messages, handoffs: [] };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/collaboration/rooms") return json({ rooms: [room] });
    if (path === "/api/collaboration/rooms/room-1") return json(detail);
    if (path.includes("/room-1/messages/") && (init?.method === "PATCH" || init?.method === "DELETE"))
      return (overrides.change ?? (() => json({ deleted: true })))(init.method);
    return json({ agents: [], computers: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<><ConfirmHost /><CollaborationView initialRoomId="room-1" /></>);
  return fetchMock;
}

const own = { messageId: "m-own", ...human(me), body: "ship it", createdAt: 1 };
const theirs = { messageId: "m-peer", ...human("peer@example.test"), body: "from peer", createdAt: 2 };
const row = (text: string) => screen.getByText(text).closest("article") as HTMLElement;
const changeCalls = (fetchMock: ReturnType<typeof mount>) =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH" || init?.method === "DELETE");

describe("room message edit and delete", () => {
  it("marks edited messages and leaves a visible tombstone for deleted ones", async () => {
    mount({ messages: [{ ...own, editedAt: 5 }, { ...theirs, body: "", deletedAt: 9 }] });
    await screen.findByText("ship it");
    expect(within(row("ship it")).getByText("(edited)")).toBeTruthy();
    const tombstone = screen.getByText("This message was deleted.");
    expect(within(tombstone.closest("article") as HTMLElement).queryByRole("button", { name: "Pin" })).toBeNull();
    expect(screen.queryByText("from peer")).toBeNull();
  });

  it("offers Edit and Delete only on the viewer's own plain messages", async () => {
    mount({ messages: [own, theirs] });
    await screen.findByText("ship it");
    expect(within(row("ship it")).getByRole("button", { name: "Edit message" })).toBeTruthy();
    expect(within(row("ship it")).getByRole("button", { name: "Delete message" })).toBeTruthy();
    expect(within(row("from peer")).queryByRole("button", { name: "Edit message" })).toBeNull();
    expect(within(row("from peer")).queryByRole("button", { name: "More actions for your message" })).toBeNull();
  });

  it("keeps Delete on an own message with an attachment and drops Edit on a card", async () => {
    const attachment = { attachmentId: "a1", direction: "outbound", fileName: "plan.md", mime: "text/markdown", sizeBytes: 12, status: "mirrored", downloadUrl: "/api/x" };
    const card = { ...own, messageId: "m-card", body: "Handoff to Fixer", messageKind: "handoff" };
    mount({ messages: [{ ...own, body: "with file", attachments: [attachment] }, card] });
    await screen.findByText("with file");
    expect(within(row("with file")).getByRole("button", { name: "Delete message" })).toBeTruthy();
    expect(within(row("with file")).getByRole("button", { name: "Edit message" })).toBeTruthy();
    expect(within(row("Handoff to Fixer")).getByRole("button", { name: "Delete message" })).toBeTruthy();
    expect(within(row("Handoff to Fixer")).queryByRole("button", { name: "Edit message" })).toBeNull();
  });

  it("says mirrored messages can't be changed here and offers no actions", async () => {
    mount({ messages: [{ ...own, messageId: "m-mirror", body: "from slack", mirroredFrom: "slack" }] });
    await screen.findByText("from slack");
    const article = row("from slack");
    expect(within(article).getByText(/Mirrored from Slack\. Edit or delete it there/)).toBeTruthy();
    expect(within(article).queryByRole("button", { name: "Edit message" })).toBeNull();
    expect(within(article).queryByRole("button", { name: "Delete message" })).toBeNull();
  });

  it("saves an edit with PATCH and cancels without a request", async () => {
    const fetchMock = mount({ messages: [own], change: () => json({ message: { messageId: "m-own", body: "ship it now", editedAt: 7 } }) });
    await screen.findByText("ship it");
    fireEvent.click(within(row("ship it")).getByRole("button", { name: "Edit message" }));
    const box = screen.getByLabelText("Edit message text") as HTMLTextAreaElement;
    expect(box.value).toBe("ship it");
    expect((screen.getByRole("button", { name: "Save edit" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }));
    expect(screen.queryByLabelText("Edit message text")).toBeNull();
    expect(changeCalls(fetchMock)).toHaveLength(0);
    fireEvent.click(within(row("ship it")).getByRole("button", { name: "Edit message" }));
    fireEvent.change(screen.getByLabelText("Edit message text"), { target: { value: "ship it now" } });
    fireEvent.click(screen.getByRole("button", { name: "Save edit" }));
    await waitFor(() => expect(changeCalls(fetchMock)).toHaveLength(1));
    const [url, init] = changeCalls(fetchMock)[0]!;
    expect(String(url)).toBe("/api/collaboration/rooms/room-1/messages/m-own");
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body))).toEqual({ body: "ship it now" });
    await waitFor(() => expect(screen.queryByLabelText("Edit message text")).toBeNull());
  });

  it("asks before deleting and only then sends DELETE", async () => {
    const fetchMock = mount({ messages: [own] });
    await screen.findByText("ship it");
    fireEvent.click(within(row("ship it")).getByRole("button", { name: "Delete message" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(changeCalls(fetchMock)).toHaveLength(0);
    fireEvent.click(within(row("ship it")).getByRole("button", { name: "Delete message" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete message" }));
    await waitFor(() => expect(changeCalls(fetchMock)).toHaveLength(1));
    expect(changeCalls(fetchMock)[0]![1]?.method).toBe("DELETE");
  });

  it("shows a server refusal inline and keeps the room open", async () => {
    mount({ messages: [own], change: () => json({ error: "This message is mirrored from Slack. Edit or delete it there.", code: "mirrored" }, 403) });
    await screen.findByText("ship it");
    fireEvent.click(within(row("ship it")).getByRole("button", { name: "Edit message" }));
    fireEvent.change(screen.getByLabelText("Edit message text"), { target: { value: "other" } });
    fireEvent.click(screen.getByRole("button", { name: "Save edit" }));
    expect(await screen.findByText("This message is mirrored from Slack. Edit or delete it there.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Delivery team" })).toBeTruthy();
    expect(screen.queryByText(/Access to this room ended/)).toBeNull();
  });

  it("opens the same actions from a touch long press", async () => {
    mount({ messages: [own] });
    await screen.findByText("ship it");
    vi.useFakeTimers();
    const article = row("ship it");
    fireEvent.pointerDown(article, { pointerType: "touch", pointerId: 3 });
    act(() => { vi.advanceTimersByTime(499); });
    expect(screen.queryByRole("menu")).toBeNull();
    act(() => { vi.advanceTimersByTime(2); });
    vi.useRealTimers();
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Edit message" })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: "Delete message" })).toBeTruthy();
  });

  it("does not open actions from a short touch or a mouse press", async () => {
    mount({ messages: [own] });
    await screen.findByText("ship it");
    vi.useFakeTimers();
    const article = row("ship it");
    fireEvent.pointerDown(article, { pointerType: "touch", pointerId: 3 });
    act(() => { vi.advanceTimersByTime(200); });
    fireEvent.pointerUp(article, { pointerType: "touch", pointerId: 3 });
    fireEvent.pointerDown(article, { pointerType: "mouse", pointerId: 4 });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

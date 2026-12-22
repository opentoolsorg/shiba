// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CollaborationView } from "./CollaborationView";

beforeEach(() => vi.stubGlobal("WebSocket", undefined));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const json = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const room = { roomId: "room-1", title: "Delivery team", visibility: "private" };
const me = "owner@example.test";
const members = [{ actorId: `human:${me}`, userId: me, role: "owner", actorKind: "human", displayName: "Owner" }];
const message = (id: string, createdAt: number, extra: Record<string, unknown> = {}) =>
  ({ messageId: id, senderUserId: me, senderActorId: `human:${me}`, senderKind: "human", body: `text ${id}`, createdAt, ...extra });

type Pages = Record<string, { status?: number; body: unknown }>;

function mount(options: { messages: unknown[]; olderCursor?: string | null; pages?: Pages; patch?: unknown }) {
  const detail = { room, currentUserId: me, members, messages: options.messages, olderCursor: options.olderCursor ?? null, handoffs: [] };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/collaboration/rooms") return json({ rooms: [room] });
    if (path === "/api/collaboration/rooms/room-1") return json(detail);
    if (path.startsWith("/api/collaboration/rooms/room-1/messages?")) {
      const cursor = new URL(path, "https://shiba.test").searchParams.get("before") ?? "";
      const page = options.pages?.[cursor];
      return page ? json(page.body, page.status) : json({ error: "unexpected" }, 500);
    }
    if (init?.method === "PATCH") return json(options.patch);
    return json({ agents: [], computers: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<CollaborationView initialRoomId="room-1" />);
  return fetchMock;
}

const pageCalls = (fetchMock: ReturnType<typeof mount>) =>
  fetchMock.mock.calls.map(([input]) => String(input)).filter((path) => path.includes("/messages?"));
const order = () => within(screen.getByRole("log", { name: "Conversation messages" })).getAllByText(/^text /).map((node) => node.textContent);

describe("loading earlier room messages", () => {
  it("marks the beginning when the room has nothing older, without asking for more", async () => {
    const fetchMock = mount({ messages: [message("b", 2), message("c", 3)] });
    await screen.findByText("text b");
    expect(screen.getByText("Beginning of conversation")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load earlier messages" })).toBeNull();
    expect(pageCalls(fetchMock)).toEqual([]);
  });

  it("opens the room at its newest message", async () => {
    const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(4_000);
    mount({ messages: [message("e", 5), message("f", 6)], olderCursor: "cursor-e" });
    await screen.findByText("text f");
    await waitFor(() => expect(screen.getByRole("log", { name: "Conversation messages" }).scrollTop).toBe(4_000));
    height.mockRestore();
  });

  it("loads pages before the oldest message until the beginning", async () => {
    const fetchMock = mount({
      messages: [message("e", 5), message("f", 6)],
      olderCursor: "cursor-e",
      pages: {
        "cursor-e": { body: { messages: [message("c", 3), message("d", 4)], olderCursor: "cursor-c" } },
        "cursor-c": { body: { messages: [message("a", 1), message("b", 2)], olderCursor: null } },
      },
    });
    await screen.findByText("text e");
    expect(screen.queryByText("Beginning of conversation")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Load earlier messages" }));
    await screen.findByText("text c");
    expect(order()).toEqual(["text c", "text d", "text e", "text f"]);
    fireEvent.click(screen.getByRole("button", { name: "Load earlier messages" }));
    await screen.findByText("Beginning of conversation");
    expect(order()).toEqual(["text a", "text b", "text c", "text d", "text e", "text f"]);
    expect(screen.queryByRole("button", { name: "Load earlier messages" })).toBeNull();
    expect(pageCalls(fetchMock)).toEqual([
      "/api/collaboration/rooms/room-1/messages?before=cursor-e&limit=50",
      "/api/collaboration/rooms/room-1/messages?before=cursor-c&limit=50",
    ]);
  });

  it("loads on scrolling up to the top and keeps the reader's place", async () => {
    const fetchMock = mount({
      messages: [message("e", 5), message("f", 6)],
      olderCursor: "cursor-e",
      pages: { "cursor-e": { body: { messages: [message("c", 3), message("d", 4)], olderCursor: null } } },
    });
    await screen.findByText("text e");
    const log = screen.getByRole("log", { name: "Conversation messages" });
    Object.defineProperty(log, "scrollHeight", { configurable: true, get: () => 300 * log.querySelectorAll("article").length });
    log.scrollTop = 200;
    fireEvent.scroll(log);
    expect(pageCalls(fetchMock)).toEqual([]);
    log.scrollTop = 20;
    fireEvent.scroll(log);
    await screen.findByText("text c");
    expect(pageCalls(fetchMock)).toHaveLength(1);
    // 600px of text above the reader's message before, 1200px after: the same message stays 20px from the top.
    await waitFor(() => expect(log.scrollTop).toBe(1200 - (600 - 20)));
  });

  it("loads when the reader pulls up while already at the top", async () => {
    const fetchMock = mount({
      messages: [message("e", 5)],
      olderCursor: "cursor-e",
      pages: { "cursor-e": { body: { messages: [message("d", 4)], olderCursor: null } } },
    });
    await screen.findByText("text e");
    const log = screen.getByRole("log", { name: "Conversation messages" });
    fireEvent.wheel(log, { deltaY: 40 });
    expect(pageCalls(fetchMock)).toEqual([]);
    fireEvent.wheel(log, { deltaY: -40 });
    await screen.findByText("text d");
  });

  it("shows tombstones and edits from an older page, and keeps the page after a later room refresh", async () => {
    mount({
      messages: [message("e", 5)],
      olderCursor: "cursor-e",
      pages: { "cursor-e": { body: { messages: [message("c", 3, { body: "", deletedAt: 9 }), message("d", 4, { editedAt: 8 })], olderCursor: null } } },
      patch: { message: { messageId: "d", body: "text d revised", editedAt: 10 } },
    });
    await screen.findByText("text e");
    fireEvent.click(screen.getByRole("button", { name: "Load earlier messages" }));
    expect(await screen.findByText("This message was deleted.")).toBeTruthy();
    const older = screen.getByText("text d").closest("article") as HTMLElement;
    expect(within(older).getByText("(edited)")).toBeTruthy();
    fireEvent.click(within(older).getByRole("button", { name: "Edit message" }));
    fireEvent.change(screen.getByLabelText("Edit message text"), { target: { value: "text d revised" } });
    fireEvent.click(screen.getByRole("button", { name: "Save edit" }));
    await screen.findByText("text d revised");
    await waitFor(() => expect(screen.queryByLabelText("Edit message text")).toBeNull());
    expect(order()).toEqual(["text d revised(edited)", "text e"]);
    expect(screen.getByText("Beginning of conversation")).toBeTruthy();
  });

  it("groups the timeline by day and keeps sender identity compact", async () => {
    const peer = { senderUserId: "peer@example.test", senderActorId: "human:peer@example.test" };
    mount({ messages: [message("a", Date.UTC(2026, 0, 1, 10), peer), message("b", Date.UTC(2026, 0, 2, 10), peer)] });
    const first = await screen.findByText("text a");
    const article = first.closest("article") as HTMLElement;
    expect(within(article).getByText("P")).toBeTruthy();
    expect(within(article).queryByText("Person")).toBeNull();
    const separators = [...document.querySelectorAll("p > time")].map((node) => node.textContent);
    expect(separators).toHaveLength(2);
    expect(separators[0]).not.toBe(separators[1]);
  });

  it("reports a failed load and retries from the same place", async () => {
    const pages: Pages = { "cursor-e": { status: 500, body: { error: "unavailable" } } };
    const fetchMock = mount({ messages: [message("e", 5)], olderCursor: "cursor-e", pages });
    await screen.findByText("text e");
    fireEvent.click(screen.getByRole("button", { name: "Load earlier messages" }));
    expect(await screen.findByText("Earlier messages couldn't be loaded.")).toBeTruthy();
    pages["cursor-e"] = { body: { messages: [message("d", 4)], olderCursor: null } };
    fireEvent.click(screen.getByRole("button", { name: "Try loading earlier messages again" }));
    await screen.findByText("text d");
    expect(pageCalls(fetchMock)).toEqual([
      "/api/collaboration/rooms/room-1/messages?before=cursor-e&limit=50",
      "/api/collaboration/rooms/room-1/messages?before=cursor-e&limit=50",
    ]);
  });
});

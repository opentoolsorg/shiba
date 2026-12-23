// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CollaborationView, type CollaborationViewProps } from "./CollaborationView";
import { RoomApprovalReview } from "./RoomApprovalReview";
import { ConfirmHost } from "./ui/ConfirmDialog";

const WORKSPACE = "ws_0123456789abcdef01234567";
const LAUNCH = "room_0123456789abcdef01234567";
const SUPPORT = "room_abcdef0123456789abcdef01";
const ASHA = "asha@example.test";
const BEN = "ben@example.test";

type Row = {
  messageId: string; roomId: string; seq: number; senderUserId: string; senderActorId: string; senderKind: "human";
  body: string; createdAt: number; threadRootId: string | null; editedAt?: number; deletedAt?: number;
  attachments?: Array<Record<string, unknown>>;
};
type Listener = (event: { data?: string; code?: number }) => void;

/** One browser socket. It serves both the room hook (listeners) and the workspace hook (on* handlers). */
class TeamSocket {
  static OPEN = 1;
  static team: Team;
  readyState = 0;
  sent: string[] = [];
  onopen?: Listener; onmessage?: Listener; onclose?: Listener; onerror?: Listener;
  private listeners = new Map<string, Listener[]>();
  readonly url: URL;
  constructor(url: string | URL) {
    this.url = new URL(String(url));
    TeamSocket.team.accept(this);
  }
  addEventListener(type: string, listener: Listener) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]); }
  send(raw: string) { this.sent.push(raw); }
  emit(type: "open" | "message" | "close", event: { data?: string; code?: number } = {}) {
    this[`on${type}`]?.(event);
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  frame(value: unknown) { if (this.readyState === 1) this.emit("message", { data: JSON.stringify(value) }); }
  close(code = 1000) { if (this.readyState === 3) return; this.readyState = 3; this.emit("close", { code }); }
}

/**
 * The routes and frames the room view uses, with the contract of
 * collaboration-room-routes.ts: a write commits first, then every open room
 * socket gets a refresh and every member's workspace socket gets the event.
 * Asha owns the mounted browser. Ben acts from another browser.
 */
class Team {
  rooms = new Map([
    [LAUNCH, { roomId: LAUNCH, title: "Launch", visibility: "private", kind: "room", members: new Map([[ASHA, "owner"], [BEN, "member"]]) }],
    [SUPPORT, { roomId: SUPPORT, title: "Support", visibility: "private", kind: "room", members: new Map([[ASHA, "owner"], [BEN, "member"]]) }],
  ]);
  messages: Row[] = [];
  readCursor = new Map<string, number>();
  sockets: TeamSocket[] = [];
  online = true;
  handoffs: Array<Record<string, unknown>> = [];
  calls: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
  /** Holds or refuses a request before the default handler runs. */
  intercept?: (method: string, path: string) => Promise<Response> | Response | undefined;
  private clock = 1_800_000_000_000;

  install() {
    TeamSocket.team = this;
    vi.stubGlobal("WebSocket", TeamSocket);
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => this.handle(String(input), init)));
  }
  accept(socket: TeamSocket) {
    this.sockets.push(socket);
    queueMicrotask(() => act(() => {
      if (!this.online) return socket.close(1006);
      socket.readyState = 1;
      socket.emit("open");
    }));
  }
  live(kind: "realtime" | "events") { return this.sockets.filter((socket) => socket.readyState === 1 && socket.url.pathname.endsWith(kind)); }
  presence(roomId: string, viewers: Array<{ label: string; typing?: boolean }>) {
    for (const socket of this.live("realtime")) socket.frame({
      type: "collaboration:presence", roomId,
      viewers: viewers.map(({ label, typing }, index) => ({
        viewerId: `00000000-0000-4000-8000-00000000000${index}`, label, typing: Boolean(typing), cursor: null, lastSeenAt: this.clock, status: "online", actorKind: "human",
      })),
    });
  }
  commit(user: string, roomId: string, body: string, extra: Partial<Row> = {}): Row {
    const row: Row = {
      messageId: `msg_${this.messages.length + 1}`, roomId, seq: this.messages.filter((item) => item.roomId === roomId).length + 1,
      senderUserId: user, senderActorId: `human:${user}`, senderKind: "human", body, createdAt: ++this.clock, threadRootId: null, ...extra,
    };
    this.messages.push(row);
    return row;
  }
  refreshRoom(roomId: string) {
    for (const socket of this.live("realtime")) if (socket.url.pathname.includes(roomId)) socket.frame({ type: "collaboration:refresh", roomId });
  }
  event(kind: string, roomId: string, payload: unknown = {}) {
    for (const socket of this.live("events")) socket.frame({ id: "wse", workspaceId: WORKSPACE, kind, entityId: roomId, at: this.clock, payload });
  }
  created(row: Row) {
    this.event("message.created", row.roomId, { message: {
      messageId: row.messageId, senderUserId: row.senderUserId, senderActorId: row.senderActorId, senderKind: "human",
      body: row.body, createdAt: row.createdAt, threadRootId: row.threadRootId,
    } });
  }
  /** Ben sends from his own browser. */
  post(user: string, roomId: string, body: string, extra: Partial<Row> = {}): Row {
    const row = this.commit(user, roomId, body, extra);
    act(() => { this.refreshRoom(roomId); this.created(row); });
    return row;
  }
  change(row: Row, patch: Partial<Row>) {
    Object.assign(row, patch);
    act(() => { this.refreshRoom(row.roomId); this.event("collaboration.change", row.roomId); });
  }
  sentBodies() { return this.calls.filter((call) => call.method === "POST" && call.path.endsWith("/messages")).map((call) => call.body?.body); }

  detailExtra: Record<string, unknown> = {};
  private detail(roomId: string) {
    const { members, ...room } = this.rooms.get(roomId)!;
    return {
      room, currentUserId: ASHA, handoffs: this.handoffs, memory: [], olderCursor: null,
      members: [...members].map(([userId, role]) => ({ roomId, userId, actorId: `human:${userId}`, actorKind: "human", role, status: "active", displayName: userId === ASHA ? "Asha" : "Ben" })),
      messages: this.messages.filter((row) => row.roomId === roomId).map(({ seq: _seq, ...row }) => row),
      lastMessageSeq: this.messages.filter((row) => row.roomId === roomId).length,
      ...this.detailExtra,
    };
  }
  private async handle(path: string, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined;
    this.calls.push({ method, path, body });
    const held = this.intercept?.(method, path);
    if (held) return held;
    if (!this.online) throw new TypeError("Failed to fetch");
    const url = new URL(path, "http://localhost");
    if (url.pathname === "/api/collaboration/rooms") {
      const kind = url.searchParams.get("kind");
      return Response.json({ rooms: [...this.rooms.values()].filter((room) => room.members.has(ASHA) && room.kind === kind).map(({ members, ...room }) => {
        const last = this.messages.filter((row) => row.roomId === room.roomId).length;
        return { ...room, memberCount: members.size, lastMessageSeq: last, unreadCount: Math.max(0, last - (this.readCursor.get(room.roomId) ?? 0)), archivedAt: null };
      }) });
    }
    if (url.pathname === "/api/collaboration/read-cursors" && method === "PUT") {
      this.readCursor.set(String(body?.roomId), Number(body?.lastReadSeq));
      return Response.json({ updated: true });
    }
    if (url.pathname === `/api/workspaces/${WORKSPACE}`)
      return Response.json({ workspace: { workspaceId: WORKSPACE, members: [ASHA, BEN].map((userId) => ({ userId, role: "member" })) } });
    const [, roomId, rest] = /^\/api\/collaboration\/rooms\/([^/]+)(?:\/(.*))?$/.exec(url.pathname) ?? [];
    if (!roomId) return Response.json({ agents: [], computers: [], notifications: [] });
    const room = this.rooms.get(roomId);
    if (!room?.members.has(ASHA)) return Response.json({ error: "Room not found." }, { status: 404 });
    if (!rest) return Response.json(this.detail(roomId));
    if (rest === "messages" && method === "POST") {
      if (this.messages.some((item) => item.messageId === body?.messageId)) return Response.json({ error: "Duplicate collaboration id." }, { status: 409 });
      const row = this.commit(ASHA, roomId, String(body?.body).trim(), { messageId: String(body?.messageId), threadRootId: (body?.threadRootMessageId as string) ?? null });
      act(() => { this.refreshRoom(roomId); this.created(row); });
      const { seq: _seq, ...message } = row;
      return Response.json({ message }, { status: 201 });
    }
    const [, messageId, upload] = /^messages\/([^/]+)(\/attachments)?$/.exec(rest) ?? [];
    const row = this.messages.find((item) => item.messageId === messageId);
    if (row && upload) {
      this.change(row, { attachments: [{ attachmentId: `a${row.attachments?.length ?? 0}`, direction: "outbound", fileName: "plan.md", mime: "text/markdown", sizeBytes: 12, status: "mirrored" }, ...(row.attachments ?? [])] });
      return Response.json({ attachment: {} }, { status: 201 });
    }
    if (row && method === "PATCH") {
      this.change(row, { body: String(body?.body), editedAt: ++this.clock });
      return Response.json({ message: { messageId, body: row.body, editedAt: row.editedAt } });
    }
    if (row && method === "DELETE") {
      this.change(row, { body: "", deletedAt: ++this.clock });
      return Response.json({ deleted: true });
    }
    const [, actorId] = /^members\/(.+)$/.exec(rest) ?? [];
    if (actorId && method === "DELETE") {
      if (room.members.get(ASHA) !== "owner") return Response.json({ error: "Only room owners can remove members." }, { status: 403 });
      const removed = room.members.delete(decodeURIComponent(actorId).slice("human:".length));
      return removed ? Response.json({ removed: true }) : Response.json({ error: "Member not found or cannot be removed." }, { status: 404 });
    }
    return Response.json({ presence: [], tasks: [] });
  }
}

async function open(prepare?: (team: Team) => void, props: Partial<CollaborationViewProps> = {}) {
  const team = new Team();
  prepare?.(team);
  team.install();
  const view = render(<><ConfirmHost /><CollaborationView workspaceId={WORKSPACE} initialRoomId={LAUNCH} {...props} /></>);
  await screen.findByRole("heading", { name: "Launch" });
  await waitFor(() => expect(team.live("realtime").length + team.live("events").length).toBe(2));
  await settle();
  return { team, view };
}
const settle = () => act(async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); });
const log = () => screen.getByRole("log", { name: "Conversation messages" });
const composer = () => screen.getByLabelText("Message") as HTMLTextAreaElement;
const send = () => screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
const say = (text: string) => { fireEvent.change(composer(), { target: { value: text } }); fireEvent.click(send()); };
const rail = (title: string) => within(screen.getByRole("list", { name: "Group chats" })).getByText(title).closest("button") as HTMLButtonElement;
const article = (text: string) => within(log()).getByText(text).closest("article") as HTMLElement;
const attach = (name: string) => fireEvent.change(screen.getByLabelText("Attach file"), { target: { files: [new File(["x"], name)] } });

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("two people in one room", () => {
  it("shows Ben's message live and keeps what Asha is typing", async () => {
    const { team } = await open();
    fireEvent.change(composer(), { target: { value: "Half a thou" } });
    team.post(BEN, LAUNCH, "Budget approved");
    await settle();
    expect(within(log()).getAllByText("Budget approved")).toHaveLength(1);
    expect(composer().value).toBe("Half a thou");
  });

  it("shows Asha's message once when the live echo beats the HTTP answer", async () => {
    const { team } = await open();
    let answer!: () => void;
    const gate = new Promise<void>((resolve) => { answer = resolve; });
    const handler = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const response = await handler(input, init);
      if (init?.method === "POST" && String(input).endsWith("/messages")) await gate;
      return response;
    });
    say("Ship on Friday");
    await settle();
    expect(team.sentBodies()).toEqual(["Ship on Friday"]);
    expect(within(log()).getAllByText("Ship on Friday")).toHaveLength(1);
    answer();
    await settle();
    expect(within(log()).getAllByText("Ship on Friday")).toHaveLength(1);
    expect(screen.queryByText("Sending…")).toBeNull();
  });

  it("orders messages by the server's time when their events arrive out of order", async () => {
    const { team } = await open();
    team.intercept = (method, path) => method === "GET" && path.endsWith(LAUNCH) ? new Promise<Response>(() => {}) : undefined;
    const first = team.commit(BEN, LAUNCH, "First");
    const second = team.commit(BEN, LAUNCH, "Second");
    act(() => { team.created(second); team.created(first); team.created(second); });
    expect([...log().querySelectorAll("article")].map((item) => item.textContent!.match(/First|Second/)![0])).toEqual(["First", "Second"]);
  });

  it("recovers messages missed while offline, once each", async () => {
    const { team } = await open((server) => server.commit(BEN, LAUNCH, "Before"));
    vi.useFakeTimers();
    team.online = false;
    act(() => { for (const socket of [...team.sockets]) socket.close(1006); });
    team.commit(BEN, LAUNCH, "Missed one");
    team.commit(BEN, LAUNCH, "Missed two");
    team.online = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    for (const text of ["Before", "Missed one", "Missed two"]) expect(within(log()).getAllByText(text)).toHaveLength(1);
  });

  it("sends once when Asha submits twice in the same moment", async () => {
    const { team } = await open();
    fireEvent.change(composer(), { target: { value: "Only once" } });
    const form = send().closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await settle();
    expect(team.sentBodies()).toEqual(["Only once"]);
    expect(within(log()).getAllByText("Only once")).toHaveLength(1);
  });

  it.each([[true, "arrives"], [false, "is lost too"]])("keeps one copy when the answer to a send is lost and the live echo %s %s", async (echo) => {
    const { team } = await open();
    const handler = vi.mocked(fetch).getMockImplementation()!;
    let lose = true;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (!(lose && init?.method === "POST" && String(input).endsWith("/messages"))) return handler(input, init);
      lose = false;
      const body = JSON.parse(String(init.body)) as { body: string; messageId: string };
      const row = team.commit(ASHA, LAUNCH, body.body, { messageId: body.messageId });
      if (echo) act(() => team.created(row));
      throw new TypeError("Failed to fetch");
    });
    say("Ship on Friday");
    await settle();
    expect(composer().value).toBe(echo ? "" : "Ship on Friday");
    if (!echo) { fireEvent.click(send()); await settle(); }
    expect(team.messages.filter((row) => row.body === "Ship on Friday")).toHaveLength(1);
    expect(within(log()).getAllByText("Ship on Friday")).toHaveLength(1);
    expect(composer().value).toBe("");
  });

  it("keeps one copy when the server saves a message and then answers with an error", async () => {
    const { team } = await open();
    let fail = true;
    team.intercept = (method, path) => {
      if (!fail || method !== "POST" || !path.endsWith("/messages")) return undefined;
      fail = false;
      const sent = team.calls.at(-1)!.body!;
      team.commit(ASHA, LAUNCH, String(sent.body), { messageId: String(sent.messageId) });
      return Response.json({ error: "Collaboration operation failed." }, { status: 503 });
    };
    say("Ship on Friday");
    await settle();
    expect(composer().value).toBe("Ship on Friday");
    fireEvent.click(send());
    await settle();
    expect(team.messages).toHaveLength(1);
    expect(within(log()).getAllByText("Ship on Friday")).toHaveLength(1);
    expect(composer().value).toBe("");
  });

  it("applies Ben's edit and delete to messages that arrived live", async () => {
    const { team } = await open();
    const price = team.post(BEN, LAUNCH, "Price is 10");
    const secret = team.post(BEN, LAUNCH, "Wrong room, sorry");
    await settle();
    team.change(price, { body: "Price is 12", editedAt: 9 });
    team.change(secret, { body: "", deletedAt: 9 });
    await settle();
    expect(within(log()).queryByText("Price is 10")).toBeNull();
    expect(within(log()).getByText("Price is 12")).toBeTruthy();
    expect(within(log()).queryByText("Wrong room, sorry")).toBeNull();
    expect(within(log()).getByText("This message was deleted.")).toBeTruthy();
  });

  it("applies Asha's own edit to a message she just sent", async () => {
    await open();
    say("Helo team");
    await settle();
    fireEvent.click(within(article("Helo team")).getByRole("button", { name: "Edit message" }));
    fireEvent.change(screen.getByLabelText("Edit message text"), { target: { value: "Hello team" } });
    fireEvent.click(screen.getByRole("button", { name: "Save edit" }));
    await settle();
    expect(within(log()).queryByText("Helo team")).toBeNull();
    expect(within(log()).getByText("Hello team")).toBeTruthy();
  });

  it("names who wrote each reply in the thread pane", async () => {
    const { team } = await open();
    const root = team.post(BEN, LAUNCH, "Do we launch on Friday?");
    await settle();
    fireEvent.click(within(article("Do we launch on Friday?")).getByRole("button", { name: "Open thread" }));
    say("Yes");
    team.post(BEN, LAUNCH, "No", { threadRootId: root.messageId });
    await settle();
    const pane = screen.getByRole("complementary", { name: "Thread" });
    expect(within(pane).getByText("Yes").parentElement!.textContent).toContain(ASHA);
    expect(within(pane).getByText("No").parentElement!.textContent).toContain(BEN);
  });

  it("drops Ben from presence and typing when he leaves", async () => {
    const { team } = await open();
    act(() => team.presence(LAUNCH, [{ label: ASHA }, { label: BEN, typing: true }]));
    expect(screen.getByRole("status", { name: "Typing" }).textContent).toBe("Ben is typing…");
    const people = () => within(screen.getByRole("list", { name: "Room members and employee status" })).getAllByRole("listitem");
    expect(people()).toHaveLength(2);
    act(() => team.presence(LAUNCH, [{ label: ASHA }]));
    expect(people()).toHaveLength(1);
    expect(screen.queryByRole("status", { name: "Typing" })).toBeNull();
  });
});

describe("files from the composer", () => {
  it("attaches a file to one message only, also when the next message is sent during the upload", async () => {
    const { team } = await open();
    let upload!: (response: Response) => void;
    team.intercept = (_method, path) => path.endsWith("/attachments") ? new Promise<Response>((resolve) => { upload = resolve; }) : undefined;
    attach("plan.md");
    say("Here is the plan");
    await settle();
    say("And a question");
    await settle();
    await act(async () => upload(Response.json({}, { status: 201 })));
    expect(team.calls.filter((call) => call.path.endsWith("/attachments"))).toHaveLength(1);
  });

  it("does not carry a chosen file into another room", async () => {
    const { team } = await open();
    attach("launch-salaries.csv");
    fireEvent.click(rail("Support"));
    await screen.findByRole("heading", { name: "Support" });
    say("Hello support");
    await settle();
    expect(team.calls.filter((call) => call.path.endsWith("/attachments"))).toHaveLength(0);
  });

  it("gives the file back when the upload fails, so Asha can send it again", async () => {
    const { team } = await open();
    team.intercept = (_method, path) => path.endsWith("/attachments") ? Response.json({ error: "File is too large." }, { status: 413 }) : undefined;
    attach("plan.md");
    say("Here is the plan");
    await settle();
    expect(screen.getByLabelText("Attach file").closest("label")!.textContent).toContain("plan.md");
  });

  it("shows the file on the sent message", async () => {
    await open();
    attach("plan.md");
    say("Here is the plan");
    await settle();
    expect(within(article("Here is the plan")).getByText("plan.md")).toBeTruthy();
  });
});

describe("access changes while the room is open", () => {
  it("keeps Asha in the room with the reason when an action is refused after her role changed", async () => {
    const { team } = await open((server) => server.commit(BEN, LAUNCH, "Still here"));
    team.rooms.get(LAUNCH)!.members.set(ASHA, "member");
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Only room owners can remove members.")).toBeTruthy();
    expect(within(log()).getByText("Still here")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.queryByText(/Access to this room ended/)).toBeNull();
  });

  it("says so and stays when another owner already removed the same person", async () => {
    const { team } = await open((server) => server.commit(BEN, LAUNCH, "Still here"));
    team.rooms.get(LAUNCH)!.members.delete(BEN);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Member not found or cannot be removed.")).toBeTruthy();
    expect(within(log()).getByText("Still here")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("clears the room at once when Ben removes Asha", async () => {
    const { team } = await open((server) => server.commit(BEN, LAUNCH, "Private plan"));
    team.rooms.get(LAUNCH)!.members.delete(ASHA);
    act(() => { for (const socket of team.live("realtime")) socket.close(1008); });
    expect(screen.queryByText("Private plan")).toBeNull();
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Access to this room ended");
    await settle();
    expect(screen.queryByText("Private plan")).toBeNull();
  });

  it("clears the room and stops connecting when Asha was removed while the room connection was down", async () => {
    const { team } = await open((server) => server.commit(BEN, LAUNCH, "Private plan"));
    vi.useFakeTimers();
    const accept = team.accept.bind(team);
    let refused = 0;
    team.accept = (socket) => {
      if (!socket.url.pathname.endsWith("realtime")) return accept(socket);
      refused++;
      queueMicrotask(() => act(() => socket.close(1006)));
    };
    team.rooms.get(LAUNCH)!.members.delete(ASHA);
    act(() => { for (const socket of team.live("realtime")) socket.close(1006); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(screen.queryByText("Private plan")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Access to this room ended");
    const before = refused;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(refused).toBe(before);
  });

  it("adds a room Asha joined while the open room is busy", async () => {
    const { team } = await open();
    const pricing = "room_00000000000000000000beef";
    team.rooms.set(pricing, { roomId: pricing, title: "Pricing", visibility: "private", kind: "room", members: new Map([[BEN, "owner"], [ASHA, "member"]]) });
    act(() => { team.event("collaboration.change", pricing); team.refreshRoom(LAUNCH); });
    await settle();
    expect(rail("Pricing")).toBeTruthy();
  });

  it("drops a room added live from the list after Asha is removed from it", async () => {
    const { team } = await open();
    const pricing = "room_00000000000000000000beef";
    team.rooms.set(pricing, { roomId: pricing, title: "Pricing", visibility: "private", kind: "room", members: new Map([[BEN, "owner"], [ASHA, "member"]]) });
    act(() => team.event("room.updated", pricing, { room: { roomId: pricing, title: "Pricing", visibility: "private", kind: "room" } }));
    expect(rail("Pricing")).toBeTruthy();
    team.rooms.get(pricing)!.members.delete(ASHA);
    act(() => team.event("collaboration.change", LAUNCH));
    await settle();
    expect(within(screen.getByRole("list", { name: "Group chats" })).queryByText("Pricing")).toBeNull();
  });

  it("clears the room when a refused action shows that membership ended", async () => {
    const { team } = await open((server) => server.commit(BEN, LAUNCH, "Private plan"));
    team.rooms.get(LAUNCH)!.members.delete(ASHA);
    say("Am I in?");
    await settle();
    expect(screen.queryByText("Private plan")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Access to this room ended");
  });
});

describe("an approval that was already decided", () => {
  it("replaces the review with the room's status when Asha decided it in Slack", async () => {
    const handoff = {
      handoffId: "ho_1", taskId: "brief", senderActorId: `human:${ASHA}`, senderUserId: ASHA, recipientActorId: `human:${BEN}`, parentHandoffId: null,
      depth: 0, status: "active", grantedCapabilities: [], createdAt: 1, remainingBudget: 1, currentRootBudget: 1, approvalId: "approval-1", runId: "run-1",
      execution: { approvalStatus: "pending" },
    };
    const { team } = await open((server) => {
      server.handoffs = [handoff];
      server.intercept = (_method, path) => {
        if (!path.endsWith("/handoffs/ho_1/approval")) return undefined;
        handoff.execution = { approvalStatus: "approved" };
        return Response.json({ error: "This approval is unavailable or its room, employee, or shared sources changed. Refresh the room and request a new handoff.", code: "approval_unavailable" }, { status: 409 });
      };
    }, { renderApproval: (item, refreshRoom) => <RoomApprovalReview workspaceId={WORKSPACE} roomId={item.roomId} handoffId={item.handoffId} actorId={ASHA} onSettled={refreshRoom} /> });
    fireEvent.click(screen.getByRole("tab", { name: "Work" }));
    expect(await screen.findByText("Approval: approved")).toBeTruthy();
    expect(screen.queryByText(/request a new handoff/)).toBeNull();
    expect(team.calls.filter((call) => call.path.endsWith("/approval"))).toHaveLength(1);
  });
});

describe("the card of a task", () => {
  const task = { handoffId: "ho_1", taskId: "price-check", senderActorId: `human:${ASHA}`, senderUserId: ASHA, recipientActorId: `human:${BEN}`, parentHandoffId: null, depth: 0, status: "active", grantedCapabilities: [], createdAt: 1, remainingBudget: 1, currentRootBudget: 1, approvalId: "approval-1" };
  const card = (server: Team) => server.commit(ASHA, LAUNCH, "Asha → Mira: Check the prices", { messageKind: "handoff", payloadJson: JSON.stringify({ handoffId: "ho_1" }) } as Partial<Row>);

  it("takes the requester from the card to the approval in the Work panel", async () => {
    await open((server) => { server.handoffs = [{ ...task, execution: { approvalStatus: "pending" } }]; card(server); });
    expect(within(log()).getByText("Waiting for approval")).toBeTruthy();
    fireEvent.click(within(log()).getByRole("button", { name: "Review request" }));
    expect(screen.getByRole("complementary", { name: "Conversation details" }).classList.contains("hidden")).toBe(false);
    expect(document.activeElement).toBe(screen.getByText("price-check").closest("li"));
  });

  it("says the task is done when its result is in the room", async () => {
    await open((server) => {
      server.handoffs = [{ ...task, runId: "run-1", execution: { approvalStatus: "approved", runStatus: "running" } }];
      card(server);
    });
    expect(within(log()).getByText("Working")).toBeTruthy();
    cleanup();
    await open((server) => {
      server.handoffs = [{ ...task, runId: "run-1", execution: { approvalStatus: "approved", runStatus: "completed" } }];
      card(server);
      server.commit(BEN, LAUNCH, "Two prices differ", { sourceRunId: "run-1", sourceHandoffId: "ho_1" } as Partial<Row>);
    });
    expect(within(log()).queryByText("Working")).toBeNull();
    expect(within(log()).getAllByText("Done")).toHaveLength(2);
  });
});

describe("words and names a person meets", () => {
  it("says what to do when the connection drops, not the browser's error", async () => {
    const { team } = await open();
    team.intercept = () => Promise.reject(new TypeError("Failed to fetch"));
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Group chat" }));
    fireEvent.change(screen.getByLabelText("Group chat name"), { target: { value: "Pricing" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Could not reach Shiba. Check your connection and try again.")).toBeTruthy();
    expect(screen.getByLabelText("Group chat name")).toHaveProperty("value", "Pricing");
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });

  it("names the main controls and keeps them in the tab order", async () => {
    await open((server) => server.commit(BEN, LAUNCH, "Hi"));
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Group chat" }));
    fireEvent.click(screen.getByRole("button", { name: "Show room details" }));
    const controls = [
      screen.getByRole("button", { name: "Notifications" }), screen.getByRole("radio", { name: "Group chats" }),
      screen.getByRole("textbox", { name: "Group chat name" }), screen.getByRole("combobox", { name: "Group chat visibility" }),
      screen.getByRole("button", { name: /^Support/ }), screen.getByRole("button", { name: "Archive Support" }),
      screen.getByRole("button", { name: "Copy room link" }), screen.getByRole("textbox", { name: "Message" }),
      screen.getByLabelText("Attach file"), screen.getByRole("tab", { name: "People" }),
      screen.getByRole("combobox", { name: "Workspace member" }), screen.getByRole("button", { name: "Message Ben (ben@example.test)" }),
    ];
    for (const control of controls) expect(control.tabIndex).toBe(0);
    for (const control of [...document.querySelectorAll<HTMLElement>("button, input, select, textarea")].filter((item) => item.getAttribute("aria-hidden") !== "true"))
      expect(control.getAttribute("aria-label") || control.getAttribute("aria-labelledby") || control.closest("label")?.textContent || control.textContent, control.outerHTML.slice(0, 160)).toBeTruthy();
  });

  it("tells a new team to create its first room", async () => {
    const team = new Team();
    team.rooms.clear();
    team.install();
    render(<CollaborationView workspaceId={WORKSPACE} />);
    expect(await screen.findByText("Talk with people and AI employees here. Start with New chat, then choose who can join.")).toBeTruthy();
    expect(await screen.findByText("Choose a chat, or start one with New chat.")).toBeTruthy();
    // Nobody can make a channel, so the tab waits until one exists.
    expect(screen.queryByRole("radio", { name: "Channels" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the chat reads like one conversation", () => {
  const MINUTE = 60_000;
  const at = (minutes: number) => new Date(2027, 0, 15, 10, minutes).getTime();

  it("groups messages by author for a few minutes, with one name and time per group", async () => {
    await open((server) => {
      for (const [body, minutes] of [["First", 0], ["Second", 2], ["Third", 6], ["Much later", 20]] as const) server.commit(BEN, LAUNCH, body, { createdAt: at(minutes) });
      server.commit(ASHA, LAUNCH, "My answer", { createdAt: at(21) });
      server.commit(BEN, LAUNCH, "Next day", { createdAt: at(21) + 24 * 60 * MINUTE });
    });
    const named = (text: string) => within(article(text)).queryByText("Ben") !== null;
    expect(["First", "Second", "Third", "Much later", "Next day"].map(named)).toEqual([true, false, false, true, true]);
    expect(within(article("My answer")).getByText("You")).toBeTruthy();
    // A screen reader still hears the author and time of a message inside a group.
    expect(article("Second").getAttribute("aria-label")).toMatch(/^Ben .*10:02/);
  });

  it("keeps the text in the composer when a send fails", async () => {
    const { team } = await open();
    team.intercept = (method) => method === "POST" ? Response.json({ error: "Try again." }, { status: 500 }) : undefined;
    fireEvent.change(composer(), { target: { value: "Keep me" } });
    fireEvent.keyDown(composer(), { key: "Enter" });
    await settle();
    expect(composer().value).toBe("Keep me");
  });

  it("sends with Enter and makes a new line with Shift+Enter", async () => {
    const { team } = await open();
    fireEvent.change(composer(), { target: { value: "Ship it" } });
    fireEvent.keyDown(composer(), { key: "Enter", shiftKey: true });
    await settle();
    expect(team.sentBodies()).toEqual([]);
    fireEvent.keyDown(composer(), { key: "Enter" });
    await settle();
    expect(team.sentBodies()).toEqual(["Ship it"]);
    fireEvent.change(composer(), { target: { value: "   " } });
    fireEvent.keyDown(composer(), { key: "Enter" });
    await settle();
    expect(team.sentBodies()).toEqual(["Ship it"]);
  });

  it.each([["is composing", { isComposing: true }], ["commits in Safari", { keyCode: 229 }]])("does not send or pick a mention while an input method %s", async (_name, extra) => {
    const { team } = await open();
    fireEvent.change(composer(), { target: { value: "@b", selectionStart: 2 } });
    expect(screen.getByRole("listbox", { name: "Mention suggestions" })).toBeTruthy();
    fireEvent.keyDown(composer(), { key: "Enter", ...extra });
    await settle();
    expect(composer().value).toBe("@b");
    expect(team.sentBodies()).toEqual([]);
  });

  it("picks the mention on the first Enter and sends on the second", async () => {
    const { team } = await open();
    fireEvent.click(screen.getByRole("button", { name: "Mention" }));
    fireEvent.keyDown(composer(), { key: "Enter" });
    expect(composer().value).toBe("@Ben ");
    expect(team.sentBodies()).toEqual([]);
    fireEvent.keyDown(composer(), { key: "Enter" });
    await settle();
    expect(team.sentBodies()).toEqual([`@user:${BEN} `]);
  });

  it("drops a chosen file again before it is sent", async () => {
    const { team } = await open();
    attach("plan.md");
    fireEvent.click(screen.getByRole("button", { name: "Remove plan.md" }));
    say("No file");
    await settle();
    expect(team.calls.filter((call) => call.path.endsWith("/attachments"))).toHaveLength(0);
  });

  it("shows reactions only on a message that has some", async () => {
    await open((server) => {
      server.commit(BEN, LAUNCH, "Shipped", { reactions: [{ emoji: "🎉", count: 2, mine: true }] } as Partial<Row>);
      server.commit(BEN, LAUNCH, "Plain");
    });
    expect(within(article("Shipped")).getByRole("list", { name: "Reactions" }).textContent).toBe("🎉2, including you");
    expect(within(article("Plain")).queryByRole("list", { name: "Reactions" })).toBeNull();
  });

  it("opens the people panel from an empty room, at the field that does the job", async () => {
    await open();
    const panel = screen.getByRole("complementary", { name: "Conversation details" });
    expect(panel.classList.contains("hidden")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }));
    expect(panel.classList.contains("hidden")).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Workspace member" }));
    fireEvent.click(screen.getByRole("button", { name: "Close room details" }));
    expect(panel.classList.contains("hidden")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Add an AI employee" }));
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Employee profile" }));
  });

  it("does not offer an invite to a person who cannot invite", async () => {
    await open((server) => { server.rooms.get(LAUNCH)!.members.set(ASHA, "member"); });
    expect(screen.getByText("No messages yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Invite people" })).toBeNull();
  });
});

describe("new messages while Asha reads", () => {
  /** happy-dom has no layout: every message is 100px tall in a 200px window. */
  const layout = () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) { return this.getAttribute("role") === "log" ? this.querySelectorAll("article").length * 100 : 0; });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) { return this.getAttribute("role") === "log" ? 200 : 0; });
  };
  const divider = () => within(log()).queryByRole("separator", { name: "New messages" });
  const afterDivider = () => { let next = divider()?.nextElementSibling; while (next && next.tagName !== "ARTICLE") next = next.nextElementSibling; return next; };
  const jump = () => screen.queryByRole("button", { name: /^Jump to latest/ });
  const fill = (server: Team, count: number) => { for (let index = 1; index <= count; index++) server.commit(BEN, LAUNCH, `Note ${index}`); };

  it("marks the first unread message when she opens the room, and drops the mark when she answers", async () => {
    await open((server) => { fill(server, 5); server.readCursor.set(LAUNCH, 3); });
    await waitFor(() => expect(divider()).toBeTruthy());
    expect(afterDivider()).toBe(article("Note 4"));
    say("Thanks");
    await settle();
    expect(divider()).toBeNull();
  });

  it("does not mark her own message as new to her", async () => {
    await open((server) => { fill(server, 2); server.readCursor.set(LAUNCH, 2); server.commit(ASHA, LAUNCH, "From my phone"); server.commit(BEN, LAUNCH, "Reply"); });
    await waitFor(() => expect(divider()).toBeTruthy());
    expect(afterDivider()).toBe(article("Reply"));
  });

  it("follows the end while she is at the end, without a mark", async () => {
    layout();
    const { team } = await open((server) => fill(server, 5));
    await waitFor(() => expect(team.readCursor.get(LAUNCH)).toBe(5));
    say("Read them all");
    await settle();
    const shown = log().scrollTop;
    team.post(BEN, LAUNCH, "Live one");
    await settle();
    expect(log().scrollTop).toBe(shown + 100);
    expect(divider()).toBeNull();
    expect(jump()).toBeNull();
  });

  it("leaves her place alone when she reads older messages, counts what came, and jumps on request", async () => {
    layout();
    const { team } = await open((server) => { fill(server, 9); server.readCursor.set(LAUNCH, 9); });
    log().scrollTop = 300;
    fireEvent.scroll(log());
    expect(jump()?.textContent).toBe("Jump to latest");
    team.post(BEN, LAUNCH, "Live one");
    team.post(BEN, LAUNCH, "Live two");
    await settle();
    expect(log().scrollTop).toBe(300);
    expect(jump()?.textContent).toBe("Jump to latest2 new");
    expect(afterDivider()).toBe(article("Live one"));
    fireEvent.click(jump()!);
    expect(log().scrollTop).toBe(1100);
    expect(jump()).toBeNull();
    expect(document.activeElement).toBe(log());
  });

  it("brings her own message into view even when she had scrolled up", async () => {
    layout();
    await open((server) => { fill(server, 9); server.readCursor.set(LAUNCH, 9); });
    log().scrollTop = 300;
    fireEvent.scroll(log());
    say("Here is mine");
    await settle();
    expect(log().scrollTop).toBe(1000);
    expect(jump()).toBeNull();
  });
});

describe("unread", () => {
  const badge = (title: string) => rail(title).textContent!.match(new RegExp(`${title}(\\d*)`))![1];

  it("counts Ben's message in another room live, and clears it when Asha opens that room", async () => {
    const { team } = await open();
    expect(badge("Support")).toBe("");
    team.post(BEN, SUPPORT, "Customer is waiting");
    await waitFor(() => expect(badge("Support")).toBe("1"));
    fireEvent.click(rail("Support"));
    await screen.findByText("Customer is waiting");
    await waitFor(() => expect(badge("Support")).toBe(""));
    expect(team.readCursor.get(SUPPORT)).toBe(1);
  });

  it("reads the counts and the bell at most once a second while messages keep arriving", async () => {
    const { team } = await open();
    vi.useFakeTimers();
    const reads = (path: string) => team.calls.filter((call) => call.method === "GET" && call.path.startsWith(path)).length;
    const [lists, bells] = [reads("/api/collaboration/rooms?kind=dm"), reads("/api/workspace-notifications")];
    for (let sent = 0; sent < 10; sent++) {
      team.post(BEN, SUPPORT, `Update ${sent}`);
      await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    }
    expect(badge("Support")).toBe("1");
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(badge("Support")).toBe("10");
    expect(reads("/api/collaboration/rooms?kind=dm") - lists).toBe(2);
    expect(reads("/api/workspace-notifications") - bells).toBe(2);
  });

  it("does not leave the open room unread after Asha reads it", async () => {
    const { team } = await open((server) => { server.commit(BEN, LAUNCH, "One"); server.commit(BEN, LAUNCH, "Two"); });
    await waitFor(() => expect(badge("Launch")).toBe(""));
    team.post(BEN, LAUNCH, "Three");
    await waitFor(() => expect(team.readCursor.get(LAUNCH)).toBe(3));
    fireEvent.click(rail("Support"));
    await screen.findByRole("heading", { name: "Support" });
    await settle();
    expect(badge("Launch")).toBe("");
  });

  it("does not mark the open room read while the conversation list covers it on a phone", async () => {
    const { team } = await open();
    fireEvent.click(screen.getByRole("button", { name: "All conversations" }));
    team.post(BEN, LAUNCH, "Still unread");
    await waitFor(() => expect(badge("Launch")).toBe("1"));
    fireEvent.click(rail("Launch"));
    await waitFor(() => expect(badge("Launch")).toBe(""));
    expect(within(log()).getByRole("separator", { name: "New messages" })).toBeTruthy();
  });

  it("marks only the messages on screen as read when the open room does not reload", async () => {
    const { team } = await open((server) => server.commit(BEN, LAUNCH, "One"));
    await waitFor(() => expect(team.readCursor.get(LAUNCH)).toBe(1));
    team.intercept = (method, path) => method === "GET" && path.endsWith(LAUNCH) ? Response.json({ error: "Busy" }, { status: 503 }) : undefined;
    // An employee's reply comes with no text in the event, so only a reload can show it.
    team.commit(BEN, LAUNCH, "Not on screen yet");
    act(() => { team.event("room.message", LAUNCH); });
    await waitFor(() => expect(badge("Launch")).toBe("1"));
    expect(team.readCursor.get(LAUNCH)).toBe(1);
    team.intercept = undefined;
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await within(log()).findByText("Not on screen yet")).toBeTruthy();
    await waitFor(() => expect(team.readCursor.get(LAUNCH)).toBe(2));
    await waitFor(() => expect(badge("Launch")).toBe(""));
  });

  it("goes back to the list on a phone while a conversation cannot load", async () => {
    const { team } = await open();
    team.intercept = (method, path) => method === "GET" && path.endsWith(SUPPORT) ? Response.json({ error: "Busy" }, { status: 503 }) : undefined;
    fireEvent.click(rail("Support"));
    await screen.findByText("Conversation could not load.");
    const list = screen.getByRole("list", { name: "Group chats" });
    const hidden = () => Boolean(list.closest("[class*='@max-3xl/view:hidden']"));
    expect(hidden()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "All conversations" }));
    expect(hidden()).toBe(false);
  });

  it("shows the open room again when a notification points at it from the list on a phone", async () => {
    const { team } = await open((server) => {
      const row = server.commit(BEN, LAUNCH, "Look here");
      server.intercept = (method, path) => method === "GET" && path === "/api/workspace-notifications"
        ? Response.json({ notifications: [{ notificationId: "n1", kind: "mention", title: "Ben wrote to you", roomId: LAUNCH, messageId: row.messageId, createdAt: 1, readAt: null }] }) : undefined;
    });
    fireEvent.click(screen.getByRole("button", { name: "All conversations" }));
    team.post(BEN, LAUNCH, "Still covered");
    await waitFor(() => expect(badge("Launch")).toBe("1"));
    fireEvent.click(screen.getByRole("button", { name: "Notifications, 1 unread" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open source" }));
    await waitFor(() => expect(badge("Launch")).toBe(""));
  });

  it("lets a workspace admin manage people, but not owner settings, in a room without an owner", async () => {
    await open((server) => {
      server.rooms.get(LAUNCH)!.members.set(ASHA, "member").set(BEN, "member");
      server.detailExtra = { canManageMembers: true, slackLinks: [{ linkId: "l1", roomId: LAUNCH, status: "active", channelId: "C1", threadTs: "1.1", createdAt: 1 }] };
    });
    fireEvent.click(screen.getByRole("button", { name: "Show 2 members" }));
    expect(await screen.findByLabelText("Workspace member")).toBeTruthy();
    expect(screen.getByLabelText("Employee profile")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Remove" }).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Verified Slack thread")).toBeNull();
  });

  it("does not mark messages read while the page is hidden", async () => {
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { team } = await open((server) => server.commit(BEN, LAUNCH, "One"));
    await waitFor(() => expect(badge("Launch")).toBe("1"));
    expect(team.readCursor.has(LAUNCH)).toBe(false);
    hidden.mockReturnValue("visible");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(badge("Launch")).toBe(""));
  });

  it("shows a direct message from Ben on the DMs tab while Asha is in Group chats", async () => {
    const dm = "dm_0123456789abcdef0123";
    const { team } = await open((server) => server.rooms.set(dm, { roomId: dm, title: "Ben", visibility: "private", kind: "dm", members: new Map([[ASHA, "member"], [BEN, "member"]]) }));
    team.post(BEN, dm, "Got a minute?");
    await waitFor(() => expect(screen.getByRole("radio", { name: /DMs/ }).textContent).toContain("1 unread"));
  });

  it("marks a direct message read when Asha opens it from a notification", async () => {
    const dm = "dm_0123456789abcdef0123";
    const { team } = await open((server) => {
      server.rooms.set(dm, { roomId: dm, title: "Ben", visibility: "private", kind: "dm", members: new Map([[ASHA, "member"], [BEN, "member"]]) });
      const row = server.commit(BEN, dm, "Got a minute?");
      server.intercept = (method, path) => method === "GET" && path === "/api/workspace-notifications"
        ? Response.json({ notifications: [{ notificationId: "n1", kind: "mention", title: "Ben wrote to you", roomId: dm, messageId: row.messageId, createdAt: 1, readAt: null }] }) : undefined;
    });
    fireEvent.click(screen.getByRole("button", { name: "Notifications, 1 unread" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open source" }));
    await screen.findByText("Got a minute?");
    await waitFor(() => expect(team.readCursor.get(dm)).toBe(1));
    expect(team.calls.some((call) => call.method === "POST" && call.path === "/api/workspace-notifications/n1/read")).toBe(true);
    expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy();
  });

  it("rings the bell when Ben mentions Asha while the panel is closed", async () => {
    let notifications: unknown[] = [];
    const { team } = await open((server) => {
      server.intercept = (_method, path) => path === "/api/workspace-notifications" ? Response.json({ notifications }) : undefined;
    });
    expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy();
    notifications = [{ notificationId: "n1", kind: "mention", title: "Ben mentioned you", roomId: SUPPORT, messageId: "msg_1", createdAt: 1, readAt: null }];
    team.post(BEN, SUPPORT, `@user:${ASHA} can you look?`);
    expect(await screen.findByRole("button", { name: "Notifications, 1 unread" })).toBeTruthy();
  });
});

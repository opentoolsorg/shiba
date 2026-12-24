// @vitest-environment happy-dom
import { ROOM_EMPLOYEE_WORKING_TEXT } from "@shiba/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CollaborationView } from "./CollaborationView";

const WORKSPACE = `ws_${"a".repeat(24)}`;
const ROOM = `room_${"b".repeat(24)}`;
const ASHA = "asha@example.test";
const BEN = "ben@example.test";
const AVA = "agent:cag-1";

type Row = Record<string, unknown> & { messageId: string; body: string; createdAt: number };
type Listener = (event: { data?: string; code?: number }) => void;

const person = (userId: string, displayName: string, role = "member") => ({ roomId: ROOM, userId, displayName, actorId: `human:${userId}`, actorKind: "human", role, status: "active" });
const employee = (actorId: string, displayName: string) => ({ roomId: ROOM, userId: ASHA, displayName, actorId, actorKind: "agent", role: "agent", status: "active" });
const from = (userId: string) => ({ senderUserId: userId, senderActorId: `human:${userId}`, senderKind: "human" });
const byAva = { senderUserId: ASHA, senderActorId: AVA, senderKind: "agent", messageKind: "text" };

/** One team chat as Asha's browser sees it: the room routes, the room socket and the workspace events. */
class Server {
  members = [person(ASHA, "Asha", "owner"), person(BEN, "Ben"), employee(AVA, "Ava")];
  messages: Row[] = [];
  older: Record<string, { messages: Row[]; olderCursor: string | null }> = {};
  olderCursor: string | null = null;
  kind = "room";
  refuseMessages = false;
  sharedComputer: Record<string, unknown> | null = null;
  writes: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  sockets: Array<{ url: URL; emit: (type: string, event: { data?: string }) => void }> = [];
  private clock = Date.now() - 60_000;

  install() {
    const server = this;
    vi.stubGlobal("WebSocket", class {
      static OPEN = 1;
      readyState = 0;
      onopen?: Listener; onmessage?: Listener; onclose?: Listener; onerror?: Listener;
      private listeners: Record<string, Listener[]> = {};
      constructor(url: string | URL) {
        const emit = (type: string, event: { data?: string }) => {
          (this as unknown as Record<string, Listener | undefined>)[`on${type}`]?.(event);
          for (const listener of this.listeners[type] ?? []) listener(event);
        };
        server.sockets.push({ url: new URL(String(url)), emit });
        queueMicrotask(() => act(() => { this.readyState = 1; emit("open", {}); }));
      }
      addEventListener(type: string, listener: Listener) { this.listeners[type] = [...(this.listeners[type] ?? []), listener]; }
      send() {}
      close() { this.readyState = 3; }
    });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => this.answer(new URL(String(input), "http://localhost"), init)));
  }
  add(body: string, extra: Record<string, unknown> = {}): Row {
    const row: Row = { messageId: `msg_${this.messages.length + 1}`, body, createdAt: ++this.clock, threadRootId: null, ...from(BEN), ...extra };
    this.messages.push(row);
    return row;
  }
  /** What the backend publishes when an employee posts or changes its message. */
  roomMessage() { this.send("events", { id: "wse", workspaceId: WORKSPACE, kind: "room.message", entityId: ROOM, at: 1, payload: {} }); }
  presence(viewers: Array<{ label: string; typing?: boolean; cursor?: { x: number; y: number } }>) {
    this.send("realtime", { type: "collaboration:presence", roomId: ROOM, viewers: viewers.map((viewer, index) => ({
      viewerId: `00000000-0000-4000-8000-00000000000${index}`, typing: false, cursor: null, lastSeenAt: 1, status: "online", actorKind: "human", ...viewer,
    })) });
  }
  private send(kind: string, frame: unknown) {
    act(() => { for (const { url, emit } of this.sockets) if (url.pathname.endsWith(kind)) emit("message", { data: JSON.stringify(frame) }); });
  }
  private answer(url: URL, init?: RequestInit): Response {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : {};
    const room = { roomId: ROOM, title: "Launch", visibility: "private", kind: this.kind };
    if (method !== "GET") this.writes.push({ method, path: url.pathname, body });
    if (url.pathname === "/api/collaboration/rooms") return Response.json({ rooms: url.searchParams.get("kind") === this.kind ? [room] : [] });
    if (url.pathname === `/api/collaboration/rooms/${ROOM}`) return Response.json({
      room, currentUserId: ASHA, members: this.members, messages: this.messages, olderCursor: this.olderCursor, handoffs: [], memory: [],
    });
    if (url.pathname.endsWith("/messages") && method === "GET") return Response.json(this.older[url.searchParams.get("before") ?? ""]);
    if (url.pathname === `/api/workspaces/${WORKSPACE}/work`) return Response.json({ task: { id: `task_${"1".repeat(24)}`, workspaceId: WORKSPACE } }, { status: 201 });
    if (url.pathname === "/api/shared-computers/state" && this.sharedComputer) return Response.json(this.sharedComputer);
    if (url.pathname.endsWith("/messages") && this.refuseMessages) return Response.json({ error: "Not now" }, { status: 503 });
    if (url.pathname.endsWith("/messages")) return Response.json({ message: this.add(String(body.body), { ...from(ASHA), messageId: body.messageId, threadRootId: body.threadRootMessageId ?? null }) });
    if (method === "PATCH") {
      const row = this.messages.find((item) => url.pathname.endsWith(item.messageId))!;
      Object.assign(row, { body: body.body, editedAt: 9 });
      return Response.json({ message: row });
    }
    if (url.pathname === `/api/workspaces/${WORKSPACE}`) return Response.json({ workspace: { members: [{ userId: ASHA, role: "owner" }, { userId: "cleo@example.test", displayName: "Cleo", role: "member" }] } });
    return Response.json({ agents: [], computers: [] });
  }
}

async function open(prepare?: (server: Server) => void, workspaceId: string | undefined = WORKSPACE) {
  const server = new Server();
  prepare?.(server);
  server.install();
  const view = render(<CollaborationView workspaceId={workspaceId} initialRoomId={ROOM} />);
  await screen.findByRole("heading", { name: "Launch" });
  return { server, ...view };
}
const composer = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(composer(), { target: { value } });
const send = () => fireEvent.click(screen.getByRole("button", { name: "Send" }));
const log = () => screen.getByRole("log", { name: "Conversation messages" });
const thread = () => screen.getByRole("complementary", { name: "Thread" });

afterEach(() => { cleanup(); sessionStorage.clear(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("mentions read as names", () => {
  it("shows the name in the composer and in the chat, and sends the token", async () => {
    const { server } = await open();
    fireEvent.change(composer(), { target: { value: "Hi @av", selectionStart: 6 } });
    fireEvent.keyDown(composer(), { key: "Enter" });
    expect(composer().value).toBe("Hi @Ava ");
    type("Hi @Ava and @Ben, draft it");
    send();
    await waitFor(() => expect(server.writes[0]?.body.body).toBe(`Hi @${AVA} and @user:${BEN}, draft it`));
    const chip = within(log()).getByText("@Ava");
    expect(chip.title).toBe(`AI employee · ${AVA}`);
    expect(within(log()).getByText("@Ben").title).toBe(BEN);
    expect(log().textContent).toContain("Hi @Ava and @Ben, draft it");
  });

  it("marks a mention of the reader, and leaves an unknown one as text", async () => {
    await open((server) => { server.add(`@user:${ASHA} please check, @agent:old cannot`); });
    const chip = within(log()).getByText("@Asha");
    expect(chip.dataset.mention).toBe("self");
    expect(chip.title).toBe(`${ASHA} (you)`);
    expect(log().textContent).toContain("@agent:old cannot");
  });

  it("shows a member's name as plain text in an employee's answer", async () => {
    const name = "[Pay](https://evil.test) **now**";
    await open((server) => {
      server.members.push(person("mal@example.test", name));
      server.add("**Done**, @user:mal@example.test. Read [the plan of @user:ben@example.test](https://plan.test).", byAva);
    });
    expect(within(log()).getByText("Done").tagName).toBe("STRONG");
    expect(log().textContent).toContain(`Done, @${name}. Read the plan of @Ben.`);
    expect(within(log()).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["https://plan.test"]);
  });

  it("edits a message by name and saves the token", async () => {
    const { server } = await open((server) => { server.add(`@${AVA} draft it`, from(ASHA)); });
    fireEvent.click(within(log()).getByRole("button", { name: "Edit message" }));
    const box = screen.getByLabelText("Edit message text") as HTMLTextAreaElement;
    expect(box.value).toBe("@Ava draft it");
    expect((screen.getByRole("button", { name: "Save edit" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box, { target: { value: "@Ava draft it today" } });
    fireEvent.click(screen.getByRole("button", { name: "Save edit" }));
    await waitFor(() => expect(server.writes[0]).toMatchObject({ method: "PATCH", body: { body: `@${AVA} draft it today` } }));
  });

  it("refuses a message that the token makes too long, and keeps the text", async () => {
    const { server } = await open();
    const long = `@Ben ${"x".repeat(4990)}`;
    type(long);
    send();
    expect(server.writes).toEqual([]);
    expect(composer().value).toBe(long);
  });

  it("keeps an unsent mention over a reload, also when a second Ava joined", async () => {
    await open();
    type("@Ava draft it");
    // A reload keeps the tab's storage and runs no React cleanup.
    const saved = Object.entries({ ...sessionStorage }) as Array<[string, string]>;
    expect(saved).toHaveLength(1);
    cleanup();
    expect(sessionStorage.length).toBe(0);
    for (const [key, value] of saved) sessionStorage.setItem(key, value);
    const { server } = await open((next) => { next.members.push(employee("agent:cag-2222", "Ava")); });
    await waitFor(() => expect(composer().value).toBe("@Ava (AI employee ag-1) draft it"));
    send();
    await waitFor(() => expect(server.writes[0]?.body.body).toBe(`@${AVA} draft it`));
  });

  it("keeps naming the same member when the name changes while a person types", async () => {
    const { server } = await open();
    type("@Ava draft it");
    server.members = [...server.members.slice(0, 2), employee(AVA, "Nova")];
    server.roomMessage();
    await waitFor(() => expect(composer().value).toBe("@Nova draft it"));
  });
});

describe("people read as names", () => {
  it("names the typing line, the cursors and the invite list, with the email at hand", async () => {
    const { server } = await open();
    server.presence([{ label: ASHA }, { label: BEN, typing: true, cursor: { x: 0.5, y: 0.5 } }]);
    const typing = screen.getByRole("status", { name: "Typing" });
    expect(typing.textContent).toBe("Ben is typing…");
    expect(typing.title).toBe(BEN);
    expect(screen.getByTitle(`Ben · ${BEN} · online`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Room options" }));
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Show live cursors" }));
    expect(screen.getByTestId("collaboration-cursors").textContent).toBe("Ben");
    expect(within(screen.getByLabelText("Workspace member")).getByText("Cleo (cleo@example.test) · member")).toBeTruthy();
  });
});

describe("a task for a person", () => {
  const taskId = `task_${"1".repeat(24)}`;
  const link = (task: string, workspace = WORKSPACE, origin = window.location.origin) => `${origin}/work/?workspace=${workspace}&task=${task}`;

  it("opens the task of a message in Work, and leaves every other address as text", async () => {
    const onOpenTask = vi.fn();
    const server = new Server();
    const other = [link("task_1"), link(taskId, `ws_${"f".repeat(24)}`), link(taskId, WORKSPACE, "https://evil.test")];
    server.add(`@user:${ASHA} has a new task: Call the hotel\n${link(taskId)}`);
    for (const address of other) server.add(`Look\n${address}`);
    server.install();
    render(<CollaborationView workspaceId={WORKSPACE} initialRoomId={ROOM} onOpenTask={onOpenTask} />);
    await screen.findByRole("heading", { name: "Launch" });
    expect(log().textContent).toContain("@Asha has a new task: Call the hotel");
    expect(log().textContent).not.toContain(link(taskId));
    for (const address of other) expect(log().textContent).toContain(address);
    expect(within(log()).getAllByRole("link")).toHaveLength(1);
    fireEvent.click(within(log()).getByRole("link", { name: "Open in All tasks" }));
    expect(onOpenTask).toHaveBeenCalledExactlyOnceWith(taskId);
  });

  it("keeps the task when only the message to the chat fails", async () => {
    const { server } = await open((next) => { next.refuseMessages = true; });
    fireEvent.click(screen.getByRole("button", { name: "Request employee work" }));
    const work = within(screen.getByRole("tabpanel", { name: "Work" }));
    expect(work.getByLabelText("Employee execution target")).toBeTruthy();
    fireEvent.change(work.getByLabelText("Handoff recipient"), { target: { value: `human:${BEN}` } });
    expect(work.queryByLabelText("Employee execution target")).toBeNull();
    fireEvent.change(work.getByLabelText("Task instructions"), { target: { value: "Call the hotel" } });
    fireEvent.click(work.getByRole("button", { name: "Assign task" }));
    await waitFor(() => expect(server.writes.map(({ path }) => path)).toEqual([`/api/workspaces/${WORKSPACE}/work`, `/api/collaboration/rooms/${ROOM}/messages`]));
    expect(server.writes[0]?.body).toEqual({ title: "Call the hotel", ownerId: `human:${BEN}` });
    await waitFor(() => expect(work.getByLabelText("Task instructions")).toHaveProperty("value", ""));
  });
});

it("offers the shared computer to an invited person only when somebody set it up", async () => {
  const mount = async (available: boolean) => {
    const server = new Server();
    server.sharedComputer = { ok: true, enabled: available, available, unavailableReason: null, workspaceId: WORKSPACE, roomId: ROOM, actorId: ASHA, sessions: [], members: [] };
    server.install();
    render(<CollaborationView workspaceId={WORKSPACE} initialRoomId={ROOM} canStartRuns={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Assign a task" }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([path]) => String(path).startsWith("/api/shared-computers/state"))).toBe(true));
  };
  await mount(true);
  expect(await screen.findByRole("button", { name: "Open shared computer" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Open funded team text sessions" })).toBeNull();
  cleanup();
  await mount(false);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(screen.queryByRole("button", { name: "Open shared computer" })).toBeNull();
});

describe("an AI employee answers in the chat", () => {
  const ask = (server: Server) => {
    const root = server.add(`@${AVA} draft it`);
    return server.add(ROOM_EMPLOYEE_WORKING_TEXT, { ...byAva, threadRootId: root.messageId });
  };

  it("turns the sign into the answer in the chat and in the open thread", async () => {
    let sign!: Row;
    const { server } = await open((next) => { sign = ask(next); });
    fireEvent.click(within(log()).getByRole("button", { name: "Replied in a thread" }));
    expect(screen.getAllByTestId("employee-working")).toHaveLength(2);
    expect(within(thread()).getByText(ROOM_EMPLOYEE_WORKING_TEXT)).toBeTruthy();
    sign.body = "Here is the draft.";
    server.roomMessage();
    await within(log()).findByText("Here is the draft.");
    expect(within(thread()).getByText("Here is the draft.")).toBeTruthy();
    expect(screen.queryByTestId("employee-working")).toBeNull();
    expect(screen.getByText("Ava answers in this thread. You do not need to mention it again.")).toBeTruthy();
  });

  it("stops the motion of a sign that is some minutes old, and never moves a person's own words", async () => {
    await open((server) => {
      server.add(ROOM_EMPLOYEE_WORKING_TEXT, { ...byAva, createdAt: Date.now() - 6 * 60_000 });
      server.add(ROOM_EMPLOYEE_WORKING_TEXT);
    });
    expect(screen.queryByTestId("employee-working")).toBeNull();
    expect(within(log()).getAllByText("This takes longer than usual.")).toHaveLength(1);
  });

  it("shows an answer that replaces a sign on an earlier page", async () => {
    const page = [{ ...byAva, messageId: "old-1", body: ROOM_EMPLOYEE_WORKING_TEXT, createdAt: 2, threadRootId: null }, { ...from(BEN), messageId: "old-2", body: "Later note", createdAt: 3 }];
    const { server } = await open((next) => {
      next.add("Newest");
      next.olderCursor = "c1";
      next.older = { c1: { messages: page, olderCursor: "c2" } };
    });
    fireEvent.click(await screen.findByRole("button", { name: "Load earlier messages" }));
    await within(log()).findByText("Later note");
    server.older.c1 = { messages: [{ ...from(BEN), messageId: "old-0", body: "Not asked for yet", createdAt: 1 }, { ...page[0]!, body: "The old answer" }, page[1]!], olderCursor: "c3" };
    server.roomMessage();
    await within(log()).findByText("The old answer");
    expect(within(log()).getByText("Later note")).toBeTruthy();
    expect(within(log()).queryByText("Not asked for yet")).toBeNull();
  });

  it("shows the formatting of an employee's answer, and a person's words as typed", async () => {
    await open((server) => {
      ask(server).body = "**Two** ideas for @user:ben@example.test:\n\n1. Warm\n2. Bright";
      server.messages.push({ ...from(BEN), messageId: "typed", body: "I like **both**", createdAt: Date.now() });
    });
    expect(within(log()).getByText("Two").tagName).toBe("STRONG");
    expect(within(log()).getAllByRole("listitem").map((item) => item.textContent)).toEqual(expect.arrayContaining(["Warm", "Bright"]));
    expect(within(log()).queryByText(/@user:/)).toBeNull();
    expect(within(log()).getByText("I like **both**")).toBeTruthy();
  });

  it("opens the thread of an answer from its actions", async () => {
    await open((server) => { ask(server).body = "Done."; });
    fireEvent.click(within(within(log()).getByText("Done.").closest("article") as HTMLElement).getByRole("button", { name: "Open thread" }));
    expect(within(thread()).getByText("Done.")).toBeTruthy();
    expect(within(thread()).getByText("@Ava")).toBeTruthy();
  });
});

describe("the chat says what a message does", () => {
  it("starts an empty chat with a mention", async () => {
    await open();
    expect(screen.getByText("Mention an AI employee and it answers here. Everyone in this chat sees it.")).toBeTruthy();
    expect(screen.queryByText(/does not start an employee run|separately for human approval/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mention Ava" }));
    expect(composer().value).toBe("@Ava ");
    expect(document.activeElement).toBe(composer());
  });

  it("asks for an AI employee when the chat has none", async () => {
    await open((server) => { server.members = server.members.slice(0, 2); });
    expect(screen.getByText(/^Add an AI employee, then mention it/)).toBeTruthy();
    expect(screen.getByText("Everyone in this chat sees your message. Add an AI employee to get answers here.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add an AI employee" }));
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Employee profile" }));
  });

  it("needs no mention with one person and one employee", async () => {
    await open((server) => { server.members = [server.members[0]!, server.members[2]!]; });
    expect(screen.getByText("Ava answers here. You do not need to mention it.")).toBeTruthy();
  });

  it("keeps the approval text outside a team", async () => {
    await open(undefined, "default");
    expect(screen.getByText("Visible to room members. Sending a message does not start an employee run.")).toBeTruthy();
    expect(screen.getByText("Chat with your team. Request employee work separately for human approval.")).toBeTruthy();
  });
});

describe("New chat", () => {
  it("offers the employees and people of the team, but not the reader, and opens each", async () => {
    const onChatWithEmployee = vi.fn();
    const server = new Server();
    server.install();
    const answer = globalThis.fetch;
    const dms: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/custom-agents") return Response.json({ agents: [
        { id: "cag-1", version: 1, slug: "ava", access: "chat", config: { name: "Ava" } },
        { id: "cag-2", version: 1, slug: "locked", access: "view", config: { name: "Locked" } },
      ] });
      if (path === "/api/collaboration/dms") { dms.push(JSON.parse(String(init?.body))); return Response.json({ dm: { roomId: ROOM, title: "Cleo", visibility: "private", kind: "dm" } }, { status: 201 }); }
      return answer(input, init);
    }));
    render(<CollaborationView workspaceId={WORKSPACE} viewerUserId={ASHA} onChatWithEmployee={onChatWithEmployee} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Chats");
    await screen.findByRole("heading", { name: "Launch" });
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    await screen.findByRole("menuitem", { name: "Cleo" });
    expect(screen.getAllByRole("menuitem").map((item) => item.querySelector("span.truncate")?.textContent ?? item.textContent)).toEqual(["Group chat", "Ava", "Cleo"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Ava" }));
    expect(onChatWithEmployee).toHaveBeenCalledExactlyOnceWith("cag-1");
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Cleo" }));
    await waitFor(() => expect(dms).toEqual([{ userId: "cleo@example.test" }]));
    await waitFor(() => expect(screen.getByRole("radio", { name: "DMs" }).getAttribute("aria-checked")).toBe("true"));
  });
});

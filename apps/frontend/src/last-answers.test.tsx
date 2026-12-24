// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { JSX } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CollaborationView } from "./components/CollaborationView";
import { ExtensionSkillsView } from "./components/ExtensionSkillsView";
import { FilesView } from "./components/knowledge/FilesView";
import { LibraryView } from "./components/knowledge/LibraryView";
import { MarketplaceApps } from "./components/MarketplaceApps";
import { MembersSettings } from "./components/settings/MembersSettings";
import { WorkspaceSettings } from "./components/settings/WorkspaceSettings";
import { SettingsPage } from "./components/SettingsPage";
import { SkillsView } from "./components/SkillsView";
import { TeamWorkspaceView } from "./components/TeamWorkspaceView";
import { WorkspaceAiPanel } from "./components/WorkspaceAiPanel";
import { confirmEarlyReads, forgetSignedInAccount } from "./early-reads";
import { forgetAnswers, keepAnswer, readAhead, recallAnswer } from "./last-answers";
import { readPagesAhead } from "./read-ahead";

const me = "owner@example.com";
const team = `ws_${"a".repeat(24)}`;
const membership = { workspaceId: team, userId: me, role: "owner", version: 1, joinedAt: 1 };
const workspace = { workspaceId: team, name: "Acme", version: 1, createdAt: 1, membership, members: [membership, { ...membership, userId: "sam@example.com", role: "member" }], invitations: [] };
const room = { roomId: "room-1", title: "Delivery team", visibility: "private", kind: "room", unreadCount: 1, lastMessageSeq: 2 };
const message = (id: string) => ({ messageId: id, senderUserId: me, senderActorId: `human:${me}`, senderKind: "human", body: `text ${id}`, createdAt: 1 });
const roomDetail = { room, currentUserId: me, members: [{ actorId: `human:${me}`, userId: me, role: "owner", actorKind: "human", displayName: "Owner" }], messages: [message("a")], lastMessageSeq: 1, olderCursor: null, handoffs: [] };
const app = (name: string) => ({ id: name, providerKey: name, name, description: "", connectable: true, isConnected: false, source: "composio" });
const file = { id: "f1", name: "Plan.md", mimeType: "text/markdown", size: 4, version: 1, scope: "personal", folderId: null, createdAt: 1, updatedAt: 1, ingestion: { state: "ready" } };

const aiSettings = { provider: null, model: null, backgroundModel: null, dailyReplyLimit: 100, repliesToday: 7, keys: [] };

const library = {
  generatedAt: 2, agents: [], workflows: [], deletedItems: [], truncated: false, incomplete: false,
  counts: { all: 1, recent: 1, notInFolder: 1, deleted: 0, deletedAgents: 0, types: { images: 0, documents: 1, code: 0, spreadsheets: 0, "audio-video": 0, notes: 0, pages: 0, results: 0, other: 0 } },
  items: [{ id: "l1", title: "Launch plan", type: "documents", mime: "text/markdown", createdAt: 1, updatedAt: 1, source: { kind: "knowledge-file", label: "File" } }],
};

/** Path to answer. The longest path that starts the request wins. */
type Answers = Record<string, () => unknown>;
const answers: Answers = {
  "/api/workspace-integrations/catalog": () => ({ items: [app("Slack")], hasMore: false, total: 1 }),
  "/api/workspace-integrations/connections": () => ({ ok: true, workspaceId: team, canManage: true, connections: [] }),
  "/api/library": () => library,
  "/api/files": () => ({ files: [file] }),
  "/api/files/folders": () => ({ folders: [] }),
  "/api/skills": () => ({ skills: [{ id: "s1", version: 1, status: "draft", owned: true, name: "Brief writing", instructions: "Keep it short", createdAt: 1, updatedAt: 1 }] }),
  "/api/v1/extensions/skills": () => [{ _id: "e1", name: "Weekly report", description: "", instructions: "", enabled: true, scope: "personal", version: 1 }],
  [`/api/workspaces/${team}`]: () => ({ workspace }),
  "/api/org/model-keys/settings": () => ({ settings: aiSettings }),
  "/api/workspace-behaviour": () => ({ settings: { version: 1, instructions: "", responseStyle: "balanced", brand: {} }, canEdit: true }),
  "/api/collaboration/rooms": () => ({ rooms: [room] }),
  "/api/collaboration/rooms/room-1": () => roomDetail,
};
const asked = vi.fn<(path: string, method: string) => void>();
const serve = (changes: Answers = {}) => vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const path = String(input).split("?")[0]!;
  asked(path, init?.method ?? "GET");
  const all = { ...answers, ...changes };
  const body = await all[path]?.();
  return body instanceof Response ? body : Response.json(body ?? {}, { status: body ? 200 : 404 });
}));
/** The server took the request and has not answered. */
const silent = () => vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
  asked(String(input).split("?")[0]!, init?.method ?? "GET");
  return new Promise<Response>(() => {});
}));

const pages: Array<[string, () => JSX.Element, string]> = [
  ["Apps", () => <MarketplaceApps actorId={me} workspaceId={team} workspaceRole="owner" />, "Slack"],
  ["Files", () => <FilesView />, "Plan.md"],
  ["team Skills", () => <SkillsView actorId={me} workspaceId={team} workspaceRole="owner" />, "Brief writing"],
  ["Skills", () => <ExtensionSkillsView />, "Weekly report"],
  ["AI settings", () => <WorkspaceAiPanel workspaceId={team} canManage managers={[]} />, "7 used today. The count restarts at midnight UTC."],
  ["Members", () => <TeamWorkspaceView actorId={me} workspaceId={team} membersOnly />, "sam@example.com"],
  ["a settings section", () => <MembersSettings actorId={me} workspaceId={team} onOpenTeam={() => {}} />, "sam@example.com"],
  ["Chats", () => <CollaborationView workspaceId={team} viewerUserId={me} initialRoomId="room-1" />, "text a"],
  ["the Library", () => <LibraryView workspaceId={team} />, "Launch plan"],
];

beforeEach(() => { asked.mockClear(); vi.stubGlobal("WebSocket", undefined); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("coming back to a page", () => {
  it.each(pages)("shows %s at once, before the server answers", async (_name, page, text) => {
    serve();
    render(page());
    await screen.findAllByText(text);
    cleanup();
    asked.mockClear();
    silent();
    render(page());
    expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    // It is only a first look: the page still asks the server.
    expect(asked).toHaveBeenCalled();
  });

  it("replaces the last apps with the server's new list", async () => {
    serve();
    render(pages[0]![1]());
    await screen.findAllByText("Slack");
    cleanup();
    serve({ "/api/workspace-integrations/catalog": () => ({ items: [app("Linear")], hasMore: false, total: 1 }) });
    render(pages[0]![1]());
    await screen.findAllByText("Linear");
    expect(screen.queryByText("Slack")).toBeNull();
  });

  it.each([pages[0]!, pages[5]!, pages[6]!, pages[8]!])("removes the last %s when access ended, also for the next visit", async (_name, page, text) => {
    serve();
    render(page());
    await screen.findAllByText(text);
    cleanup();
    const refused = () => Response.json({ error: "Not found." }, { status: 404 });
    serve({ "/api/workspace-integrations/catalog": refused, "/api/workspace-integrations/connections": refused, "/api/library": refused, [`/api/workspaces/${team}`]: refused });
    render(page());
    await waitFor(() => expect(screen.queryByText(text)).toBeNull());
    cleanup();
    silent();
    render(page());
    expect(screen.queryByText(text)).toBeNull();
  });

  it("marks a chat as read only after the server shows it again", async () => {
    serve();
    render(pages[7]![1]());
    await screen.findByText("text a");
    cleanup();
    asked.mockClear();
    let answer = (_detail: unknown) => {};
    serve({ "/api/collaboration/rooms/room-1": () => new Promise((resolve) => { answer = resolve; }) });
    render(pages[7]![1]());
    await waitFor(() => expect(asked.mock.calls.filter(([path]) => path === "/api/collaboration/rooms").length).toBeGreaterThan(2));
    expect(screen.getByText("text a")).toBeTruthy();
    expect(asked).not.toHaveBeenCalledWith("/api/collaboration/read-cursors", "PUT");
    answer({ ...roomDetail, messages: [message("a"), message("b")], lastMessageSeq: 2 });
    await screen.findByText("text b");
    await waitFor(() => expect(asked).toHaveBeenCalledWith("/api/collaboration/read-cursors", "PUT"));
  });
});

describe("the first visit to a page", () => {
  const ahead = (signal = new AbortController().signal) => readPagesAhead({ actorId: me, workspaceId: team, signal });

  it.each([
    pages[0]!, ["Files", () => <FilesView workspaceId={team} />, "Plan.md"] as const, pages[2]!, pages[4]!, pages[6]!, pages[8]!,
    ["Chats", () => <CollaborationView workspaceId={team} viewerUserId={me} />, "text a"] as const,
  ])("shows %s at once when the browser had time to read ahead", async (_name, page, text) => {
    serve();
    await ahead();
    expect(asked.mock.calls.every(([, method]) => method === "GET")).toBe(true);
    silent();
    render(page());
    expect(screen.getAllByText(text).length).toBeGreaterThan(0);
  });

  it("shows a person's own skills at once", async () => {
    serve();
    await readPagesAhead({ actorId: me, signal: new AbortController().signal });
    silent();
    render(<ExtensionSkillsView />);
    expect(screen.getAllByText("Weekly report").length).toBeGreaterThan(0);
  });

  it("goes on after a refused read, and that page asks again", async () => {
    serve({ "/api/workspace-integrations/catalog": () => new Response("{}", { status: 500 }) });
    await ahead();
    expect(asked).toHaveBeenCalledWith("/api/files", "GET");
    serve();
    render(pages[0]![1]());
    expect(screen.queryByText("Slack")).toBeNull();
    await screen.findAllByText("Slack");
  });

  it("keeps nothing and stops after the workspace changed", async () => {
    const workspaceChanged = new AbortController();
    serve({ "/api/workspace-integrations/catalog": () => { workspaceChanged.abort(); return answers["/api/workspace-integrations/catalog"]!(); } });
    await ahead(workspaceChanged.signal);
    expect(asked).not.toHaveBeenCalledWith("/api/files", "GET");
    silent();
    render(pages[0]![1]());
    expect(screen.queryByText("Slack")).toBeNull();
  });
});

it("does not replace what a person types in the AI settings with an answer that comes later", async () => {
  serve();
  render(pages[4]![1]());
  await screen.findByText(/7 used today/);
  cleanup();
  let answer = (_body: unknown) => {};
  serve({ "/api/org/model-keys/settings": () => new Promise((resolve) => { answer = resolve; }) });
  render(pages[4]![1]());
  const key = screen.getByPlaceholderText<HTMLInputElement>(/^Paste your/);
  fireEvent.change(key, { target: { value: "typed-by-hand" } });
  answer({ settings: { ...aiSettings, repliesToday: 8 } });
  await screen.findByText(/8 used today/);
  expect(key.value).toBe("typed-by-hand");
});

it("opens a chat without waiting for the list of chats", async () => {
  serve({ "/api/collaboration/rooms": () => new Promise(() => {}) });
  render(pages[7]![1]());
  await screen.findByText("text a");
});

it("takes a refused chat away when the list of chats fails too", async () => {
  serve();
  render(pages[7]![1]());
  await screen.findByText("text a");
  cleanup();
  serve({
    "/api/collaboration/rooms": () => new Response("{}", { status: 500 }),
    "/api/collaboration/rooms/room-1": () => Response.json({ error: "Not found.", code: "room_not_found" }, { status: 404 }),
  });
  render(pages[7]![1]());
  await waitFor(() => expect(screen.queryByText("text a")).toBeNull());
});

it("keeps a saved AI setting when an older read answers after the save", async () => {
  serve();
  render(pages[4]![1]());
  await screen.findByText(/7 used today/);
  cleanup();
  const saved = { ...aiSettings, provider: "openai", model: "gpt-x", backgroundModel: "gpt-x", dailyReplyLimit: 50, keys: [{ provider: "openai", configured: true, last4: "1234" }] };
  keepAnswer(`workspace-ai:${team}`, saved);
  let answer = (_body: unknown) => {};
  const settings = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; })).mockImplementation(() => ({ settings: { ...saved, dailyReplyLimit: 60 } }));
  serve({ "/api/org/model-keys/settings": settings });
  render(pages[4]![1]());
  const limit = () => screen.getByLabelText<HTMLInputElement>("AI replies allowed each day");
  fireEvent.change(limit(), { target: { value: "60" } });
  fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
  await screen.findByText(/^Saved/);
  answer({ settings: { ...saved, dailyReplyLimit: 300 } });
  await new Promise((done) => setTimeout(done, 0));
  expect(limit().value).toBe("60");
  expect(recallAnswer<{ dailyReplyLimit: number }>(`workspace-ai:${team}`)?.dailyReplyLimit).toBe(60);
});

it("shows the AI form again after a retry, with the typed text", async () => {
  serve();
  render(pages[4]![1]());
  await screen.findByText(/7 used today/);
  cleanup();
  let refuse = (_body: unknown) => {};
  serve({ "/api/org/model-keys/settings": () => new Promise((resolve) => { refuse = resolve; }) });
  render(pages[4]![1]());
  fireEvent.change(screen.getByPlaceholderText(/^Paste your/), { target: { value: "typed-by-hand" } });
  refuse(new Response("{}", { status: 500 }));
  const retry = await screen.findByRole("button", { name: /retry|try again/i });
  serve({ "/api/org/model-keys/settings": () => ({ settings: { ...aiSettings, repliesToday: 9 } }) });
  fireEvent.click(retry);
  expect((await screen.findByPlaceholderText<HTMLInputElement>(/^Paste your/)).value).toBe("typed-by-hand");
  cleanup();
  silent();
  render(pages[4]![1]());
  expect(screen.getByText(/9 used today/)).toBeTruthy();
});

describe("the workspace name", () => {
  const other = `ws_${"b".repeat(24)}`;
  const named = (workspaceId: string, name: string, version = 1) => ({ workspace: { ...workspace, workspaceId, name, version, membership: { ...membership, workspaceId }, members: workspace.members.map((member) => ({ ...member, workspaceId })) } });
  const field = () => screen.getByLabelText<HTMLInputElement>("Workspace name");

  it("belongs to the workspace that is open", async () => {
    serve({ [`/api/workspaces/${team}`]: () => named(team, "Acme"), [`/api/workspaces/${other}`]: () => named(other, "Beta") });
    const page = (workspaceId: string) => <SettingsPage section="workspace" workspaceId={workspaceId} actorId={me} />;
    const { rerender } = render(page(other));
    await waitFor(() => expect(field().value).toBe("Beta"));
    rerender(page(team));
    await waitFor(() => expect(field().value).toBe("Acme"));
    rerender(page(other));
    expect(field().value).toBe("Beta");
  });

  it("keeps typed text when a newer answer comes, and saves it with the version that the person saw", async () => {
    serve();
    render(<WorkspaceSettings workspaceId={team} onOpenTeam={() => {}} />);
    await waitFor(() => expect(field().value).toBe("Acme"));
    cleanup();
    let answer = (_body: unknown) => {};
    serve({ [`/api/workspaces/${team}`]: () => new Promise((resolve) => { answer = resolve; }) });
    render(<WorkspaceSettings workspaceId={team} onOpenTeam={() => {}} />);
    fireEvent.change(field(), { target: { value: "Acme Labs" } });
    answer(named(team, "Renamed", 2));
    await screen.findByText("Renamed");
    expect(field().value).toBe("Acme Labs");
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body))); return Response.json({ error: "The workspace changed." }, { status: 409 }); }));
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    await screen.findByRole("alert");
    expect(sent).toEqual([{ name: "Acme Labs", expectedVersion: 1 }]);
  });
});

it.each([
  ["Apps", pages[0]![1], /Load more apps/, "/api/workspace-integrations/catalog", "Slack", "Linear",
    (names: string[], nextCursor: string | null) => ({ items: names.map(app), nextCursor, hasMore: nextCursor !== null, total: 2 })],
  ["files", pages[1]![1], /Load more files/, "/api/files", "Plan.md", "Notes.md",
    (names: string[], nextCursor: string | null) => ({ files: names.map((name) => ({ ...file, id: name, name })), nextCursor, hasMore: nextCursor !== null })],
])("keeps more %s that a person loads during the first read", async (_name, page, more, path, first, second, body) => {
  serve({ [path]: () => body([first], "next") });
  render(page());
  await screen.findAllByText(first);
  await screen.findByRole("button", { name: more });
  cleanup();
  let answer = (_body: unknown) => {};
  const list = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; })).mockImplementation(() => body([second], null));
  serve({ [path]: list });
  render(page());
  fireEvent.click(screen.getByRole("button", { name: more }));
  await screen.findAllByText(second);
  answer(body([first], "next"));
  await new Promise((done) => setTimeout(done, 20));
  expect(screen.getAllByText(first).length).toBeGreaterThan(0);
  expect(screen.getAllByText(second).length).toBeGreaterThan(0);
});

it("does not keep refused files while a retry waits", async () => {
  serve();
  render(pages[1]![1]());
  await screen.findAllByText("Plan.md");
  cleanup();
  serve({ "/api/files": () => Response.json({ error: "Not found." }, { status: 404 }) });
  render(pages[1]![1]());
  const retry = await screen.findByRole("button", { name: /retry|try again/i });
  silent();
  fireEvent.click(retry);
  cleanup();
  render(pages[1]![1]());
  expect(screen.queryByText("Plan.md")).toBeNull();
});

it("shows an error when the early answer holds no room", async () => {
  // Vitest fails the run when the early read leaves an error that nothing handles.
  forgetSignedInAccount();
  serve({ "/api/collaboration/rooms/room-1": () => ({ ok: true }) });
  render(pages[7]![1]());
  expect(await screen.findByText("Conversation could not load.")).toBeTruthy();
});

it("does not keep files before their folders are read", async () => {
  forgetSignedInAccount();
  serve({ "/api/files/folders": () => new Promise(() => {}) });
  render(pages[1]![1]());
  await screen.findAllByText("Plan.md");
  cleanup();
  silent();
  render(pages[1]![1]());
  expect(screen.queryByText("Plan.md")).toBeNull();
});

it("keeps more files when both reads end before the page draws", async () => {
  const list = (name: string, nextCursor: string | null) => ({ files: [{ ...file, id: name, name }], nextCursor, hasMore: nextCursor !== null });
  serve({ "/api/files": () => list("Plan.md", "next") });
  render(pages[1]![1]());
  await screen.findByRole("button", { name: /Load more files/ });
  cleanup();
  const answer: Array<(body: unknown) => void> = [];
  const waiting = () => new Promise((resolve) => { answer.push(resolve); });
  const read = vi.fn().mockImplementationOnce(waiting).mockImplementationOnce(waiting).mockImplementation(() => list("Notes.md", null));
  serve({ "/api/files": read });
  render(pages[1]![1]());
  fireEvent.click(screen.getByRole("button", { name: /Load more files/ }));
  await waitFor(() => expect(answer).toHaveLength(2));
  await act(async () => {
    answer[1]!(list("Notes.md", null));
    answer[0]!(list("Plan.md", "next"));
    await new Promise((done) => setTimeout(done, 20));
  });
  expect(screen.getAllByText("Plan.md").length).toBeGreaterThan(0);
  expect(screen.getAllByText("Notes.md").length).toBeGreaterThan(0);
});

it("drops an answer read ahead when the page was refused meanwhile", async () => {
  let answer = (_value: string) => {};
  const reading = readAhead("page", new AbortController().signal, () => new Promise<string>((resolve) => { answer = resolve; }));
  forgetAnswers("page");
  answer("old");
  await reading;
  expect(recallAnswer("page")).toBeUndefined();
});

it("forgets every page when another account signs in, and at the sign-in screen", () => {
  confirmEarlyReads(me);
  keepAnswer("page", "mine");
  confirmEarlyReads(me);
  expect(recallAnswer("page")).toBe("mine");
  confirmEarlyReads("sam@example.com");
  expect(recallAnswer("page")).toBeUndefined();
  keepAnswer("page", "theirs");
  forgetSignedInAccount();
  expect(recallAnswer("page")).toBeUndefined();
});

it("keeps only the latest pages", () => {
  for (let page = 0; page <= 40; page += 1) keepAnswer(`page-${page}`, page);
  expect(recallAnswer("page-0")).toBeUndefined();
  expect(recallAnswer("page-40")).toBe(40);
});

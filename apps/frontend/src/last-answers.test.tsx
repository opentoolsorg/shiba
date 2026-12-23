// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { JSX } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CollaborationView } from "./components/CollaborationView";
import { ExtensionSkillsView } from "./components/ExtensionSkillsView";
import { FilesView } from "./components/knowledge/FilesView";
import { MarketplaceApps } from "./components/MarketplaceApps";
import { MembersSettings } from "./components/settings/MembersSettings";
import { SkillsView } from "./components/SkillsView";
import { TeamWorkspaceView } from "./components/TeamWorkspaceView";
import { confirmEarlyReads, forgetSignedInAccount } from "./early-reads";
import { keepAnswer, recallAnswer } from "./last-answers";

const me = "owner@example.com";
const team = `ws_${"a".repeat(24)}`;
const membership = { workspaceId: team, userId: me, role: "owner", version: 1, joinedAt: 1 };
const workspace = { workspaceId: team, name: "Acme", version: 1, createdAt: 1, membership, members: [membership, { ...membership, userId: "sam@example.com", role: "member" }], invitations: [] };
const room = { roomId: "room-1", title: "Delivery team", visibility: "private", kind: "room", unreadCount: 1, lastMessageSeq: 2 };
const message = (id: string) => ({ messageId: id, senderUserId: me, senderActorId: `human:${me}`, senderKind: "human", body: `text ${id}`, createdAt: 1 });
const roomDetail = { room, currentUserId: me, members: [{ actorId: `human:${me}`, userId: me, role: "owner", actorKind: "human", displayName: "Owner" }], messages: [message("a")], lastMessageSeq: 1, olderCursor: null, handoffs: [] };
const app = (name: string) => ({ id: name, providerKey: name, name, description: "", connectable: true, isConnected: false, source: "composio" });
const file = { id: "f1", name: "Plan.md", mimeType: "text/markdown", size: 4, version: 1, scope: "personal", folderId: null, createdAt: 1, updatedAt: 1, ingestion: { state: "ready" } };

/** Path to answer. The longest path that starts the request wins. */
type Answers = Record<string, () => unknown>;
const answers: Answers = {
  "/api/workspace-integrations/catalog": () => ({ items: [app("Slack")], hasMore: false, total: 1 }),
  "/api/workspace-integrations/connections": () => ({ ok: true, workspaceId: team, canManage: true, connections: [] }),
  "/api/files": () => ({ files: [file] }),
  "/api/files/folders": () => ({ folders: [] }),
  "/api/skills": () => ({ skills: [{ id: "s1", version: 1, status: "draft", owned: true, name: "Brief writing", instructions: "Keep it short", createdAt: 1, updatedAt: 1 }] }),
  "/api/v1/extensions/skills": () => [{ _id: "e1", name: "Weekly report", description: "", instructions: "", enabled: true, scope: "personal", version: 1 }],
  [`/api/workspaces/${team}`]: () => ({ workspace }),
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
  ["Members", () => <TeamWorkspaceView actorId={me} workspaceId={team} membersOnly />, "sam@example.com"],
  ["a settings section", () => <MembersSettings actorId={me} workspaceId={team} onOpenTeam={() => {}} />, "sam@example.com"],
  ["Chats", () => <CollaborationView workspaceId={team} viewerUserId={me} initialRoomId="room-1" />, "text a"],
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

  it.each([pages[0]!, pages[4]!, pages[5]!])("removes the last %s when access ended, also for the next visit", async (_name, page, text) => {
    serve();
    render(page());
    await screen.findAllByText(text);
    cleanup();
    const refused = () => Response.json({ error: "Not found." }, { status: 404 });
    serve({ "/api/workspace-integrations/catalog": refused, "/api/workspace-integrations/connections": refused, [`/api/workspaces/${team}`]: refused });
    render(page());
    await waitFor(() => expect(screen.queryByText(text)).toBeNull());
    cleanup();
    silent();
    render(page());
    expect(screen.queryByText(text)).toBeNull();
  });

  it("marks a chat as read only after the server shows it again", async () => {
    serve();
    render(pages[6]![1]());
    await screen.findByText("text a");
    cleanup();
    asked.mockClear();
    let answer = (_detail: unknown) => {};
    serve({ "/api/collaboration/rooms/room-1": () => new Promise((resolve) => { answer = resolve; }) });
    render(pages[6]![1]());
    await waitFor(() => expect(asked.mock.calls.filter(([path]) => path === "/api/collaboration/rooms").length).toBeGreaterThan(2));
    expect(screen.getByText("text a")).toBeTruthy();
    expect(asked).not.toHaveBeenCalledWith("/api/collaboration/read-cursors", "PUT");
    answer({ ...roomDetail, messages: [message("a"), message("b")], lastMessageSeq: 2 });
    await screen.findByText("text b");
    await waitFor(() => expect(asked).toHaveBeenCalledWith("/api/collaboration/read-cursors", "PUT"));
  });
});

it("opens a chat without waiting for the list of chats", async () => {
  serve({ "/api/collaboration/rooms": () => new Promise(() => {}) });
  render(pages[6]![1]());
  await waitFor(() => expect(asked).toHaveBeenCalledWith("/api/collaboration/rooms/room-1", "GET"));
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

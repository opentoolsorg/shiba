// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CollaborationView } from "./CollaborationView";

beforeEach(() => vi.stubGlobal("WebSocket", undefined));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const withinList = (name: string) => within(screen.getByRole("list", { name }));

function channelFetch(channelRoom: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/collaboration/rooms/chn_demo/archive") {
      return Response.json({ roomId: "chn_demo", archivedAt: init?.method === "POST" ? 12 : null });
    }
    if (path.includes("kind=room")) return Response.json({ rooms: [] });
    if (path.includes("kind=dm")) return Response.json({ rooms: [] });
    if (path.includes("kind=channel")) return Response.json({ rooms: [channelRoom] });
    if (path === "/api/collaboration/rooms") return Response.json({ rooms: [channelRoom] });
    if (path === "/api/workspace-notifications") return Response.json({ notifications: [] });
    if (path === "/api/collaboration/rooms/chn_demo") {
      return Response.json({
        room: { roomId: "chn_demo", title: "General", visibility: "shared" },
        currentUserId: "user@example.test",
        members: [],
        messages: [],
        handoffs: [],
      });
    }
    return Response.json({ agents: [], computers: [] });
  });
}

describe("CollaborationView channels tab", () => {
  it("renders the channels tab and lists channel rooms", async () => {
    vi.stubGlobal("fetch", channelFetch({
      roomId: "chn_demo",
      title: "General",
      visibility: "shared",
      kind: "channel",
      unreadCount: 2,
    }));

    render(<CollaborationView />);

    await waitFor(() => expect(screen.getByRole("radio", { name: /Channels/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("radio", { name: /Channels/ }));

    expect(await screen.findByRole("button", { name: /^General/ })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Channels 2 unread/ })).toBeTruthy();
  });

  it("archives a channel into the archived section and restores it", async () => {
    vi.stubGlobal("fetch", channelFetch({
      roomId: "chn_demo",
      title: "General",
      visibility: "shared",
      kind: "channel",
      unreadCount: 0,
    }));

    render(<CollaborationView />);
    fireEvent.click(await screen.findByRole("radio", { name: /Channels/ }));
    expect(await screen.findByRole("button", { name: /^General/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Archive General" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      "/api/collaboration/rooms/chn_demo/archive",
      expect.objectContaining({ method: "POST" }),
    ));
    await waitFor(() => expect(withinList("Channels").queryByRole("button", { name: /^General/ })).toBeNull());
    expect(withinList("Archived group chats").getByRole("button", { name: /^General/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Unarchive General" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      "/api/collaboration/rooms/chn_demo/archive",
      expect.objectContaining({ method: "DELETE" }),
    ));
    await waitFor(() => expect(withinList("Channels").getByRole("button", { name: /^General/ })).toBeTruthy());
  });
});

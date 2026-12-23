// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RoomRail } from "./RoomRail";

afterEach(cleanup);

it("shows DM unread badges and the active room's online count", () => {
  render(<RoomRail roomListTab="dm" tabUnread={{ channel: 0, dm: 3, room: 0 }}
    rooms={[{ roomId: "dm-a", title: "Asha", visibility: "private", unreadCount: 3 }, { roomId: "dm-b", title: "Ben", visibility: "private" }]}
    savedItems={[]} activeRoomId="dm-a" activePresenceCount={2} roomTitle="" roomVisibility="private" busy={false}
    onTab={vi.fn()} onCreate={vi.fn()} onTitle={vi.fn()} onVisibility={vi.fn()} onOpenSaved={vi.fn()} onSelectRoom={vi.fn()} />);
  expect(screen.getByRole("radio", { name: "DMs 3 unread" })).toBeTruthy();
  expect(within(screen.getByRole("button", { name: /Asha/ })).getByText("3")).toBeTruthy();
  expect(screen.getByRole("button", { name: /3 unread/ })).toBeTruthy();
  expect(screen.getByLabelText("2 online")).toBeTruthy();
  expect(within(screen.getByRole("button", { name: /Ben/ })).queryByLabelText("2 online")).toBeNull();
});

it("separates archived rooms and exposes archive controls", () => {
  const onSetRoomArchived = vi.fn();
  render(<RoomRail roomListTab="room" tabUnread={{ channel: 0, dm: 0, room: 0 }}
    rooms={[
      { roomId: "room-a", title: "Active planning", visibility: "private" },
      { roomId: "room-b", title: "Old planning", visibility: "private", archivedAt: 10 },
    ]}
    savedItems={[]} activeRoomId="" roomTitle="" roomVisibility="private" busy={false}
    onTab={vi.fn()} onCreate={vi.fn()} onTitle={vi.fn()} onVisibility={vi.fn()} onOpenSaved={vi.fn()}
    onSetRoomArchived={onSetRoomArchived} onSelectRoom={vi.fn()} />);

  expect(within(screen.getByRole("list", { name: "Group chats" })).queryByRole("button", { name: /^Old planning/ })).toBeNull();
  expect(within(screen.getByRole("list", { name: "Archived group chats" })).getByRole("button", { name: /^Old planning/ })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Archive Active planning" }));
  expect(onSetRoomArchived).toHaveBeenCalledWith(expect.objectContaining({ roomId: "room-a" }), true);
  fireEvent.click(screen.getByRole("button", { name: "Unarchive Old planning" }));
  expect(onSetRoomArchived).toHaveBeenCalledWith(expect.objectContaining({ roomId: "room-b" }), false);
});

it("starts a chat with an AI employee, a person or a group from one New chat button", async () => {
  const newChat = { employees: [{ id: "cag-1", name: "Ava" }], people: [{ userId: "ben@example.test", label: "Ben" }], onEmployee: vi.fn(), onPerson: vi.fn() };
  const onTab = vi.fn();
  render(<RoomRail roomListTab="dm" tabUnread={{ channel: 0, dm: 0, room: 0 }} rooms={[]} savedItems={[]} activeRoomId="" roomTitle="" roomVisibility="private" busy={false}
    onTab={onTab} onCreate={vi.fn()} onTitle={vi.fn()} onVisibility={vi.fn()} onOpenSaved={vi.fn()} onSelectRoom={vi.fn()} newChat={newChat} />);
  const pick = async (name: string) => {
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    fireEvent.click(await screen.findByRole("menuitem", { name }));
  };
  await pick("Ava");
  expect(newChat.onEmployee).toHaveBeenCalledExactlyOnceWith("cag-1");
  await pick("Ben");
  expect(newChat.onPerson).toHaveBeenCalledExactlyOnceWith("ben@example.test");
  expect(screen.queryByRole("textbox", { name: "Group chat name" })).toBeNull();
  await pick("Group chat");
  expect(onTab).toHaveBeenCalledWith("room");
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Group chat name" })));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("textbox", { name: "Group chat name" })).toBeNull();
});

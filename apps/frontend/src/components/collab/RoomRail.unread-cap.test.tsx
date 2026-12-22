// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RoomRail } from "./RoomRail";

afterEach(cleanup);

it("caps large tab unread counts so the conversation-kind tabs keep their width", () => {
  render(<RoomRail roomListTab="room" tabUnread={{ channel: 0, dm: 500, room: 99 }}
    rooms={[]} savedItems={[]} activeRoomId="" roomTitle="" roomVisibility="private" busy={false}
    onTab={vi.fn()} onCreate={vi.fn()} onTitle={vi.fn()} onVisibility={vi.fn()} onOpenSaved={vi.fn()} onSelectRoom={vi.fn()} />);
  expect(screen.getByRole("radio", { name: "DMs 99+ unread" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Group chats 99 unread" })).toBeTruthy();
});

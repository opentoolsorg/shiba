// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CollaborationView } from "./CollaborationView";

beforeEach(() => vi.stubGlobal("WebSocket", undefined));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const grants = ["room.read", "message.send", "handoff.create", "task.cancel"];
const members = [
  { actorId: "human:ana@example.test", userId: "ana@example.test", role: "owner", actorKind: "human", displayName: "Ana" },
  { actorId: "human:maya@example.test", userId: "maya@example.test", role: "member", actorKind: "human", displayName: "Maya" },
  { actorId: "agent:scout", userId: "agent:scout", role: "agent", actorKind: "agent", displayName: "Scout" },
  { actorId: "agent:writer", userId: "agent:writer", role: "agent", actorKind: "agent", displayName: "Writer" },
];
const roomDetail = {
  room: { roomId: "room-1", title: "Shared room", visibility: "private" },
  currentUserId: "maya@example.test",
  members,
  messages: [],
  handoffs: [
    { handoffId: "handoff-00001111", taskId: "Review", senderActorId: "human:ana@example.test", senderUserId: "ana@example.test", recipientActorId: "agent:scout", parentHandoffId: null,
      depth: 1, remainingBudget: 3, currentRootBudget: 2, status: "active", grantedCapabilities: grants, createdAt: 1 },
    { handoffId: "handoff-00002222", taskId: "Review", senderActorId: "human:maya@example.test", senderUserId: "maya@example.test", recipientActorId: "agent:writer", parentHandoffId: "handoff-00001111",
      depth: 2, remainingBudget: 2, currentRootBudget: 2, status: "active", grantedCapabilities: grants, createdAt: 2 },
  ],
};

async function openWork() {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.startsWith("/api/collaboration/rooms?") || path === "/api/collaboration/rooms") return Response.json({ rooms: [roomDetail.room] });
    if (path === "/api/collaboration/rooms/room-1") return Response.json(roomDetail);
    return Response.json({ agents: [], computers: [] });
  }));
  render(<CollaborationView initialRoomId="room-1" />);
  await screen.findByRole("heading", { name: "Shared room" });
  fireEvent.click(screen.getByRole("tab", { name: "Work" }));
}

it("shows each handoff's chain as people and employees in the order they were sent, with status and handoffs left", async () => {
  await openWork();
  const chains = await screen.findAllByRole("list", { name: "Handoff chain" });
  const second = chains.find((chain) => chain.querySelectorAll("li").length === 2);
  expect(second).toBeTruthy();
  const hops = within(second as HTMLElement).getAllByRole("listitem").map((item) => item.textContent);
  expect(hops).toEqual([
    "1. Ana (person) → Scout (employee) · active",
    "2. Maya (person) → Writer (employee) · active",
  ]);
  expect(screen.getAllByText("2 handoffs left in this room task · a person sends each handoff").length).toBeGreaterThan(0);
});

it("offers a continuation by who it involves and who sent each hop and how many handoffs are left, never by the handoff id", async () => {
  await openWork();
  fireEvent.change(screen.getByLabelText("Task ID"), { target: { value: "Review" } });
  const parent = screen.getByLabelText("Parent handoff") as HTMLSelectElement;
  const labels = [...parent.options].map((option) => option.textContent);
  expect(labels).toContain("Continue Ana → Scout, Maya → Writer · 2 handoffs left in this room task");
  expect(labels.join("|")).not.toMatch(/00001111|00002222/);
});

it("does not print a handoff id anywhere in the work list", async () => {
  await openWork();
  const work = screen.getByRole("tabpanel");
  expect(work.textContent).not.toMatch(/00001111|00002222/);
});

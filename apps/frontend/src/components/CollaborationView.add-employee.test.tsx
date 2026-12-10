// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CollaborationView } from "./CollaborationView";

beforeEach(() => vi.stubGlobal("WebSocket", undefined));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const json = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const room = { roomId: "room-1", title: "Delivery team", visibility: "private" };
const detail = {
  room,
  currentUserId: "owner@example.test",
  members: [{ actorId: "human:owner@example.test", userId: "owner@example.test", role: "owner", actorKind: "human", displayName: "Owner" }],
  messages: [],
  handoffs: [],
};
const employees = [
  { id: "emp-manage", version: 1, slug: "manager", access: "manage", config: { name: "Managed Analyst" } },
  { id: "emp-chat", version: 1, slug: "chatter", access: "chat", config: { name: "Chat Analyst" } },
  { id: "emp-view", version: 1, slug: "viewer", access: "view", config: { name: "View Analyst" } },
  { id: "emp-legacy", version: 1, slug: "legacy", config: { name: "Ungated Analyst" } },
];

function mount(addAgent: () => ReturnType<typeof json>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/collaboration/rooms") return json({ rooms: [room] });
    if (path === "/api/collaboration/rooms/room-1") return json(detail);
    if (path === "/api/custom-agents") return json({ agents: employees });
    if (path.endsWith("/room-1/agents") && init?.method === "POST") return addAgent();
    return json({ agents: [], computers: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<CollaborationView initialRoomId="room-1" />);
  return fetchMock;
}

async function addEmployee(name: string) {
  await screen.findByRole("heading", { name: "Delivery team" });
  const select = await screen.findByLabelText("Employee profile") as HTMLSelectElement;
  await waitFor(() => expect(select.options.length).toBeGreaterThan(1));
  fireEvent.change(select, { target: { value: [...select.options].find((option) => option.textContent?.includes(name))?.value ?? "" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
}

describe("adding an employee to a room", () => {
  it("lists only employees the person can chat with, and keeps one with no recorded access level", async () => {
    mount(() => json({ member: {} }, 201));
    await screen.findByRole("heading", { name: "Delivery team" });
    const select = await screen.findByLabelText("Employee profile") as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBeGreaterThan(1));
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "Select employee",
      "Managed Analyst · v1",
      "Chat Analyst · v1",
      "Ungated Analyst · v1",
    ]);
  });

  it.each([[403, "forbidden"], [404, "not_found"]])("shows an inline refusal for a %s and keeps the room open", async (status, error) => {
    mount(() => json({ error }, status));
    await addEmployee("Chat Analyst");
    expect(await screen.findByText("You can't add this employee.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Delivery team" })).toBeTruthy();
    expect(screen.queryByText(/Access to this room ended/)).toBeNull();
    expect(screen.queryByText(/isn't available to you/)).toBeNull();
    expect((screen.getByLabelText("Employee profile") as HTMLSelectElement)).toBeTruthy();
  });
});

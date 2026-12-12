// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoordinationAuditPanel, type CoordinationDelivery } from "./CoordinationAuditPanel";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const members = [
  { actorId: "agent:writer", displayName: "Writer", actorKind: "agent" as const },
  { actorId: "agent:reviewer", displayName: "Reviewer", actorKind: "agent" as const },
];

const pending: CoordinationDelivery = {
  deliveryId: "delivery-one", roomId: "room-1", sourceProposalId: "proposal-one", sourceReviewApprovalId: "approval-one",
  requestingActorId: "agent:writer", targetActorId: "agent:reviewer", requestedByUserId: "alice@example.test",
  request: "Review the implementation.", result: "Reviewed; no change requested.", resultDigest: "a".repeat(64),
  state: "pending", createdAt: 1_700_000_000_000, deliveredAt: null, deliveredMessageId: null,
};

function mount(initial: CoordinationDelivery[]) {
  let stored = initial;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith("/coordination-deliveries") && init?.method === "POST") {
      stored = stored.map((item) => ({ ...item, state: "delivered", deliveredAt: 1_700_000_100_000, deliveredMessageId: `coord_reply_${item.deliveryId}` }));
      return { ok: true, status: 201, json: async () => ({ delivery: stored[0] }) };
    }
    if (path.endsWith("/coordination-deliveries")) return { ok: true, status: 200, json: async () => ({ deliveries: stored }) };
    return { ok: false, status: 404, json: async () => ({}) };
  });
  vi.stubGlobal("fetch", fetchMock);
  const onDelivered = vi.fn();
  render(<CoordinationAuditPanel roomId="room-1" workspaceId="ws_team" members={members} onDelivered={onDelivered} />);
  return { fetchMock, onDelivered };
}

describe("coordination audit panel", () => {
  it("shows who asked for what and which employee ran it, then delivers the retained result", async () => {
    const { fetchMock, onDelivered } = mount([pending]);
    expect(await screen.findByText("Writer → Reviewer")).toBeTruthy();
    expect(screen.getByText(/Review the implementation\./)).toBeTruthy();
    expect(screen.getByText(/Reviewed; no change requested\./)).toBeTruthy();
    expect(screen.getByText(/Requested by alice@example\.test/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Deliver to room" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/collaboration/rooms/room-1/coordination-deliveries",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ deliveryId: "delivery-one" }), headers: expect.objectContaining({ "X-Shiba-Workspace": "ws_team" }) }),
    ));
    expect(await screen.findByText(/Delivered to this room/)).toBeTruthy();
    expect(onDelivered).toHaveBeenCalled();
  });

  it("states review-only scope and an empty audit without inventing entries", async () => {
    mount([]);
    expect(await screen.findByText("No coordination results")).toBeTruthy();
    expect(screen.getByText(/nothing is sent outside Shiba/)).toBeTruthy();
  });
});

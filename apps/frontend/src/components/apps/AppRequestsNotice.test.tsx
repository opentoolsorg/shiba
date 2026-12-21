// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRequestsNotice } from "./AppRequestsNotice";

const request = (id: string, status = "open") => ({ id: `war_${id.repeat(32)}`, version: 1, providerKey: null, name: "Acme", reason: "", status, voteCount: 1,
  requestedByMe: false, requesters: null, note: null, createdAt: 1, updatedAt: 1 });
const answer = (canManage: boolean, requests: unknown[], workspaceId = "ws_1") => vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, workspaceId, canManage, requests })));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("app requests on Home", () => {
  it("counts open requests for a manager and opens the Apps page", async () => {
    answer(true, [request("a"), request("b"), request("c", "declined")]);
    const onReview = vi.fn();
    render(<AppRequestsNotice workspaceId="ws_1" onReview={onReview} />);
    expect((await screen.findByTestId("app-requests-notice")).textContent).toContain("Your team asked for 2 apps.");
    fireEvent.click(screen.getByRole("button", { name: "Review requests" }));
    expect(onReview).toHaveBeenCalledOnce();
  });
  it("shows nothing to a member", async () => {
    answer(false, [request("a")]);
    render(<AppRequestsNotice workspaceId="ws_1" onReview={() => {}} />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByTestId("app-requests-notice")).toBeNull();
  });
});

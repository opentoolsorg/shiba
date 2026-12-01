// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SlackSyncState } from "@shiba/shared";
import { SlackSyncSection } from "./SlackSyncSection";

const state: SlackSyncState = {
  workspaceId: "ws1",
  actorId: "owner@example.com",
  canManage: true,
  connection: {
    connectionId: "scon_1",
    workspaceId: "ws1",
    provider: "slack",
    externalWorkspaceId: "T123",
    status: "connected",
    autoLink: false,
    connectedByUserId: "owner@example.com",
    connectedAt: 1,
    updatedAt: 2,
    disconnectedAt: null,
    lastError: null,
  },
  links: [],
  memberAccount: {
    memberAccountId: "smem_1",
    externalUserId: "U123",
    scopes: ["chat:write"],
    status: "active",
    dmOptIn: false,
    createdAt: 1,
    updatedAt: 2,
    revokedAt: null,
  },
  outbound: [
    {
      outboundId: "sout_unknown",
      roomId: "room1",
      messageId: "msg-unknown",
      externalChannelId: "C123",
      status: "unknown",
      externalMessageId: null,
      error: "Slack response body is unreadable; delivery outcome is unknown.",
      createdAt: 1,
      updatedAt: 2,
    },
    {
      outboundId: "sout_pending",
      roomId: "room1",
      messageId: "msg-pending",
      externalChannelId: "C123",
      status: "pending",
      externalMessageId: null,
      error: null,
      createdAt: 1,
      updatedAt: 2,
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SlackSyncSection", () => {
  it("explains pending and uncertain outbound replies without exposing token material", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/slack/sync") return Response.json(state);
      if (String(input) === "/api/collaboration/rooms") return Response.json({ rooms: [{ roomId: "room1", title: "General" }] });
      return Response.json({ error: "not found" }, { status: 404 });
    }));
    render(<SlackSyncSection workspaceId="ws1" />);
    expect(await screen.findByText("Pending outbound replies")).toBeTruthy();
    expect(screen.getByText(/does not automatically repeat it because that could duplicate/)).toBeTruthy();
    expect(screen.getByText("Queued for the next durable sync retry.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/token_cipher|accessToken|xox[abp]-/);
  });
});

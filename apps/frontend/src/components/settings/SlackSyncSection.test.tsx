// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SlackImportJob, SlackSyncState } from "@shiba/shared";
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

  it("copies a channel once, shows how far the copy is, and stops it", async () => {
    const imports: SlackImportJob[] = [];
    const posts: Array<{ path: string; body: unknown }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (init?.method === "POST") {
        posts.push({ path, body: JSON.parse(String(init.body)) });
        if (path.endsWith("/cancel")) imports[0] = { ...imports[0]!, status: "cancelled" };
        else if (imports.length > 0) return Response.json({ error: "slack_import_running" }, { status: 409 });
        else imports.push({ jobId: "sij_1", roomId: "room1", slackChannelId: "C9", status: "running", importedCount: 120, error: null, createdAt: 1 });
        return Response.json({ ok: true });
      }
      if (path === "/api/slack/sync") return Response.json({ ...state, imports });
      return Response.json({ rooms: [{ roomId: "room1", title: "General" }] });
    }));
    render(<SlackSyncSection workspaceId="ws1" />);
    const copy = async () => {
      fireEvent.change(await screen.findByLabelText("Slack channel ID"), { target: { value: " C9 " } });
      fireEvent.click(screen.getByRole("button", { name: "Copy history once" }));
    };
    await copy();
    expect(await screen.findByText("Copying · 120 messages")).toBeTruthy();
    expect(screen.getByText("C9 to General")).toBeTruthy();
    expect(posts).toEqual([{ path: "/api/slack/sync/imports", body: { roomId: "room1", channelId: "C9" } }]);

    await copy();
    expect(await screen.findByText("Shiba is copying this channel into this room now.")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Slack channel ID").value).toBe(" C9 ");

    fireEvent.change(screen.getByLabelText("Slack channel ID"), { target: { value: "C8" } });
    expect(screen.queryByRole("alert")).toBeNull();

    // The page also reads the list again after a refusal.
    imports[0] = { ...imports[0]!, importedCount: 130 };
    fireEvent.click(screen.getByRole("button", { name: "Copy history once" }));
    expect(await screen.findByText("Copying · 130 messages")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Stop the copy of C9" }));
    expect(await screen.findByText("Stopped · 130 messages")).toBeTruthy();
    expect(posts.at(-1)?.path).toBe("/api/slack/sync/imports/sij_1/cancel");
  });
});

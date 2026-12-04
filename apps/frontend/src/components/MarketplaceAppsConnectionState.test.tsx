// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketplaceApps } from "./MarketplaceApps";

const catalogItem = {
  id: "slack",
  providerKey: "slack",
  name: "Slack",
  description: "Messaging",
  connectable: true,
  isConnected: false,
  source: "composio",
};

function catalogResponse() {
  return { items: [catalogItem], hasMore: false, total: 1 };
}

function mockFetch(connections: unknown[]) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/workspace-integrations/catalog") || url.includes("/api/integrations/provider/catalog")) {
      return Response.json(catalogResponse());
    }
    if (url.includes("/api/workspace-integrations") && url.includes("/connections")) {
      return Response.json({ ok: true, workspaceId: "ws_1", canManage: true, connections });
    }
    if (url.includes("/api/integrations/provider/connections")) {
      return Response.json({ ok: true, provider: "composio", connections });
    }
    return Response.json({ ok: true });
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("marketplace connection state honesty", () => {
  it("abandoned OAuth (pending row) never renders Connected and offers Resume setup", async () => {
    mockFetch([{
      id: "conn-1",
      scope: "workspace",
      workspaceId: "ws_1",
      providerKey: "slack",
      state: "pending",
      upstreamReady: false,
      version: 1,
      generation: 1,
      identityLabel: null,
      authorizationFingerprint: null,
      health: "unknown",
      grantCount: 0,
    }]);
    render(<MarketplaceApps actorId="user-1" workspaceId="ws_1" workspaceRole="owner" />);
    await waitFor(() => expect(screen.queryByText("Loading the app catalog…")).toBeNull());
    expect(screen.queryByText("Connected")).toBeNull();
    expect(screen.getByTestId("marketplace-app-state-slack").textContent).toBe("Setup incomplete");
    expect(screen.getByRole("button", { name: "Resume setup" })).toBeTruthy();
  });

  it("active and upstream-ready renders Connected", async () => {
    mockFetch([{
      id: "conn-1",
      scope: "workspace",
      workspaceId: "ws_1",
      providerKey: "slack",
      state: "active",
      upstreamReady: true,
      version: 2,
      generation: 1,
      identityLabel: null,
      authorizationFingerprint: null,
      health: "unknown",
      grantCount: 0,
    }]);
    render(<MarketplaceApps actorId="user-1" workspaceId="ws_1" workspaceRole="owner" />);
    await waitFor(() => expect(screen.queryByText("Loading the app catalog…")).toBeNull());
    expect(screen.getByText("Connected")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Resume setup" })).toBeNull();
  });

  it("error state never renders Connected and offers Try again", async () => {
    mockFetch([{
      id: "conn-1",
      scope: "workspace",
      workspaceId: "ws_1",
      providerKey: "slack",
      state: "error",
      upstreamReady: false,
      version: 1,
      generation: 1,
      identityLabel: null,
      authorizationFingerprint: null,
      health: "error",
      grantCount: 0,
    }]);
    render(<MarketplaceApps actorId="user-1" workspaceId="ws_1" workspaceRole="owner" />);
    await waitFor(() => expect(screen.queryByText("Loading the app catalog…")).toBeNull());
    expect(screen.queryByText("Connected")).toBeNull();
    expect(screen.getByTestId("marketplace-app-state-slack").textContent).toBe("Needs attention");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

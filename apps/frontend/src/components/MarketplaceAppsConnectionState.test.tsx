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

export const capturedRequests: Array<{ url: string; method: string; body: unknown }> = [];

function mockFetch(connections: unknown[]) {
  capturedRequests.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    try {
      capturedRequests.push({
        url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
    } catch { /* non-json body */ }
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/workspace-integrations/catalog") || url.includes("/api/integrations/provider/catalog")) {
      return Response.json(catalogResponse());
    }
    if (url.includes("/connections") && url.includes("/disconnect")) {
      const conn = (connections[0] ?? {}) as Record<string, unknown>;
      return Response.json({ ok: true, workspaceId: "ws_1", connection: { ...conn, state: "revoked" } });
    }
    if (url.includes("/api/workspace-integrations") && url.endsWith("/connect") && method === "POST") {
      const conn = (connections[0] ?? {}) as Record<string, unknown>;
      return Response.json({
        ok: true,
        workspaceId: "ws_1",
        connection: { ...conn, state: "pending", version: 4, authorizationFingerprint: "a".repeat(64) },
        pendingId: "pend-1",
        authorizationFingerprint: "a".repeat(64),
        redirectUrl: "https://provider.example.com/consent",
      });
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
    await waitFor(() => expect(screen.queryByText("Loading apps…")).toBeNull());
    expect(screen.queryByText("Connected")).toBeNull();
    expect(screen.getByTestId("marketplace-app-state-slack").textContent).toBe("Setup incomplete");
    expect(screen.getByRole("button", { name: "Resume setup Slack" })).toBeTruthy();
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
    await waitFor(() => expect(screen.queryByText("Loading apps…")).toBeNull());
    expect(screen.getByText("Connected")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Resume setup/ })).toBeNull();
  });

  it("workspace Resume setup disconnects the interrupted row before fresh consent", async () => {
    const popupHandle = { closed: false, close: vi.fn(), opener: null, location: { replace: vi.fn() } };
    const openMock = vi.fn(() => popupHandle);
    vi.stubGlobal("open", openMock);
    mockFetch([{
      id: "conn-1",
      scope: "workspace",
      workspaceId: "ws_1",
      providerKey: "slack",
      state: "pending",
      upstreamReady: false,
      version: 3,
      generation: 1,
      identityLabel: null,
      authorizationFingerprint: null,
      health: "unknown",
      grantCount: 0,
    }]);
    render(<MarketplaceApps actorId="user-1" workspaceId="ws_1" workspaceRole="owner" />);
    await waitFor(() => expect(screen.queryByText("Loading apps…")).toBeNull());
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.click(screen.getByRole("button", { name: "Resume setup Slack" }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue to sign in" }));
    await waitFor(() => {
      const disconnects = capturedRequests.filter((r) => r.url.includes("/disconnect") && r.method === "POST");
      expect(disconnects.length).toBe(1);
      expect((disconnects[0]?.body as { expectedVersion?: number } | undefined)?.expectedVersion).toBe(3);
      // The popup is opened synchronously in the click gesture — before the disconnect round-trip completes.
      expect(openMock).toHaveBeenCalled();
    });
    await waitFor(() => {
      const consents = capturedRequests.filter((r) => r.url.includes("/connect") && !r.url.includes("/connections") && !r.url.includes("/disconnect") && r.method === "POST");
      expect(consents.length).toBe(1);
      const disconnectAt = capturedRequests.findIndex((r) => r.url.includes("/disconnect"));
      const consentAt = capturedRequests.findIndex((r) => r.url.includes("/connect") && !r.url.includes("/connections") && !r.url.includes("/disconnect"));
      expect(consentAt).toBeGreaterThan(disconnectAt);
    });
  });

  it("revoking (not yet revoked) aborts recovery, closes the popup, and never consents", async () => {
    const popupHandle = { closed: false, close: vi.fn(), opener: null, location: { replace: vi.fn() } };
    vi.stubGlobal("open", vi.fn(() => popupHandle));
    mockFetch([{
      id: "conn-1",
      scope: "workspace",
      workspaceId: "ws_1",
      providerKey: "slack",
      state: "pending",
      upstreamReady: false,
      version: 3,
      generation: 1,
      identityLabel: null,
      authorizationFingerprint: null,
      health: "unknown",
      grantCount: 0,
    }]);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? "GET";
      try {
        capturedRequests.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      } catch { /* non-json */ }
      if (url.includes("catalog")) return Response.json({ items: [{ id: "slack", providerKey: "slack", name: "Slack", description: "Messaging", connectable: true, isConnected: false, source: "composio" }], hasMore: false, total: 1 });
      if (url.includes("/disconnect")) return Response.json({ ok: true, workspaceId: "ws_1", connection: { id: "conn-1", scope: "workspace", workspaceId: "ws_1", providerKey: "slack", state: "revoking", upstreamReady: false, version: 4, generation: 1, identityLabel: null, authorizationFingerprint: null, health: "unknown", grantCount: 0 } });
      if (url.includes("/connections")) return Response.json({ ok: true, workspaceId: "ws_1", canManage: true, connections: [{ id: "conn-1", scope: "workspace", workspaceId: "ws_1", providerKey: "slack", state: "pending", upstreamReady: false, version: 3, generation: 1, identityLabel: null, authorizationFingerprint: null, health: "unknown", grantCount: 0 }] });
      return Response.json({ ok: true });
    }));
    render(<MarketplaceApps actorId="user-1" workspaceId="ws_1" workspaceRole="owner" />);
    await waitFor(() => expect(screen.queryByText("Loading apps…")).toBeNull());
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.click(screen.getByRole("button", { name: "Resume setup Slack" }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue to sign in" }));
    await waitFor(() => expect(popupHandle.close).toHaveBeenCalled());
    const consents = capturedRequests.filter((r) => r.url.endsWith("/connect") && r.method === "POST");
    expect(consents.length).toBe(0);
  });

  it("personal recovery uses the reconnect lane with replaceUnavailable", async () => {
    vi.stubGlobal("open", vi.fn(() => ({ closed: false, close: vi.fn(), opener: null, location: { replace: vi.fn() } })));
    mockFetch([{
      id: "conn-9",
      providerKey: "slack",
      provider: "composio",
      connectionState: "reauth_required",
      executionReady: false,
    }]);
    render(<MarketplaceApps actorId="user-1" />);
    await waitFor(() => expect(screen.queryByText("Loading apps…")).toBeNull());
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.click(screen.getByRole("button", { name: "Try again Slack" }));
    await waitFor(() => {
      const connects = capturedRequests.filter((r) => r.url.includes("/api/integrations/provider/connect") && r.method === "POST");
      expect(connects.length).toBe(1);
      expect((connects[0]?.body as { replaceUnavailable?: boolean } | undefined)?.replaceUnavailable).toBe(true);
    });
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
    await waitFor(() => expect(screen.queryByText("Loading apps…")).toBeNull());
    expect(screen.queryByText("Connected")).toBeNull();
    expect(screen.getByTestId("marketplace-app-state-slack").textContent).toBe("Needs attention");
    expect(screen.getByRole("button", { name: "Try again Slack" })).toBeTruthy();
  });
});

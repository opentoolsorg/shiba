// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntegrationProviderCatalogItem } from "@shiba/shared";
import { useWorkspaceIntegrationOAuth } from "./workspace-integration-oauth";

const fingerprint = "a".repeat(64);
const connection = { id: "wci_1", scope: "workspace", workspaceId: "ws_1", providerKey: "slack", version: 2, generation: 1, state: "pending", identityLabel: null, authorizationFingerprint: fingerprint, upstreamReady: false, health: "unknown", grantCount: 0 };
const slack: IntegrationProviderCatalogItem = { id: "slack", providerKey: "slack", name: "Slack", description: "", isConnected: false, connectable: true, source: "composio" };
const notFinished = () => Response.json({ error: "workspace_consent_not_observed" }, { status: 409 });
let popup: { closed: boolean; close: ReturnType<typeof vi.fn>; opener: null; location: { replace: ReturnType<typeof vi.fn> } };
let reconcile: () => Response;
let checks: number;

beforeEach(() => {
  vi.useFakeTimers();
  popup = { closed: false, close: vi.fn(), opener: null, location: { replace: vi.fn() } };
  reconcile = notFinished; checks = 0;
  vi.stubGlobal("open", vi.fn(() => popup));
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/reconcile")) { checks++; return reconcile(); }
    return Response.json({ ok: true, workspaceId: "ws_1", connection, pendingId: "p1", authorizationFingerprint: fingerprint, redirectUrl: "https://signin.example.test/" });
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

async function start() {
  const onConfirmed = vi.fn();
  const view = renderHook(() => useWorkspaceIntegrationOAuth({ workspaceId: "ws_1", actorId: "alice", canManage: true, onConfirmed, onAccessLost: vi.fn() }));
  await act(async () => { await view.result.current.beginConnect(slack); });
  return { result: view.result, onConfirmed };
}
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const focusWindow = () => act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(0); });

describe("a workspace sign-in", () => {
  it("keeps waiting when the person comes back before it is finished", async () => {
    const { result, onConfirmed } = await start();
    await wait(3_000);
    await focusWindow();
    expect(checks).toBe(1);
    expect(popup.close).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ connectingKey: "slack", error: null });
    reconcile = () => Response.json({ ok: true, workspaceId: "ws_1", connection: { ...connection, version: 3, state: "active", upstreamReady: true } });
    await wait(3_000);
    await focusWindow();
    expect(onConfirmed).toHaveBeenCalledTimes(1);
    expect(result.current.connectingKey).toBeNull();
  });

  it("stops 10 seconds after the window closed, without an error", async () => {
    const { result } = await start();
    popup.closed = true;
    await wait(9_000);
    expect(result.current.connectingKey).toBe("slack");
    await wait(6_000);
    expect(result.current).toMatchObject({ connectingKey: null, error: null });
    expect(result.current.notice).toMatch(/^Sign-in is not confirmed/);
  });

  it("stops after 5 minutes when the window stays open", async () => {
    const { result } = await start();
    await wait(5 * 60_000 + 3_000);
    expect(result.current).toMatchObject({ connectingKey: null, error: null });
    expect(result.current.notice).toMatch(/^Sign-in is not confirmed/);
  });

  it("still ends at once on another conflict", async () => {
    reconcile = () => Response.json({ error: "workspace_consent_expired_or_changed" }, { status: 409 });
    const { result } = await start();
    await wait(3_000);
    await focusWindow();
    expect(popup.close).toHaveBeenCalled();
    expect(result.current.error).toMatch(/^This account or grant changed/);
  });
});

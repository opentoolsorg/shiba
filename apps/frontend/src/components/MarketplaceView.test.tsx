// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketplaceView } from "./MarketplaceView";

const item = { id: "slack", providerKey: "slack", name: "Slack", description: "Chat", source: "composio", connectable: true, isConnected: false, setupState: "ready" };
function mockCatalog(connected = false) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.includes("/connections")) return Response.json({ ok: true, provider: "composio", connections: connected ? [{ id: "acct-slack", providerKey: "slack", provider: "composio", identityLabel: "Workspace Slack" }] : [] });
    if (path.endsWith("/connect")) return Response.json({ ok: true, redirectUrl: "https://oauth.example.test/", authorizationFingerprint: "a".repeat(64) });
    return Response.json({ items: [{ ...item, isConnected: connected }], nextCursor: null, hasMore: false });
  }));
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/settings/?tab=marketplace"); });
describe("MarketplaceView", () => {
  it("shows the reference structure and only catalog-returned apps", async () => {
    mockCatalog();
    render(<MarketplaceView actorId="alice" />);
    expect(screen.getByRole("heading", { name: "Apps" })).toBeTruthy();
    for (const label of ["Apps", "Agents", "Skills", "Plugins", "MCPs", "Hooks", "Rules", "Memory"]) expect(screen.getAllByRole("button", { name: label }).length).toBeGreaterThan(0);
    expect(await screen.findByTestId("marketplace-app-slack")).toBeTruthy();
    expect(screen.getByText("Your apps")).toBeTruthy();
    expect(screen.getByText("No connected apps yet.")).toBeTruthy();
  });
  it("connects through the existing OAuth path", async () => {
    mockCatalog();
    const popup = { opener: {}, location: { replace: vi.fn() }, close: vi.fn(), closed: false } as unknown as Window;
    vi.spyOn(window, "open").mockReturnValue(popup);
    render(<MarketplaceView actorId="alice" />);
    fireEvent.click(await screen.findByRole("button", { name: /Connect/ }));
    await waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith("https://oauth.example.test/"));
  });
  it("shows truthful planned Hooks", () => {
    mockCatalog();
    render(<MarketplaceView actorId="alice" />);
    fireEvent.click(screen.getAllByRole("button", { name: "Hooks" })[0]!);
    expect(screen.getByText("Hooks are planned")).toBeTruthy();
    expect(screen.getByText(/nothing here is installed or executable/)).toBeTruthy();
  });
  it("shows connected apps from real account state", async () => {
    mockCatalog(true);
    render(<MarketplaceView actorId="alice" />);
    expect(await screen.findByText("slack")).toBeTruthy();
    expect(screen.getAllByText("Connected").length).toBeGreaterThan(0);
  });
});

// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CuratedMcpConnections } from "./CuratedMcpConnections";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CuratedMcpConnections", () => {
  it("offers an explicit OAuth continuation instead of claiming an asynchronously blocked popup opened", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/catalog-connections")) return Response.json({ connections: [] });
      if (path === "/api/v1/mcp/servers") return Response.json({ server: { id: "oauth-draft" } });
      if (path.endsWith("/oauth/begin")) return Response.json({ authorizationUrl: "https://auth.vendor.com/authorize?state=fixture" });
      return Response.json({ error: "Unexpected" }, { status: 404 });
    }));
    render(<CuratedMcpConnections />);
    fireEvent.change(screen.getAllByLabelText("Label")[0]!, { target: { value: "prod" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Connect with OAuth" })[0]!);
    const link = await screen.findByRole("link", { name: "Continue Stripe sign-in" });
    expect(link.getAttribute("href")).toBe("https://auth.vendor.com/authorize?state=fixture");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(open).not.toHaveBeenCalled();
    expect(screen.queryByText(/sign-in opened/)).toBeNull();
    open.mockRestore();
  });

  it("rejects unsafe OAuth redirects before opening a vendor window", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/catalog-connections")) return Response.json({ connections: [] });
      if (String(input).endsWith("/oauth/begin")) return Response.json({ authorizationUrl: "javascript:alert(1)" });
      return Response.json({ server: { id: "draft" } });
    }));
    render(<CuratedMcpConnections />);
    fireEvent.change(screen.getAllByLabelText("Label")[0]!, { target: { value: "personal" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Connect with OAuth" })[0]!);
    expect(await screen.findByText("OAuth returned an unsafe redirect URL.")).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });
  it("shows all eight presets, filters by role and performs no connection mutation during discovery", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => Response.json({ connections: [] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<CuratedMcpConnections />);
    expect(screen.getByText("Figma")).toBeTruthy();
    expect(screen.getByText("PostHog")).toBeTruthy();
    expect(screen.getByText("Atlassian")).toBeTruthy();
    expect(screen.getByText("GitHub (read-only)")).toBeTruthy();
    expect(screen.getByText("Linear (read-only)")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Save bearer token" })).toHaveLength(2);
    expect(screen.getAllByRole("link", { name: "Official setup documentation" })).toHaveLength(8);
    expect(screen.getAllByRole("button", { name: "Connect with OAuth" })).toHaveLength(6);
    fireEvent.change(screen.getByLabelText("MCP presets for role"), { target: { value: "design" } });
    expect(screen.getByText("Figma")).toBeTruthy();
    expect(screen.queryByText("Stripe")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Connect with OAuth" })).toHaveLength(2);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/mcp/catalog-connections");
  });
  it.each(["GitHub", "Linear"])("uses only explicit bearer setup for the %s read-only preset", async (name) => {
    const writes: Array<{ path: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.endsWith("/catalog-connections")) return Response.json({ connections: [] });
      if (init?.method === "POST") writes.push({ path, body: JSON.parse(String(init.body)) });
      if (path === "/api/v1/mcp/servers") return Response.json({ server: { id: "bearer-draft" } });
      return Response.json({ ok: true });
    }));
    render(<CuratedMcpConnections />);
    const catalogId = `${name.toLowerCase()}-readonly`;
    const card = document.getElementById(`mcp-preset-${catalogId}`)!;
    expect(within(card).queryByRole("button", { name: "Connect with OAuth" })).toBeNull();
    expect(writes).toEqual([]);
    expect(within(card).getByLabelText("Label").getAttribute("aria-describedby")).toBe(`mcp-label-hint-${catalogId}`);
    expect(within(card).getByText("Workspace members can see this label when the connection is visible to the workspace.")).toBeTruthy();
    fireEvent.change(within(card).getByLabelText("Label"), { target: { value: "review" } });
    fireEvent.change(within(card).getByLabelText("Bearer token"), { target: { value: "restricted-fixture-token" } });
    fireEvent.click(within(card).getByRole("button", { name: "Save bearer token" }));
    await waitFor(() => expect(writes).toHaveLength(3));
    expect(writes[0]?.body).toMatchObject({ catalogId, connectionLabel: "review", visibility: "workspace", credentialRef: null, authMode: "oauth" });
    expect(writes[0]?.body.url).toMatch(/\/mcp\/readonly$/);
    expect(writes[1]).toEqual({ path: "/api/v1/mcp/servers/bearer-draft/bearer", body: { token: "restricted-fixture-token" } });
    expect(writes[2]?.path).toBe("/api/v1/mcp/servers/bearer-draft/discover");
    expect(writes.some(({ path }) => /oauth|enable|grant/.test(path))).toBe(false);
    expect((within(card).getByLabelText("Bearer token") as HTMLInputElement).value).toBe("");
  });

  it("scopes curated connection mutations to the selected workspace", async () => {
    const workspaceId = "ws_bbbbbbbbbbbbbbbbbbbbbbbb";
    const mutationHeaders: Array<{ path: string; workspace: string | null }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if ((init?.method ?? "GET") !== "GET") mutationHeaders.push({ path, workspace: new Headers(init?.headers).get("X-Shiba-Workspace") });
      if (path.endsWith("/catalog-connections")) return Response.json({ connections: [] });
      if (path === "/api/v1/mcp/servers") return Response.json({ server: { id: "scoped-draft" } }, { status: 201 });
      return Response.json({ ok: true });
    }));
    render(<CuratedMcpConnections workspaceId={workspaceId} />);
    const label = screen.getAllByLabelText("Label")[0]!;
    const bearer = screen.getAllByLabelText("Bearer fallback (optional)")[0]!;
    fireEvent.change(label, { target: { value: "prod" } });
    fireEvent.change(bearer, { target: { value: "restricted-token" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Save bearer fallback" })[0]!);
    await waitFor(() => expect(mutationHeaders).toHaveLength(3));
    expect(mutationHeaders.map(({ path }) => path)).toEqual([
      "/api/v1/mcp/servers",
      "/api/v1/mcp/servers/scoped-draft/bearer",
      "/api/v1/mcp/servers/scoped-draft/discover",
    ]);
    expect(mutationHeaders.every(({ workspace }) => workspace === workspaceId)).toBe(true);
  });

  it.each(["OAuth", "bearer"])("keeps the original %s error when draft cleanup fails", async (failureMode) => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.endsWith("/catalog-connections")) return Response.json({ connections: [] });
      if (path === "/api/v1/mcp/servers") return Response.json({ server: { id: "draft" } });
      if (init?.method === "DELETE") throw new Error("cleanup unavailable");
      return Response.json({ error: "original failure" }, { status: 503 });
    }));
    render(<CuratedMcpConnections />);
    const label = screen.getAllByLabelText("Label")[0];
    const bearer = screen.getAllByLabelText("Bearer fallback (optional)")[0];
    const action = screen.getAllByRole("button", { name: failureMode === "OAuth" ? "Connect with OAuth" : "Save bearer fallback" })[0];
    if (!label || !bearer || !action) throw new Error("Missing connection controls");
    fireEvent.change(label, { target: { value: "prod" } });
    fireEvent.change(bearer, { target: { value: "token" } });
    fireEvent.click(action);
    expect(await screen.findByText("original failure")).toBeTruthy();
    expect(screen.queryByText("cleanup unavailable")).toBeNull();
  });

  it("refreshes saved connections after discovery fails", async () => {
    let saved = false;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/catalog-connections")) return Response.json({ connections: saved ? [{
        id: "saved", catalogId: "stripe", connectionLabel: "prod", status: "draft", visibility: "private",
      }] : [] });
      if (path === "/api/v1/mcp/servers") return Response.json({ server: { id: "saved" } });
      if (path.endsWith("/bearer")) { saved = true; return Response.json({ ok: true }); }
      return Response.json({ error: "transport_unavailable" }, { status: 503 });
    }));
    render(<CuratedMcpConnections />);
    const label = screen.getAllByLabelText("Label")[0];
    const bearer = screen.getAllByLabelText("Bearer fallback (optional)")[0];
    const save = screen.getAllByRole("button", { name: "Save bearer fallback" })[0];
    if (!label || !bearer || !save) throw new Error("Missing connection controls");
    fireEvent.change(label, { target: { value: "prod" } });
    fireEvent.change(bearer, { target: { value: "token" } });
    fireEvent.click(save);
    expect(await screen.findByText("transport_unavailable")).toBeTruthy();
    expect(await screen.findByText("draft")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revoke" })).toBeTruthy();
  });

  it.each(["OAuth", "bearer"])("releases a failed %s draft so bearer fallback can use the same label", async (failureMode) => {
    let activeDraft: string | null = null;
    let nextId = 0;
    const requests: Array<{ path: string; method: string; body: unknown }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      requests.push({ path, method, body });
      if (path.endsWith("/catalog-connections")) return Response.json({ connections: [] });
      if (path === "/api/v1/mcp/servers" && method === "POST") {
        if (activeDraft) return Response.json({ error: "connection_label_taken" }, { status: 409 });
        activeDraft = `server-${++nextId}`;
        return Response.json({ server: { id: activeDraft } }, { status: 201 });
      }
      if (path.endsWith("/oauth/begin")) {
        return Response.json({ error: "oauth_client_not_configured" }, { status: 503 });
      }
      if (path === `/api/v1/mcp/servers/${activeDraft}` && method === "DELETE") {
        activeDraft = null;
        return Response.json({ ok: true, disabled: true });
      }
      if (path.endsWith("/bearer") && failureMode === "bearer" && nextId === 1) {
        return Response.json({ error: "invalid_bearer_token" }, { status: 400 });
      }
      if (path.endsWith("/bearer") || path.endsWith("/discover")) return Response.json({ ok: true });
      return Response.json({ error: "unexpected request" }, { status: 404 });
    }));
    render(<CuratedMcpConnections />);
    const label = screen.getAllByLabelText("Label")[0];
    const bearer = screen.getAllByLabelText("Bearer fallback (optional)")[0];
    const connect = screen.getAllByRole("button", { name: "Connect with OAuth" })[0];
    const saveBearer = screen.getAllByRole("button", { name: "Save bearer fallback" })[0];
    if (!label || !bearer || !connect || !saveBearer) throw new Error("Missing vendor connection controls");
    fireEvent.change(label, { target: { value: "prod" } });
    fireEvent.change(bearer, { target: { value: "vendor-token" } });
    fireEvent.click(failureMode === "OAuth" ? connect : saveBearer);
    expect(await screen.findByText(failureMode === "OAuth" ? /needs a client registration from the deployment operator/ : "invalid_bearer_token")).toBeTruthy();
    expect(requests.some(({ path, method }) => path === "/api/v1/mcp/servers/server-1" && method === "DELETE")).toBe(true);
    fireEvent.click(saveBearer);
    expect(await screen.findByText("Bearer saved — discover tools below in External MCP.")).toBeTruthy();
    await waitFor(() => expect(requests.find(({ path }) => path.endsWith("/bearer"))?.body).toEqual({ token: "vendor-token" }));
    const creates = requests.filter(({ path, method }) => path === "/api/v1/mcp/servers" && method === "POST");
    expect(creates).toHaveLength(2);
    expect(creates[0]?.body).toEqual(creates[1]?.body);
  });
});

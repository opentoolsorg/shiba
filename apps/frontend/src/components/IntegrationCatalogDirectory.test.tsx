// @vitest-environment happy-dom
import { setupRequiredCatalog, type IntegrationProviderCatalogItem } from "@shiba/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntegrationCatalogDirectory } from "./IntegrationCatalogDirectory";

vi.mock("./IntegrationsBrowseCatalogDialog", async (importOriginal) => ({
  ...await importOriginal<typeof import("./IntegrationsBrowseCatalogDialog")>(),
  IntegrationsBrowseCatalogDialog: ({ onConnect }: { onConnect: (item: IntegrationProviderCatalogItem) => void }) => (
    <button type="button" onClick={() => onConnect({
      id: "fixture", providerKey: "fixture", name: "Fixture", description: "", source: "openconnector",
      connectable: true, isConnected: false,
    })}>Connect fixture</button>
  ),
}));

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("IntegrationCatalogDirectory OAuth redirects", () => {
  it.each(["linkedin", "instagram", "youtube"])("keeps social cards and account state separate when %s is connected", async (connectedKey) => {
    const listings = [
      { id: "linkedin", name: "LinkedIn" },
      { id: "instagram", name: "Instagram" },
      { id: "youtube", name: "YouTube" },
    ].map((app) => ({ ...app, providerKey: app.id, description: `${app.name} account`, source: "openconnector", connectable: true, isConnected: false, setupState: "ready" }));
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/connections")) return Response.json({ ok: true, provider: "openconnector", connections: [{ id: `account-${connectedKey}`, providerKey: connectedKey, provider: "openconnector" }] });
      if (path.endsWith("/meta")) return Response.json({ health: { provider: "openconnector", status: "healthy", checkedAt: 1 } });
      return Response.json({ items: listings, hasMore: false });
    }));
    const onRequestConnect = vi.fn();
    render(<IntegrationCatalogDirectory actorId="alice" onRequestConnect={onRequestConnect} bindingInputs={{ setupLoading: false, mailboxCount: 0, mailboxLoading: false, gmailConnected: false, gmailLoading: false, externalMcpServerCount: 0, externalMcpCatalogConnections: [], externalMcpLoading: false }} />);
    fireEvent.change(screen.getByLabelText("Filter by domain"), { target: { value: "marketing" } });
    await screen.findByText("Account configured");
    for (const app of listings) {
      const row = await screen.findByTestId(`integration-catalog-row-${app.id}`);
      expect(screen.getAllByTestId(`integration-catalog-row-${app.id}`)).toHaveLength(1);
      await within(row).findByText("Provider listing");
      expect(row.querySelectorAll("img")).toHaveLength(1);
      expect(row.querySelector("img")?.getAttribute("src")).toBe(`/integration-logos/${app.id}-icon.svg`);
      if (app.id === connectedKey) {
        await within(row).findByText("Account configured");
        expect(within(row).queryByRole("button", { name: "Connect app" })).toBeNull();
      } else {
        expect(within(row).queryByText("Account configured")).toBeNull();
        fireEvent.click(within(row).getByRole("button", { name: "Connect app" }));
        expect(onRequestConnect).toHaveBeenLastCalledWith(expect.objectContaining({ providerKey: app.id }));
      }
    }
    expect(screen.queryByText("LinkedIn, Instagram, YouTube")).toBeNull();
  });

  it("searches beyond the loaded page and clears discovery filters", async () => {
    const item = { id: "far-away", providerKey: "far-away", name: "Far away app", description: "Only returned by server search", source: "openconnector", connectable: true, isConnected: false, setupState: "ready" };
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/connections")) return Response.json({ ok: true, provider: "openconnector", connections: [] });
      if (path.endsWith("/meta")) return Response.json({ health: { provider: "openconnector", status: "healthy", checkedAt: 1 } });
      return Response.json({ items: path.includes("query=Far+away") ? [item] : [], hasMore: false });
    });
    vi.stubGlobal("fetch", fetcher);
    render(<IntegrationCatalogDirectory actorId="alice" bindingInputs={{ setupLoading: false, mailboxCount: 0, mailboxLoading: false, gmailConnected: false, gmailLoading: false, externalMcpServerCount: 0, externalMcpCatalogConnections: [], externalMcpLoading: false }} />);
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "Far away" } });
    expect(await screen.findByText("Far away app")).toBeTruthy();
    expect(fetcher.mock.calls.some(([url]) => String(url).includes("query=Far+away"))).toBe(true);
    fireEvent.change(screen.getByLabelText("Filter integration setup"), { target: { value: "ready" } });
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).includes("query=Far+away") && String(url).includes("readiness=ready"))).toBe(true));
    expect(await screen.findByText("Far away app")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filter integration setup"), { target: { value: "reference" } });
    expect(screen.queryByText("Far away app")).toBeNull();
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "GitHub" } });
    expect(screen.queryByTestId("integration-catalog-row-github")).toBeNull();
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "Salesforce" } });
    expect(screen.getByTestId("integration-catalog-row-salesforce")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect((screen.getByLabelText("Search integrations") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Filter integration setup") as HTMLSelectElement).value).toBe("all");
  });
  it("keeps non-connectable provider listings out of supported results and in the reference section", async () => {
    const item = { id: "operator-only", providerKey: "operator-only", name: "Operator only app", description: "Needs operator setup", source: "openconnector", connectable: false, isConnected: false, setupState: "unsupported" };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/connections")) return Response.json({ ok: true, provider: "openconnector", connections: [] });
      if (path.endsWith("/meta")) return Response.json({ health: { provider: "openconnector", status: "healthy", checkedAt: 1 } });
      return Response.json({ items: [item], hasMore: false });
    }));
    render(<IntegrationCatalogDirectory actorId="alice" bindingInputs={{ setupLoading: false, mailboxCount: 0, mailboxLoading: false, gmailConnected: false, gmailLoading: false, externalMcpServerCount: 0, externalMcpCatalogConnections: [], externalMcpLoading: false }} />);
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "Operator only" } });
    expect(await screen.findByText("Operator only app")).toBeTruthy();
    const reference = screen.getByText("Reference catalog").closest("section");
    expect(reference && within(reference).getByText("Operator only app")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filter integration setup"), { target: { value: "supported" } });
    await waitFor(() => expect(screen.queryByText("Operator only app")).toBeNull());
    fireEvent.change(screen.getByLabelText("Filter integration setup"), { target: { value: "reference" } });
    expect(await screen.findByText("Operator only app")).toBeTruthy();
  });

  it("preserves a configured MCP path beside an unconnected provider sign-in", async () => {
    const listing = { id: "stripe", providerKey: "stripe", name: "Stripe", description: "App path", source: "openconnector", connectable: true, isConnected: false, setupState: "ready" };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).includes("/connections")
      ? Response.json({ ok: true, provider: "openconnector", connections: [] })
      : Response.json({ items: [listing], hasMore: false })));
    render(<IntegrationCatalogDirectory actorId="alice" bindingInputs={{ setupLoading: false, mailboxCount: 0, mailboxLoading: false, gmailConnected: false, gmailLoading: false, externalMcpServerCount: 1, externalMcpCatalogConnections: [{ catalogId: "stripe", connectionLabel: null, status: "enabled", health: "healthy" }], externalMcpLoading: false }} />);
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "Stripe" } });
    expect(await screen.findByText("Sign-in available")).toBeTruthy();
    const row = screen.getByTestId("integration-catalog-row-stripe");
    expect(within(row).getByText("Configured")).toBeTruthy();
    expect(within(row).queryByText("Account configured")).toBeNull();
  });
  it("keeps the catalog failure visible when readiness and account checks fail later", async () => {
    let failMeta!: (response: Response) => void;
    let failAccounts!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/meta")) return new Promise<Response>((resolve) => { failMeta = resolve; });
      if (path.includes("/connections")) return new Promise<Response>((resolve) => { failAccounts = resolve; });
      return Response.json({ error: "Authenticated owner required." }, { status: 401 });
    }));
    render(<IntegrationCatalogDirectory actorId="default" bindingInputs={{ setupLoading: false, mailboxCount: 0, mailboxLoading: false, gmailConnected: false, gmailLoading: false, externalMcpServerCount: 0, externalMcpCatalogConnections: [], externalMcpLoading: false }} />);
    expect(await screen.findByText(/Sign in to Shiba with a verified user session/)).toBeTruthy();
    await act(async () => {
      failMeta(Response.json({ error: "Temporary meta failure" }, { status: 500 }));
      failAccounts(Response.json({ error: "Temporary account failure" }, { status: 500 }));
    });
    expect(screen.getByText(/Sign in to Shiba with a verified user session/)).toBeTruthy();
    expect(screen.queryByText("Temporary meta failure")).toBeNull();
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "GitHub" } });
    expect(screen.getByTestId("integration-catalog-row-github")).toBeTruthy();
    expect(screen.queryByText("Account configured")).toBeNull();
  });
  it("refreshes a verified parent connection revision without dropping filters or accepting late old account reads", async () => {
    const bindingInputs = { setupLoading: false, mailboxCount: 0, mailboxLoading: false, gmailConnected: false, gmailLoading: false, externalMcpServerCount: 0, externalMcpCatalogConnections: [], externalMcpLoading: false };
    const listing = { id: "revision-app", providerKey: "revision-app", name: "Revision fixture", description: "Scoped account", source: "openconnector", domain: "marketing", priority: "P0", connectable: true, isConnected: true };
    const account = { id: "old-generation", providerKey: "revision-app", provider: "openconnector", executionReady: true };
    let settleOld!: (response: Response) => void; let first = true; let firstSignal: AbortSignal | undefined;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.includes("/connections")) {
        if (first) { first = false; firstSignal = init?.signal as AbortSignal; return new Promise<Response>((resolve) => { settleOld = resolve; }); }
        return Response.json({ ok: true, provider: "openconnector", connections: [] });
      }
      return Response.json(path.endsWith("/meta") ? { health: { provider: "openconnector", status: "healthy", checkedAt: 1 } } : { items: [listing], hasMore: false });
    });
    vi.stubGlobal("fetch", fetcher);
    const view = render(<IntegrationCatalogDirectory actorId="alice" bindingInputs={bindingInputs} connectionRevision={0} />);
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "Revision fixture" } });
    fireEvent.change(screen.getByLabelText("Filter by domain"), { target: { value: "marketing" } });
    await screen.findByText("Revision fixture");
    view.rerender(<IntegrationCatalogDirectory actorId="alice" bindingInputs={bindingInputs} connectionRevision={1} />);
    expect(firstSignal?.aborted).toBe(true);
    await screen.findByText("Revision fixture");
    await act(async () => { settleOld(Response.json({ ok: true, provider: "openconnector", connections: [account] })); });
    expect((screen.getByLabelText("Search integrations") as HTMLInputElement).value).toBe("Revision fixture");
    expect((screen.getByLabelText("Filter by domain") as HTMLSelectElement).value).toBe("marketing");
    expect(screen.getByRole("button", { name: "Connect app" })).toBeTruthy();
    expect(screen.queryByText("Account configured")).toBeNull();
  });
  it("filters merged provider entries and never labels deployment-only bindings connected", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, provider: "openconnector", items: [{ id: "campaign-stats", providerKey: "campaign-stats", name: "Live campaign stats", description: "Provider action catalog", source: "openconnector", domain: "marketing", priority: "P0", connectable: true, isConnected: false }], connections: [] })));
    render(<IntegrationCatalogDirectory bindingInputs={{ setupLoading: false, mailboxCount: 0, mailboxLoading: false, gmailConnected: false, gmailLoading: false, externalMcpServerCount: 0, externalMcpCatalogConnections: [], externalMcpLoading: false }} />);
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "Live campaign stats" } });
    expect(await screen.findByText("Live campaign stats")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filter by domain"), { target: { value: "ops" } });
    expect(screen.queryByText("Live campaign stats")).toBeNull();
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "Telegram" } });
    const telegram = screen.getByTestId("integration-catalog-row-telegram");
    expect(within(telegram).getByText("Available via deployment")).toBeTruthy();
    expect(within(telegram).queryByText("Connected")).toBeNull();
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Filter by domain"), { target: { value: "all" } });
    fireEvent.change(screen.getByLabelText("Recommendations for role"), { target: { value: "finance" } });
    expect(screen.getByTestId("integration-catalog-row-stripe")).toBeTruthy();
    expect(screen.queryByTestId("integration-catalog-row-github")).toBeNull();
    expect(within(screen.getByTestId("integration-catalog-row-stripe")).getByRole("link", { name: "Configure MCP" }).getAttribute("href")).toBe("/settings/?tab=integrations&integration=mcp#mcp-preset-stripe");
  });
  it("keeps a bundled entry distinct from its apps and stops claiming configured for a partial bundle", async () => {
    const gmail = { id: "gmail", providerKey: "gmail", name: "Gmail", description: "Mail app", source: "openconnector", connectable: true, isConnected: false, setupState: "ready" };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/connections")) return Response.json({ ok: true, provider: "openconnector", connections: [{ id: "account-gmail", providerKey: "gmail", provider: "openconnector" }] });
      if (path.endsWith("/meta")) return Response.json({ health: { provider: "openconnector", status: "healthy", checkedAt: 1 } });
      return Response.json({ items: [gmail], hasMore: false });
    }));
    render(<IntegrationCatalogDirectory actorId="alice" bindingInputs={{ setupLoading: false, mailboxCount: 0, mailboxLoading: false, gmailConnected: true, gmailLoading: false, externalMcpServerCount: 0, externalMcpCatalogConnections: [], externalMcpLoading: false }} />);
    fireEvent.change(screen.getByLabelText("Filter by domain"), { target: { value: "sales" } });
    await screen.findByTestId("integration-catalog-row-gmail-calendar");
    const app = await screen.findByTestId("integration-catalog-row-provider-gmail");
    await waitFor(() => expect(within(app).getByText("Account configured")).toBeTruthy());
    expect(screen.getAllByTestId("integration-catalog-row-gmail-calendar")).toHaveLength(1);
    await waitFor(() => {
      const row = screen.getByTestId("integration-catalog-row-gmail-calendar");
      expect(within(row).getByText("Needs attention")).toBeTruthy();
      expect(within(row).queryByText("Configured")).toBeNull();
    });
  });

  it("narrows the catalog to paths this deployment can actually put to work", async () => {
    const connectable = { id: "campaign-stats", providerKey: "campaign-stats", name: "Live campaign stats", description: "Provider action catalog", source: "openconnector", connectable: true, isConnected: false };
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/connections")) return Response.json({ ok: true, provider: "openconnector", connections: [] });
      if (path.endsWith("/meta")) return Response.json({ health: { provider: "openconnector", status: "healthy", checkedAt: 1 } });
      return Response.json({ items: [connectable], hasMore: false });
    });
    vi.stubGlobal("fetch", fetcher);
    render(<IntegrationCatalogDirectory actorId="alice" bindingInputs={{ setupLoading: false, mailboxCount: 0, mailboxLoading: false, gmailConnected: false, gmailLoading: false, externalMcpServerCount: 0, externalMcpCatalogConnections: [], externalMcpLoading: false }} />);
    fireEvent.change(screen.getByLabelText("Filter integration setup"), { target: { value: "supported" } });
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).includes("/catalog?") && String(url).includes("readiness=ready"))).toBe(true));
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "GitHub" } });
    expect(await screen.findByTestId("integration-catalog-row-github")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "Salesforce" } });
    await waitFor(() => expect(screen.queryByTestId("integration-catalog-row-salesforce")).toBeNull());
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "Live campaign stats" } });
    expect(await screen.findByText("Live campaign stats")).toBeTruthy();
  });

  it("does not count an unconfigured provider's setup references as supported", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/connections")) return Response.json({ ok: true, provider: "openconnector", configured: false, connections: [] });
      if (path.endsWith("/meta")) return Response.json({ health: { provider: "openconnector", status: "unconfigured", checkedAt: 1 } });
      return Response.json(setupRequiredCatalog(new URL(path, "http://localhost").searchParams.get("query") ?? undefined));
    }));
    render(<IntegrationCatalogDirectory actorId="alice" bindingInputs={{ setupLoading: false, mailboxCount: 0, mailboxLoading: false, gmailConnected: false, gmailLoading: false, externalMcpServerCount: 0, externalMcpCatalogConnections: [], externalMcpLoading: false }} />);
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "Google Drive" } });
    expect(await screen.findByTestId("integration-catalog-row-provider-googledrive")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filter integration setup"), { target: { value: "supported" } });
    await waitFor(() => expect(screen.queryByText("Searching the provider catalog…")).toBeNull());
    expect(screen.queryByTestId("integration-catalog-row-provider-googledrive")).toBeNull();
    expect(screen.queryByTestId("integration-catalog-row-google-drive-docs-sheets")).toBeNull();
  });

  it("keeps a partial bundle's badge when a search returns none of its apps", async () => {
    const gmail = { id: "gmail", providerKey: "gmail", name: "Gmail", description: "Mail app", source: "openconnector", connectable: true, isConnected: false, setupState: "ready" };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/connections")) return Response.json({ ok: true, provider: "openconnector", connections: [{ id: "account-gmail", providerKey: "gmail", provider: "openconnector" }] });
      if (path.endsWith("/meta")) return Response.json({ health: { provider: "openconnector", status: "healthy", checkedAt: 1 } });
      return Response.json({ items: path.includes("Calendar") ? [] : [gmail], hasMore: false });
    }));
    render(<IntegrationCatalogDirectory actorId="alice" bindingInputs={{ setupLoading: false, mailboxCount: 0, mailboxLoading: false, gmailConnected: true, gmailLoading: false, externalMcpServerCount: 0, externalMcpCatalogConnections: [], externalMcpLoading: false }} />);
    await screen.findByText("Account configured");
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "Google Calendar" } });
    await waitFor(() => expect(screen.queryByText("Searching the provider catalog…")).toBeNull());
    await waitFor(() => expect(screen.queryByTestId("integration-catalog-row-provider-gmail")).toBeNull());
    const row = screen.getByTestId("integration-catalog-row-gmail-calendar");
    expect(within(row).getByText("Needs attention")).toBeTruthy();
    expect(within(row).queryByText("Configured")).toBeNull();
  });

  it("still loads when Supported replaces Ready before the search debounce fires", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/connections")) return Response.json({ ok: true, provider: "openconnector", connections: [] });
      if (path.endsWith("/meta")) return Response.json({ health: { provider: "openconnector", status: "healthy", checkedAt: 1 } });
      return Response.json({ items: [], hasMore: false });
    });
    vi.stubGlobal("fetch", fetcher);
    render(<IntegrationCatalogDirectory actorId="alice" bindingInputs={{ setupLoading: false, mailboxCount: 0, mailboxLoading: false, gmailConnected: false, gmailLoading: false, externalMcpServerCount: 0, externalMcpCatalogConnections: [], externalMcpLoading: false }} />);
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).includes("/catalog?"))).toBe(true));
    await waitFor(() => expect(screen.queryByText("Searching the provider catalog…")).toBeNull());
    fireEvent.change(screen.getByLabelText("Filter integration setup"), { target: { value: "ready" } });
    fireEvent.change(screen.getByLabelText("Filter integration setup"), { target: { value: "supported" } });
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).includes("readiness=ready"))).toBe(true));
    await waitFor(() => expect(screen.queryByText("Searching the provider catalog…")).toBeNull());
  });

  it("replaces a provider-only bundled row once the provider lists every app it covers", async () => {
    const apps = [
      { id: "googledrive", name: "Google Drive" },
      { id: "googledocs", name: "Google Docs" },
      { id: "googlesheets", name: "Google Sheets" },
    ].map((app) => ({ ...app, providerKey: app.id, description: `${app.name} app`, source: "openconnector", connectable: true, isConnected: false, setupState: "ready" }));
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/connections")) return Response.json({ ok: true, provider: "openconnector", connections: [] });
      if (path.endsWith("/meta")) return Response.json({ health: { provider: "openconnector", status: "healthy", checkedAt: 1 } });
      return Response.json({ items: [...apps, { id: "googlecalendar", providerKey: "googlecalendar", name: "Google Calendar", description: "Calendar app", source: "openconnector", connectable: true, isConnected: false, setupState: "ready" }], hasMore: false });
    }));
    render(<IntegrationCatalogDirectory actorId="alice" bindingInputs={{ setupLoading: false, mailboxCount: 0, mailboxLoading: false, gmailConnected: false, gmailLoading: false, externalMcpServerCount: 0, externalMcpCatalogConnections: [], externalMcpLoading: false }} />);
    fireEvent.change(screen.getByLabelText("Filter integration setup"), { target: { value: "ready" } });
    await screen.findByTestId("integration-catalog-row-provider-googlesheets");
    expect(await screen.findByTestId("integration-catalog-row-provider-googledrive")).toBeTruthy();
    expect(await screen.findByTestId("integration-catalog-row-provider-googledocs")).toBeTruthy();
    expect(screen.queryByTestId("integration-catalog-row-google-drive-docs-sheets")).toBeNull();
    const ids = [...document.querySelectorAll("[data-testid^='integration-catalog-row-']")].map((node) => node.getAttribute("data-testid"));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(["https://oauth.example.com/connect", "http://oauth.example.com", "javascript:alert(1)"])(
    "isolates HTTPS popups and rejects unsafe redirects (%s)", async (redirectUrl) => {
      const popup = { opener: {}, location: { replace: vi.fn() }, close: vi.fn(), closed: false } as unknown as Window;
      const open = vi.spyOn(window, "open").mockReturnValue(popup);
      vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith("/connect")) return Response.json({ ok: true, redirectUrl, authorizationFingerprint: "a".repeat(64) });
        return Response.json({ ok: true, provider: "openconnector", items: [], connections: [], hasMore: false });
      }));
      render(<IntegrationCatalogDirectory bindingInputs={{
        setupLoading: false, mailboxCount: 0, mailboxLoading: false, gmailConnected: false, gmailLoading: false,
        externalMcpServerCount: 0, externalMcpCatalogConnections: [], externalMcpLoading: false,
      }} />);
      fireEvent.click(screen.getByRole("button", { name: "Connect fixture" }));
      if (redirectUrl.startsWith("https:")) {
        await waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(redirectUrl)); expect(open).toHaveBeenCalledWith("about:blank", "_blank", "width=520,height=720"); expect(popup.opener).toBeNull();
      } else {
        expect(await screen.findByText("Connect returned an unsafe redirect URL.")).toBeTruthy();
        expect(popup.location.replace).not.toHaveBeenCalled(); expect(popup.close).toHaveBeenCalled();
      }
    },
  );
});

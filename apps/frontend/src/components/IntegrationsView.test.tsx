// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { INTEGRATION_CATALOG, setupRequiredCatalog } from "@shiba/shared";
import { readAppsPart } from "./apps/apps-parts";
import { IntegrationsView } from "./IntegrationsView";
import { META_ACTOR, META_WORKSPACE, metaScope } from "../founder-meta-fixtures";
import { slackInstallationFixture } from "../slack-installations-fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function defaultSetup() {
  return {
    channels: {
      slack: {
        localConfiguration: "configured",
        liveConnection: "unverified",
        credentialValuesPresent: true,
        approversConfigured: true,
        missingPieces: [],
        requirements: ["slack-app-credentials"],
      },
      email: {
        localConfiguration: "partial",
        liveDelivery: "unverified",
        registeredMailboxes: 1,
        registeredTaskMailbox: false,
        intakeConfigured: false,
        outboundConfigured: true,
        missingPieces: ["EMAIL_TASK_SENDERS", "EMAIL_TASK_EMPLOYEES"],
        requirements: ["registered-mailbox", "cloudflare-email-routing"],
      },
    },
    slack: { signingSecret: true, botToken: true, approvers: 2, channelRepos: true },
    github: { token: true, app: false, publish: true, webhookSecret: true },
    linear: { webhookSecret: false, apiToken: false, defaultRepo: false },
    slackVerification: { signingSecret: true },
    teams: { appId: true, appPassword: true, tenantId: true, workspaceId: true, approvers: 2, channelRepos: true },
    gateway: { id: "gw", token: true, reachable: "yes" },
    access: { required: false },
    betterAuth: { configured: true },
    models: { orchestrator: "test", coding: "test", harness: "test", roles: [] },
    automations: { enabled: false, typeSafe: true },
    mailbox: { addressOverride: false, sendEnabled: false },
    doctor: { ok: true, checkedAt: 1, findings: [], roles: [] },
  };
}

function reasonNetworkJson() {
  return {
    status: {
      state: "setup_required",
      enabled: false,
      dispatchConfigured: false,
      networkMembership: "not_checked",
      activeGrants: 0,
      pendingApprovals: 0,
    },
    grants: [] as unknown[],
    approvals: [] as unknown[],
    operations: [] as unknown[],
  };
}

function providerMetaUnconfigured() {
  return {
    ok: true,
    provider: "openconnector",
    health: {
      provider: "openconnector",
      status: "unconfigured",
      checkedAt: Date.now(),
      message: "Set OPEN_CONNECTOR_ADMIN_TOKEN",
    },
  };
}

function stubIntegrationsFetch(setup = defaultSetup(), unconfigured = false) {
  const reason = reasonNetworkJson();
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("/api/v1/extensions/skills")) return Response.json([]);
    if (url === "/api/setup/status") return Response.json(setup);
    if (url === "/api/mailboxes") return Response.json({ mailboxes: [{ address: "ops@example.test" }] });
    if (url === "/api/connections/gmail") return Response.json({ configured: false, connection: null, grants: [] });
    if (url === "/api/v1/mcp/servers") return Response.json({ servers: [{ id: "server-1" }] });
    if (url === "/api/v1/mcp/catalog-connections") return Response.json({ ok: true, connections: [] });
    if (url === "/api/integrations/provider/meta") return Response.json(providerMetaUnconfigured());
    if (url.startsWith("/api/integrations/provider/catalog")) {
      if (unconfigured) return Response.json(setupRequiredCatalog());
      return Response.json({ ok: true, provider: "openconnector", items: [], nextCursor: null, hasMore: false, fallbackCatalog: true });
    }
    if (url === "/api/integrations/provider/connections") {
      return Response.json({ ok: true, provider: "openconnector", connections: [] });
    }
    if (url.endsWith("/api/reason-network/status")) return Response.json(reason.status);
    if (url.endsWith("/api/reason-network/grants") && (init?.method ?? "GET") === "GET") {
      return Response.json({ grants: reason.grants });
    }
    if (url.includes("/api/reason-network/approvals") && (init?.method ?? "GET") === "GET") {
      return Response.json({ approvals: reason.approvals });
    }
    if (url.endsWith("/api/reason-network/v1/operations") && (init?.method ?? "GET") === "GET") {
      return Response.json({ operations: reason.operations });
    }
    if (url === "/api/providers") return Response.json({ org: "local", defaultProviderId: "codex", providers: [] });
    if (url.startsWith("/api/capabilities")) return Response.json({ entries: [] });
    return Response.json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
  return fetchMock;
}

describe("the Apps page", () => {
  const home = window.location.href;
  const slack = { id: "slack", providerKey: "slack", name: "Slack", description: "Chat", source: "composio", connectable: true, isConnected: false, setupState: "ready" };
  function stubApps(catalog: Record<string, unknown> = {}) {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.startsWith("/api/integrations/provider/connections")) return Response.json({ ok: true, provider: "composio", connections: [] });
      if (path.endsWith("/connect")) return Response.json({ ok: true, redirectUrl: "https://oauth.example.test/", authorizationFingerprint: "a".repeat(64) });
      if (path.startsWith("/api/integrations/provider/catalog")) return Response.json({ provider: "composio", items: [slack], nextCursor: null, hasMore: false, ...catalog });
      return Response.json({ error: "unavailable" }, { status: 503 });
    }));
  }
  afterEach(() => { window.history.replaceState(null, "", home); localStorage.removeItem("shiba.advanced"); });

  it("leaves out what only the deployment operator can set up for an invited person", async () => {
    stubApps();
    localStorage.setItem("shiba.advanced", "1");
    const team = { workspaceId: `ws_${"a".repeat(24)}`, workspaceName: "Acme", workspaceRole: "owner" as const, allowPersonalScope: false };
    window.history.replaceState(null, "", "/settings/?tab=integrations");
    const view = render(<IntegrationsView actorId="alice" onNavigate={vi.fn()} {...team} />);
    await screen.findByRole("heading", { level: 1, name: "Apps" });
    expect(screen.getByRole("link", { name: /^Skill library/ })).toBeTruthy();
    for (const name of [/^MCP servers/, /^Custom APIs/]) expect(screen.queryByRole("link", { name })).toBeNull();
    expect(screen.queryByRole("button", { name: /^MCP clients and tokens|custom app/ })).toBeNull();
    view.unmount();
    render(<IntegrationsView actorId="alice" initialPart="mcp" {...team} />);
    expect(screen.getByText(/Only the person who runs this Shiba can add an MCP server/)).toBeTruthy();
    const paths = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
    expect(paths.filter((path) => path.startsWith("/api/v1/mcp") || path.startsWith("/api/custom-apis"))).toEqual([]);
  });

  it("opens the list of apps, with MCP in sight and the other developer pages closed behind Advanced", async () => {
    stubApps();
    const onNavigate = vi.fn();
    window.history.replaceState(null, "", "/settings/?tab=integrations");
    render(<IntegrationsView actorId="alice" onNavigate={onNavigate} />);
    expect(screen.getAllByRole("heading", { level: 1 }).map((title) => title.textContent)).toEqual(["Apps"]);
    expect(await screen.findByTestId("marketplace-app-slack")).toBeTruthy();
    expect(screen.getByRole("link", { name: /^MCP servers/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^MCP clients and tokens/ }));
    expect(onNavigate).toHaveBeenCalledWith("agents");
    expect(screen.queryByRole("link", { name: /^Custom APIs/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    fireEvent.click(screen.getByRole("link", { name: /^Custom APIs/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Custom APIs" })).toBeTruthy();
    expect(window.location.search).toBe("?tab=integrations&integration=apis");

    fireEvent.click(screen.getByRole("link", { name: "Back to Apps" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Apps" })).toBeTruthy();
    expect(window.location.search).toBe("?tab=integrations");
    // The choice stays in this browser.
    expect(screen.getByRole("button", { name: "Advanced" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("connects a personal app through the existing sign-in", async () => {
    stubApps();
    const popup = { opener: {}, location: { replace: vi.fn() }, close: vi.fn(), closed: false } as unknown as Window;
    vi.spyOn(window, "open").mockReturnValue(popup);
    render(<IntegrationsView actorId="alice" />);
    fireEvent.click(await screen.findByRole("button", { name: "Connect Slack" }));
    await waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith("https://oauth.example.test/"));
  });

  it("never offers Connect when no sign-in can start, and says what is missing", async () => {
    stubApps({ configured: false });
    render(<IntegrationsView actorId="alice" />);
    await screen.findByTestId("marketplace-app-slack");
    expect(screen.queryByRole("button", { name: /^Connect/ })).toBeNull();
    expect(screen.getByText(/App connections are not set up yet\. The person who runs this Shiba must add a Composio key first\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "See the steps" }).getAttribute("href")).toBe("/settings/?tab=integrations&integration=connectors");
    cleanup();
    stubApps();
    render(<IntegrationsView />);
    await screen.findByTestId("marketplace-app-slack");
    expect(screen.getByText("Sign in to Shiba to connect apps.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Connect/ })).toBeNull();
  });

  it("follows Back and Forward between the list and a part", async () => {
    stubApps();
    window.history.replaceState(null, "", "/settings/?tab=integrations&integration=skill-library");
    render(<IntegrationsView actorId="alice" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Skill library" })).toBeTruthy();
    act(() => {
      window.history.replaceState(null, "", "/settings/?tab=integrations");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Apps" })).toBeTruthy();
  });

  it.each([
    ["/settings/", "?tab=integrations", null],
    ["/settings/", "?tab=marketplace", null],
    ["/marketplace/", "", null],
    ["/settings/", "?tab=integrations&integration=connectors", "connectors"],
    ["/settings/", "?tab=integrations&integration=mcps", "mcp"],
    ["/integrations/", "?tab=mcp", "mcp"],
    ["/settings/", "?tab=marketplace&marketplace=mcps", "mcp"],
    ["/settings/", "?tab=marketplace&marketplace=skills", "skill-library"],
    ["/settings/", "?tab=marketplace&marketplace=agents", "templates"],
    ["/settings/", "?tab=marketplace&marketplace=hooks", null],
    ["/settings/", "?tab=integrations&slackInstall=pending-review", "channels"],
    ["/app/", "?view=integrations&discordInstall=connected&discordGuild=1", "channels"],
    ["/settings/", "?tab=integrations&integration=constructor", null],
    // Another page is still in the address while this one opens.
    ["/memory/", "?tab=skills", null],
  ])("opens the right part for %s%s", (path, search, part) => {
    expect(readAppsPart(path, search)).toBe(part);
  });
});

describe("IntegrationsView native catalog", () => {
  it("opens connector setup in Integrations without routing to external MCP grants", async () => {
    stubIntegrationsFetch();
    const onNavigate = vi.fn();
    render(<IntegrationsView initialPart="connectors" onNavigate={onNavigate} />);
    fireEvent.click(await screen.findByRole("button", { name: "Review app setup" }));
    expect(screen.getByRole("searchbox", { name: "Search integrations" })).toBeTruthy();
    expect(onNavigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Hide setup details" }));
    expect(await screen.findByRole("heading", { name: "Configured connections" })).toBeTruthy();
  });

  it("shows Slack and email as local setup state rather than live delivery", async () => {
    stubIntegrationsFetch();
    render(<IntegrationsView initialPart="connectors" />);

    const slack = await screen.findByTestId("channel-matrix-row-slack");
    expect(await within(slack).findByText("Configured locally")).toBeTruthy();
    expect(within(slack).queryByText("Live")).toBeNull();
    expect(within(slack).getByText(/live delivery is not verified/i)).toBeTruthy();

    const email = screen.getByTestId("channel-matrix-row-email");
    expect(within(email).getByText("Partially configured")).toBeTruthy();
    expect(within(email).queryByText("Live")).toBeNull();
  });

  it.each([
    ["pending-review", "Check for a pending installation below", "pending"],
    ["cancelled", "Slack authorization was cancelled", "revoked"],
  ] as const)("shows the %s return hint without granting activation or reconnect", async (result, hint, status) => {
    const currentUrl = window.location.href;
    window.history.replaceState(null, "", `/integrations/?slackInstall=${result}#slack-installations`);
    const state = slackInstallationFixture(META_WORKSPACE, META_ACTOR);
    if (status === "revoked") {
      Object.assign(state.installations[0]!, { state: "revoked", canActivate: false, canRevoke: false, canRefresh: false });
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => String(input) === "/api/slack/installations"
      ? Response.json(state) : Response.json({}));
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<IntegrationsView actorId={META_ACTOR} workspaceId={META_WORKSPACE} workspaceRole="owner" />);
      expect(screen.getByText(new RegExp(hint))).toBeTruthy();
      expect(await screen.findByText(`T123 · ${status}`)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Prepare Slack authorization" }).hasAttribute("disabled")).toBe(true);
      expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/slack/installations")))
        .toEqual([["/api/slack/installations", expect.objectContaining({ method: "GET" })]]);
    } finally {
      window.history.replaceState(null, "", currentUrl);
    }
  });
  it("shows the setup card and the featured apps with Needs setup chips when unconfigured", async () => {
    stubIntegrationsFetch(defaultSetup(), true);
    render(<IntegrationsView initialPart="connectors" />);
    expect(await screen.findByRole("heading", { name: "Set up integrations" })).toBeTruthy();
    for (const id of ["stripe", "hubspot", "google-ads", "meta-ads", "notion", "gmail", "google-calendar"]) {
      expect(screen.getByTestId(`featured-app-${id}`).textContent).toMatch(/Needs setup/);
    }
    // Nothing here can start a sign-in, so nothing offers one.
    expect(screen.queryByRole("button", { name: "Connect Stripe" })).toBeNull();
  });
  it("shows workspace setup using the selected workspace catalog", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => String(input) === "/api/workspace-integrations/catalog"
      ? Response.json(setupRequiredCatalog()) : Response.json({}));
    vi.stubGlobal("fetch", fetchMock);
    render(<IntegrationsView initialPart="connectors" actorId={META_ACTOR} workspaceId={META_WORKSPACE} workspaceRole="owner" />);
    expect(await screen.findByRole("heading", { name: "Set up integrations" })).toBeTruthy();
    for (const id of ["stripe", "hubspot", "google-ads", "meta-ads", "notion", "gmail", "google-calendar"]) {
      expect(screen.getByTestId(`featured-app-${id}`).textContent).toMatch(/Needs setup/);
    }
    const catalogCall = fetchMock.mock.calls.find(([url]) => String(url) === "/api/workspace-integrations/catalog");
    expect(catalogCall).toBeTruthy();
    expect(new Headers(catalogCall?.[1]?.headers).get("X-Shiba-Workspace")).toBe(META_WORKSPACE);
    expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/integrations/provider/catalog")).toBe(false);
  });
  it("shows the workspace capability marketplace and routes its entry points", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input) => String(input) === "/api/skills/library" ? Response.json({ ok: true, skills: [{ slug: "review", name: "Review evidence", summary: "Check evidence carefully", installed: false }] }) : Response.json({})));
    const onNavigate = vi.fn();
    render(<IntegrationsView initialPart="marketplace" actorId={META_ACTOR} workspaceId={META_WORKSPACE} workspaceRole="owner" onNavigate={onNavigate} />);
    expect((await screen.findAllByRole("heading", { name: "Full catalog" })).length).toBeGreaterThan(0);
    expect(screen.getByText(/Workspace discovery for employees, skills, MCP servers, apps and memory/)).toBeTruthy();
    fireEvent.click((await screen.findAllByText("Employees directory"))[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Open capability" }));
    expect(onNavigate).toHaveBeenCalledWith("custom-agents");
    fireEvent.click(screen.getAllByText("Banked facts")[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Open capability" }));
    expect(onNavigate).toHaveBeenCalledWith("memory");
    fireEvent.click(screen.getAllByText("Hermes-style package")[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Open package import" }));
    expect(screen.getByText(/Paste a static OpenClaw, Hermes, Grok, or ChatGPT-style/)).toBeTruthy();
  }, 15000);

  it("clears the catalog update state after saving the pending update draft", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input) => {
      const url = String(input);
      if (url === "/api/skills/library") return Response.json({ ok: true, skills: [{ slug: "review", name: "Review evidence", summary: "Check evidence carefully", installed: true, installedStatus: "active", updateAvailable: true }] });
      if (url === "/api/skills/library/review/install") return Response.json({ ok: true, status: "active", updated: true, skill: { status: "active", version: 2, activeVersion: 1 } });
      return Response.json({});
    }));
    render(<IntegrationsView initialPart="marketplace" actorId={META_ACTOR} workspaceId={META_WORKSPACE} workspaceRole="owner" />);
    const row = await screen.findByTestId("marketplace-row-skill-review");
    expect(within(row).getByText("Update")).toBeTruthy();
    expect(within(row).getByRole("button", { name: "Save update draft for Review evidence" })).toBeTruthy();
    fireEvent.click(within(row).getByText("Review evidence"));
    expect(screen.getByText("Save the skill update draft")).toBeTruthy();
    expect(screen.getByText("Save the newer version as a pending draft.")).toBeTruthy();
    expect(screen.getByText("Keep the current active version pinned and executable.")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Save update draft" }));
    await screen.findByText(/Skill update saved as a pending draft/);
    await waitFor(() => expect(within(row).queryByText("Update")).toBeNull());
    expect(within(row).getByText("Review update")).toBeTruthy();
  });

  it("hides the setup card when the provider is configured", async () => {
    stubIntegrationsFetch();
    render(<IntegrationsView initialPart="connectors" />);
    await screen.findByRole("heading", { name: "Configured connections" });
    expect(screen.queryByRole("heading", { name: "Set up integrations" })).toBeNull();
  });

  it("presents connection management separately from app status and links employee permissions", async () => {
    stubIntegrationsFetch();
    const onNavigate = vi.fn();
    render(<IntegrationsView initialPart="connectors" onNavigate={onNavigate} />);
    expect(await screen.findByRole("heading", { name: "Connection management" })).toBeTruthy();
    expect(screen.getByText(/Connecting an app does not grant any employee access/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Review employee permissions" })[0]!);
    expect(onNavigate).toHaveBeenCalledWith("employee-tools");
    expect(screen.getByRole("heading", { name: "Configured connections" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Discover and set up" })).toBeTruthy();
  });

  it("focuses discovery rather than account filtering from Search apps", async () => {
    stubIntegrationsFetch();
    render(<IntegrationsView initialPart="connectors" />);
    await screen.findByLabelText("Search integrations");
    fireEvent.click(screen.getByRole("button", { name: "Search apps" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Search integrations"));
  });
  it("opens private Meta reads only on request and clears setup on workspace change", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input) === "/api/founder-meta-reads"
      ? Response.json({ ...metaScope, available: false, grants: [] }) : Response.json({}));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<IntegrationsView initialPart="reads" actorId={META_ACTOR} workspaceId={META_WORKSPACE} workspaceRole="owner" />);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("founder-meta"))).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Review private Meta Ads reads" }));
    expect(await screen.findByText(/Meta reads are disabled or unavailable/)).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/founder-meta-reads")).toBe(true);
    view.rerender(<IntegrationsView initialPart="reads" actorId={META_ACTOR} workspaceId={`ws_${"b".repeat(24)}`} workspaceRole="owner" />);
    expect(screen.queryByText(/Meta reads are disabled or unavailable/)).toBeNull();
    expect(screen.getByRole("button", { name: "Review private Meta Ads reads" }).getAttribute("aria-expanded")).toBe("false");
  });
  it("renders Connected and Available sections with search and domain filter", async () => {
    stubIntegrationsFetch();
    render(<IntegrationsView initialPart="connectors" />);
    expect(await screen.findByRole("heading", { name: "Configured connections" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Discover and set up" })).toBeTruthy();
    expect(screen.getByText(new RegExp(`${INTEGRATION_CATALOG.length} reference catalog entries`))).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "hubspot" } });
    expect(await screen.findByTestId("integration-catalog-row-hubspot")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "stripe" } });
    expect(screen.getByTestId("integration-catalog-row-stripe")).toBeTruthy();
    expect(screen.queryByTestId("integration-catalog-row-slack")).toBeNull();

    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "" } });
    fireEvent.click(within(screen.getByRole("group", { name: "Filter by domain" })).getByRole("button", { name: /^Operations \d+$/ }));
    expect(screen.getByTestId("integration-catalog-row-slack")).toBeTruthy();
    expect(screen.queryByTestId("integration-catalog-row-stripe")).toBeNull();
  });

  it("shows live GitHub under Connected and HubSpot under Available", async () => {
    stubIntegrationsFetch();
    render(<IntegrationsView initialPart="connectors" />);
    await screen.findByTestId("integration-catalog-row-github");
    const githubRow = screen.getByTestId("integration-catalog-row-github");
    expect(githubRow.textContent).toMatch(/Configured/);
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "microsoft teams" } });
    const teamsRow = await screen.findByTestId("integration-catalog-row-microsoft-teams");
    expect(teamsRow.textContent).toContain("Implemented product path");
    expect(teamsRow.textContent).not.toContain("Reference integration");
    fireEvent.change(screen.getByLabelText("Search integrations"), { target: { value: "hubspot" } });
    const hubspotRow = await screen.findByTestId("integration-catalog-row-hubspot");
    expect(hubspotRow.textContent).toMatch(/Available|Catalog/i);
    expect(screen.getByText(/OPEN_CONNECTOR_ADMIN_TOKEN/i)).toBeTruthy();
  });

  it("shows Microsoft Teams in setup details with live deployment presence signals", async () => {
    stubIntegrationsFetch();
    render(<IntegrationsView initialPart="connectors" />);
    await screen.findByRole("heading", { name: "Configured connections" });
    fireEvent.click(screen.getByRole("button", { name: "Show setup details" }));
    const row = await screen.findByTestId("integration-teams");
    expect(row.textContent).toContain("Microsoft Teams");
    expect(row.textContent).toContain("Configured");
    expect(row.textContent).toContain("Adaptive Cards");
    expect(row.textContent).not.toContain("private-client-secret");
  });

  it("preserves setup detail panels behind Show setup details", async () => {
    stubIntegrationsFetch();
    const onNavigate = vi.fn();
    const onOpenSettings = vi.fn();
    render(<IntegrationsView initialPart="connectors" onNavigate={onNavigate} onOpenSettings={onOpenSettings} />);
    await screen.findByRole("heading", { name: "Configured connections" });
    fireEvent.click(screen.getByRole("button", { name: "Show setup details" }));
    expect(await screen.findByTestId("integration-linear")).toBeTruthy();
    expect(screen.getAllByText("GitHub").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "Connection management" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review app setup" }));
    expect(onOpenSettings).toHaveBeenCalledWith("connected-apps");
    fireEvent.click(screen.getByRole("button", { name: "Review employee permissions" }));
    expect(onNavigate).toHaveBeenCalledWith("employee-tools");
  });
});

describe("IntegrationsView capability catalog", () => {
  it("uses API-backed connection facts and saved skills without running provider actions", async () => {
    const setup = defaultSetup();
    const provider = {
      id: "codex", label: "Codex", blurb: "Codex provider", adapter: "codex-acp", packageName: "codex-acp",
      license: "Apache-2.0", harness: "codex-acp", protocol: "acp", spawn: ["codex"], defaultModel: "model",
      docsUrl: "https://example.invalid", capabilities: { streamsText: true, toolCalls: true, permissions: true, setModel: true, oauth: true, apiKey: true, acp: true },
      credentialEnv: [], isDefault: false, connection: { phase: "connected", authMode: "oauth", message: "connected", userCode: null, verificationUri: null, expiresAt: null, testedAt: Date.now(), testOk: true },
    };
    const calls: { url: string; method: string }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      if (url === "/api/setup/status") return Response.json(setup);
      if (url === "/api/mailboxes") return Response.json({ mailboxes: [{ address: "ops@example.test" }] });
      if (url === "/api/connections/gmail") return Response.json({ configured: false, connection: null, grants: [] });
      if (url === "/api/v1/mcp/servers") return Response.json({ servers: [] });
      if (url.endsWith("/api/reason-network/status")) {
        return Response.json({
          state: "setup_required",
          enabled: false,
          dispatchConfigured: false,
          networkMembership: "not_checked",
          activeGrants: 0,
          pendingApprovals: 0,
        });
      }
      if (url.endsWith("/api/reason-network/grants")) return Response.json({ grants: [] });
      if (url.includes("/api/reason-network/approvals")) return Response.json({ approvals: [] });
      if (url.endsWith("/api/reason-network/v1/operations")) return Response.json({ operations: [] });
      if (url === "/api/providers") return Response.json({ org: "local", defaultProviderId: "codex", providers: [provider] });
      if (url === "/api/capabilities?limit=50") return Response.json({ entries: [{
        id: "mcp:shiba:gmail_search", name: "gmail_search", source: "mcp:shiba", version: "1",
        requiredScope: "gmail:read", allowed: false, status: "available", verification: "not_checked",
        writeEffect: "read_only", approval: "not_inferred_from_mcp_metadata",
        description: "Search explicitly granted Gmail read-only connection.", annotations: { readOnlyHint: true },
      }], totalRegistered: 1, returned: 1, truncated: false, liveChecksPerformed: false });
      if (url === "/api/capabilities/invocations?limit=25") return Response.json({ entries: [{
        invocationId: "inv-1", createdAt: 10, updatedAt: 20, principal: "local-agent",
        tool: "gmail_search", argsHash: "a".repeat(64), status: "unknown_outcome", errorCode: "handler_threw",
      }] });
      return Response.json({ connections: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => key === "shiba-skills-v1" ? JSON.stringify([{ id: "brief", name: "Brief writing", notes: "Keep it concise." }]) : null,
      setItem: vi.fn(),
    });

    const onNavigate = vi.fn();
    render(<IntegrationsView initialPart="connectors" onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse capability catalog" }));
    expect(await screen.findByText("Test passed")).toBeTruthy();
    expect(screen.getByText("ops@example.test")).toBeTruthy();
    expect(screen.getByText("Brief writing")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Codex/ }));
    expect(screen.getByText(/stored sign-in was checked by Shiba/)).toBeTruthy();
    const toolRow = await screen.findByRole("button", { name: /gmail_search/ });
    fireEvent.click(toolRow);
    expect(screen.getAllByText("gmail:read").length).toBeGreaterThan(0);
    expect(screen.getByText(/This is a catalog entry, not an assigned permission/)).toBeTruthy();
    expect(screen.getByText("unknown outcome")).toBeTruthy();
    expect(screen.getByText("inv-1")).toBeTruthy();
    expect(screen.queryByText(/private email body/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Configure" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Agents & MCP" }));
    expect(onNavigate).toHaveBeenCalledWith("agents");
    fireEvent.click(screen.getByRole("button", { name: "Approvals & call history" }));
    expect(onNavigate).toHaveBeenCalledWith("approvals");
    await waitFor(() => expect(calls.some((call) => call.url === "/api/providers")).toBe(true));
    expect(calls.every((call) => call.method === "GET")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Codex/ }));
    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    expect(onNavigate).toHaveBeenCalledWith("providers");
  });

  it("uses no-store refreshes and marks retained provider data as stale after a refresh failure", async () => {
    const provider = {
      id: "codex", label: "Codex", blurb: "Provider", adapter: "codex-acp", packageName: "codex-acp",
      license: "Apache-2.0", harness: "codex-acp", protocol: "acp", spawn: ["codex"], defaultModel: "model",
      docsUrl: "https://example.invalid", capabilities: { streamsText: true, toolCalls: true, permissions: true, setModel: true, oauth: true, apiKey: true, acp: true },
      credentialEnv: [], isDefault: false, connection: { phase: "connected", authMode: "oauth", message: "connected", userCode: null, verificationUri: null, expiresAt: null, testedAt: 1, testOk: true },
    };
    let providerReads = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/providers")) {
        providerReads += 1;
        return providerReads === 1
          ? Response.json({ org: "local", defaultProviderId: "codex", providers: [provider] })
          : Response.json({ error: "temporarily unavailable" }, { status: 503 });
      }
      if (url === "/api/setup/status") return Response.json({
        slack: { signingSecret: false, botToken: false, approvers: 0, channelRepos: false },
        github: { token: false, app: false, publish: false, webhookSecret: false },
        linear: { webhookSecret: false, apiToken: false, defaultRepo: false },
      });
      if (url === "/api/mailboxes") return Response.json({ mailboxes: [] });
      if (url === "/api/connections/gmail") return Response.json({ configured: false, connection: null, grants: [] });
      if (url === "/api/v1/mcp/servers") return Response.json({ servers: [] });
      if (url.endsWith("/api/reason-network/status")) {
        return Response.json({
          state: "setup_required",
          enabled: false,
          dispatchConfigured: false,
          networkMembership: "not_checked",
          activeGrants: 0,
          pendingApprovals: 0,
        });
      }
      if (url.endsWith("/api/reason-network/grants")) return Response.json({ grants: [] });
      if (url.includes("/api/reason-network/approvals")) return Response.json({ approvals: [] });
      if (url.endsWith("/api/reason-network/v1/operations")) return Response.json({ operations: [] });
      if (url === "/api/capabilities?limit=50") return Response.json({ entries: [] });
      if (url === "/api/capabilities/invocations?limit=25") return Response.json({ entries: [] });
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });

    render(<IntegrationsView initialPart="connectors" />);
    fireEvent.click(screen.getByRole("button", { name: "Browse capability catalog" }));
    expect(await screen.findByText("Test stale")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh integration status" }));
    expect(await screen.findByText(/Provider state may be stale/)).toBeTruthy();
    expect(screen.getAllByText("Test stale").length).toBeGreaterThan(0);
    expect(fetchMock.mock.calls.filter(([input]) => String(input).startsWith("/api/providers")).every(([, init]) => init?.cache === "no-store")).toBe(true);
  });

  it("switches between Skills, MCP servers, and Connectors tabs", async () => {
    stubIntegrationsFetch();
    render(<IntegrationsView initialPart="connectors" />);
    expect(await screen.findByRole("tab", { name: "Accounts and access" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Skills" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "MCP servers" })).toBeTruthy();

    // Switch to Skills tab
    fireEvent.click(screen.getByRole("tab", { name: "Skills" }));
    expect(await screen.findByRole("radiogroup", { name: "Skill scope" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "For one task" }));
    expect(await screen.findByRole("heading", { name: "Skill library" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "For all work" }));
    expect(await screen.findByRole("radiogroup", { name: "Skill scope" })).toBeTruthy();

    // Switch to MCP servers tab
    fireEvent.click(screen.getByRole("tab", { name: "MCP servers" }));
    expect(await screen.findByRole("heading", { name: "Custom MCP servers" })).toBeTruthy();

    // Switch back to Connectors tab
    fireEvent.click(screen.getByRole("tab", { name: "Accounts and access" }));
    expect(await screen.findByRole("heading", { name: "Configured connections" })).toBeTruthy();
  });

  it("renders breadcrumbs and Search apps header action", async () => {
    stubIntegrationsFetch();
    render(<IntegrationsView initialPart="connectors" scope="workspace" />);
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(nav.textContent).toContain("Workspace");
    expect(nav.textContent).toContain("Apps");
    expect(nav.textContent).toContain("Accounts and access");
    expect(screen.getByRole("button", { name: /Search apps/i })).toBeTruthy();
  });

  it("links template marketplace cards into the working Agents catalog", async () => {
    stubIntegrationsFetch();
    const onNavigate = vi.fn();
    render(<IntegrationsView onNavigate={onNavigate} initialPart="templates" />);
    expect(await screen.findByRole("heading", { name: "Hire from reviewed role briefs" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Open in Agents" }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Open in Agents" })[0]!);
    expect(onNavigate).toHaveBeenCalledWith("custom-agents");
  });

  it("translates plugin package manifests through the same reviewed bundle API used locally and in cloud", async () => {
    const base = stubIntegrationsFetch();
    const recipe = {
      format: "shiba.employee-bundle.v2", audience: "personal",
      profile: { name: "Research assistant", instructions: "Research carefully.", expectedDeliverables: [], provenance: { kind: "catalog", id: "plugin.json", revision: "1" } },
      skills: [], requirements: [], routines: [],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/employee-bundles/")) return Response.json({
        recipe, previewId: "ebp-preview", digest: "d".repeat(64), expiresAt: Date.now() + 60_000,
        translation: { sourceFormat: "hermes", remoteMcp: [], warnings: ["Import is static and declarative."], unsupported: [] },
      });
      return base(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<IntegrationsView initialPart="plugins" />);
    expect(await screen.findByText(/local self-hosted Worker and a cloud deployment/)).toBeTruthy();
    fireEvent.click(screen.getByText("Import agent package manifest"));
    fireEvent.change(screen.getByLabelText("Agent package manifest JSON"), { target: { value: JSON.stringify({ name: "Research assistant", instructions: "Research carefully." }) } });
    fireEvent.click(screen.getByRole("button", { name: "Review translated bundle" }));
    expect(await screen.findByText(/Review digest:/)).toBeTruthy();
    expect(screen.getByText(/Nothing has been created, connected, or executed yet/)).toBeTruthy();
    const manifestCall = fetchMock.mock.calls.find(([url]) => String(url) === "/api/employee-bundles/manifest-preview");
    expect(manifestCall).toBeTruthy();
    expect(JSON.parse(String(manifestCall?.[1]?.body))).toMatchObject({ manifestPath: "plugin.json", manifest: { name: "Research assistant" } });
  });

  it("explains built-in memory and routes to the working Memory surface", async () => {
    stubIntegrationsFetch();
    const onNavigate = vi.fn();
    render(<IntegrationsView onNavigate={onNavigate} initialPart="memory" />);
    expect(await screen.findByRole("heading", { name: "Banked facts" })).toBeTruthy();
    expect(screen.getByText(/no third-party memory plugin runtime yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Memory" }));
    expect(onNavigate).toHaveBeenCalledWith("memory");
  });
});

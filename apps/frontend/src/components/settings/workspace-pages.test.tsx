// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isTeamScopeSection } from "../settings-section-labels";
import { SettingsPage } from "../SettingsPage";
import { BillingSettings } from "./BillingSettings";
import { ConnectionsSettings } from "./ConnectionsSettings";
import { IntegrationsSettings } from "./IntegrationsSettings";
import { MembersSettings } from "./MembersSettings";
import { UsageSettings } from "./UsageSettings";
import { WorkspaceSettings } from "./WorkspaceSettings";

const WS = `ws_${"a".repeat(24)}`;
const OTHER = `ws_${"b".repeat(24)}`;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubFetch(routes: Record<string, () => Response>) {
  const calls: { path: string; headers: Record<string, string> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      calls.push({ path, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([key, value]) => [key.toLowerCase(), value])) });
      const route = Object.entries(routes).find(([prefix]) => path.startsWith(prefix));
      return route ? route[1]() : Response.json({ error: "missing" }, { status: 404 });
    }),
  );
  return calls;
}

const workspace = (overrides: Record<string, unknown> = {}) => ({
  workspaceId: WS,
  name: "Acme",
  version: 3,
  createdAt: Date.UTC(2026, 10, 1),
  membership: { workspaceId: WS, userId: "owner@example.test", role: "owner", version: 1, joinedAt: 1 },
  members: [
    { workspaceId: WS, userId: "owner@example.test", role: "owner", version: 1, joinedAt: Date.UTC(2026, 10, 1), displayName: "Olive Owner" },
    { workspaceId: WS, userId: "dev@example.test", role: "member", version: 2, joinedAt: Date.UTC(2026, 10, 2) },
  ],
  ...overrides,
});

describe("MembersSettings", () => {
  it("reads the workspace record with the workspace selector and lists roles without management controls", async () => {
    const calls = stubFetch({ [`/api/workspaces/${WS}`]: () => Response.json({ workspace: workspace() }) });
    render(<MembersSettings workspaceId={WS} actorId="Owner@example.test" onOpenTeam={vi.fn()} />);
    await screen.findByText("Olive Owner");
    expect(calls[0]?.path).toBe(`/api/workspaces/${WS}`);
    expect(calls[0]?.headers["x-shiba-workspace"]).toBe(WS);
    expect(screen.getByText("dev@example.test")).toBeTruthy();
    expect(screen.getByText("You")).toBeTruthy();
    expect(screen.getByText("Pending invitations are visible to workspace owners and admins.")).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button", { name: /remove|invite|revoke/i })).toBeNull();
  });

  it("shows pending invitations only when the server returns them", async () => {
    stubFetch({
      [`/api/workspaces/${WS}`]: () =>
        Response.json({
          workspace: workspace({
            invitations: [
              { invitationId: "i1", workspaceId: WS, email: "new@example.test", role: "member", issuerUserId: "owner@example.test", createdAt: 1, expiresAt: Date.UTC(2026, 11, 20), status: "pending" },
              { invitationId: "i2", workspaceId: WS, email: "old@example.test", role: "member", issuerUserId: "owner@example.test", createdAt: 1, expiresAt: 2, status: "revoked" },
            ],
          }),
        }),
    });
    render(<MembersSettings workspaceId={WS} actorId={null} onOpenTeam={vi.fn()} />);
    await screen.findByText("new@example.test");
    expect(screen.queryByText("old@example.test")).toBeNull();
  });

  it("refuses a record that belongs to another workspace", async () => {
    stubFetch({ [`/api/workspaces/${WS}`]: () => Response.json({ workspace: workspace({ workspaceId: OTHER }) }) });
    render(<MembersSettings workspaceId={WS} actorId={null} onOpenTeam={vi.fn()} />);
    await screen.findByText("Members not available to you");
    expect(screen.queryByText("Olive Owner")).toBeNull();
  });

  it("refuses a member list that contains another workspace's member", async () => {
    const leaked = workspace();
    (leaked.members[1] as { workspaceId: string }).workspaceId = OTHER;
    stubFetch({ [`/api/workspaces/${WS}`]: () => Response.json({ workspace: leaked }) });
    render(<MembersSettings workspaceId={WS} actorId={null} onOpenTeam={vi.fn()} />);
    await screen.findByText("Members not available to you");
    expect(screen.queryByText("dev@example.test")).toBeNull();
  });

  it("shows a denied read as unavailable, not as an empty list", async () => {
    stubFetch({ [`/api/workspaces/${WS}`]: () => Response.json({ error: "Workspace not found." }, { status: 404 }) });
    render(<MembersSettings workspaceId={WS} actorId={null} onOpenTeam={vi.fn()} />);
    await screen.findByText("Members not available to you");
  });

  it("makes no request in the personal workspace", () => {
    const calls = stubFetch({});
    render(<MembersSettings onOpenTeam={vi.fn()} />);
    expect(screen.getByText("No team workspace selected")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });
});

describe("WorkspaceSettings", () => {
  it("shows the selected workspace's record", async () => {
    stubFetch({ [`/api/workspaces/${WS}`]: () => Response.json({ workspace: workspace() }) });
    const onOpenTeam = vi.fn();
    render(<WorkspaceSettings workspaceId={WS} onOpenTeam={onOpenTeam} />);
    await screen.findByText("Acme");
    expect(screen.getByText(WS)).toBeTruthy();
    expect(screen.getByText("Visible to owners and admins")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Open Members/ }));
    expect(onOpenTeam).toHaveBeenCalledOnce();
  });

  it("saves a new workspace name against the version it read", async () => {
    let name = "Acme", version = 3;
    const saved = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) !== `/api/workspaces/${WS}`) return Response.json({ error: "missing" }, { status: 404 });
      if (init?.method === "PATCH") {
        saved(JSON.parse(String(init.body)));
        name = "Acme Ltd"; version = 4;
        return Response.json({ ok: true });
      }
      return Response.json({ workspace: workspace({ name, version }) });
    }));
    const onChanged = vi.fn();
    render(<WorkspaceSettings workspaceId={WS} onOpenTeam={vi.fn()} onChanged={onChanged} />);
    fireEvent.change(await screen.findByLabelText("Workspace name"), { target: { value: " Acme Ltd " } });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    expect(await screen.findByText("Name saved.")).toBeTruthy();
    expect(saved).toHaveBeenCalledExactlyOnceWith({ name: "Acme Ltd", expectedVersion: 3 });
    expect(onChanged).toHaveBeenCalledOnce();
    expect(await screen.findByRole("heading", { name: "Acme Ltd" })).toBeTruthy();
  });

  it("lists the caller's team workspaces from the personal scope", async () => {
    stubFetch({
      "/api/workspaces": () => Response.json({ workspaces: [{ workspaceId: WS, name: "Acme", version: 1, createdAt: 1, membership: { workspaceId: WS, userId: "u", role: "admin", version: 1, joinedAt: 1 } }] }),
    });
    const onSelect = vi.fn();
    render(<WorkspaceSettings onOpenTeam={vi.fn()} onSelectWorkspace={onSelect} />);
    fireEvent.click(await screen.findByRole("button", { name: "Open Acme" }));
    expect(onSelect).toHaveBeenCalledWith(WS);
  });
});

const connection = (overrides: Record<string, unknown> = {}) => ({
  id: `wci_${"1".repeat(32)}`,
  scope: "workspace",
  workspaceId: WS,
  providerKey: "github",
  version: 1,
  generation: 1,
  state: "active",
  identityLabel: "acme-bot",
  authorizationFingerprint: "f".repeat(64),
  upstreamReady: true,
  health: "unknown",
  grantCount: 2,
  ...overrides,
});

describe("ConnectionsSettings", () => {
  it("reports connection state and grant counts without implying permission", async () => {
    const calls = stubFetch({
      "/api/workspace-integrations/connections": () => Response.json({ ok: true, workspaceId: WS, canManage: false, connections: [connection()], configured: true }),
    });
    const { container } = render(<ConnectionsSettings workspaceId={WS} />);
    await screen.findByText("Active");
    expect(calls[0]?.headers["x-shiba-workspace"]).toBe(WS);
    expect(screen.getByText(/2 current employee grants/)).toBeTruthy();
    expect(screen.getByText(/A connection is a resource, not a permission/)).toBeTruthy();
    expect(screen.getByText("Managed by owners and admins")).toBeTruthy();
    expect(container.textContent).not.toMatch(/\b(permitted|allowed|authorized to|has access|can act)\b/i);
    expect(screen.queryByText(/f{64}/)).toBeNull();
  });

  it("shows a connection that has no grants as ungranted, not as available", async () => {
    stubFetch({
      "/api/workspace-integrations/connections": () => Response.json({ ok: true, workspaceId: WS, canManage: true, connections: [connection({ grantCount: 0, providerKey: "slack" })] }),
    });
    render(<ConnectionsSettings workspaceId={WS} />);
    await screen.findByText(/0 current employee grants/);
  });

  it("rejects a connection list that names another workspace", async () => {
    stubFetch({
      "/api/workspace-integrations/connections": () => Response.json({ ok: true, workspaceId: OTHER, canManage: true, connections: [connection({ workspaceId: OTHER })] }),
    });
    render(<ConnectionsSettings workspaceId={WS} />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.queryByText("acme-bot")).toBeNull();
  });

  it("is honest when the connector service is not configured", async () => {
    stubFetch({ "/api/workspace-integrations/connections": () => Response.json({ ok: true, workspaceId: WS, canManage: true, connections: [], configured: false }) });
    render(<ConnectionsSettings workspaceId={WS} />);
    await screen.findByText("App connections are not set up");
  });

  it("reads the caller's own connections in the personal scope", async () => {
    const calls = stubFetch({
      "/api/integrations/provider/connections": () =>
        Response.json({ ok: true, provider: "composio", configured: true, connections: [{ id: "c1", providerKey: "gmail", provider: "composio", identityLabel: "me@example.test", connectionState: "reauth_required", executionReady: false }] }),
    });
    render(<ConnectionsSettings />);
    await screen.findByText("Sign-in needed again");
    expect(calls[0]?.headers["x-shiba-workspace"]).toBeUndefined();
    expect(screen.getByText(/me@example.test/)).toBeTruthy();
  });
});

const billing = (overrides: Record<string, unknown> = {}) => ({
  enabled: true,
  missing: [],
  mode: "test",
  creditedUsd: 50,
  spentUsd: 12.5,
  pendingUsd: 0.25,
  balanceUsd: 37.5,
  exhausted: false,
  hasCustomer: true,
  since: Date.UTC(2026, 10, 3),
  topUps: [{ id: "top_1", amountUsd: 50, status: "succeeded", createdAt: Date.UTC(2026, 10, 3), settledAt: Date.UTC(2026, 10, 3) }],
  limits: { minUsd: 5, maxUsd: 500 },
  ...overrides,
});

describe("BillingSettings", () => {
  it("shows the ledger for the selected workspace and offers no purchase flow", async () => {
    const calls = stubFetch({ "/api/billing": () => Response.json({ billing: billing() }) });
    render(<BillingSettings workspaceId={WS} />);
    await screen.findByText("$37.50");
    expect(calls[0]?.path).toBe(`/api/billing?workspace=${WS}`);
    expect(screen.getByText("$12.50")).toBeTruthy();
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });

  it("uses the personal ledger without a workspace selector", async () => {
    const calls = stubFetch({ "/api/billing": () => Response.json({ billing: billing() }) });
    render(<BillingSettings />);
    await screen.findByText("$37.50");
    expect(calls[0]?.path).toBe("/api/billing");
  });

  it("does not invent numbers when billing is off", async () => {
    stubFetch({ "/api/billing": () => Response.json({ billing: billing({ enabled: false, mode: null, creditedUsd: 0, spentUsd: 0, pendingUsd: 0, balanceUsd: 0, topUps: [], since: null, missing: ["STRIPE_SECRET_KEY"] }) }) });
    render(<BillingSettings workspaceId={WS} />);
    await screen.findByText("Billing is off on this deployment");
    expect(screen.queryByText("$0.00")).toBeNull();
    expect(screen.queryByText(/STRIPE_SECRET_KEY/)).toBeNull();
  });

  it("shows a non-member's denied read as unavailable", async () => {
    stubFetch({ "/api/billing": () => Response.json({ error: "You are not a member of this workspace." }, { status: 403 }) });
    render(<BillingSettings workspaceId={WS} />);
    await screen.findByText("Billing not available to you");
  });
});

describe("UsageSettings", () => {
  it("breaks down a team workspace's credit spend instead of a daily report", async () => {
    const row = { key: "m1", label: "m1", costUsd: 2, runs: 1 };
    const calls = stubFetch({
      "/api/usage/breakdown": () => Response.json({ breakdown: {
        periodDays: 30, since: 0, generatedAt: 1, scope: "team", visibility: "everyone", source: "ledger", totalUsd: 2, runs: 1,
        byPerson: [{ ...row, key: "dev@example.test", label: "dev@example.test" }], byEmployee: [], byThread: [], byAutomation: [], byModel: [row],
      } }),
    });
    render(<UsageSettings workspaceId={WS} />);
    await screen.findByText("dev@example.test");
    expect(calls.map((call) => call.path)).toEqual([`/api/usage/breakdown?workspace=${WS}&days=30`]);
  });

  it("shows unreported figures as not reported, never zero", async () => {
    stubFetch({
      "/api/usage": () =>
        Response.json({
          generatedAt: 1,
          timezone: "UTC",
          budgetUsd: null,
          days: [
            { date: "2026-12-09", runs: 2, inputTokens: 1000, outputTokens: 200, costUsd: 0.5, groups: [] },
            { date: "2026-12-08", runs: 1, groups: [] },
          ],
        }),
    });
    render(<UsageSettings />);
    await screen.findByText("2026-12-09");
    expect(screen.getAllByText(/Not reported/).length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText("1,000")).toBeTruthy();
    expect(screen.getAllByText("$0.50").length).toBeGreaterThan(0);
  });

  it("reports an empty store without totals", async () => {
    stubFetch({ "/api/usage": () => Response.json({ generatedAt: 1, timezone: "UTC", budgetUsd: null, days: [] }) });
    render(<UsageSettings />);
    await screen.findByText("No runs have been recorded.");
  });
});

describe("IntegrationsSettings", () => {
  it("reads connector readiness for the workspace through the workspace route", async () => {
    const calls = stubFetch({ "/api/workspace-integrations/catalog": () => Response.json({ ok: true, workspaceId: WS, provider: "composio", configured: false, items: [] }) });
    render(<IntegrationsSettings workspaceId={WS} />);
    await screen.findByText("Not configured");
    expect(calls[0]?.headers["x-shiba-workspace"]).toBe(WS);
    expect(screen.queryByText("GitHub publishing")).toBeNull();
  });

  it("reports deployment health in the personal scope", async () => {
    stubFetch({
      "/api/integrations/provider/meta": () => Response.json({ ok: true, provider: "composio", health: { provider: "composio", status: "healthy", checkedAt: Date.UTC(2026, 11, 1) } }),
      "/api/integrations/github/status": () => Response.json({ ok: true, publishConfigured: false }),
    });
    render(<IntegrationsSettings />);
    await screen.findByText("Healthy");
    expect(screen.getByText("GitHub publishing")).toBeTruthy();
  });
});

describe("SettingsPage workspace pages", () => {
  it("renders a workspace page inside a team scope instead of the personal-workspace notice", async () => {
    stubFetch({ "/api/billing": () => Response.json({ billing: billing() }) });
    render(<SettingsPage section="billing" workspaceId={WS} actorId="owner@example.test" onOpenPersonalWorkspace={vi.fn()} />);
    await screen.findByText("$37.50");
    expect(screen.queryByText("Open this setting in your personal workspace")).toBeNull();
  });

  it("still guards personal-only sections in a team scope", () => {
    stubFetch({});
    render(<SettingsPage section="api-keys" workspaceId={WS} actorId="owner@example.test" onOpenPersonalWorkspace={vi.fn()} />);
    expect(screen.getByText("Open this setting in your personal workspace")).toBeTruthy();
  });

  it("keeps workspace pages behind the personal guard when private data is blocked and no team is selected", () => {
    const calls = stubFetch({});
    render(<SettingsPage section="usage" personalDataBlocked />);
    expect(screen.getByText("Open this setting in your personal workspace")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });
});

describe("access-only identities", () => {
  it("explains that shared app accounts need a verified sign-in instead of calling it a missing role", async () => {
    stubFetch({ "/api/workspace-integrations/connections": () => Response.json({ error: "workspace_native_session_required" }, { status: 403 }) });
    render(<ConnectionsSettings workspaceId={WS} />);
    await screen.findByText("Connections not available to you");
    expect(screen.getByText(/requires a verified email sign-in/)).toBeTruthy();
  });
});

describe("team scope sections", () => {
  it("keeps the pages that work for a team and leaves the rest to the personal workspace", () => {
    for (const section of ["team", "workspace", "members", "ai", "connections", "billing", "usage", "integrations", "slack", "groups", "sharing", "archived", "account", "notifications", "appearance"]) expect(isTeamScopeSection(section)).toBe(true);
    for (const section of ["api-keys", "providers", "remote", "repositories", "deployment"]) expect(isTeamScopeSection(section)).toBe(false);
  });
});

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_CHECKIN_PREFERENCES, type TeamWorkspaceDetail } from "@shiba/shared";
import { readChecklist } from "../onboarding-checklist";
import { SettingsPage, SettingsPanel } from "./SettingsPage";
import { isTeamScopeSection, normalizeSettingsSection, settingsLinkFor, settingsLinksForScope, settingsSectionFromSearch } from "./settings-section-labels";
import { AppShell } from "../layouts/AppShell";

const linkSocial = vi.fn();
vi.mock("../auth-client", () => ({ authClient: { linkSocial: (...args: unknown[]) => linkSocial(...args), getSession: vi.fn(async () => ({ data: null })), signOut: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem("shiba.advanced");
});

beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => Response.json({}))));

const MAIN = ["General", "Members", "AI and spending", "Slack and Teams", "Account", "Notifications", "Appearance"];
/** The links on screen, without the headings that fold. */
const links = () => screen.getAllByRole("button").filter((button) => !button.hasAttribute("aria-expanded")).map((button) => button.textContent);
/** The levels of the headings on screen that are more than one below the heading before them. */
const skippedLevels = () => {
  const levels = screen.getAllByRole("heading").map((heading) => Number(heading.tagName[1]));
  return levels.filter((level, index) => level > (levels[index - 1] ?? 0) + 1);
};

describe("SettingsPanel", () => {
  it("shows seven links, and the rest only behind Advanced, which this browser remembers", () => {
    const onSelect = vi.fn();
    const onOpenView = vi.fn();
    const view = render(<SettingsPanel active="account" onSelect={onSelect} onOpenView={onOpenView} />);
    expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    expect(links()).toEqual(MAIN);
    expect(screen.getByRole("button", { name: "Account" }).getAttribute("aria-current")).toBe("page");

    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    for (const heading of ["Work", "Connections and access", "Records and deployment"]) expect(screen.getByRole("region", { name: heading })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Repositories" }));
    expect(onSelect).toHaveBeenLastCalledWith("repositories");
    fireEvent.click(screen.getByRole("button", { name: "Analytics" }));
    expect(onOpenView).toHaveBeenCalledExactlyOnceWith("analytics");
    expect(onSelect).toHaveBeenCalledOnce();

    view.unmount();
    render(<SettingsPanel active="account" />);
    expect(screen.getByRole("button", { name: "Repositories" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    expect(links()).toEqual(MAIN);
  });

  it("opens the advanced list for a direct link without turning the switch on", () => {
    const view = render(<SettingsPanel active="webhooks" />);
    expect(screen.getByRole("button", { name: "Webhooks" }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    expect(links()).toEqual(MAIN);
    view.unmount();
    render(<SettingsPanel active="workspace" />);
    expect(links()).toEqual(MAIN);
  });

  it.each([["providers", "AI and spending"], ["billing", "AI and spending"], ["usage", "AI and spending"], ["members", "Members"], ["slack-import", "Slack and Teams"], ["overview", "General"], ["experimental", "Deployment"]])("marks the link that holds %s", (section, label) => {
    render(<SettingsPanel active={section} />);
    expect(screen.getAllByRole("button").filter((button) => button.getAttribute("aria-current") === "page").map((button) => button.textContent)).toEqual([label]);
  });

  it("finds a setting by its name or an older name, also behind Advanced", () => {
    render(<SettingsPanel active="account" onSelect={vi.fn()} />);
    const searchInput = screen.getByRole("searchbox", { name: "Search settings" });
    fireEvent.change(searchInput, { target: { value: "providers" } });
    expect(links()).toEqual(["AI and spending"]);
    fireEvent.change(searchInput, { target: { value: "kill switch" } });
    expect(links()).toEqual(["Automations", "Deployment"]);
    fireEvent.change(searchInput, { target: { value: "no-such-setting" } });
    expect(screen.getByText(/No settings match/)).toBeTruthy();
  });

  it("lists for a team only what works for a team", () => {
    localStorage.setItem("shiba.advanced", "1");
    render(<SettingsPanel active="workspace" team />);
    expect(links()).toEqual([...MAIN, "Remote access", "Connections", "App service", "Groups", "Sharing", "Archived"]);
    for (const link of settingsLinksForScope(true)) if (!link.view) expect(isTeamScopeSection(link.id), link.id).toBe(true);
  });
});

describe("settings addresses", () => {
  it.each([
    ["", "workspace"],
    ["?section=overview", "workspace"],
    ["?section=webhooks", "webhooks"],
    ["?section=team&teamTab=invitations", "team"],
    // Stripe returns to this address after a payment.
    ["?section=team&teamTab=settings&billing=success", "ai"],
    ["?slackSyncMember=connected", "slack-import"],
    ["?section=not-a-section", "account"],
  ])("opens the right page for %s", (search, section) => {
    expect(settingsSectionFromSearch(search)).toBe(section);
  });

  it("keeps every older section id, each with a link to mark", () => {
    const ids = ["workspace", "members", "connections", "billing", "usage", "integrations", "providers", "account", "api-keys", "webhooks", "appearance", "connected-apps", "team", "remote", "groups", "sharing", "archived", "admin", "workspace-facts", "models", "sandbox", "repositories", "environments", "slack", "slack-import", "automations", "mailbox", "notifications", "deployment"];
    for (const id of ids) {
      expect(normalizeSettingsSection(id)).toBe(id);
      expect(settingsLinkFor(id), id).toBeDefined();
    }
  });
});

describe("SettingsPage", () => {
  it("offers Workspace facts in navigation and mounts the settings list", async () => {
    const onSelect = vi.fn();
    render(<SettingsPanel active="workspace-facts" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Workspace facts" }));
    expect(onSelect).toHaveBeenCalledWith("workspace-facts");
    cleanup();
    render(<SettingsPage section="workspace-facts" />);
    expect(await screen.findByText("No workspace facts saved yet.")).toBeTruthy();
  });
  it("offers Slack settings and setup steps when only one Slack secret is configured", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      slack: { botToken: true, signingSecret: false, approvers: 0, channelRepos: false },
      gateway: { id: "default", token: true, reachable: "unknown" },
      access: { required: false },
    })));
    const onSelect = vi.fn();
    render(<SettingsPanel active="slack" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Slack and Teams" }));
    expect(onSelect).toHaveBeenCalledWith("slack");
    cleanup();
    render(<SettingsPage section="slack" />);
    await screen.findByTestId("slack-setup-card");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("shows Slack readiness rows, the empty-approver warning and links to related areas", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      slack: { botToken: true, signingSecret: true, approvers: 0, channelRepos: false },
      gateway: { id: "default", token: true, reachable: "yes" },
      access: { required: true },
    })));
    const onNavigate = vi.fn();
    const onSectionChange = vi.fn();
    const onOpenApps = vi.fn();
    render(<SettingsPage section="slack" onNavigate={onNavigate} onSectionChange={onSectionChange} onOpenApps={onOpenApps} />);
    expect(await screen.findByText("Slack app credentials")).toBeTruthy();
    expect(screen.getByText("Approval access")).toBeTruthy();
    expect(screen.getByText("Repository routing")).toBeTruthy();
    expect(screen.getByText("Model gateway")).toBeTruthy();
    expect(screen.getAllByText("Sign-in protection").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^(Connected|Not connected|Needs attention|On|Off)$/).length).toBeGreaterThan(0);
    expect(screen.queryByText("Slack readiness")).toBeNull();
    expect(screen.getByText(/An empty approver list means nobody can approve from Slack/)).toBeTruthy();
    for (const secretName of ["SLACK_SIGNING_SECRET", "SLACK_BOT_TOKEN", "SLACK_APPROVERS", "SLACK_CHANNEL_REPOS", "REQUIRE_ACCESS", "ACCESS_AUD"]) {
      const match = screen.getByText(new RegExp(secretName));
      expect(match.closest("details"), `${secretName} must stay inside an operator disclosure`).not.toBeNull();
    }
    expect(screen.queryByRole("button", { name: /install slack/i })).toBeNull();
    for (const [name, view] of [["Manage employees →", "custom-agents"], ["Open rooms →", "collaboration"], ["Review approvals →", "approvals"], ["Open Mailbox →", "inbox"]] as const) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(onNavigate).toHaveBeenLastCalledWith(view);
    }
    fireEvent.click(screen.getByRole("button", { name: "Set up Teams, Discord and other channels →" }));
    expect(onOpenApps).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Import a Slack channel →" }));
    expect(onSectionChange).toHaveBeenCalledWith("slack-import");
  });

  it("renders breadcrumb Settings > <Section> and updates with the selected section", () => {
    const onBack = vi.fn();
    const { rerender } = render(
      <SettingsPage section="account" onBack={onBack} />,
    );

    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(breadcrumb).toBeTruthy();
    expect(breadcrumb.textContent).toContain("Settings");
    expect(breadcrumb.textContent).toContain("Account");

    // Switch section to Appearance
    rerender(<SettingsPage section="appearance" onBack={onBack} />);
    expect(breadcrumb.textContent).toContain("Appearance");

    // Click back button in header
    const backBtn = screen.getByRole("button", { name: "Back to app" });
    fireEvent.click(backBtn);
    expect(onBack).toHaveBeenCalled();
  });

  it("offers only configured social identity links for the signed-in Better Auth account", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      return url === "/api/whoami"
        ? Response.json({ agent: "owner@example.com", auth: "better-auth" })
        : Response.json({ providers: { google: true, slack: false } });
    });
    vi.stubGlobal("fetch", fetcher);
    render(<SettingsPage section="account" />);
    expect(await screen.findByRole("button", { name: "Link Google" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Link Slack" })).toBeNull();
    expect(screen.getByText(/does not install a Slack app/i)).toBeTruthy();
  });

  it("renders TeamWorkspaceView when section is team", async () => {
    const fetcher = vi.fn(async () => Response.json({ workspace: null }));
    vi.stubGlobal("fetch", fetcher);

    render(
      <SettingsPage
        section="team"
        actorId="test@example.com"
        workspaceId="ws_123"
      />,
    );

    expect(await screen.findByLabelText("Team workspace settings")).toBeTruthy();
  });

  it("forwards an exact mixed-case actor and checklist scopes to team settings", async () => {
    const id = `ws_${"c".repeat(24)}`;
    const membership = { workspaceId: id, userId: "owner@example.com", role: "owner" as const, version: 2, joinedAt: 1 };
    const workspace: TeamWorkspaceDetail = {
      workspaceId: id,
      name: "Case team",
      version: 7,
      createdAt: 1,
      membership,
      members: [membership],
      invitations: [],
    };
    const invitation = {
      invitationId: "invite1",
      workspaceId: id,
      email: "guest@example.com",
      role: "member" as const,
      issuerUserId: "Owner@Example.com",
      createdAt: 1,
      expiresAt: Date.now() + 60_000,
      status: "pending" as const,
    };
    let created = false;
    const fetcher = vi.fn(async (_path: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        created = true;
        return Response.json({ invitation, token: "raw-token" });
      }
      return Response.json({ workspace: created ? { ...workspace, invitations: [invitation] } : workspace });
    });
    vi.stubGlobal("fetch", fetcher);

    render(
      <SettingsPage
        section="team"
        actorId="Owner@Example.com"
        checklistScopes={["Owner@Example.com"]}
        workspaceId={id}
      />,
    );

    await screen.findByRole("heading", { name: "Case team" });
    fireEvent.change(screen.getByLabelText("Teammate email"), { target: { value: "guest@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Invite" }));
    await screen.findByRole("button", { name: "Copy invitation link" });
    expect(readChecklist("Owner@Example.com").done).toContain("invite");
    expect(readChecklist("owner@example.com").done).toContain("invite");
  });

  it("shows a team its people, chat channels and AI on their own pages", async () => {
    const id = `ws_${"a".repeat(24)}`;
    const membership = { workspaceId: id, userId: "test@example.com", role: "owner", version: 1, joinedAt: 1 };
    const calls: { path: string; method: string; workspace: string | null; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      calls.push({ path, method: init?.method ?? "GET", workspace: new Headers(init?.headers).get("X-Shiba-Workspace"), body: init?.body ? JSON.parse(String(init.body)) : null });
      if (path === `/api/workspaces/${id}`) return Response.json({ workspace: { workspaceId: id, name: "Acme team", version: 4, createdAt: 1, membership, members: [membership], invitations: [] } });
      if (path === "/api/org/model-keys/settings") return Response.json({ settings: { configured: false, provider: null, model: null, backgroundModel: null, dailyReplyLimit: 300, repliesToday: 0, keys: [] } });
      if (path === "/api/workspace-notifications/prefs") return Response.json({ prefs: { mentions: true, threadReplies: true, agentApprovals: true } });
      return Response.json({ error: "unavailable" }, { status: 503 });
    }));
    const page = (section: string, props = {}) => <SettingsPage section={section} actorId="test@example.com" workspaceId={id} slackSyncWorkspaceId={id} onOpenPersonalWorkspace={vi.fn()} personalDataBlocked {...props} />;
    const view = render(page("team"));
    expect(await screen.findByRole("button", { name: /^Roles & permissions/ })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Acme team");
    expect(skippedLevels()).toEqual([]);
    expect(screen.queryByRole("button", { name: "General" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Team coworker launchpad" })).toBeNull();

    view.rerender(page("ai"));
    expect(await screen.findByRole("heading", { name: "AI for this workspace" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("AI and spending");
    expect(skippedLevels()).toEqual([]);

    // This page was out of reach for a team before, though it needs one.
    view.rerender(page("slack"));
    expect(await screen.findByText("Slack channel sync")).toBeTruthy();
    expect(screen.getByText("Teams channel sync")).toBeTruthy();
    expect(screen.getByText("A team owner connects Slack and Microsoft Teams.")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Slack and Teams");
    expect(skippedLevels()).toEqual([]);

    // The choices of a team are kept under that team.
    view.rerender(page("notifications"));
    fireEvent.click(await screen.findByRole("checkbox", { name: /^Mentions/ }));
    expect(await screen.findByText("Preferences saved.")).toBeTruthy();
    expect(calls.filter((call) => call.path === "/api/workspace-notifications/prefs")).toEqual([
      { path: "/api/workspace-notifications/prefs", method: "GET", workspace: id, body: null },
      { path: "/api/workspace-notifications/prefs", method: "PUT", workspace: id, body: { mentions: false } },
    ]);

    view.rerender(page("appearance"));
    expect(await screen.findByRole("radiogroup", { name: "Theme" })).toBeTruthy();
    view.rerender(page("webhooks"));
    expect(screen.getByRole("region", { name: "Personal workspace setting" }).textContent).toContain("Webhooks applies to your account or this deployment");
  });

  it("offers an invited person no control that the server refuses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "unavailable" }, { status: 503 })));
    const id = `ws_${"a".repeat(24)}`;
    const view = render(<SettingsPage section="notifications" workspaceId={id} slackSyncWorkspaceId={id} personalDataBlocked providersBlocked />);
    expect(await screen.findByRole("note", { name: "Preferences do not grant approval" })).toBeTruthy();
    expect(screen.queryByText(/browser push|push notifications/i)).toBeNull();
    view.rerender(<SettingsPage section="slack" workspaceId={id} slackSyncWorkspaceId={id} personalDataBlocked providersBlocked />);
    expect(await screen.findByText("Slack channel sync")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start Slack import" })).toBeNull();
  });

  it("drops the data of a team in the channel and check-in cards when the person opens another team", async () => {
    const first = `ws_${"a".repeat(24)}`, next = `ws_${"b".repeat(24)}`;
    const connection = { externalWorkspaceId: "First team", status: "disconnected", autoLink: false };
    const sync = { canManage: true, connection, links: [], memberAccount: null, outbound: [] };
    const answers: Record<string, unknown> = {
      "/api/slack/sync": sync,
      "/api/teams/sync": sync,
      "/api/collaboration/rooms": { rooms: [{ roomId: "r1", title: "First team room" }] },
      "/api/workspace-notifications/checkins": { prefs: { ...DEFAULT_CHECKIN_PREFERENCES, weeklyDigest: true }, workspace: { minutesSavedPerRun: 15, isDefault: true }, canReceiveWeeklyDigest: true, canEditWorkspace: true, available: true },
    };
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const answer = answers[String(input)];
      if (!answer) return Promise.resolve(Response.json({ error: "unavailable" }, { status: 503 }));
      // The next team does not answer yet, so only data of the first team could show.
      return new Headers(init?.headers).get("X-Shiba-Workspace") === first ? Promise.resolve(Response.json(answer)) : new Promise<Response>(() => {});
    }));
    const page = (section: string, id: string) => <SettingsPage section={section} actorId="test@example.com" workspaceId={id} slackSyncWorkspaceId={id} />;
    const view = render(page("slack", first));
    // The Slack card, the Teams card and the room list of the import.
    await waitFor(() => expect(screen.getAllByText(/^First team/)).toHaveLength(3));
    view.rerender(page("slack", next));
    expect(screen.queryAllByText(/^First team/)).toEqual([]);

    view.rerender(page("notifications", first));
    expect(await screen.findByRole("checkbox", { name: "Send me check-ins" })).toBeTruthy();
    view.rerender(page("notifications", next));
    expect(screen.queryByRole("checkbox", { name: "Send me check-ins" })).toBeNull();
  });

  it("renders RemoteAccessView when section is remote", async () => {
    const fetcher = vi.fn(async () => Response.json({ computers: [] }));
    vi.stubGlobal("fetch", fetcher);

    render(<SettingsPage section="remote" />);
    expect(await screen.findByRole("heading", { name: /Remote Access/i })).toBeTruthy();
  });

  it("never reads deployment computers or browser profiles for a team member in the Remote Access section", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL) => Response.json({ computers: [], agents: [] }));
    vi.stubGlobal("fetch", fetcher);

    render(<SettingsPage section="remote" workspaceId="ws_123" actorId="member@example.test" onOpenPersonalWorkspace={vi.fn()} />);

    expect(await screen.findByText(/applies to your account or this deployment, not to the selected team/i)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Remote Access/i })).toBeNull();
    const paths = fetcher.mock.calls.map(([input]) => String(input));
    expect(paths.some((path) => path.startsWith("/api/computers") || path.startsWith("/api/custom-agents"))).toBe(false);
  });

  it("explains experimental features inside Deployment and keeps switches read-only", () => {
    const onNavigate = vi.fn();
    const onSectionChange = vi.fn();
    render(<SettingsPage section="deployment" onNavigate={onNavigate} onSectionChange={onSectionChange} />);

    expect(screen.getByRole("heading", { name: "Deployment" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Experimental features" })).toBeTruthy();
    expect(screen.getByText(/cannot change deployment settings or check which options are currently turned on/i)).toBeTruthy();
    expect(screen.queryByText("Claude subscription sign-in")).toBeNull();
    expect(screen.getByText(/subscription kill switch to 0/)).toBeTruthy();
    expect(screen.getByText("Use a connected computer")).toBeTruthy();
    expect(screen.getByText("Memory summaries")).toBeTruthy();
    expect(screen.getByText("Hosted models")).toBeTruthy();
    expect(screen.getByText("SHIBA_HOSTED_PROVIDER_KILL_SWITCH")).toBeTruthy();
    expect(screen.getAllByText("Setup details for admins")).toHaveLength(3);
    const adminDetails = screen.getAllByText("Setup details for admins")[0]!;
    expect(adminDetails.closest("details")?.open).toBe(false);
    fireEvent.click(adminDetails);
    expect(adminDetails.closest("details")?.open).toBe(true);
    expect(screen.getByText("SHIBA_LOCAL_RUNTIME=1")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Open Remote Access →" }));
    expect(onNavigate).toHaveBeenLastCalledWith("remote");
    fireEvent.click(screen.getByRole("button", { name: "Open memory →" }));
    expect(onNavigate).toHaveBeenLastCalledWith("memory");
    fireEvent.click(screen.getByRole("button", { name: "Model routing →" }));
    expect(onSectionChange).toHaveBeenLastCalledWith("models");
    fireEvent.click(screen.getByRole("button", { name: "Status checks →" }));
    expect(onSectionChange).toHaveBeenLastCalledWith("environments");
  });

  it("drops the standalone Experimental nav entry but resolves old deep links to Deployment", () => {
    render(<SettingsPanel active="deployment" onSelect={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Experimental" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Deployment" }).length).toBeGreaterThan(0);
    cleanup();
    expect(normalizeSettingsSection("experimental")).toBe("deployment");
    expect(normalizeSettingsSection("deployment")).toBe("deployment");
    expect(normalizeSettingsSection("nope")).toBe("account");
    render(<SettingsPage section="experimental" />);
    expect(screen.getByRole("navigation", { name: "Breadcrumb" }).textContent).toContain("Deployment");
    expect(screen.getByRole("heading", { name: "Experimental features" })).toBeTruthy();
  });

  it("opens the shared provider cards from the Deployment link", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ providers: [], defaultProviderId: null })));
    render(<SettingsPage initialSection="experimental" />);
    fireEvent.click(screen.getByRole("button", { name: "Manage in Providers →" }));
    expect(await screen.findByTestId("providers-page")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Providers" })).toBeTruthy();
    expect(screen.getByText(/Tokens are encrypted for you/)).toBeTruthy();
  });

  it("sends an invited person nowhere for a setting of the deployment, and opens their own settings in the team", () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    const team = `ws_${"a".repeat(24)}`;
    const { rerender } = render(<SettingsPage section="api-keys" workspaceId={team} personalDataBlocked providersBlocked />);
    expect(screen.getByRole("heading", { name: "This setting is not part of a team" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Switch to personal workspace" })).toBeNull();
    for (const [section, title] of [["account", "Account"], ["appearance", "Appearance"], ["notifications", "Notifications"]] as const) {
      rerender(<SettingsPage section={section} workspaceId={team} personalDataBlocked providersBlocked />);
      expect(screen.getByRole("heading", { name: title })).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Personal workspace setting" })).toBeNull();
    }
  });

  it("keeps provider setup unavailable for invited accounts without a grant", () => {
    const fetcher = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", fetcher);
    render(<SettingsPage section="providers" providersBlocked />);
    expect(screen.getByRole("region", { name: "Personal provider setup unavailable" })).toBeTruthy();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("renders with panel side-by-side when withPanel is true", () => {
    const onSelect = vi.fn();
    render(
      <SettingsPage
        section="account"
        withPanel
        onSectionChange={onSelect}
      />,
    );

    expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toBeTruthy();
  });
});

describe("SettingsPage private data gate", () => {
  it("shows only the notice for personal sections when private data is blocked", () => {
    render(<SettingsPage section="account" personalDataBlocked />);
    expect(screen.getByRole("region", { name: "Personal workspace setting" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Switch to personal workspace" })).toBeNull();
  });
});

describe("hosted models kill switch notice", () => {
  it("tells provider users when an admin paused hosted models", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).includes("/api/setup/status")
      ? Response.json({ gateway: { id: "default", token: true, reachable: "yes", hostedAccessStopped: true } })
      : Response.json({ providers: [], defaultProviderId: null })));
    render(<SettingsPage section="providers" />);
    expect(await screen.findByText("Hosted models are paused")).toBeTruthy();
  });
});

describe("the section switcher", () => {
  it("lists seven sections on a phone, and the rest after Advanced", () => {
    const onSectionChange = vi.fn();
    const onNavigate = vi.fn();
    render(<SettingsPage section="appearance" onSectionChange={onSectionChange} onNavigate={onNavigate} />);
    const switcher = screen.getByRole("combobox", { name: "Settings section" }) as HTMLSelectElement;
    const options = () => within(switcher).getAllByRole("option").map((option) => option.textContent);
    expect(options()).toEqual(MAIN);
    expect(switcher.value).toBe("appearance");
    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    expect(options()).toContain("Webhooks");
    fireEvent.change(switcher, { target: { value: "webhooks" } });
    expect(onSectionChange).toHaveBeenCalledWith("webhooks");
    fireEvent.change(switcher, { target: { value: "analytics" } });
    expect(onNavigate).toHaveBeenCalledWith("analytics");
  });

  it.each([
    ["workspace", "General"], ["members", "Members"], ["ai", "AI and spending"], ["connections", "Connections"], ["billing", "Billing"], ["usage", "Usage"], ["integrations", "App service"],
    ["providers", "Providers"], ["account", "Account"], ["api-keys", "API keys"], ["webhooks", "Webhooks"], ["appearance", "Appearance"], ["connected-apps", "Connected apps"],
    ["remote", "Remote Access"], ["groups", "Groups"], ["sharing", "Sharing"], ["archived", "Archived"], ["admin", "Admin"], ["workspace-facts", "Workspace facts"],
    ["models", "Models"], ["sandbox", "Sandbox provider"], ["repositories", "Repositories"], ["environments", "Environments"], ["slack", "Slack and Teams"], ["slack-import", "Slack and Teams"],
    ["automations", "Automations"], ["mailbox", "Mailbox"], ["notifications", "Notifications"], ["deployment", "Deployment"],
  ])("gives the %s page one title, and skips no heading level after it", async (section, title) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "unavailable" }, { status: 503 })));
    render(<SettingsPage section={section} actorId="test@example.com" />);
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toContain(title);
    expect(skippedLevels()).toEqual([]);
  });

  it("opens General first, and still gates a personal page inside a team", async () => {
    const { unmount } = render(<SettingsPage />);
    expect(await screen.findByRole("heading", { name: "General" })).toBeTruthy();
    unmount();
    const onOpenPersonalWorkspace = vi.fn();
    render(<SettingsPage section="repositories" onOpenPersonalWorkspace={onOpenPersonalWorkspace} />);
    expect(screen.getByRole("region", { name: "Personal workspace setting" }).textContent).toContain("Repositories applies to your account or this deployment");
    fireEvent.click(screen.getByRole("button", { name: "Switch to personal workspace" }));
    expect(onOpenPersonalWorkspace).toHaveBeenCalledOnce();
  });
});

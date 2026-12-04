// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { SettingsSectionBody } from "./settings-sections";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const setupStatus = {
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
      missingPieces: ["EMAIL_TASK_SENDERS", "EMAIL_TASK_EMPLOYEES", "REGISTERED_TASK_MAILBOX"],
      requirements: ["registered-mailbox", "cloudflare-email-routing"],
    },
  },
  slack: { signingSecret: true, botToken: true, approvers: 2, channelRepos: true },
  github: { token: true, app: false, publish: true, webhookSecret: false },
  gateway: { id: "default", token: true, reachable: "yes" },
  access: { required: true },
  automations: { enabled: true, typeSafe: false },
  mailbox: { addressOverride: false, sendEnabled: true },
  transactionalEmail: { senderConfigured: true, queueBound: false },
};

describe("Sandbox section", () => {
  it("shows the selection order, the approval note and employee-specific defaults link", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      settings: { providerId: "cloudflare" },
      effective: { source: "org", providerId: "cloudflare" },
      providers: [{ id: "cloudflare", label: "Cloudflare", configured: true, matrix: { exec: true, files: true, portsPreview: false, snapshots: false, volumes: false, edgeEgress: true } }],
    })));
    const onNavigate = vi.fn();
    render(<SettingsSectionBody section="sandbox" onNavigate={onNavigate} />);
    expect(screen.getByText("Task → Agent → Organization → Deployment")).toBeTruthy();
    expect(screen.getByText(/A configured provider is not permission to execute/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Bots →" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Manage employee-specific defaults →" }));
    expect(onNavigate).toHaveBeenCalledWith("custom-agents");
  });
});

describe("Appearance section", () => {
  it("points to notifications next", () => {
    const onSelectSection = vi.fn();
    render(<SettingsSectionBody section="appearance" onSelectSection={onSelectSection} />);
    fireEvent.click(screen.getByRole("button", { name: "Next: notifications →" }));
    expect(onSelectSection).toHaveBeenCalledWith("notifications");
  });
});

const card = (title: string) => within(screen.getByRole("heading", { name: title }).parentElement as HTMLElement);

describe("Environments section", () => {
  it("groups readiness rows into cards with Open links", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(setupStatus)));
    const onNavigate = vi.fn();
    render(<SettingsSectionBody section="environments" onNavigate={onNavigate} />);
    await screen.findByRole("heading", { name: "Gateway and access" });
    const gateway = card("Gateway and access");
    expect(gateway.getAllByText("Model gateway credential").length).toBeGreaterThan(0);
    expect(gateway.getAllByText("Sign-in protection").length).toBeGreaterThan(0);
    const slack = card("Slack connection");
    expect(slack.getByText("Approval access")).toBeTruthy();
    const automations = card("Automations");
    expect(automations.getByText("TypeSafe judgments")).toBeTruthy();
    const mailbox = card("Mailbox");
    expect(mailbox.getByText("Transactional email queue")).toBeTruthy();
    expect(mailbox.getByText("Registered task mailbox")).toBeTruthy();
    expect(mailbox.getByText(/Cloudflare Email Routing is external/)).toBeTruthy();
    expect(slack.getByText(/Live Slack access is not verified on this page/)).toBeTruthy();
    expect(slack.getByText("Technical details for operators")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open automations →" }));
    expect(onNavigate).toHaveBeenLastCalledWith("automations");
    fireEvent.click(screen.getByRole("button", { name: "Open mailbox →" }));
    expect(onNavigate).toHaveBeenLastCalledWith("inbox");
    expect(screen.getByText(/Read-only status surface/)).toBeTruthy();
  });
});

describe("Slack import section", () => {
  it("mounts the installations panel only when workspace and actor are provided", () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    const view = render(<SettingsSectionBody section="slack-import" />);
    expect(screen.queryByText(/Select a verified native workspace owner/)).toBeNull();
    view.unmount();
    render(<SettingsSectionBody section="slack-import" slackWorkspaceId="bad" slackActorId="a@b.co" />);
    expect(screen.getByText(/Select a verified native workspace owner/)).toBeTruthy();
  });
});

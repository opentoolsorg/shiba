// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FirstRunWizard } from "./FirstRunWizard";

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

function setupFetch() {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === "/api/providers") return Response.json({ providers: [] });
    if (path === "/api/mailboxes") return Response.json({ mailboxes: [] });
    return Response.json({
      slack: { signingSecret: false, botToken: false, approvers: 0, channelRepos: false },
      github: { token: false, app: false, publish: false, webhookSecret: false },
      linear: { webhookSecret: false, apiToken: false, defaultRepo: false },
      slackVerification: { signingSecret: false },
      gateway: { id: "gateway", token: false, reachable: "unknown" },
      access: { required: false }, betterAuth: { configured: true },
      models: { orchestrator: "", coding: "", harness: "", roles: [] },
      automations: { enabled: false, typeSafe: false },
      mailbox: { addressOverride: false, sendEnabled: false },
      doctor: { ok: true, checkedAt: 0, findings: [], roles: [] },
    });
  }));
}

describe("FirstRunWizard", () => {
  it("opens the useful role step directly without requiring optional setup", async () => {
    setupFetch();
    render(<FirstRunWizard open onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Choose a role →" }));
    await screen.findByRole("heading", { name: "Your first employee" });
    expect(screen.getByText(/exact task for approval before any sandbox starts/)).toBeTruthy();
  });

  it.each(["Close setup", "Skip for now"])("says that it saves nothing, and closes with %s", (name) => {
    setupFetch();
    const onClose = vi.fn();
    render(<FirstRunWizard open onClose={onClose} />);
    expect(screen.getByText(/not linked to a signed-in account/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(localStorage.length).toBe(0);
  });

  it("links operators to Settings Environments and omits the link when it is not wired", () => {
    setupFetch();
    const onOpenEnvironments = vi.fn();
    const onClose = vi.fn();
    const view = render(<FirstRunWizard open onClose={onClose} onOpenEnvironments={onOpenEnvironments} />);
    fireEvent.click(screen.getByRole("button", { name: "Check environment readiness →" }));
    expect(onOpenEnvironments).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    view.rerender(<FirstRunWizard open onClose={onClose} />);
    expect(screen.queryByRole("button", { name: "Check environment readiness →" })).toBeNull();
  });
});

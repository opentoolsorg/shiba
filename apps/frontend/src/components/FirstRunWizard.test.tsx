// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FirstRunWizard, type FirstRunProgressSnapshot } from "./FirstRunWizard";

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

const progress: FirstRunProgressSnapshot = {
  currentStep: "channels", dismissedAt: null, connectionVerifiedAt: null,
  firstSuccessfulRunAt: null, acceptedArtifactAt: null, activatedAt: null, revision: 0,
  evidence: { connectedProvider: false, successfulRun: false, acceptedDeliverable: false },
};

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

describe("FirstRunWizard persisted progress", () => {
  it("does not read the progress in a hidden tab, and reads it once on return", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      setupFetch();
      const onRefresh = vi.fn(async () => {});
      render(<FirstRunWizard open progress={progress} onRefresh={onRefresh} onClose={() => {}} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(onRefresh).toHaveBeenCalledTimes(2);
      visibility.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(onRefresh).toHaveBeenCalledTimes(2);
      visibility.mockReturnValue("visible");
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(onRefresh).toHaveBeenCalledTimes(3);
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });

  it("opens the useful role step directly without requiring optional setup", async () => {
    setupFetch();
    const onStepChange = vi.fn(async () => {});
    render(<FirstRunWizard open progress={progress} onClose={() => {}} onStepChange={onStepChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Choose a role →" }));
    await screen.findByRole("heading", { name: "Your first employee" });
    expect(onStepChange).toHaveBeenCalledExactlyOnceWith("employee");
    expect(screen.getByText(/exact task for approval before any sandbox starts/)).toBeTruthy();
  });

  it("retains context on failed dismissal and offers an explicit unsaved exit", async () => {
    setupFetch();
    const onClose = vi.fn();
    const onDismiss = vi.fn(async () => { throw new Error("Offline"); });
    render(<FirstRunWizard open progress={progress} onClose={onClose} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "Close setup" }));
    await screen.findByRole("alert");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Your channels" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close without saving" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("ignores repeated actions until the current progress write settles", async () => {
    setupFetch();
    let finish: (() => void) | undefined;
    const onStepChange = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const onDismiss = vi.fn(async () => {});
    render(<FirstRunWizard open progress={progress} onClose={() => {}} onNavigate={() => {}} onStepChange={onStepChange} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Apps →" }));
    expect(onStepChange).toHaveBeenCalledOnce();
    expect(onDismiss).not.toHaveBeenCalled();
    finish?.();
    await screen.findByRole("heading", { name: "Your agent" });
  });

  it("saves navigation and resumes the persisted step after close and reopen", async () => {
    setupFetch();
    const onStepChange = vi.fn(async () => {});
    const onResume = vi.fn(async () => {});
    const onDismiss = vi.fn(async () => {});
    const onClose = vi.fn();
    const view = render(<FirstRunWizard open progress={progress} onStepChange={onStepChange} onResume={onResume} onDismiss={onDismiss} onClose={onClose} />);
    await waitFor(() => expect(onResume).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(onStepChange).toHaveBeenCalledWith("agent"));
    await screen.findByRole("heading", { name: "Your agent" });
    fireEvent.click(screen.getByRole("button", { name: "Close setup" }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalledWith("agent"));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(localStorage.length).toBe(0);
    const saved = { ...progress, currentStep: "agent" as const, dismissedAt: 500, revision: 2 };
    view.rerender(<FirstRunWizard open={false} progress={saved} onClose={onClose} />);
    view.rerender(<FirstRunWizard open progress={saved} onClose={onClose} />);
    expect(screen.getByRole("heading", { name: "Your agent" })).toBeTruthy();
  });

  it("waits for dismissal to be persisted before closing", async () => {
    setupFetch();
    let finishDismiss: (() => void) | undefined;
    const onDismiss = vi.fn(() => new Promise<void>((resolve) => { finishDismiss = resolve; }));
    const onClose = vi.fn();
    render(<FirstRunWizard open progress={progress} onDismiss={onDismiss} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Close setup" }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalledWith("channels"));
    expect(onClose).not.toHaveBeenCalled();
    finishDismiss?.();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("dismisses once when the close button is pressed", async () => {
    setupFetch();
    const onDismiss = vi.fn(async () => {});
    const onClose = vi.fn();
    render(<FirstRunWizard open progress={progress} onDismiss={onDismiss} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Close setup" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onDismiss).toHaveBeenCalledExactlyOnceWith("channels");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("shows server evidence and keeps manual guides usable without account persistence", async () => {
    setupFetch();
    const onClose = vi.fn();
    render(<FirstRunWizard open progress={null} onClose={onClose} />);
    expect(screen.getByText(/not linked to a signed-in account/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(localStorage.length).toBe(0);
  });

  it("links operators to Settings Environments and omits the link when it is not wired", async () => {
    setupFetch();
    const onOpenEnvironments = vi.fn();
    const onClose = vi.fn();
    const view = render(<FirstRunWizard open progress={null} onClose={onClose} onOpenEnvironments={onOpenEnvironments} />);
    fireEvent.click(screen.getByRole("button", { name: "Check environment readiness →" }));
    await waitFor(() => expect(onOpenEnvironments).toHaveBeenCalledOnce());
    expect(onClose).toHaveBeenCalledOnce();
    view.rerender(<FirstRunWizard open progress={null} onClose={onClose} />);
    expect(screen.queryByRole("button", { name: "Check environment readiness →" })).toBeNull();
  });
});

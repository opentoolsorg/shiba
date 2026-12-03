// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { OperationalInboxView } from "./OperationalInboxView";

const NOW = Date.now();
const payload = {
  generatedAt: NOW,
  truncated: false,
  counts: { approval: 1, automation: 1, delegation: 1, "orphaned-run": 1, "orphaned-process": 1 },
  items: [
    { id: "approval:appr_1", kind: "approval", severity: "action", state: "pending", title: "Publish the fix", detail: "run approval", createdAt: NOW - 1000, updatedAt: NOW - 1000, target: { surface: "approvals", approvalId: "appr_1" } },
    { id: "automation:auto_1:bad", kind: "automation", severity: "critical", state: "failed", title: "Nightly repair failed", detail: "child exited", createdAt: NOW - 2000, updatedAt: NOW - 1000, target: { surface: "automations", automationId: "auto_1" } },
    { id: "delegation:h_1", kind: "delegation", severity: "critical", state: "budget-exhausted", title: "Delegation to Reviewer stalled", detail: "budget exhausted", createdAt: NOW - 3000, updatedAt: NOW - 1000, target: { surface: "threads", roomId: "room_1", handoffId: "h_1" } },
    { id: "orphaned-run:run_1", kind: "orphaned-run", severity: "critical", state: "no-progress", title: "Fix migrations", detail: "no progress", createdAt: NOW - 4000, updatedAt: NOW - 1000, target: { surface: "work", runId: "run_1", sessionId: "session-1" } },
    { id: "orphaned-process:sb_1", kind: "orphaned-process", severity: "critical", state: "leaked-container", title: "Sandbox sb_1", detail: "destroy failed", createdAt: NOW - 5000, updatedAt: NOW - 1000, target: { surface: "activity" } },
  ],
};

describe("OperationalInboxView", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(payload)));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("groups every operational category in quiet triage rows", async () => {
    render(<OperationalInboxView />);
    expect(await screen.findByText("Publish the fix")).toBeTruthy();
    for (const label of ["Approvals", "Automations", "Delegations", "Orphaned runs", "Orphaned processes"]) {
      expect(screen.getByRole("heading", { name: new RegExp(label) })).toBeTruthy();
    }
    expect(screen.getByText("Nightly repair failed")).toBeTruthy();
    expect(screen.getByText("Delegation to Reviewer stalled")).toBeTruthy();
    expect(screen.getByText("Sandbox sb_1")).toBeTruthy();
  });

  it("scopes the read to the selected workspace and uses no mutation method", async () => {
    render(<OperationalInboxView workspaceId="ws_team" />);
    await screen.findByText("Publish the fix");
    const fetcher = vi.mocked(fetch);
    expect(fetcher).toHaveBeenCalledWith("/api/operational-inbox", expect.objectContaining({
      credentials: "same-origin", cache: "no-store", headers: { "X-Shiba-Workspace": "ws_team" },
    }));
    expect(new Request("https://x", fetcher.mock.calls[0]?.[1]).method).toBe("GET");
  });

  it("links approvals, automations, runs, delegations, and processes to owners", async () => {
    const onOpenApprovals = vi.fn(); const onOpenAutomation = vi.fn(); const onOpenRun = vi.fn(); const onOpenHandoff = vi.fn(); const onOpenActivity = vi.fn();
    render(<OperationalInboxView onOpenApprovals={onOpenApprovals} onOpenAutomation={onOpenAutomation} onOpenRun={onOpenRun} onOpenHandoff={onOpenHandoff} onOpenActivity={onOpenActivity} />);
    await screen.findByText("Publish the fix");
    fireEvent.click(screen.getByRole("button", { name: "Open owning surface for Publish the fix" }));
    expect(onOpenApprovals).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Open owning surface for Nightly repair failed" }));
    expect(onOpenAutomation).toHaveBeenCalledWith("auto_1");
    fireEvent.click(screen.getByRole("button", { name: "Open owning surface for Delegation to Reviewer stalled" }));
    expect(onOpenHandoff).toHaveBeenCalledWith("room_1", "h_1");
    fireEvent.click(screen.getByRole("button", { name: "Open owning surface for Fix migrations" }));
    expect(onOpenRun).toHaveBeenCalledWith("run_1", "session-1");
    fireEvent.click(screen.getByRole("button", { name: "Open owning surface for Sandbox sb_1" }));
    expect(onOpenActivity).toHaveBeenCalledTimes(1);
  });

  it("keeps failure distinct from an empty inbox", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "no" }, { status: 503 }));
    render(<OperationalInboxView />);
    expect((await screen.findByRole("alert")).textContent).toContain("Operational inbox unavailable");
    expect(screen.queryByText("Nothing needs triage")).toBeNull();
  });

  it("suppresses the all-clear when backend coverage is incomplete", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      generatedAt: NOW,
      truncated: false,
      incomplete: true,
      incompleteSources: ["automations"],
      counts: { approval: 0, automation: 0, delegation: 0, "orphaned-run": 0, "orphaned-process": 0 },
      items: [],
    }));
    render(<OperationalInboxView />);
    expect(await screen.findByText("Operational data is incomplete")).toBeTruthy();
    expect(screen.getByText(/automations/)).toBeTruthy();
    expect(screen.queryByText("Nothing needs triage")).toBeNull();
  });

  it("suppresses the all-clear when protective caps truncate coverage", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      generatedAt: NOW,
      truncated: true,
      incomplete: false,
      counts: { approval: 0, automation: 0, delegation: 0, "orphaned-run": 0, "orphaned-process": 0 },
      items: [],
    }));
    render(<OperationalInboxView />);
    expect(await screen.findByText(/coverage is truncated/)).toBeTruthy();
    expect(screen.queryByText("Nothing needs triage")).toBeNull();
  });

  it("does not render rows from the previous workspace after a switch fails", async () => {
    const fetcher = vi.mocked(fetch);
    fetcher.mockResolvedValueOnce(Response.json(payload));
    const { rerender } = render(<OperationalInboxView />);
    expect(await screen.findByText("Publish the fix")).toBeTruthy();

    fetcher.mockResolvedValueOnce(Response.json({ error: "no" }, { status: 503 }));
    rerender(<OperationalInboxView workspaceId="ws_team" />);
    expect((await screen.findByRole("alert")).textContent).toContain("Operational inbox unavailable");
    expect(screen.queryByText("Publish the fix")).toBeNull();
  });

});

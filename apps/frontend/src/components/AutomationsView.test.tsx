// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readChecklist } from "../onboarding-checklist";
import { AutomationsView } from "./AutomationsView";

vi.mock("../custom-agent-options", () => ({ useCustomAgentOptions: () => ({ agents: [{ id: "bot-1", config: { name: "Reviewer" } }] }) }));
const fetchMock = vi.fn();
beforeEach(() => { vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers(); });

function respond(automations: unknown[] = []) {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ automations }) });
}

describe("AutomationsView", () => {
  it("prefills a suggested routine without creating or running it until explicitly saved", async () => {
    respond();
    render(<AutomationsView initialDraft={{ prompt: "Audit the build", repoUrl: "https://github.com/acme/app" }} />);
    await screen.findByRole("form", { name: "Suggested automation" });
    expect((screen.getByRole("textbox", { name: "Routine prompt" }) as HTMLTextAreaElement).value).toBe("Audit the build");
    expect(fetchMock.mock.calls.every((call) => !call[1]?.method)).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Automation name" }), { target: { value: "daily-audit" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Schedule (cron, UTC)" }), { target: { value: "0 9 * * *" } });
    fireEvent.submit(screen.getByRole("form", { name: "Suggested automation" }));
    await waitFor(() => expect(fetchMock.mock.calls.some((call) => call[1]?.method === "POST")).toBe(true));
    const post = fetchMock.mock.calls.find((call) => call[1]?.method === "POST");
    expect(post?.[0]).toBe("/api/automations");
    expect(JSON.parse(post?.[1]?.body)).toMatchObject({ id: "daily-audit", prompt: "Audit the build", enabled: false, triggers: [{ kind: "schedule", cron: "0 9 * * *" }] });
    expect(fetchMock.mock.calls.some((call) => String(call[0]).endsWith("/run"))).toBe(false);
  });

  it("credits the onboarding checklist when an automation already exists", async () => {
    respond([{ id: "daily-audit", prompt: "Audit", repoUrl: "https://github.com/acme/app", enabled: true, triggers: [] }]);
    render(<AutomationsView checklistScopes={["acct-existing"]} />);
    await waitFor(() => expect(readChecklist("acct-existing").done).toContain("automations"));
  });

  it("credits the onboarding checklist only when an automation is actually created", async () => {
    respond();
    render(<AutomationsView initialDraft={{ prompt: "Audit the build", repoUrl: "https://github.com/acme/app" }} checklistScopes={["acct"]} />);
    await screen.findByRole("form", { name: "Suggested automation" });
    expect(readChecklist("acct").done).not.toContain("automations");
    fireEvent.change(screen.getByRole("textbox", { name: "Automation name" }), { target: { value: "daily-audit" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Schedule (cron, UTC)" }), { target: { value: "0 9 * * *" } });
    fireEvent.submit(screen.getByRole("form", { name: "Suggested automation" }));
    await waitFor(() => expect(readChecklist("acct").done).toContain("automations"));
  });

  it("shows a quiet empty state and opens recipes from New automation", async () => {
    respond();
    render(<AutomationsView />);
    expect(await screen.findByText("No automations yet. Start with a recipe.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New automation" }));
    expect(screen.getByRole("heading", { name: "Start with a recipe" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Use recipe" })).toHaveLength(6);
  });

  it("lets the header toolbar wrap below the breadcrumb on narrow screens", async () => {
    respond();
    render(<AutomationsView />);
    const header = screen.getByRole("banner");
    const toolbar = screen.getByRole("button", { name: "New automation" }).closest("div") as HTMLElement;
    expect(header.className).toContain("flex-wrap");
    expect(header.className).not.toMatch(/(^|\s)h-12(\s|$)/);
    expect(toolbar.className).toContain("flex-wrap");
    expect(toolbar.className).not.toContain("shrink-0");
    await screen.findByText("No automations yet. Start with a recipe.");
  });

  it("searches and collapses status groups without hiding manual run actions", async () => {
    respond([
      { id: "manual-audit", repoUrl: "https://github.com/acme/app", prompt: "Audit", enabled: true, triggers: [{ kind: "manual" }] },
      { id: "nightly-lint", repoUrl: "https://github.com/acme/other", prompt: "Lint", enabled: false, triggers: [{ kind: "schedule" }] },
    ]);
    render(<AutomationsView />);
    const group = await screen.findByRole("button", { name: "Enabled 1" });
    fireEvent.click(group);
    expect(group.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull();
    fireEvent.click(group);
    fireEvent.change(screen.getByRole("textbox", { name: "Search automations" }), { target: { value: "acme/app" } });
    expect(screen.queryByRole("button", { name: "Disabled 1" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/automations/manual-audit/run", { method: "POST" }));
  });

  it.each([true, false])("updates enabled=%s through the existing PATCH contract", async (enabled) => {
    const automation = { id: "nightly-lint", repoUrl: "https://github.com/acme/app", prompt: "Lint", enabled, triggers: [{ kind: "schedule" }] };
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        automation.enabled = JSON.parse(String(init.body)).enabled;
        return Response.json({ automation });
      }
      return Response.json({ automations: [automation] });
    });
    render(<AutomationsView />);
    fireEvent.click(await screen.findByRole("button", { name: `${enabled ? "Disable" : "Enable"} nightly-lint` }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/automations/nightly-lint", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: !enabled }),
    }));
    expect(await screen.findByRole("button", { name: `${enabled ? "Enable" : "Disable"} nightly-lint` })).toBeTruthy();
  });

  it("shows schedule status and edits cron and timezone without running the automation", async () => {
    const automation = {
      id: "weekday-summary",
      repoUrl: "https://github.com/acme/app",
      prompt: "Summarize",
      enabled: true,
      runCount: 2,
      nextRunAt: Date.UTC(2026, 10, 23, 14, 30),
      triggers: [{ kind: "schedule", cron: "30 9 * * 1-5", timezone: "America/New_York" }],
      occurrences: [{ id: "occ-1", scheduledAt: Date.UTC(2026, 10, 17, 14, 30), status: "queued", outcome: "approval-pending", updatedAt: Date.UTC(2026, 10, 17, 14, 31) }],
    };
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") return Response.json({ automation });
      return Response.json({ automations: [automation] });
    });
    render(<AutomationsView />);
    expect((await screen.findByText(/Next run:/)).textContent).toContain("Latest: Approval pending");
    fireEvent.click(screen.getByRole("button", { name: "Edit schedule for weekday-summary" }));
    const form = screen.getByRole("form", { name: "Edit schedule for weekday-summary" });
    expect((screen.getByLabelText("Schedule (cron)") as HTMLInputElement).value).toBe("30 9 * * 1-5");
    fireEvent.change(screen.getByLabelText("Schedule (cron)"), { target: { value: "0 8 * * 1-5" } });
    fireEvent.change(screen.getByLabelText("Time zone (IANA)"), { target: { value: "Asia/Kolkata" } });
    fireEvent.submit(form);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/automations/weekday-summary", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ schedule: { cron: "0 8 * * 1-5", timezone: "Asia/Kolkata" } }),
    }));
    expect(await screen.findByText('Schedule updated for "weekday-summary". Future runs still require approval.')).toBeTruthy();
    expect(fetchMock.mock.calls.some((call) => String(call[0]).endsWith("/run"))).toBe(false);
  });

  it("keeps an automation unchanged when its update fails", async () => {
    respond([{ id: "nightly-lint", repoUrl: "https://github.com/acme/app", prompt: "Lint", enabled: true, triggers: [{ kind: "schedule" }] }]);
    render(<AutomationsView />);
    const disable = await screen.findByRole("button", { name: "Disable nightly-lint" });
    fetchMock.mockResolvedValueOnce(Response.json({ error: "Update refused" }, { status: 503 }));
    fireEvent.click(disable);
    expect(await screen.findByText("Update refused")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Disable nightly-lint" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps recipe validation and sends the existing creation contract", async () => {
    respond();
    render(<AutomationsView />);
    await screen.findByText("No automations yet. Start with a recipe.");
    fireEvent.click(screen.getByRole("button", { name: "New automation" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search automations" }), { target: { value: "Repository audit" } });
    fireEvent.click(screen.getByRole("button", { name: "Use recipe" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm and create" }));
    expect(screen.getByRole("status").textContent).toContain("Enter a GitHub repository URL first.");
    fireEvent.change(screen.getByRole("textbox", { name: "Repository URL" }), { target: { value: "https://github.com/acme/app" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Employee for new automations" }), { target: { value: "bot-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm and create" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/automations", expect.objectContaining({ method: "POST", body: expect.any(String) })));
    const call = fetchMock.mock.calls.find((entry) => entry[1]?.method === "POST");
    expect(JSON.parse(call?.[1].body)).toMatchObject({ id: "manual-audit", repoUrl: "https://github.com/acme/app", enabled: true, customAgentId: "bot-1", triggers: [{ kind: "manual" }] });
  });

  it("reviews a recipe before creating it and lets the user cancel without a request", async () => {
    respond();
    render(<AutomationsView />);
    await screen.findByText("No automations yet. Start with a recipe.");
    fireEvent.click(screen.getByRole("button", { name: "New automation" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search automations" }), { target: { value: "Nightly lint" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Repository URL" }), { target: { value: "https://github.com/acme/app" } });
    expect(screen.queryByRole("region", { name: "Review recipe" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Use recipe" }));
    const review = screen.getByRole("region", { name: "Review recipe" });
    expect(review.textContent).toContain("Trigger: 0 3 * * *");
    expect(review.textContent).toContain("Repository: https://github.com/acme/app · Employee: No employee");
    expect(review.textContent).toContain("Run the repository's linter.");
    expect(review.textContent).toContain("Runs wait for your approval before execution.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("region", { name: "Review recipe" })).toBeNull();
    expect(fetchMock.mock.calls.some((entry) => entry[1]?.method === "POST")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Use recipe" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm and create" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/automations", expect.objectContaining({ method: "POST" })));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Review recipe" })).toBeNull());
  });

  it("shows Receive, Queue, Review steps and only claims configured when setup status says so", async () => {
    fetchMock.mockImplementation(async (url: string) => Response.json(url === "/api/setup/status"
      ? { github: { webhookSecret: true }, slack: { signingSecret: true, botToken: false } }
      : { automations: [] }));
    render(<AutomationsView />);
    fireEvent.click(await screen.findByRole("button", { name: "Triggers" }));
    const steps = screen.getByRole("list", { name: "From event to reviewed work" });
    expect(steps.textContent).toContain("1. Receive");
    expect(steps.textContent).toContain("2. Queue");
    expect(steps.textContent).toContain("Receiving a webhook is not approval.");
    const status = screen.getByRole("list", { name: "Trigger setup status" });
    await waitFor(() => expect(status.textContent).toContain("GitHub webhooks: Configured"));
    expect(status.textContent).toContain("Slack: Not configured");
  });

  it("reports unavailable setup status instead of claiming a trigger is configured", async () => {
    fetchMock.mockImplementation(async (url: string) => url === "/api/setup/status"
      ? { ok: false, status: 500, json: async () => ({}) }
      : Response.json({ automations: [] }));
    render(<AutomationsView />);
    fireEvent.click(await screen.findByRole("button", { name: "Triggers" }));
    const status = screen.getByRole("list", { name: "Trigger setup status" });
    await waitFor(() => expect(status.textContent).toContain("GitHub webhooks: Status unavailable"));
    expect(status.textContent).not.toContain("Configured");
  });

  it("keeps webhook signing secrets out of the dashboard UI", async () => {
    respond();
    render(<AutomationsView />);
    fireEvent.click(await screen.findByRole("button", { name: "Triggers" }));
    expect(screen.queryByRole("button", { name: "Create webhook automation" })).toBeNull();
    expect(screen.queryByText("X-Automation-Secret")).toBeNull();
    expect(screen.queryByText("one-time-secret")).toBeNull();
  });

  it("shows load failures and retries", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503 });
    render(<AutomationsView />);
    expect(await screen.findByText("Automations could not be loaded (503).")).toBeTruthy();
    respond();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByText("No automations yet. Start with a recipe.")).toBeTruthy();
  });

  it("resets copy feedback after a short delay", async () => {
    respond();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } });
    render(<AutomationsView />);
    await screen.findByText("No automations yet. Start with a recipe.");
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Triggers" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copy webhook endpoint" })); });
    expect(screen.getByRole("button", { name: "Copy webhook endpoint" }).textContent).toBe("Copied");
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(screen.getByRole("button", { name: "Copy webhook endpoint" }).textContent).toBe("Copy");
  });

  it("copies trigger endpoints and reports clipboard errors", async () => {
    respond();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<AutomationsView />);
    fireEvent.click(screen.getByRole("button", { name: "Triggers" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy webhook endpoint" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Copy webhook endpoint" }).textContent).toBe("Copied"));
    expect(writeText).toHaveBeenCalledWith("/api/github/webhook");
    writeText.mockRejectedValueOnce(new Error("Denied"));
    fireEvent.click(screen.getByRole("button", { name: "Copy events endpoint" }));
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Could not copy the endpoint. Select and copy it instead.");
    expect(screen.getByRole("button", { name: "Copy webhook endpoint" }).textContent).toBe("Copy");
    fireEvent.click(screen.getByRole("button", { name: "Copy events endpoint" }));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(screen.getByRole("button", { name: "Copy events endpoint" }).textContent).toBe("Copied");
  });
});

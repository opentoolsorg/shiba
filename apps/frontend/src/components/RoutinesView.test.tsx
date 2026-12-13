// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { routineCron, routineSourceFromRun } from "../routines";
import { RepeatRoutineDialog, RoutinesList } from "./RoutinesView";
import { WorkView } from "./WorkView";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

describe("routine cadence", () => {
  it.each([
    ["daily", "15 9 * * *"], ["weekdays", "15 9 * * 1-5"],
    ["weekly", "15 9 * * 3"], ["monthly", "15 9 20 * *"], ["custom", "0 12 * * 6"],
  ] as const)("builds %s cron", (preset, expected) => {
    expect(routineCron(preset, "09:15", 3, 20, "0 12 * * 6")).toBe(expected);
  });
});

it("shows a webhook endpoint, rotates and hides a once-only secret, and revokes", async () => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => Response.json(url.endsWith("/hook-secret") ? init?.method === "POST" ? { hookSecret: "whsec_once" } : { ok: true } : { runs: [] }));
  vi.stubGlobal("fetch", fetchMock);
  render(<RoutinesList routines={[{ id: "hook", prompt: "Review event", enabled: true, triggers: [{ kind: "webhook" }] }]} onChanged={vi.fn()} />);
  expect(screen.getByText(/\/api\/hooks\/hook/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Rotate secret" }));
  expect(await screen.findByText("whsec_once")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Hide secret" }));
  expect(screen.queryByText("whsec_once")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Revoke secret" }));
  await waitFor(() => expect(fetchMock).toHaveBeenLastCalledWith("/api/automations/hook/hook-secret", { method: "DELETE" }));
});

it("reports secret management failures", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/hook-secret") ? Response.json({ error: "Secret storage unavailable" }, { status: 503 }) : Response.json({ runs: [] })));
  render(<RoutinesList routines={[{ id: "hook", prompt: "Review event", enabled: true, triggers: [{ kind: "webhook" }] }]} onChanged={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Rotate secret" }));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Secret storage unavailable");
});

it("renders Routines in Tasks, next run, last status and pause control", async () => {
  const fetchMock = vi.fn(async (url: string) => Response.json(url === "/api/automations" ? { automations: [{ id: "weekly", name: "Weekly summary", prompt: "Summary", enabled: true, nextRunAt: Date.UTC(2026, 10, 23, 9), triggers: [{ kind: "schedule", cron: "0 9 * * 1", timezone: "UTC" }], occurrences: [{ outcome: "approval-pending" }] }] } : { runs: [] }));
  vi.stubGlobal("fetch", fetchMock);
  render(<WorkView routinesEnabled />);
  fireEvent.click(screen.getByRole("radio", { name: "Routines" }));
  expect(await screen.findByText("Weekly summary")).toBeTruthy();
  expect(screen.getByText(/Every Monday 09:00/i)).toBeTruthy();
  expect(screen.getByText(/Next run:/)).toBeTruthy();
  expect(screen.getByText("Last run: Waiting for approval")).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { name: "Enable Weekly summary" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/automations/weekly", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ enabled: false }) })));
});

it("restores focus to the routine switch after the toggle finishes", async () => {
  let finishToggle!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => init?.method === "PATCH"
    ? new Promise<Response>((resolve) => { finishToggle = resolve; })
    : Promise.resolve(Response.json({ runs: [] }))));
  render(<RoutinesList routines={[{ id: "weekly", name: "Weekly summary", prompt: "Summary", enabled: true, triggers: [{ kind: "schedule", cron: "0 9 * * 1", timezone: "UTC" }] }]} onChanged={vi.fn()} />);
  const switchControl = screen.getByRole("switch", { name: "Enable Weekly summary" });
  const refocus = vi.spyOn(switchControl, "focus");
  const activeElement = vi.spyOn(document, "activeElement", "get").mockReturnValue(document.body);
  fireEvent.click(switchControl);
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/automations/weekly", expect.objectContaining({ method: "PATCH" })));
  finishToggle(Response.json({ ok: true }));
  await waitFor(() => expect(refocus).toHaveBeenCalled());
  activeElement.mockRestore();
});

const routine = { id: "weekly report", name: "Weekly summary", prompt: "Summary", enabled: true,
  triggers: [{ kind: "schedule", cron: "0 9 * * 1", timezone: "UTC" }] };

it("shows failed reasons, keeps quiet answers collapsed, and retains normal results without unread counts", async () => {
  const fetchMock = vi.fn(async () => Response.json({ runs: [
    { id: "failed", status: "failed", outcome: "failed", failure_reason: "Service unavailable [redacted]", answer_summary: "Failure details", created_at: 3 },
    { id: "quiet", status: "terminal", outcome: "quiet", failure_reason: null, answer_summary: "Everything is up to date.", created_at: 2 },
    { id: "normal", status: "terminal", outcome: "normal", failure_reason: null, answer_summary: "Published weekly report.", created_at: 1 },
  ] }));
  vi.stubGlobal("fetch", fetchMock);
  const changed = vi.fn();
  render(<RoutinesList routines={[routine]} onChanged={changed} />);
  expect(await screen.findByText("Failed")).toBeTruthy();
  expect(screen.getByText("Service unavailable [redacted]")).toBeTruthy();
  expect(screen.getByText("Completed")).toBeTruthy();
  expect(screen.getByText("Published weekly report.")).toBeTruthy();
  const summary = screen.getByText("No update", { exact: false, selector: "summary" });
  const disclosure = summary.closest("details")!;
  expect(disclosure.open).toBe(false);
  fireEvent.click(summary);
  expect(disclosure.open).toBe(true);
  expect(screen.getByText("Everything is up to date.")).toBeTruthy();
  fireEvent.click(summary);
  expect(disclosure.open).toBe(false);
  expect(screen.queryByText(/unread/i)).toBeNull();
  expect(fetchMock.mock.calls).toEqual([["/api/automations/weekly%20report"]]);
  expect(changed).not.toHaveBeenCalled();
});

it("handles an empty history without changing the routine's normal controls", async () => {
  const fetchMock = vi.fn(async () => Response.json({ runs: [] }));
  vi.stubGlobal("fetch", fetchMock);
  render(<RoutinesList routines={[routine]} onChanged={() => {}} />);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  expect(screen.getByText("Last run: Not run yet")).toBeTruthy();
  expect(screen.getByRole("switch", { name: "Enable Weekly summary" })).toBeTruthy();
  expect(screen.queryByRole("list")).toBeNull();
});

it.each([false, true])("shows history errors without removing the routine (network: %s)", async (network) => {
  vi.stubGlobal("fetch", vi.fn(async () => {
    if (network) throw new Error("Network unavailable");
    return Response.json({}, { status: 503 });
  }));
  render(<RoutinesList routines={[routine]} onChanged={() => {}} />);
  expect((await screen.findByRole("alert")).textContent).toContain(network ? "Network unavailable" : "Could not load recent runs (503).");
  expect(screen.getByRole("switch", { name: "Enable Weekly summary" })).toBeTruthy();
});

it("ignores stale history responses when the routine changes", async () => {
  let resolve!: (value: Response) => void;
  vi.stubGlobal("fetch", vi.fn((url: string) => url.endsWith("second")
    ? Promise.resolve(Response.json({ runs: [{ id: "new", status: "failed", outcome: "failed", failure_reason: "Current failure", created_at: 1 }] }))
    : new Promise<Response>((done) => { resolve = done; })));
  const { rerender } = render(<RoutinesList routines={[routine]} onChanged={() => {}} />);
  rerender(<RoutinesList routines={[{ ...routine, id: "second" }]} onChanged={() => {}} />);
  expect(await screen.findByText("Current failure")).toBeTruthy();
  resolve(Response.json({ runs: [{ id: "old", status: "failed", outcome: "failed", failure_reason: "Stale failure", created_at: 1 }] }));
  await waitFor(() => expect(screen.queryByText("Stale failure")).toBeNull());
});

it.each([
  ["daily", "15 9 * * *"], ["weekdays", "15 9 * * 1-5"], ["weekly", "15 9 * * 3"],
  ["monthly", "15 9 20 * *"], ["custom", "0 12 * * 6"],
] as const)("submits %s with the task, employee, target, timezone and paused state", async (preset, cron) => {
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ automation: { id: "routine" } }, { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);
  const onCreated = vi.fn();
  const source = { prompt: "qa-routine: weekly summary", customAgentId: "employee", executionTarget: { kind: "artifact-workspace" as const, workspaceName: "Reports", expectedDeliverables: ["report.md"] } };
  render(<RepeatRoutineDialog source={source} employees={[{ id: "employee", name: "Researcher" }]} onClose={() => {}} onCreated={onCreated} />);
  expect((screen.getByLabelText("Employee") as HTMLSelectElement).value).toBe("employee");
  fireEvent.change(screen.getByLabelText("Cadence"), { target: { value: preset } });
  if (preset === "custom") fireEvent.change(screen.getByLabelText(/^Cron expression/), { target: { value: "0 12 * * 6" } });
  else fireEvent.change(screen.getByLabelText("Time", { exact: true }), { target: { value: "09:15" } });
  if (preset === "weekly") fireEvent.change(screen.getByLabelText("Day", { exact: true }), { target: { value: "3" } });
  if (preset === "monthly") fireEvent.change(screen.getByLabelText("Date of month"), { target: { value: "20" } });
  fireEvent.change(screen.getByLabelText("Timezone"), { target: { value: "America/New_York" } });
  fireEvent.click(screen.getByLabelText("Enabled"));
  fireEvent.click(screen.getByRole("button", { name: "Create routine" }));
  await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
  expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual(expect.objectContaining({ ...source, name: source.prompt, enabled: false, skipWhilePending: true, triggers: [{ kind: "schedule", cron, timezone: "America/New_York" }] }));
});


it("submits an optional HTTPS watch with the schedule trigger", async () => {
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ automation: { id: "routine" } }, { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);
  render(<RepeatRoutineDialog source={{ prompt: "qa-routine: watch status" }} employees={[]} onClose={() => {}} onCreated={() => {}} />);
  fireEvent.change(screen.getByLabelText(/^Watch URL/) , { target: { value: "https://status.example.com/feed" } });
  fireEvent.click(screen.getByRole("button", { name: "Create routine" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  expect(JSON.parse(fetchMock.mock.calls[0]![1].body).triggers[0]).toMatchObject({
    kind: "schedule", watch: { kind: "url", url: "https://status.example.com/feed" },
  });
});

it("opens Repeat from a completed task", async () => {
  const onRepeat = vi.fn();
  render(<WorkView runs={[{ runId: "run", task: "Weekly summary", repoUrl: "https://github.com/acme/repo", baseBranch: "main", publishPullRequest: false, sandboxId: "sb", status: "completed", generation: 1, createdAt: 1, updatedAt: 2 }]} onRepeatTask={onRepeat} />);
  fireEvent.click(screen.getByRole("button", { name: /Weekly summary/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Repeat this…" }));
  expect(onRepeat).toHaveBeenCalledWith(expect.objectContaining({ task: "Weekly summary" }));
});

it("retains a legacy run's branch and employee, and keeps explicit artifact targets", () => {
  const run = { task: "Summary", repoUrl: "https://github.com/acme/repo", baseBranch: "release", customAgentId: "employee" };
  expect(routineSourceFromRun(run)).toEqual({ prompt: run.task, repoUrl: run.repoUrl, customAgentId: "employee", executionTarget: { kind: "repository", repoUrl: run.repoUrl, baseBranch: "release" } });
  expect(routineSourceFromRun({ ...run, baseBranch: " " }).executionTarget).toEqual({ kind: "repository", repoUrl: run.repoUrl, baseBranch: "main" });
  const target = { kind: "artifact-workspace" as const, workspaceName: "Reports", expectedDeliverables: ["report.md"] };
  expect(routineSourceFromRun({ ...run, repoUrl: "", executionTarget: target }).executionTarget).toEqual(target);
});

it("saves a verified delivery target for a scheduled routine and shows delivery receipts", async () => {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => init?.method === "PUT" ? Response.json({ automation: { id: "weekly" } }) : Response.json({ runs: [] }));
  vi.stubGlobal("fetch", fetchMock);
  const changed = vi.fn();
  render(<RoutinesList routines={[{ ...routine, id: "weekly", deliveryReceipts: [{ runId: "run-1", target: "slack:C0123", status: "skipped", detail: "The Slack channel is shared outside the workspace.", at: 1 }] }]} onChanged={changed} />);
  expect(screen.getByText("The Slack channel is shared outside the workspace.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit delivery" }));
  fireEvent.change(screen.getByLabelText("Where"), { target: { value: "email" } });
  fireEvent.change(screen.getByLabelText("Destination"), { target: { value: "not an address" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  expect(screen.getByRole("alert").textContent).toBe("Enter a valid email.");
  fireEvent.change(screen.getByLabelText("Destination"), { target: { value: "Owner@Example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  fireEvent.click(screen.getByRole("button", { name: "Save delivery" }));
  await waitFor(() => expect(changed).toHaveBeenCalledOnce());
  expect(fetchMock).toHaveBeenCalledWith("/api/automations/weekly/delivery", expect.objectContaining({
    method: "PUT", body: JSON.stringify({ delivery: [{ kind: "email", address: "owner@example.com" }] }),
  }));
});

it("lists upcoming reminders and cancels one", async () => {
  const reminder = { id: "rem_1", conversation: "web:user", text: "Check the invoice", dueAt: Date.UTC(2026, 11, 13, 9), onlyIfNoReply: true, createdAt: 1, createdBy: "agent", status: "scheduled" };
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => url === "/api/reminders"
    ? Response.json({ enabled: true, reminders: fetchMock.mock.calls.some(([, call]) => call?.method === "DELETE") ? [] : [reminder] })
    : Response.json({ ok: true, runs: [] }));
  vi.stubGlobal("fetch", fetchMock);
  render(<RoutinesList routines={[]} onChanged={() => {}} showReminders />);
  expect(await screen.findByText("Check the invoice")).toBeTruthy();
  expect(screen.getByText(/only if nobody replied/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel reminder: Check the invoice" }));
  await waitFor(() => expect(screen.queryByText("Check the invoice")).toBeNull());
  expect(fetchMock).toHaveBeenCalledWith("/api/reminders/rem_1", { method: "DELETE" });
});

it("creates a report routine from a written prompt, then saves its delivery", async () => {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => url === "/api/automations"
    ? Response.json({ automation: { id: "report" } }, { status: 201 })
    : Response.json({ automation: { id: "report" } }));
  vi.stubGlobal("fetch", fetchMock);
  const changed = vi.fn();
  render(<RoutinesList routines={[]} onChanged={changed} employees={[{ id: "employee", name: "Analyst" }]} />);
  fireEvent.click(screen.getByRole("button", { name: "New report routine" }));
  fireEvent.change(screen.getByLabelText("What should the report cover?"), { target: { value: "Summarize open support tickets" } });
  fireEvent.change(screen.getByLabelText("Cadence"), { target: { value: "weekdays" } });
  fireEvent.change(screen.getByLabelText("Destination"), { target: { value: "c0123abcd" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  fireEvent.click(screen.getByRole("button", { name: "Create routine" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  const created = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
  expect(created).toMatchObject({ prompt: "Summarize open support tickets", name: "Summarize open support tickets",
    executionTarget: { kind: "artifact-workspace", workspaceName: "Routine reports", expectedDeliverables: [] },
    triggers: [{ kind: "schedule", cron: "0 9 * * 1-5" }] });
  expect(fetchMock.mock.calls[1]).toEqual(["/api/automations/report/delivery", expect.objectContaining({ body: JSON.stringify({ delivery: [{ kind: "slack", channelId: "C0123ABCD" }] }) })]);
  expect(changed).toHaveBeenCalledOnce();
});

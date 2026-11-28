// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RoutinesList } from "./RoutinesView";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const routine = {
  id: "nightly",
  name: "Nightly report",
  prompt: "Summarise the repo",
  enabled: false,
  triggers: [{ kind: "schedule", cron: "0 9 * * *" }],
};

it("queues a test run, says it needs approval, and never claims it ran", async () => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") return Response.json({ ok: true, id: "nightly", approvalId: "approval-1", dryRun: true });
    if (url.endsWith("/nightly")) return Response.json({ runs: [], testRuns: [] });
    return Response.json({ automations: [routine] });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<RoutinesList routines={[routine]} onChanged={vi.fn()} />);
  await waitFor(() => expect(screen.getByText("Last run: Not run yet")).toBeTruthy());

  fireEvent.click(screen.getByRole("button", { name: "Start test run" }));

  expect(await screen.findByRole("status")).toHaveProperty(
    "textContent",
    "Test run queued. Approve it in Approvals to start it; every write stays blocked.",
  );
  expect(fetchMock).toHaveBeenCalledWith("/api/automations/nightly/test-run", { method: "POST" });
  // The routine history was loaded; a test run does not rewrite it locally.
  expect(screen.getByText("Last run: Not run yet")).toBeTruthy();
  expect(screen.queryByText(/Started|Completed/)).toBeNull();
});

it("reports a refused test run instead of pretending it queued", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) =>
    init?.method === "POST"
      ? Response.json({ error: "Automations are disabled globally." }, { status: 409 })
      : Response.json(url.endsWith("/nightly") ? { runs: [], testRuns: [] } : { automations: [] })));
  render(<RoutinesList routines={[routine]} onChanged={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Start test run" }));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Automations are disabled globally.");
  expect(screen.queryByRole("status")).toBeNull();
});

it("lists what each test run refused, and says when nothing was attempted", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    runs: [],
    testRuns: [
      { runId: "run-1", status: "completed", at: Date.UTC(2026, 10, 28, 10), blocked: [
        { kind: "repository_write", target: "POST /owner/repo/git-receive-pack", at: 1 },
        { kind: "pull_request", target: "https://github.com/owner/repo", at: 2 },
      ] },
      { runId: "run-2", status: "running", at: Date.UTC(2026, 10, 28, 11), blocked: [] },
    ],
  })));
  render(<RoutinesList routines={[routine]} onChanged={vi.fn()} />);

  expect(await screen.findByText(/Test run · Finished · 2 writes blocked/)).toBeTruthy();
  expect(screen.getByText(/Test run · Running · 0 writes blocked/)).toBeTruthy();

  const first = screen.getByText(/2 writes blocked/);
  fireEvent.click(first);
  expect(first.closest("details")?.open).toBe(true);
  expect(screen.getByText("POST /owner/repo/git-receive-pack")).toBeTruthy();
  expect(screen.getByText("https://github.com/owner/repo")).toBeTruthy();
  expect(screen.getAllByText(/not executed/)).toHaveLength(2);

  const second = screen.getByText(/0 writes blocked/);
  fireEvent.click(second);
  expect(screen.getByText("No writes were attempted, so nothing was blocked.")).toBeTruthy();
});

it("says a test run needs approval and refuses writes before anyone queues one", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ runs: [], testRuns: [] })));
  render(<RoutinesList routines={[routine]} onChanged={vi.fn()} />);
  await waitFor(() => expect(screen.getByText("Last run: Not run yet")).toBeTruthy());
  expect(screen.getByText(/A test run executes the routine once with every write refused and recorded/)).toBeTruthy();
  expect(screen.getByText(/starts only after you approve it in Approvals/)).toBeTruthy();
});

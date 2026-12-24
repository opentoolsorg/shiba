// @vitest-environment happy-dom
import type { TeamRoutine, TeamRoutineRun } from "@shiba/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { localTimeZone, scheduleText } from "../../team-routines";
import { ConfirmHost } from "../ui/ConfirmDialog";
import { TeamRoutines } from "./TeamRoutines";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const workspaceId = `ws_${"a".repeat(24)}`;
const zone = localTimeZone();
const run = (over: Partial<TeamRoutineRun> = {}): TeamRoutineRun => ({ id: "rrn_1", status: "ready", scheduledFor: 1, finishedAt: Date.now(), result: "Three **ideas**.", error: null, ...over });
const routine = (over: Partial<TeamRoutine> = {}): TeamRoutine => ({
  id: "rtn_1", employeeId: "cag-1", version: 3, name: "Post ideas", prompt: "Write three ideas.", mode: "weekdays", hour: 9, minute: 0, weekday: null, timezone: zone,
  enabled: true, nextRunAt: Date.UTC(2027, 0, 4, 9), pausedReason: null, runs: [], ...over,
});

/** A server that keeps the list. `refuse` answers the next change with a reason. */
function server(start: TeamRoutine[], canChange = true) {
  const state = { routines: start, refuse: "" };
  const calls: { method: string; path: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    if (method !== "GET") {
      calls.push({ method, path, body: init.body ? JSON.parse(String(init.body)) : undefined });
      if (state.refuse) return Response.json({ error: state.refuse }, { status: 409 });
    }
    return Response.json({ routines: state.routines, canChange });
  }));
  render(<><ConfirmHost /><TeamRoutines employeeId="cag-1" employeeName="Mia" workspaceId={workspaceId} /></>);
  return { state, calls };
}
const click = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
const set = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("the routines of an employee", () => {
  it("adds one at the reader's own time", async () => {
    const { calls } = server([]);
    await click("Add a routine");
    set("Name", " Post ideas ");
    set(/What should Mia do/, "Write three ideas.");
    set("Repeats", "weekly");
    set("Day", "5");
    set("Time", "16:30");
    await click("Save routine");
    await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
    expect(calls).toEqual([{ method: "POST", path: "/api/custom-agents/cag-1/team-routines", body: { name: "Post ideas", prompt: "Write three ideas.", mode: "weekly", hour: 16, minute: 30, weekday: 5, timezone: zone, enabled: true } }]);
  });

  it("shows the newest result, and why the last start gave none", async () => {
    server([routine({ enabled: false, nextRunAt: null, pausedReason: "This AI employee was archived.", runs: [run({ id: "2", status: "failed", result: null, error: "An owner needs to connect an AI key." }), run()] })]);
    const list = await screen.findByRole("list", { name: "Routines" });
    expect(list.textContent).toContain("Off.");
    expect(list.textContent).toContain("This AI employee was archived. Shiba turned the routine off.");
    expect(list.textContent).toContain("No result, just now. An owner needs to connect an AI key.");
    expect(within(list).getByText("ideas").tagName).toBe("STRONG");
  });

  it("runs, changes, turns off and deletes one", async () => {
    const { calls, state } = server([routine()]);
    await click("Run Post ideas now");
    await waitFor(() => expect(calls).toHaveLength(1));
    state.refuse = "Another person changed this routine. Load it again.";
    await waitFor(() => expect((screen.getByRole("button", { name: "Turn Post ideas off" }) as HTMLButtonElement).disabled).toBe(false));
    await click("Turn Post ideas off");
    expect((await screen.findByRole("alert")).textContent).toBe(state.refuse);
    await click("Edit Post ideas");
    set("Name", "Ideas");
    await click("Save routine");
    // The words stay in the form when the server refuses them.
    expect(within(screen.getByRole("form")).getByRole<HTMLInputElement>("textbox", { name: "Name" }).value).toBe("Ideas");
    await waitFor(() => expect(within(screen.getByRole("form")).getByRole("alert").textContent).toBe(state.refuse));
    state.refuse = "";
    await click("Cancel");
    await click("Delete Post ideas");
    await click("Delete routine");
    await waitFor(() => expect(calls).toHaveLength(4));
    const fields = { name: "Post ideas", prompt: "Write three ideas.", mode: "weekdays", hour: 9, minute: 0, weekday: null, timezone: zone, enabled: true };
    const at = "/api/custom-agents/cag-1/team-routines/rtn_1";
    expect(calls).toEqual([
      { method: "POST", path: `${at}/run`, body: {} },
      { method: "PATCH", path: at, body: { expectedVersion: 3, routine: { ...fields, enabled: false } } },
      { method: "PATCH", path: at, body: { expectedVersion: 3, routine: { ...fields, name: "Ideas" } } },
      { method: "DELETE", path: at, body: undefined },
    ]);
  });

  it("saves with the version that the form opened with, so another person's change is not overwritten", async () => {
    const { calls, state } = server([routine({ runs: [run({ id: "2" }), run({ status: "running", finishedAt: null, result: null })] })]);
    await click("Edit Post ideas");
    state.routines = [routine({ version: 4, prompt: "Ben's words.", enabled: false })];
    // The page reads fast while a run is open.
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3), { timeout: 9_000 });
    await click("Save routine");
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.body).toMatchObject({ expectedVersion: 3, routine: { prompt: "Write three ideas." } });
  }, 12_000);

  it("is only a view for a member, waits while a run is open, and is absent without routines", async () => {
    server([routine({ runs: [run({ status: "running", result: null, finishedAt: null })] })], false);
    expect((await screen.findByText("Working on it…")).getAttribute("role")).toBe("status");
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    server([], false);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: "Routines" })).toBeNull();
  });

  it("says when the first read fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "busy" }, { status: 500 })));
    render(<TeamRoutines employeeId="cag-1" employeeName="Mia" workspaceId={workspaceId} />);
    expect((await screen.findByRole("status")).textContent).toContain("The routines could not be loaded.");
  });

  it("names the time zone only when it is not the reader's", () => {
    expect(scheduleText({ ...routine(), mode: "weekly", weekday: 0, timezone: "Asia/Tokyo" }, "Asia/Tokyo")).toMatch(/^Every Sunday at 0?9:00/);
    expect(scheduleText({ ...routine(), mode: "daily", timezone: "Asia/Tokyo" }, "UTC")).toMatch(/^Every day at .*\(Asia\/Tokyo\)$/);
  });
});

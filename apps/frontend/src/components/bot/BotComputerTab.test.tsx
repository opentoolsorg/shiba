// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentDetailsPanel } from "../AgentDetailsPanel";
import { ConfirmHost } from "../ui/ConfirmDialog";

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Computer tab", () => {
  const agent = { id: "cag-1", slug: "scout", version: 1, config: { name: "Scout", instructions: "x" } } as never;
  /** `failure.status` is what each read of the saved files answers, until a test sets it to 0. */
  const open = async (level: string | null, failure = { status: 0 }) => {
    vi.stubGlobal("EventSource", undefined);
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    let files = [{ path: "reports/march.csv", bytes: 2_048 }, { path: "notes.md", bytes: 12 }];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input); calls.push({ url, init });
      if (url.includes("/governance/")) return Response.json({ level, grants: [] });
      if (url.includes("/files")) {
        const path = new URL(url, "https://shiba.test").searchParams.get("path");
        if (init?.method === "DELETE") {
          files = path ? files.filter((file) => file.path !== path) : [];
          if (failure.status === 409) failure.status = 0;
          return Response.json({ ok: true });
        }
        if (failure.status) return Response.json(failure.status === 409 ? { error: "The saved files of this employee are damaged." } : { ok: false, error: "not_found" }, { status: failure.status });
        return Response.json({ files, updatedAt: 1 });
      }
      if (url.endsWith("/browser")) return Response.json(init?.method === "POST" ? { state: "paused", controlling: true } : { state: "live", url: "https://a.example/", image: "iVBORw0KGgo=", width: 1000, height: 700 });
      if (url.includes("/screen")) return Response.json({ ok: true, control: "agent", screenshotBase64: "iVBORw0KGgo=" });
      return Response.json({ files: [], tools: [], grants: [] });
    }));
    const view = (status: "running" | "completed") => <><ConfirmHost /><AgentDetailsPanel agent={agent} workspaceId={level ? "ws_0123456789abcdef01234567" : undefined} onClose={vi.fn()} onEdit={vi.fn()}
      runs={[{ runId: "run_1", status, task: "t", createdAt: 1, updatedAt: 2, computer: true, sessionId: "s1" }]} /></>;
    const { rerender } = render(view("running"));
    finishRun = async (added) => { files = [...files, { path: added, bytes: 1 }]; rerender(view("completed")); await tick(50); };
    fireEvent.click(screen.getByRole("tab", { name: "Computer" }));
    await act(async () => { await vi.dynamicImportSettled(); }); await tick(50); await tick(50);
    return calls;
  };
  const answer = async (name: "Remove" | "Keep") => { await tick(50); fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name })); await tick(500); };
  let finishRun: (added: string) => Promise<void>;
  it("shows browser and desktop together, and takes control as the employee's helper", async () => {
    const calls = await open(null);
    expect(screen.getByRole("img", { name: "Browser viewport" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Live view of the run desktop" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record demo" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Take over" })); await tick(0);
    expect(screen.getByText("You’re in control. Scout is paused.")).toBeTruthy();
    expect(calls.find((c) => c.init?.method === "POST" && c.url === "/api/custom-agents/cag-1/browser")?.init?.body).toBe('{"action":"takeover"}');
    expect(calls.some((c) => c.url === "/api/runs/run_1/screen?session=s1")).toBe(true);
  });
  it("sends the workspace for a manager", async () => {
    const calls = await open("manage");
    expect(new Headers(calls.find((c) => c.url.endsWith("/browser"))?.init?.headers).get("X-Shiba-Workspace")).toBe("ws_0123456789abcdef01234567");
  });
  it("does not ask for the browser when the person cannot manage the employee", async () => {
    const calls = await open("chat");
    expect(calls.some((c) => c.url.endsWith("/browser"))).toBe(false);
    expect(screen.getByText(/Only people who manage this employee/)).toBeTruthy();
  });
  it("lists the saved files, and asks before it removes one or all of them", async () => {
    const calls = await open(null);
    const removed = () => calls.filter((call) => call.init?.method === "DELETE").map((call) => call.url);
    expect(screen.getByRole("link", { name: "reports/march.csv" }).getAttribute("href")).toBe("/api/custom-agents/cag-1/files?path=reports%2Fmarch.csv");
    expect(screen.getByText("2 KB")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove notes.md" })); await answer("Keep");
    expect(removed()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Remove notes.md" })); await answer("Remove");
    expect(screen.queryByText("notes.md")).toBeNull();
    expect(removed()).toEqual(["/api/custom-agents/cag-1/files?path=notes.md"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove all…" })); await answer("Remove");
    expect(removed()).toHaveLength(2);
    expect(screen.getByText(/No saved files yet/)).toBeTruthy();
  });
  it("can remove all files when the set cannot be read", async () => {
    await open(null, { status: 409 });
    expect(screen.getByRole("alert").textContent).toContain("damaged");
    fireEvent.click(screen.getByRole("button", { name: "Remove all…" })); await answer("Remove");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(/No saved files yet/)).toBeTruthy();
  });
  it.each([401, 404, 503])("offers another try, not a removal, when the first read answers %s", async (status) => {
    const failure = { status };
    await open(null, failure);
    expect(screen.getByRole("alert").textContent).toMatch(status === 401 ? /Sign in again/ : /could not be read/);
    expect(document.body.textContent).not.toContain("not_found");
    expect(screen.queryByRole("button", { name: "Remove all…" })).toBeNull();
    failure.status = 0;
    fireEvent.click(screen.getByRole("button", { name: "Try again" })); await tick(50);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("link", { name: "notes.md" })).toBeTruthy();
  });
  it("drops a removed file from the list also when the next read fails", async () => {
    const failure = { status: 0 };
    await open(null, failure);
    failure.status = 503;
    fireEvent.click(screen.getByRole("button", { name: "Remove notes.md" })); await answer("Remove");
    expect(screen.queryByRole("link", { name: "notes.md" })).toBeNull();
    expect(screen.getByRole("link", { name: "reports/march.csv" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
  it("reads the saved files again when a run ends", async () => {
    await open(null);
    expect(screen.queryByRole("link", { name: "new.md" })).toBeNull();
    await finishRun("new.md");
    expect(screen.getByRole("link", { name: "new.md" })).toBeTruthy();
  });
  it("shows no saved files in a team, because team tasks run in shared rooms", async () => {
    const calls = await open("manage");
    expect(calls.some((call) => call.url.includes("/files"))).toBe(false);
    expect(screen.getByText(/Files end with the run/)).toBeTruthy();
  });
});

// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useNeedsYouSources } from "./needs-you";

const TEAM = `ws_${"a".repeat(24)}`;
const problem = (id: string, kind: string, target: Record<string, string>) => ({ id, kind, target, severity: "critical", state: "failed", title: id, detail: "", createdAt: 1, updatedAt: 1 });
const PROBLEMS = [
  problem("approval", "approval", { surface: "approvals" }),
  problem("automation", "automation", { surface: "automations", automationId: "a1" }),
  problem("delegation", "delegation", { surface: "threads", roomId: "r1", handoffId: "h1" }),
  problem("run", "orphaned-run", { surface: "work", runId: "run_1" }),
  problem("computer", "orphaned-process", { surface: "activity" }),
];

function stub(answers: { problems?: () => Response; questions?: () => Response; requests?: () => Response } = {}) {
  const calls: Array<{ path: string; workspace: string | null; method: string }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    calls.push({ path, workspace: new Headers(init?.headers).get("X-Shiba-Workspace"), method: init?.method ?? "GET" });
    if (path === "/api/operational-inbox") return (answers.problems ?? (() => Response.json({ items: PROBLEMS, counts: {}, truncated: false, generatedAt: 1 })))();
    if (path === "/api/needs-you") return (answers.questions ?? (() => Response.json({ questions: [{ runId: "r", askId: "a", prompt: "Which?", updatedAt: 1 }, { broken: true }] })))();
    return (answers.requests ?? (() => Response.json({ approvals: [
      { approvalId: "open", employeeId: "e", actorId: "p", action: "x", payload: {}, expiresAt: Date.now() + 60_000 },
      { approvalId: "old", employeeId: "e", actorId: "p", action: "x", payload: {}, expiresAt: 1 },
      { approvalId: "mcp", employeeId: "e", employeeContext: { employeeId: "e" }, actorId: "p", action: "x", payload: {}, expiresAt: Date.now() + 60_000 },
    ] })))();
  }));
  return calls;
}
const unavailable = () => Response.json({ error: "no" }, { status: 503 });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("useNeedsYouSources", () => {
  it("reads the selected workspace only, and lists only what opens there", async () => {
    const calls = stub();
    const { result, rerender } = renderHook(({ workspaceId }) => useNeedsYouSources(true, workspaceId, "p", true), { initialProps: { workspaceId: "" } });
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.problems.map((item) => item.id)).toEqual(["automation", "delegation", "run", "computer"]);
    expect(result.current.requests.map((item) => item.approvalId)).toEqual(["open", "mcp"]);
    expect(result.current.questions).toHaveLength(1);
    expect(calls.every((call) => call.workspace === null && call.method === "GET")).toBe(true);
    calls.length = 0;
    rerender({ workspaceId: TEAM });
    // Rows of the other workspace never show under the new one.
    expect(result.current).toMatchObject({ loading: true, problems: [], questions: [], requests: [] });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.problems.map((item) => item.id)).toEqual(["delegation", "run"]);
    expect(result.current.requests.map((item) => item.approvalId)).toEqual(["open"]);
    expect(calls.every((call) => call.workspace === TEAM)).toBe(true);
  });

  it("does not read questions about runs for an account that cannot own one", async () => {
    const calls = stub({ questions: () => Response.json({ error: "no" }, { status: 403 }) });
    const { result } = renderHook(() => useNeedsYouSources(true, TEAM, "p", true, false));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.failed).toEqual([]);
    expect(result.current.problems.map((item) => item.id)).toEqual(["delegation", "run"]);
    expect(calls.map((call) => call.path)).toEqual(["/api/employee-tools/approvals", "/api/operational-inbox"]);
  });

  it("names a source that failed and keeps its last rows", async () => {
    let problems = () => Response.json({ items: PROBLEMS, counts: {}, truncated: false, generatedAt: 1 });
    stub({ problems: () => problems() });
    const { result } = renderHook(() => useNeedsYouSources(true, "", "p", true));
    await waitFor(() => expect(result.current.problems).toHaveLength(4));
    problems = unavailable;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.failed).toEqual(["problems"]));
    expect(result.current.problems).toHaveLength(4);
  });

  it("names the parts of the problem list that the server could not read", async () => {
    stub({ problems: () => Response.json({ items: [], counts: {}, truncated: true, incomplete: true, incompleteSources: ["approvals", "automations", "orchestrators"], generatedAt: 1 }) });
    const personal = renderHook(() => useNeedsYouSources(true, "", "p", true));
    await waitFor(() => expect(personal.result.current.failed).toEqual(["automations", "runs"]));
    expect(personal.result.current.truncated).toBe(true);
    const team = renderHook(() => useNeedsYouSources(true, TEAM, "p", true));
    await waitFor(() => expect(team.result.current.failed).toEqual(["runs"]));
  });

  it("reads nothing while it is off, and lets another page load first", async () => {
    vi.useFakeTimers();
    const calls = stub();
    const { rerender } = renderHook(({ enabled }) => useNeedsYouSources(enabled, "", "p", false), { initialProps: { enabled: false } });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(calls).toEqual([]);
    rerender({ enabled: true });
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(calls).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(calls).toHaveLength(3);
  });
});

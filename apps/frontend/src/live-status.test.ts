// @vitest-environment happy-dom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearSharedGets, fetchSharedGet, mergeSpineEvents, sharedGetGeneration, type SpineEventWire, useAgentsDirectory, useSetupStatus } from "./live-status";

const event = (seq: number, at: number, kind = "run.progress", status?: string): SpineEventWire => ({
  seq,
  at,
  commandId: `c${seq}`,
  kind,
  runId: "r1",
  ...(status ? { payload: { status } } : {}),
});

describe("execution event merge", () => {
  it("drops stale replays, deduplicates overlap, and keeps the latest same-sequence state", () => {
    const merged = mergeSpineEvents(
      [event(2, 20, "run.failed", "unknown"), event(3, 30)],
      [event(1, 10), event(2, 19, "run.failed", "error"), event(3, 30), event(4, 40)],
    );
    expect(merged.map((item) => item.seq)).toEqual([1, 2, 3, 4]);
    expect(merged[1]?.payload?.status).toBe("unknown");
  });

  it("bounds the retained timeline window", () => {
    expect(mergeSpineEvents([], [event(1, 1), event(2, 2), event(3, 3)], 2).map((e) => e.seq)).toEqual([2, 3]);
  });
});

describe("shared GET coalescing", () => {
  const ok = () => Promise.resolve(new Response(JSON.stringify({ ok: true })));
  let fetcher: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    fetcher = vi.fn(ok);
    vi.stubGlobal("fetch", fetcher);
  });
  afterEach(async () => {
    await vi.advanceTimersByTimeAsync(2_000);
    clearSharedGets();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("joins concurrent calls and calls that land just after the read settled", async () => {
    const [a, b] = await Promise.all([fetchSharedGet("/api/tasks"), fetchSharedGet("/api/tasks")]);
    await vi.advanceTimersByTimeAsync(100);
    const c = await fetchSharedGet("/api/tasks");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await a.json()).toEqual(await b.json());
    expect(await c.json()).toEqual({ ok: true });
  });

  it("never serves a new generation from an older read, even right after it settled", async () => {
    await fetchSharedGet("/api/runs?view=summary", undefined, { generation: sharedGetGeneration("refresh", 0) });
    await vi.advanceTimersByTimeAsync(50);
    await fetchSharedGet("/api/runs?view=summary", undefined, { generation: sharedGetGeneration("refresh", 1) });
    expect(fetcher).toHaveBeenCalledTimes(2);
    await fetchSharedGet("/api/runs?view=summary", undefined, { generation: sharedGetGeneration("refresh", 1) });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("treats an explicit refresh query as a different read", async () => {
    await fetchSharedGet("/api/tasks?refresh=0");
    await vi.advanceTimersByTimeAsync(300);
    await fetchSharedGet("/api/tasks?refresh=1");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("treats session=default as the unscoped read but keeps other sessions and workspaces apart", async () => {
    await fetchSharedGet("/api/runs?view=summary");
    await fetchSharedGet("/api/runs?session=default&view=summary");
    expect(fetcher).toHaveBeenCalledTimes(1);
    await fetchSharedGet("/api/runs?session=abc&view=summary");
    await fetchSharedGet("/api/runs?view=summary", undefined, { headers: { "X-Shiba-Workspace": "ws_1" } });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[2]?.[1]).toMatchObject({ headers: { "X-Shiba-Workspace": "ws_1" } });
  });

  it("reads fresh once the reuse window has passed", async () => {
    await fetchSharedGet("/api/approvals");
    await vi.advanceTimersByTimeAsync(600);
    await fetchSharedGet("/api/approvals");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("never reuses a failed read", async () => {
    fetcher.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    await fetchSharedGet("/api/approvals");
    await fetchSharedGet("/api/approvals");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("a caller's abort detaches only that caller", async () => {
    const controller = new AbortController();
    const aborted = fetchSharedGet("/api/agents", controller.signal);
    const other = fetchSharedGet("/api/agents");
    controller.abort();
    await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
    expect((await other).ok).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("setup status hook sharing", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shares the mount read between hooks and reads again on an explicit reload right after", async () => {
    const fetcher = vi.fn(async () => Response.json({ ready: true }));
    vi.stubGlobal("fetch", fetcher);
    const first = renderHook(() => useSetupStatus());
    const second = renderHook(() => useSetupStatus());
    await waitFor(() => expect(first.result.current.state.kind === "data" && second.result.current.state.kind === "data").toBe(true));
    expect(fetcher).toHaveBeenCalledTimes(1);
    act(() => first.result.current.reload());
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  });
});

describe("setup status instances", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("never lets one instance's reload join another's, so a reload after a write reads the new value", async () => {
    let version = 0;
    const fetcher = vi.fn(async () => Response.json({ version }));
    vi.stubGlobal("fetch", fetcher);
    const a = renderHook(() => useSetupStatus());
    const b = renderHook(() => useSetupStatus());
    const shown = (hook: typeof a) => (hook.result.current.state.kind === "data" ? (hook.result.current.state.data as unknown as { version: number }).version : null);
    await waitFor(() => expect(shown(a) === 0 && shown(b) === 0).toBe(true));
    act(() => a.result.current.reload());
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(a.result.current.inFlight).toBe(false));
    version = 1;
    act(() => b.result.current.reload());
    await waitFor(() => expect(shown(b)).toBe(1));
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

describe("agents directory view-entry reload", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("skips a reload right behind the mount read, but an explicit reload always reads again", async () => {
    const fetcher = vi.fn(async () => Response.json({ agents: [], principals: [] }));
    vi.stubGlobal("fetch", fetcher);
    const { result } = renderHook(() => useAgentsDirectory());
    await waitFor(() => expect(result.current.state.kind).toBe("data"));
    act(() => result.current.revalidate());
    expect(fetcher).toHaveBeenCalledTimes(1);
    act(() => result.current.reload());
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  });

  it("reloads once the last read is older than the join window", async () => {
    const fetcher = vi.fn(async () => Response.json({ agents: [], principals: [] }));
    vi.stubGlobal("fetch", fetcher);
    const { result } = renderHook(() => useAgentsDirectory());
    await waitFor(() => expect(result.current.state.kind).toBe("data"));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 600)); });
    act(() => result.current.revalidate());
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  });

  it("does nothing while the hook is off, so its first read still joins the other boot loaders", async () => {
    let release!: () => void;
    const fetcher = vi.fn(async () => {
      await new Promise<void>((resolve) => { release = resolve; });
      return Response.json({ agents: [], principals: [] });
    });
    vi.stubGlobal("fetch", fetcher);
    const { result, rerender } = renderHook(({ enabled }) => useAgentsDirectory(enabled), { initialProps: { enabled: false } });
    act(() => result.current.revalidate());
    void fetchSharedGet("/api/agents");
    rerender({ enabled: true });
    await act(async () => { release(); });
    await waitFor(() => expect(result.current.state.kind).toBe("data"));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("shared GET generations", () => {
  it("starts unnamed, so first loads join, and names later ones per caller so counters never match by coincidence", () => {
    expect(sharedGetGeneration("refresh", 0)).toBeUndefined();
    expect(sharedGetGeneration("reload", 0)).toBeUndefined();
    expect(sharedGetGeneration("refresh", 1)).not.toBe(sharedGetGeneration("reload", 1));
  });
});

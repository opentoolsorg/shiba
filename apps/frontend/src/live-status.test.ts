// @vitest-environment happy-dom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearSharedGets, fetchSharedGet, mergeSpineEvents, type SpineEventWire, useSetupStatus } from "./live-status";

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
    await fetchSharedGet("/api/runs?view=summary", undefined, { generation: "refresh:0" });
    await vi.advanceTimersByTimeAsync(50);
    await fetchSharedGet("/api/runs?view=summary", undefined, { generation: "refresh:1" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    await fetchSharedGet("/api/runs?view=summary", undefined, { generation: "refresh:1" });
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

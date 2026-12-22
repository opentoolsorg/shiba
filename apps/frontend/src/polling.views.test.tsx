// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react";
import type { JSX } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HarnessSessionPanel } from "./components/HarnessSessionPanel";
import { RemoteAccessView } from "./components/RemoteAccessView";
import { useRoutines } from "./components/RoutinesView";
import { SlackSyncSection } from "./components/settings/SlackSyncSection";
import { TeamsSyncSection } from "./components/settings/TeamsSyncSection";
import { POLL_REQUEST_TIMEOUT_MS } from "./polling";

function Routines(): null {
  useRoutines(true);
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  // The real timeout signal runs on a clock that fake timers do not move.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("The request timed out.", "TimeoutError")), ms);
    return controller.signal;
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const views: [string, () => JSX.Element][] = [
  ["/api/computers/harness", () => <HarnessSessionPanel enabled />],
  ["/api/computers", () => <RemoteAccessView />],
  ["/api/automations", () => <Routines />],
  ["/api/slack/sync", () => <SlackSyncSection workspaceId="ws_1" />],
  ["/api/teams/sync", () => <TeamsSyncSection workspaceId="ws_1" />],
];

it.each(views)("reads %s again after a request that never answers", async (path, view) => {
  let reads = 0;
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    if (url !== path) return Promise.resolve(Response.json({ computers: [], rooms: [] }));
    reads += 1;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
  }));
  render(view());
  await act(async () => { await vi.advanceTimersByTimeAsync(POLL_REQUEST_TIMEOUT_MS - 1); });
  expect(reads).toBe(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(30_001); });
  expect(reads).toBeGreaterThan(1);
});

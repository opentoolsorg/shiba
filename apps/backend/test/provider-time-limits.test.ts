import { afterEach, expect, it, vi } from "vitest";
import { exchangeDeviceCode, pollDeviceOnce, refreshDeviceTokens, requestDeviceCode } from "../src/chatgpt/device-auth.js";
import { fetchDiscovery } from "../src/chatgpt/siwc-oauth.js";
import { refreshAntigravityToken } from "../src/provider-oauth/antigravity.js";
import { pollCursorOnce, refreshCursorToken } from "../src/provider-oauth/cursor.js";
import { discoverXaiEndpoints, refreshXaiToken } from "../src/provider-oauth/xai.js";
import { fetchAgentsMd } from "../src/review/agents-md.js";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const silent: Record<string, [number, () => Promise<unknown>]> = {
  "ChatGPT device code": [10_000, () => requestDeviceCode(fetch)],
  "ChatGPT device poll": [10_000, () => pollDeviceOnce(fetch, { deviceAuthId: "d", userCode: "u" })],
  "ChatGPT token exchange": [30_000, () => exchangeDeviceCode(fetch, "code", "verifier")],
  "ChatGPT token refresh": [30_000, () => refreshDeviceTokens(fetch, "refresh")],
  "ChatGPT discovery": [10_000, () => fetchDiscovery("https://auth.example.test/discovery")],
  "Antigravity token refresh": [30_000, () => refreshAntigravityToken({ clientId: "c", clientSecret: "s" }, "refresh")],
  "Cursor poll": [10_000, () => pollCursorOnce("uuid", "verifier")],
  "Cursor token refresh": [30_000, () => refreshCursorToken("refresh")],
  "xAI discovery": [10_000, () => discoverXaiEndpoints()],
  "xAI token refresh": [30_000, () => refreshXaiToken("refresh", "https://auth.x.ai/token")],
  "GitHub AGENTS.md": [10_000, () => fetchAgentsMd("acme", "repo", "token")],
};

it.each(Object.entries(silent))("%s: ends when the provider never answers", async (_name, [limit, call]) => {
  vi.useFakeTimers();
  // The runtime's own timeout does not follow the fake clock.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), ms);
    return controller.signal;
  });
  vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
  }));
  let ended = false;
  const done = call().catch((error: unknown) => error).finally(() => { ended = true; });
  await vi.advanceTimersByTimeAsync(limit - 1);
  expect(ended).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(ended).toBe(true);
  expect(await done).toBeInstanceOf(Error);
});

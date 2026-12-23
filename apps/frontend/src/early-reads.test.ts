import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { confirmEarlyReads, dropEarlyReads, fetchEarly } from "./early-reads";

const account = "owner@example.com";
const team = `ws_${"a".repeat(24)}`;
const holder = globalThis as { __shibaEarlyReads?: unknown };
const fetcher = vi.fn(async () => new Response("asked again"));
const text = async (path: string, init?: RequestInit) => (await fetchEarly(path, init)).text();

/** The page script sent `reads` for `account` at `createdAt`. */
function early(reads: Record<string, Promise<Response>>, createdAt = Date.now()) {
  holder.__shibaEarlyReads = { createdAt, account, reads };
}
const answer = (body: string, status = 200) => Promise.resolve(new Response(body, { status }));

beforeEach(() => {
  fetcher.mockClear();
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => {
  dropEarlyReads();
  vi.unstubAllGlobals();
});

it("uses an early answer once, after the session check names the same account", async () => {
  early({ "/api/sessions": answer("early") });
  expect(await text("/api/sessions")).toBe("asked again");
  confirmEarlyReads(account);
  expect(await text("/api/sessions")).toBe("early");
  expect(await text("/api/sessions")).toBe("asked again");
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("never uses the answer of another account, also when that account is checked later", async () => {
  early({ "/api/sessions": answer("early") });
  confirmEarlyReads("other@example.com");
  expect(await text("/api/sessions")).toBe("asked again");
  confirmEarlyReads(account);
  expect(await text("/api/sessions")).toBe("asked again");
});

it("keeps the answers of a team and of the personal workspace apart", async () => {
  early({ [`/api/custom-agents@${team}`]: answer("team") });
  confirmEarlyReads(account);
  expect(await text("/api/custom-agents")).toBe("asked again");
  expect(await text("/api/custom-agents", { headers: { "X-Shiba-Workspace": `ws_${"b".repeat(24)}` } })).toBe("asked again");
  expect(await text("/api/custom-agents", { headers: { "X-Shiba-Workspace": team } })).toBe("team");
});

it("never answers a write", async () => {
  early({ "/api/workspaces": answer("early") });
  confirmEarlyReads(account);
  expect(await text("/api/workspaces", { method: "POST" })).toBe("asked again");
});

it.each([
  ["was refused", () => answer("no", 403)],
  ["ran out of time before its body was read", () => answer("late").then((response) => {
    // The page script's time limit also ends a body that nobody has read yet.
    vi.spyOn(response, "arrayBuffer").mockRejectedValue(new DOMException("timed out", "TimeoutError"));
    vi.spyOn(response, "text").mockRejectedValue(new DOMException("timed out", "TimeoutError"));
    return response;
  })],
  ["did not arrive", () => { const lost = Promise.reject(new TypeError("offline")); lost.catch(() => {}); return lost; }],
])("asks again when the early read %s", async (_name, read) => {
  early({ "/api/sessions": read() });
  confirmEarlyReads(account);
  expect(await text("/api/sessions")).toBe("asked again");
});

it("gives no early answer to a caller that stopped its request, before or during the wait", async () => {
  const stopped = vi.fn(async (_path: string, init?: RequestInit) => { init?.signal?.throwIfAborted(); return new Response("asked again"); });
  vi.stubGlobal("fetch", stopped);
  early({ "/api/sessions": answer("early") });
  confirmEarlyReads(account);
  await expect(fetchEarly("/api/sessions", { signal: AbortSignal.abort() })).rejects.toThrow();
  const caller = new AbortController();
  const waiting = fetchEarly("/api/sessions", { signal: caller.signal });
  caller.abort();
  await expect(waiting).rejects.toThrow();
});

it("does not use an answer that is too old, or one from before a drop", async () => {
  early({ "/api/sessions": answer("old") }, Date.now() - 16_000);
  confirmEarlyReads(account);
  expect(await text("/api/sessions")).toBe("asked again");
  early({ "/api/sessions": answer("dropped") });
  confirmEarlyReads(account);
  dropEarlyReads();
  expect(await text("/api/sessions")).toBe("asked again");
});

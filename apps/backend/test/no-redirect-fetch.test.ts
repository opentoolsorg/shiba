import { describe, expect, it, vi } from "vitest";
import { fetchNoRedirect, RedirectRejectedError } from "../src/no-redirect-fetch.js";

describe("fetchNoRedirect", () => {
  it("asks for manual redirects, never the workerd-unsupported error mode", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe("manual");
      return new Response("ok", { status: 200 });
    });
    const response = await fetchNoRedirect(fetchImpl as unknown as typeof fetch, "https://example.com/x", { redirect: "follow" });
    expect(response.status).toBe(200);
  });

  it.each([301, 302, 303, 307, 308])("rejects a %i redirect without following it", async (status) => {
    const fetchImpl = vi.fn(async () => new Response(null, { status, headers: { location: "https://evil.example/" } }));
    await expect(fetchNoRedirect(fetchImpl as unknown as typeof fetch, "https://example.com/x")).rejects.toBeInstanceOf(RedirectRejectedError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("passes non-redirect statuses through for callers to classify", async () => {
    const fetchImpl = async () => new Response("no", { status: 401 });
    expect((await fetchNoRedirect(fetchImpl as unknown as typeof fetch, "https://example.com/x")).status).toBe(401);
  });
});

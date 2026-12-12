import { afterEach, describe, expect, it, vi } from "vitest";
import { isPublicPersonalRepository } from "../src/personal-execution-store.js";

const REPO = "https://github.com/opentoolsorg/shiba";

describe("isPublicPersonalRepository", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("fetches with a manual redirect mode and accepts a public repository", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ private: false, html_url: REPO }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await isPublicPersonalRepository(REPO)).toBe(true);
    expect(fetchMock.mock.calls[0]![1]?.redirect).toBe("manual");
  });

  it("treats a redirect as not public instead of following it", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 301, headers: { Location: "https://api.github.com/repositories/1" } }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await isPublicPersonalRepository(REPO)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

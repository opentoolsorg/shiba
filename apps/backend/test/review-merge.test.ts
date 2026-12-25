import { describe, expect, it, vi } from "vitest";
import { mergePullRequest } from "../src/review/merge.js";
import { heldTimeLimit, stalledAnswer } from "./fixtures/stalled-service.js";

describe("mergePullRequest", () => {
  it("PUTs merge with expected head sha", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ merged: true, sha: "deadbeef" }), { status: 200 });
    });
    const result = await mergePullRequest(
      { owner: "acme", repo: "widgets", number: 2, expectedHeadSha: "a".repeat(40), mergeMethod: "squash" },
      "token",
      { fetchImpl, apiBase: "https://api.example.com" },
    );
    expect(result.merged).toBe(true);
    expect(calls[0]?.init?.method).toBe("PUT");
    const body = JSON.parse(String(calls[0]?.init?.body)) as { sha: string; merge_method: string };
    expect(body.merge_method).toBe("squash");
    expect(body.sha).toHaveLength(40);
  });

  it.each(["headers", "body"] as const)("reports an unknown outcome when the time limit ends before the %s arrive", async (part) => {
    const limit = heldTimeLimit();
    const fetchImpl = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      queueMicrotask(limit.end);
      return stalledAnswer(init, part);
    });
    try {
      await expect(mergePullRequest(
        { owner: "acme", repo: "widgets", number: 2, expectedHeadSha: "a".repeat(40) },
        "token",
        { fetchImpl, apiBase: "https://api.example.com" },
      )).rejects.toMatchObject({ code: "outcome_unknown", message: expect.stringContaining("may have succeeded") });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(limit.timeout).toHaveBeenCalledWith(30_000);
    } finally {
      limit.timeout.mockRestore();
    }
  });

  it.each([
    [502, "no", "outcome_unknown"],
    [408, "no", "outcome_unknown"],
    [200, "", "outcome_unknown"],
    [200, "<html>", "outcome_unknown"],
    [200, '{"merged":false}', "outcome_unknown"],
    [405, "no", undefined],
  ] as const)("reports an HTTP %s answer with the body %j as %s and sends no second merge", async (status, body, code) => {
    const fetchImpl = vi.fn(async () => new Response(body, { status }));
    const failure = await mergePullRequest(
      { owner: "acme", repo: "app", number: 7, expectedHeadSha: "a".repeat(40) },
      "token",
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as { code?: string }).code).toBe(code);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects owner names that would alter the request path", async () => {
    await expect(
      mergePullRequest(
        { owner: "acme/extra", repo: "widgets", number: 2, expectedHeadSha: "a".repeat(40) },
        "token",
        { fetchImpl: vi.fn(), apiBase: "https://api.example.com" },
      ),
    ).rejects.toThrow(/owner/i);
  });
});

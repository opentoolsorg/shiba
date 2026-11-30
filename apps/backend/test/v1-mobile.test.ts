import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import type { V1Context } from "../src/v1/context.js";
import { handleMobileV1 } from "../src/v1/mobile.js";

function fixture(path: string, run: unknown) {
  const request = new Request(`https://worker.test${path}`);
  const forward = vi.fn(async () => Response.json({ run }));
  const ctx: V1Context = {
    request,
    url: new URL(request.url),
    env: {} as Env,
    forward,
    principal: { principal: "test", orgId: "org", scopes: ["api:read", "api:write"] },
  };
  return { ctx, forward };
}

describe("v1 mobile artifact facade", () => {
  it("lists bounded deliverable metadata without exposing storage internals", async () => {
    const { ctx, forward } = fixture("/api/v1/threads/thread%201/artifacts", {
      deliverables: [
        { path: "out/report.md", mediaType: "text/markdown", bytes: 12, sha256: "a".repeat(64), artifactId: "art1", version: 2, sourceRunId: "run1" },
        { path: "bad", mediaType: "text/plain", bytes: 1, sha256: "not-a-digest" },
      ],
    });
    const response = await handleMobileV1(ctx);
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({
      ok: true,
      threadId: "thread 1",
      artifacts: [{ index: 0, path: "out/report.md", mediaType: "text/markdown", bytes: 12, sha256: "a".repeat(64), artifactId: "art1", version: 2, sourceRunId: "run1" }],
    });
    expect(forward).toHaveBeenCalledWith("GET", "/api/runs/thread%201");
  });

  it("rejects invalid artifact indexes before delegating", async () => {
    const request = new Request("https://worker.test/api/v1/threads/t1/artifacts/9/content");
    const ctx: V1Context = { request, url: new URL(request.url), env: {} as Env, forward: vi.fn(), principal: { principal: "test", orgId: "org", scopes: ["api:read"] } };
    const response = await handleMobileV1(ctx);
    expect(response?.status).toBe(400);
    expect(await response?.json()).toEqual({ ok: false, error: "invalid_artifact_index" });
  });
});

import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import type { V1Context } from "../src/v1/context.js";

const approvalCalls: Array<{ path: string; body?: Record<string, unknown> }> = [];

vi.mock("../src/approvals-routes.js", () => ({
  handleApprovals: vi.fn(async (request: Request) => {
    approvalCalls.push({
      path: new URL(request.url).pathname,
      ...(request.method === "POST" ? { body: await request.clone().json() as Record<string, unknown> } : {}),
    });
    return Response.json({ result: "approved" });
  }),
}));

import { handleMobileV1 } from "../src/v1/mobile.js";
import { v1ApprovalDecisionRequestSchema } from "@shiba/shared";

function ctx(body: unknown): V1Context {
  const request = new Request("https://worker.test/api/v1/approvals/appr-1/decision", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    request,
    url: new URL(request.url),
    env: {} as Env,
    forward: vi.fn(),
    principal: { principal: "owner@example.com", orgId: "org", scopes: ["api:write"] },
  };
}

describe("v1 mobile approval decision hash contract", () => {
  it("schema accepts and forwards expectedInputHash", async () => {
    approvalCalls.length = 0;
    const expectedInputHash = "a".repeat(64);
    const input = { threadKey: "default", approved: true, expectedInputHash };
    expect(v1ApprovalDecisionRequestSchema.safeParse(input).success).toBe(true);
    const response = await handleMobileV1(ctx(input));
    expect(response?.status).toBe(200);
    expect(approvalCalls).toEqual([{ path: "/api/approvals", body: { ...input, approvalId: "appr-1" } }]);
  });

  it("omits no hash itself and rejects malformed hashes before forwarding", async () => {
    approvalCalls.length = 0;
    const validWithoutHash = await handleMobileV1(ctx({ threadKey: "default", approved: true }));
    expect(validWithoutHash?.status).toBe(200);
    expect(approvalCalls.at(-1)?.body).toEqual({ threadKey: "default", approved: true, approvalId: "appr-1" });

    const malformed = await handleMobileV1(ctx({ threadKey: "default", approved: true, expectedInputHash: "not-a-hash" }));
    expect(malformed?.status).toBe(400);
    expect(await malformed?.json()).toEqual({ ok: false, error: "invalid_body" });
    expect(approvalCalls).toHaveLength(1);
  });
});

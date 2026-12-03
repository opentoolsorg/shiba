import { expect, it, vi } from "vitest";

// Regression coverage for the two approval-hash defects found in the
// integrated chain review:
//  - the dashboard /api/approvals adapter must forward expectedInputHash to
//    the orchestrator DO, or the stale-hash refusal can never fire on the
//    primary production path;
//  - publication (pr_publish) approvals must carry no verifiable input hash,
//    because the resolver compares against frozen RUN inputs — copying the
//    artifact payload hash made every Slack publication card permanent-409.

const forwarded: Array<Record<string, unknown>> = [];

vi.mock("agents/routing", () => ({
  getAgentByName: async (_namespace: unknown, _name: string) => ({
    fetch: async (input: string | Request) => {
      const request = typeof input === "string" ? new Request(input) : input;
      const path = new URL(request.url).pathname;
      if (request.method === "POST" && path === "/api/approvals") {
        forwarded.push(await request.clone().json() as Record<string, unknown>);
        return Response.json({ result: "approved" });
      }
      if (path === "/internal/web-sessions") return Response.json({ sessions: [] });
      return Response.json({ approvals: [], decided: [] });
    },
  }),
}));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true,
  resolveUserId: async () => "operator@example.com",
}));
vi.mock("../src/slack-routes.js", () => ({ ORCHESTRATOR_NAME: "default" }));

import { handleApprovals } from "../src/approvals-routes.js";
import type { Env } from "../src/env.js";
import { storedApprovalInputHash } from "@shiba/shared";

const env = {
  DASHBOARD_APPROVERS: "operator@example.com",
  CodingOrchestrator: {},
  Automations: { idFromName: () => "default", get: () => ({ fetch: async () => Response.json({ automations: [] }) }) },
} as unknown as Env;

it("dashboard adapter forwards expectedInputHash to the orchestrator DO", async () => {
  forwarded.length = 0;
  const hash = "a".repeat(64);
  const response = await handleApprovals(new Request("https://shiba.test/api/approvals", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      threadKey: "default", approvalId: "approval-hash-forward", approved: true,
      expectedInputHash: hash,
    }),
  }), env);
  expect(response?.status).toBe(200);
  expect(forwarded.length).toBeGreaterThan(0);
  expect(forwarded[0]).toMatchObject({ approvalId: "approval-hash-forward", expectedInputHash: hash });
});

it("publication approvals never yield a verifiable input hash", () => {
  const publication = {
    approvalId: "pr-publish:run-1", threadKey: "default", status: "pending" as const,
    createdAt: 1, kind: "pr_publish" as const, repoUrl: "https://github.com/o/r",
    task: "publish", payload: { sha256: "b".repeat(64) },
  };
  expect(storedApprovalInputHash(publication as never)).toBeNull();
  // Run-kind approvals still hash their frozen inputs — the protection the
  // publication card copy was accidentally defeating must stay intact.
  const run = {
    approvalId: "run-approval", threadKey: "default", status: "pending" as const,
    createdAt: 1, repoUrl: "https://github.com/o/r", task: "implement",
  };
  expect(storedApprovalInputHash(run as never)).toMatch(/^[a-f0-9]{64}$/);
});

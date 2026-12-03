import { expect, it, vi } from "vitest";

// Regression coverage for the two approval-hash defects found in the
// integrated chain review:
//  - the dashboard /api/approvals adapter must forward expectedInputHash to
//    the orchestrator DO, or the stale-hash refusal can never fire on the
//    primary production path;
//  - exact-payload approvals carry a hash of the frozen executor payload;
//    artifact content digests inside those payloads are inputs to that hash,
//    never the approval decision hash itself.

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
import { storedApprovalInputHash, storedApprovalRequester } from "@shiba/shared";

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

it("publication approvals yield an exact-payload input hash distinct from the artifact digest", () => {
  const publication = {
    approvalId: "pr-publish:run-1", threadKey: "default", status: "pending" as const,
    createdAt: 1, kind: "pr_publish" as const, repoUrl: "https://github.com/o/r",
    task: "publish", payload: { sha256: "b".repeat(64) },
  };
  expect(storedApprovalInputHash(publication as never)).toMatch(/^[a-f0-9]{64}$/);
  expect(storedApprovalInputHash(publication as never)).not.toBe("b".repeat(64));
  // Run-kind approvals still hash their frozen inputs — the protection the
  // publication card copy was accidentally defeating must stay intact.
  const run = {
    approvalId: "run-approval", threadKey: "default", status: "pending" as const,
    createdAt: 1, repoUrl: "https://github.com/o/r", task: "implement",
  };
  expect(storedApprovalInputHash(run as never)).toMatch(/^[a-f0-9]{64}$/);
});

it("frozenRunHash matches the frontend-emitted hash for budget_override approvals", async () => {
  // Contract-parity regression: the frontend emits storedApprovalInputHash as
  // expectedInputHash through the dashboard adapter; the resolver compares it
  // against OrchestratorApprovals.frozenRunHash. Before the fix, frozenRunHash
  // returned undefined for budget_override, making every such decision a
  // permanent 409 — the same failure shape as the pr_publish artifact hash.
  const { OrchestratorApprovals } = await import("../src/agents/orchestrator-approvals.js");
  const budgetOverride = {
    approvalId: "budget-override:run-1:1", threadKey: "default", status: "pending" as const,
    createdAt: 1, kind: "budget_override" as const, budgetHoldRunId: "run-1",
    repoUrl: "https://github.com/o/r", task: "implement the feature",
  };
  const state = { pendingApprovals: [budgetOverride] };
  const approvals = new OrchestratorApprovals(() => state as never, () => undefined);
  const frozen = approvals.frozenRunHash(budgetOverride.approvalId);
  const frontendEmitted = storedApprovalInputHash(budgetOverride as never);
  expect(frontendEmitted).toMatch(/^[a-f0-9]{64}$/);
  expect(frozen).toBe(frontendEmitted);
  // and the run-kind contract is unchanged
  const runApproval = { ...budgetOverride, kind: "run" as const, approvalId: "run-approval-1" };
  state.pendingApprovals.push(runApproval as never);
  expect(approvals.frozenRunHash(runApproval.approvalId)).toBe(storedApprovalInputHash(runApproval as never));
  // pr_publish hashes its exact frozen payload on both ends
  const publication = { ...budgetOverride, kind: "pr_publish" as const, approvalId: "pr-publish:run-1", payload: { sha256: "b".repeat(64) } };
  state.pendingApprovals.push(publication as never);
  expect(approvals.frozenRunHash(publication.approvalId)).toBe(storedApprovalInputHash(publication as never));
  expect(storedApprovalInputHash(publication as never)).toMatch(/^[a-f0-9]{64}$/);
});

it("budget_override hash is kind-aware: binds the held run id and only the copied fields", () => {
  const base = {
    threadKey: "default", status: "pending" as const, createdAt: 1,
    kind: "budget_override" as const, repoUrl: "https://github.com/o/r", task: "implement the feature",
  };
  // Two overrides with identical copied inputs but different held runs must hash differently.
  const overrideA = { ...base, approvalId: "budget-override:run-1:1", budgetHoldRunId: "run-1" };
  const overrideB = { ...base, approvalId: "budget-override:run-2:1", budgetHoldRunId: "run-2" };
  expect(storedApprovalInputHash(overrideA as never)).not.toBe(storedApprovalInputHash(overrideB as never));

  // approvalId and createdAt are metadata, not decision inputs: same decision fields, same hash.
  const sameDecisionDifferentId = { ...overrideA, approvalId: "budget-override:run-1:999", createdAt: 999 };
  expect(storedApprovalInputHash(sameDecisionDifferentId as never)).toBe(storedApprovalInputHash(overrideA as never));

  // Fields present on the original run but absent from the override record must NOT be
  // default-injected into the hash: an override that never copied baseBranch must not hash
  // as though baseBranch were "main".
  const withoutBranch = { ...overrideA };
  const withMainBranch = { ...overrideA, baseBranch: "main" };
  expect(storedApprovalInputHash(withoutBranch as never)).not.toBe(storedApprovalInputHash(withMainBranch as never));

  // The override hash must not collide with the held run's own run-input hash — it is a
  // hash of the release decision, not of the run input.
  const runRecord = {
    approvalId: "run-approval-1", threadKey: "default", status: "pending" as const,
    createdAt: 1, repoUrl: "https://github.com/o/r", task: "implement the feature",
  };
  expect(storedApprovalInputHash(overrideA as never)).not.toBe(storedApprovalInputHash(runRecord as never));

  // Every copied decision field moves the hash.
  const withRuntime = { ...overrideA, runtime: "claude" };
  expect(storedApprovalInputHash(withRuntime as never)).not.toBe(storedApprovalInputHash(overrideA as never));
});

it("storedApprovalRequester is the one canonical actor contract", async () => {
  // requestedBy (trusted intake identity, e.g. the verified Slack user) wins first
  expect(storedApprovalRequester({ threadKey: "slack:C1:T1", repoUrl: "", requestedBy: "U0123ABC", queuedBy: "agent:worker" } as never)).toBe("U0123ABC");
  // queuedBy (the requesting identity) always wins
  expect(storedApprovalRequester({ threadKey: "web:thread", repoUrl: "", queuedBy: "human:owner@x" } as never)).toBe("human:owner@x");
  // otherwise the queueing thread key carries the requester
  expect(storedApprovalRequester({ threadKey: "web:thread", repoUrl: "" } as never)).toBe("web:thread");
  // empty threadKey falls back to the shared orchestrator default
  expect(storedApprovalRequester({ threadKey: "", repoUrl: "" } as never)).toBe("orchestrator");
  // createPendingApproval persists the trusted requester end-to-end
  const { createPendingApproval } = await import("@shiba/shared");
  const minted = createPendingApproval([], {
    threadKey: "slack:C1:T1", approvalId: "a-1", repoUrl: "https://github.com/o/r", task: "t",
    user_id: undefined, requestedBy: "U0123ABC", createdAt: 1,
  } as never);
  expect((minted[0] as { requestedBy?: string }).requestedBy).toBe("U0123ABC");
  // email kinds keep the mailbox contract
  expect(storedApprovalRequester({ threadKey: "", repoUrl: "ops@example.com", kind: "email_send" } as never)).toBe("ops@example.com");
  expect(storedApprovalRequester({ threadKey: "ignored", repoUrl: "", kind: "email_send", payload: { mailbox: "inbox@example.com" } } as never)).toBe("inbox@example.com");
});

it("exact-payload approval hashes bind kind and payload, not approval metadata", () => {
  const base = {
    approvalId: "a1", threadKey: "t", repoUrl: "ops@example.com", task: "email", status: "pending" as const,
    createdAt: 1, kind: "email_send" as const,
    payload: { mailbox: "ops@example.com", to_addr: "user@example.com", subject: "Hi", body_text: "Body" },
  };
  const hash = storedApprovalInputHash(base as never);
  expect(hash).toMatch(/^[a-f0-9]{64}$/);
  expect(storedApprovalInputHash({ ...base, approvalId: "a2", createdAt: 2, task: "renamed" } as never)).toBe(hash);
  expect(storedApprovalInputHash({ ...base, payload: { ...base.payload, body_text: "Changed" } } as never)).not.toBe(hash);
  expect(storedApprovalInputHash({ ...base, kind: "email_delete" as const } as never)).not.toBe(hash);
  expect(storedApprovalInputHash({ ...base, kind: "pr_publish" as const, payload: { sha256: "a".repeat(64) } } as never)).not.toBe("a".repeat(64));
  expect(storedApprovalInputHash({ ...base, payload: { ...base.payload, unhashable: undefined } } as never)).toBeNull();
});

it("exact-payload hashes cover merge, publication, and meeting payload mutations", () => {
  const cases = [
    ["pr_merge", { owner: "o", repo: "r", number: 1, expectedHeadSha: "a".repeat(40) }],
    ["pr_publish", { version: 1, ownerId: "o", runId: "r", sandboxId: "s", repoUrl: "https://github.com/o/r", baseBranch: "main", baseRevision: "b".repeat(40), artifactKey: `pr-publish-staging/${"c".repeat(64)}/${"d".repeat(64)}.json`, sha256: "d".repeat(64), bytes: 1, fileCount: 1 }],
    ["meeting_summary_post", { operation: "meeting_summary_post", meetingId: `mtg_${"e".repeat(32)}`, artifactSha256: "f".repeat(64), textSha256: "0".repeat(64), text: "Summary", channel: "slack", placeId: "C1", account: "deployment-channel-adapter" }],
  ] as const;
  for (const [kind, payload] of cases) {
    const approval = { approvalId: "a", threadKey: "t", repoUrl: "r", task: "t", status: "pending" as const, createdAt: 1, kind, payload };
    const hash = storedApprovalInputHash(approval as never);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    const mutated = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
    mutated.extra_mutation_probe = "changed";
    expect(storedApprovalInputHash({ ...approval, payload: mutated } as never)).not.toBe(hash);
  }
});

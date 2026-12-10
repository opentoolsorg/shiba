import { describe, expect, it, vi } from "vitest";
import type { ChatResponseResult } from "@cloudflare/think";
import type { DelegatedRun } from "@shiba/shared";
import { WorkOrchestrator, type OrchestratorState } from "../src/agents/orchestrator.js";
import { decideChain } from "../src/review/chain.js";
import { learningThreadFor } from "../src/ports/learning/index.js";
import { distillSession } from "../src/session-distill.js";
import { buildSessionAgentName } from "../src/web-sessions.js";
import { productionEnvStubs, setStateLikeProduction } from "./orchestrator-host.js";

vi.mock("@cloudflare/think", () => ({ Think: class {} }));
vi.mock("agents/agent-tools", () => ({ agentTool: () => ({}) }));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));
vi.mock("../src/session-distill.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/session-distill.js")>(),
  distillSession: vi.fn(async () => undefined),
}));

function host(state: Partial<OrchestratorState> = {}) {
  const held: Promise<unknown>[] = [];
  const runTurn = vi.fn(async () => ({}));
  const instance: WorkOrchestrator = Object.assign(Object.create(WorkOrchestrator.prototype) as WorkOrchestrator, {
    name: "session:private", env: productionEnvStubs(),
    state: { runs: [], ...state } as OrchestratorState,
    messages: [{ id: "request-1", role: "user", parts: [{ type: "text", text: "Do the work" }] }],
    ctx: { waitUntil(promise: Promise<unknown>) { held.push(promise); } },
    runTurn,
    setState(next: OrchestratorState) { setStateLikeProduction(this, next); },
  });
  return { instance, runTurn, held };
}

const openPlan = [{ step: "Finish tests", status: "pending" as const }];
const response = (): ChatResponseResult => ({ requestId: "turn-1", continuation: false, status: "completed",
  message: { id: "answer-1", role: "assistant", parts: [{ type: "text", text: "Shall I continue?" }] } });

describe("personal Claude and Codex lanes get no automatic follow-up", () => {
  it("queues a continuation on an ordinary host, so the personal case below is a real contrast", async () => {
    const { instance, runTurn, held } = host({ planContinuation: { requestId: "request-1", messageIds: [], count: 0, plan: openPlan } });
    instance.onChatResponse(response());
    await Promise.all(held);
    expect(runTurn).toHaveBeenCalledTimes(1);
  });

  it("queues no continuation turn on a host that accepts only a personal execution grant", async () => {
    const { instance, runTurn, held } = host({ personalExecutionOnly: true, planContinuation: { requestId: "request-1", messageIds: [], count: 0, plan: openPlan } });
    instance.onChatResponse(response());
    instance.onChatResponse(response());
    await Promise.all(held);
    expect(runTurn).not.toHaveBeenCalled();
    expect(instance.state.events ?? []).toEqual([]);
  });

  it("offers a personal host no model, tools or coordinator prompt to follow up with", () => {
    const { instance } = host({ personalExecutionOnly: true });
    expect(() => instance.getModel()).toThrow("Personal local tasks do not authorize deployment model inference.");
    expect(instance.getTools()).toEqual({});
    expect(instance.getSystemPrompt()).toBe("Personal local tasks use only the approved native client on its owner computer.");
  });
});

const sessionName = buildSessionAgentName("owner@example.test", "11111111-1111-4111-8111-111111111111");
const grant = { version: 1, grantId: `plex_${"a".repeat(32)}`, grantVersion: 1, ownerAccountId: "native-owner-uuid", actorId: "owner@example.test",
  workspaceId: `ws_${"a".repeat(24)}`, membershipVersion: 1, machineId: "personal-machine", machineRevision: 1, harness: "claude-code",
  billingMode: "native-subscription", accountFingerprint: "a".repeat(64), authVersion: "b".repeat(64), codingModel: "anthropic/claude-sonnet-4-6",
  repoUrl: "https://github.com/o/r", expiresAt: Date.now() + 60_000, allowedPhases: ["local_repository_task"] } as const;
const personalRun = {
  runId: "run-personal", repoUrl: "https://github.com/o/r", task: "Local task", status: "completed", pullUrl: "https://github.com/o/r/pull/7",
  reviewAfterPublish: true, personalExecution: grant, approval: { approvalId: "a1", decidedBy: "owner@example.test", decidedAt: 1, inputHash: "h" },
} as unknown as DelegatedRun;
const ordinaryRun = { ...personalRun, runId: "run-ordinary", personalExecution: undefined } as unknown as DelegatedRun;

type Private = { queueReviewForCodingRun(parent: DelegatedRun, headSha: string, opts?: { force?: boolean }): Promise<void>;
  handlePrLifecycleWake(body: Record<string, unknown>): Promise<Response>; dispatchSessionDistill(run: DelegatedRun): void };

describe("paths that start work after a run on a personal grant", () => {
  it("never chains a review after a personal run, even when a pull request and a review choice are present", () => {
    expect(decideChain(ordinaryRun, [], "head-1")).toMatchObject({ kind: "queue_review" });
    expect(decideChain(personalRun, [], "head-1")).toEqual({ kind: "none", reason: "personal execution grant" });
  });

  it.each([false, true])("queues no reviewer run for a personal parent, including a forced retry or restart (force=%s)", async (force) => {
    const { instance } = host();
    const store = { add: vi.fn(), get: vi.fn(), list: vi.fn(() => []) };
    Object.defineProperty(instance, "store", { value: store });
    await expect((instance as unknown as Private).queueReviewForCodingRun(personalRun, "head-1", { force })).resolves.toBeUndefined();
    expect(store.add).not.toHaveBeenCalled();
    expect(instance.state.reviewRounds ?? []).toEqual([]);
  });

  it.each([
    ["a finished check run", { githubEvent: "check_run", mapped: { event: "check_run", action: "completed", repo: "o/r", pullNumber: 7, headSha: "head-1" } }],
    ["a moved pull request head", { githubEvent: "pull_request", mapped: { event: "pull_request", action: "synchronize", repo: "o/r", pullNumber: 7, headSha: "head-2" } }],
  ])("skips the pull-request wake for %s on a personal run: no approval and no review run", async (_name, body) => {
    const { instance } = host();
    const store = { add: vi.fn(), get: vi.fn(), list: vi.fn(() => [personalRun]) };
    Object.defineProperty(instance, "store", { value: store });
    const response = await (instance as unknown as Private).handlePrLifecycleWake(body);
    expect(await response.json()).toEqual({ ok: true, wake: expect.any(String), skipped: "personal_execution" });
    expect(store.add).not.toHaveBeenCalled();
  });

  it("distills no session memory and records no learning thread for a personal run", () => {
    const { instance } = host();
    const owned = Object.assign(instance, { name: sessionName });
    vi.mocked(distillSession).mockClear();
    (owned as unknown as Private).dispatchSessionDistill(personalRun);
    expect(distillSession).not.toHaveBeenCalled();
    (owned as unknown as Private).dispatchSessionDistill(ordinaryRun);
    expect(distillSession).toHaveBeenCalledTimes(1);
    expect(learningThreadFor(sessionName, personalRun, "root")).toBeNull();
  });
});

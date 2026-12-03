/**
 * GET /api/spine — the dashboard's window onto the orchestrator's event log.
 * Dashboard principals see the full spine; agent principals see only events
 * and outbox entries on runs they queued.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CodingOrchestrator } from "../src/agents/orchestrator.js";
import type { OrchestratorState } from "../src/agents/orchestrator.js";
import { storedApprovalInputHash, type SpineEvent, type OutboxEntry } from "@shiba/shared";
import { createRun, transitionRun } from "../src/runs.js";
import { evidenceFor } from "./seeding.js";
import { setSandboxHandleResolver } from "../src/sandbox/lifecycle.js";
import { sendWorkerRequest, productionEnvStubs, setStateLikeProduction } from "./orchestrator-host.js";

const receipt = vi.hoisted(() => ({ channel: "C1", ts: "111.222" }));
const mocks = vi.hoisted(() => ({
  destroy: vi.fn(),
  execute: vi.fn(),
  keepAliveWhile: vi.fn((fn: () => Promise<unknown>) => fn()),
  schedule: vi.fn(async (..._args: unknown[]) => ({})),
  postSlackMessageWithReceipt: vi.fn(async () => receipt),
}));
vi.mock("@cloudflare/think", () => ({
  Think: class {
    onStart() {}
    getTools() {
      return {};
    }
    onRequest() {
      return new Response(null, { status: 404 });
    }
    keepAliveWhile(fn: () => Promise<unknown>) {
      return mocks.keepAliveWhile(fn);
    }
    schedule(...args: unknown[]) {
      return mocks.schedule(...args);
    }
  },
}));
vi.mock("agents/agent-tools", () => ({ agentTool: () => ({ execute: mocks.execute }) }));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));
// Stub the Web API client, not the Slack adapter that formats the post.
vi.mock("../src/slack.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/slack.js")>()),
  postSlackMessageWithReceipt: mocks.postSlackMessageWithReceipt,
}));
setSandboxHandleResolver(() => ({ destroy: mocks.destroy }));

const AGENT_PRINCIPAL_HEADER = "X-Agent-Principal";

function agent(threadName?: string) {
  return Object.assign(Object.create(CodingOrchestrator.prototype) as CodingOrchestrator, {
    env: { ...productionEnvStubs(), Sandbox: {}, GITHUB_TOKEN: "test-token", SLACK_BOT_TOKEN: "xoxb-test", DASHBOARD_APPROVERS: "reviewer@example.test" },
    name: threadName,
    ctx: { waitUntil: (promise: Promise<unknown>) => void promise.catch(() => undefined) },
    state: { runs: [] } as OrchestratorState,
    // The test subclass shadows the P9 setState override — the shared
    // host drives the real flush in production order: apply → commit → drain.
    setState(this: CodingOrchestrator, next: OrchestratorState) {
      setStateLikeProduction(this, next);
    },
  });
}

const queueBody = (task: string, queuedBy?: string) =>
  new Request("https://internal/api/runs", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(queuedBy ? { [AGENT_PRINCIPAL_HEADER]: queuedBy } : {}),
    },
    body: JSON.stringify({ repoUrl: "https://github.com/o/r", task }),
  });

const spineGet = (principal?: string) =>
  new Request("https://internal/api/spine", {
    headers: principal ? { [AGENT_PRINCIPAL_HEADER]: principal } : {},
  });

const resolveBody = (instance: CodingOrchestrator, approvalId: string, approved = true) =>
  new Request("https://internal/api/approvals", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ threadKey: "default", approvalId, approved, decidedBy: "reviewer@example.test", expectedInputHash: storedApprovalInputHash(instance.state.pendingApprovals?.find((approval) => approval.approvalId === approvalId) as never) }),
  });

/**
 * The reply gate reads a channel's audience before posting. This fixture thread
 * lives in an internal channel; anything else falls through to the real fetch.
 */
export function stubInternalSlackChannel(): void {
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://slack.com/api/conversations.info")) {
      return Response.json({ ok: true, channel: { id: new URL(url).searchParams.get("channel"), is_ext_shared: false } });
    }
    return real(input, init);
  }));
}

/** Let a fire-and-forget waitUntil chain settle (microtask drain). */
async function flush() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.destroy.mockResolvedValue(undefined);
  mocks.execute.mockResolvedValue("ok");
  mocks.postSlackMessageWithReceipt.mockResolvedValue(receipt);
  stubInternalSlackChannel();
});

describe("GET /api/spine", () => {
  it("records the queue, then the mint when the approval resolves", async () => {
    const instance = agent();
    const queued = await instance.onRequest(queueBody("fix"));
    expect(queued.status).toBe(200);
    const { approvalId } = (await queued.json()) as { approvalId: string };

    const before = (await (await instance.onRequest(spineGet())).json()) as {
      events: SpineEvent[];
      outbox: OutboxEntry[];
    };
    // Queueing only asks for approval — the run exists on mint.
    expect(before.events.map((e) => e.kind)).toContain("approval.requested");
    expect(before.events[0]!.seq).toBe(1);
    expect(Array.isArray(before.outbox)).toBe(true);

    const resolved = await instance.onRequest(resolveBody(instance, approvalId));
    expect(resolved.status).toBe(200);
    const after = (await (await instance.onRequest(spineGet())).json()) as {
      events: SpineEvent[];
      outbox: OutboxEntry[];
    };
    expect(after.events.map((e) => e.kind)).toEqual(
      expect.arrayContaining(["approval.answered", "run.proposed"]),
    );
    // seq is monotonic across commits — no reuse, no reset.
    expect(after.events.map((e) => e.seq)).toEqual(
      [...after.events].map((_, i) => i + 1),
    );
    const proposed = after.events.find((e) => e.kind === "run.proposed");
    expect(proposed?.runId).toBe(`agent-tool:${approvalId}`);
  });

  it("an agent principal sees only events on its own runs", async () => {
    const instance = agent("slack:T1:C1:111.222");
    const mine = await sendWorkerRequest(instance, queueBody("mine", "agent-alpha"));
    const { approvalId: mineApproval } = (await mine.json()) as { approvalId: string };
    const theirs = await instance.onRequest(queueBody("theirs"));
    const { approvalId: theirsApproval } = (await theirs.json()) as { approvalId: string };
    await instance.onRequest(resolveBody(instance, mineApproval));
    await instance.onRequest(resolveBody(instance, theirsApproval));

    const mineRun = `agent-tool:${mineApproval}`;
    const theirsRun = `agent-tool:${theirsApproval}`;
    instance.state.runs = (instance.state.runs ?? []).map((run) => ({
      ...run,
      usage: { costUsd: run.runId === mineRun ? 1 : 5 },
    }));

    const response = await sendWorkerRequest(instance, spineGet("agent-alpha"));
    const body = (await response.json()) as {
      events: SpineEvent[];
      outbox: OutboxEntry[];
      executionBudget: { spentUsd: number; reportedRuns: number };
    };
    // Alpha's own run events are visible; the other run's and any
    // runId-less orchestrator-internal events stay hidden.
    expect(body.events.some((e) => e.runId === mineRun)).toBe(true);
    expect(body.events.every((e) => e.runId === mineRun)).toBe(true);
    expect(body.events.some((e) => e.runId === theirsRun)).toBe(false);
    expect(body.outbox.every((e) => e.runId === mineRun)).toBe(true);
    // Policy counters remain tenant-wide so the dashboard matches the
    // dispatch gate, even though the agent's event rows stay principal-scoped.
    expect(body.executionBudget).toMatchObject({ spentUsd: 6, reportedRuns: 2 });
  });

  it("filters outbox rows to the principal's runs — not vacuously", async () => {
    const instance = agent("slack:T1:C1:111.222");
    const mine = await sendWorkerRequest(instance, queueBody("mine", "agent-alpha"));
    const { approvalId: mineApproval } = (await mine.json()) as { approvalId: string };
    const theirs = await instance.onRequest(queueBody("theirs"));
    const { approvalId: theirsApproval } = (await theirs.json()) as { approvalId: string };
    await instance.onRequest(resolveBody(instance, mineApproval));
    await instance.onRequest(resolveBody(instance, theirsApproval));
    const mineRun = `agent-tool:${mineApproval}`;
    const theirsRun = `agent-tool:${theirsApproval}`;

    // Populate the outbox: a run completion posts back to the thread,
    // which requests a slack.post side effect tagged with that runId.
    type ThreadInternals = {
      postToThread(text: string, context?: { runId?: string; causationId?: string }): void;
    };
    const threaded = instance as unknown as ThreadInternals;
    threaded.postToThread("mine finished", { runId: mineRun, causationId: "scope-fixture:mine" });
    threaded.postToThread("theirs finished", { runId: theirsRun, causationId: "scope-fixture:theirs" });

    // Full view: both runs' effects are owed.
    const all = (await (await instance.onRequest(spineGet())).json()) as { outbox: OutboxEntry[] };
    expect(all.outbox.filter((e) => e.id === "fx:slack.post:scope-fixture:mine")).toEqual([
      expect.objectContaining({ runId: mineRun }),
    ]);
    expect(all.outbox.filter((e) => e.id === "fx:slack.post:scope-fixture:theirs")).toEqual([
      expect.objectContaining({ runId: theirsRun }),
    ]);

    // Agent view: only its own run's effects — the previous assertion was
    // vacuous while the outbox stayed empty.
    const scoped = (await (await sendWorkerRequest(instance, spineGet("agent-alpha"))).json()) as {
      outbox: OutboxEntry[];
    };
    expect(scoped.outbox.length).toBeGreaterThan(0);
    expect(scoped.outbox.some((e) => e.id === "fx:slack.post:scope-fixture:mine")).toBe(true);
    expect(scoped.outbox.some((e) => e.id === "fx:slack.post:scope-fixture:theirs")).toBe(false);
    expect(scoped.outbox.every((e) => e.runId === mineRun)).toBe(true);
    expect(scoped.outbox.some((e) => e.runId === theirsRun)).toBe(false);
  });

  it("rejects non-GET methods", async () => {
    const instance = agent();
    const response = await instance.onRequest(
      new Request("https://internal/api/spine", { method: "POST" }),
    );
    expect(response.status).toBe(405);
  });

  it("?since=<seq> returns only newer events plus the log-window markers", async () => {
    const instance = agent();
    const queued = await instance.onRequest(queueBody("fix"));
    const { approvalId } = (await queued.json()) as { approvalId: string };
    await instance.onRequest(resolveBody(instance, approvalId));

    const full = (await (await instance.onRequest(spineGet())).json()) as {
      events: SpineEvent[];
      earliestSeq: number;
      latestSeq: number;
      totalEvents: number;
    };
    expect(full.earliestSeq).toBe(1);
    expect(full.latestSeq).toBe(full.events[full.events.length - 1]!.seq);
    expect(full.totalEvents).toBe(full.events.length);

    const cut = full.events[1]!.seq;
    const tail = (await (
      await instance.onRequest(new Request(`https://internal/api/spine?since=${cut}`))
    ).json()) as { events: SpineEvent[]; earliestSeq: number; latestSeq: number };
    expect(tail.events.every((e) => e.seq > cut)).toBe(true);
    expect(tail.events[0]!.seq).toBe(cut + 1);
    // The window markers describe the whole log — the dispatch working in
    // the background may have appended between the two fetches.
    expect(tail.earliestSeq).toBe(full.earliestSeq);
    expect(tail.latestSeq).toBeGreaterThanOrEqual(full.latestSeq);
    expect(tail.events.map((e) => e.seq)).toEqual(
      expect.arrayContaining(full.events.filter((e) => e.seq > cut).map((e) => e.seq)),
    );

    for (const bad of ["-1", "1.5", "abc"]) {
      const response = await instance.onRequest(
        new Request(`https://internal/api/spine?since=${bad}`),
      );
      expect(response.status).toBe(400);
    }
  });
});

describe("outbox in-flight claims", () => {
  it("the drainer skips a row whose send is still open, and retries it honestly after failure", async () => {
    const instance = agent("slack:T1:C1:111.222");
    type ThreadInternals = {
      postToThread(text: string, context?: { runId?: string; persona?: "reviewer"; blocks?: unknown[] }): void;
      reclaimRuns(): Promise<void>;
    };
    const threaded = instance as unknown as ThreadInternals;

    // Hold the send open: the row commits pending while the send runs.
    let release!: () => void;
    const open = new Promise<typeof receipt>((resolve) => {
      release = () => resolve(receipt);
    });
    mocks.postSlackMessageWithReceipt.mockImplementationOnce(() => open);
    threaded.postToThread("hi", { runId: "r1" });
    expect(instance.state.outbox?.[0]?.status).toBe("pending");

    // A read-path reclaim mid-send must not re-drive the open send.
    await threaded.reclaimRuns();
    expect(mocks.postSlackMessageWithReceipt).toHaveBeenCalledTimes(1);

    // Resolve the send — the row settles dispatched, still one call.
    release();
    await flush();
    expect(instance.state.outbox?.[0]?.status).toBe("dispatched");
    await threaded.reclaimRuns();
    expect(mocks.postSlackMessageWithReceipt).toHaveBeenCalledTimes(1);

    // A send that fails retries on the next drain — at-least-once intact.
    const blocks = [{ type: "section", text: { type: "plain_text", text: "hi again" } }];
    mocks.postSlackMessageWithReceipt.mockRejectedValueOnce(new Error("slack down"));
    threaded.postToThread("hi again", { runId: "r1", persona: "reviewer", blocks });
    await flush();
    expect(instance.state.outbox?.[1]?.status).toBe("failed");
    await threaded.reclaimRuns();
    expect(mocks.postSlackMessageWithReceipt).toHaveBeenCalledTimes(3);
    const post = { channel: "C1", threadTs: "111.222", text: "hi again", persona: "reviewer", native: { blocks } };
    expect(mocks.postSlackMessageWithReceipt).toHaveBeenNthCalledWith(2, "xoxb-test", post, expect.any(Function));
    expect(mocks.postSlackMessageWithReceipt).toHaveBeenNthCalledWith(3, "xoxb-test", post, expect.any(Function));
    expect(instance.state.outbox?.[1]?.status).toBe("dispatched");
  });
});

describe("GET /api/runs reclaim floor", () => {
  it("floors the full sweep per interval but still drains owed post-backs", async () => {
    const instance = agent("slack:T1:C1:111.222");
    const staleRun = transitionRun(
      createRun({
        runId: "r-stale",
        sandboxId: "sbx-stale",
        repoUrl: "https://github.com/o/r",
        task: "t",
        baseBranch: "main",
        publishPullRequest: false,
        approval: evidenceFor(
          {
            repoUrl: "https://github.com/o/r",
            task: "t",
            baseBranch: "main",
            publishPullRequest: false,
          },
          "ap-stale",
        ),
        now: 0,
      }),
      "running",
      undefined,
      0,
    );
    instance.state = { ...instance.state, runs: [staleRun] };
    const get = () => instance.onRequest(new Request("https://internal/api/runs"));

    // First read on a fresh lifetime sweeps — the stale run is reclaimed.
    expect((await get()).status).toBe(200);
    await flush();
    expect(instance.state.runs.find((r) => r.runId === "r-stale")?.status).toBe("unknown");

    // A second stale run + an owed outbox row land inside the floor —
    // the row replays like it survived a restart, so nothing claims it.
    instance.state = {
      ...instance.state,
      runs: [...instance.state.runs, { ...staleRun, runId: "r-second" }],
      outbox: [
        ...(instance.state.outbox ?? []),
        {
          id: "fx:slack.post:owed",
          effectKind: "slack.post",
          target: "slack:C1:111.222",
          status: "pending",
          attempts: 0,
          requestedAt: 0,
        },
      ],
    };
    expect((await get()).status).toBe(200);
    await flush();
    // Floored: no sweep — but the owed post still drained on the read.
    expect(instance.state.runs.find((r) => r.runId === "r-second")?.status).toBe("running");
    expect(
      instance.state.outbox?.find((e) => e.id === "fx:slack.post:owed")?.status,
    ).toBe("dispatched");

    // Past the floor, the next read sweeps again.
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.now() + 60_000);
      expect((await get()).status).toBe(200);
      expect(instance.state.runs.find((r) => r.runId === "r-second")?.status).toBe("unknown");
    } finally {
      vi.useRealTimers();
    }
  });
});

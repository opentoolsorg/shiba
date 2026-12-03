import { describe, expect, it, vi } from "vitest";
import { storedApprovalInputHash } from "@shiba/shared";

// Route every getAgentByName stub to one real CodingOrchestrator, recording the instance name.
const route = vi.hoisted(() => ({ names: [] as string[], fetch: (_r: Request): Promise<Response> => Promise.reject(new Error("unset")) }));
vi.mock("agents/routing", () => ({
  getAgentByName: async (_ns: unknown, name: string) => {
    route.names.push(name);
    return { fetch: (request: Request) => route.fetch(request) };
  },
  routeAgentRequest: async () => null,
}));
vi.mock("agents/mcp", () => ({
  createMcpHandler: () => ({
    fetch: async () => Response.json({ mcp: "served" }, { status: 200 }),
    notify: {},
  }),
}));
vi.mock("@cloudflare/think", () => ({
  Think: class {
    schedule() { return Promise.resolve({}); }
    onStart() {}
    getTools() {
      return {};
    }
    onRequest() {
      return new Response(null, { status: 404 });
    }
  },
}));
vi.mock("agents/agent-tools", () => ({ agentTool: () => ({ execute: vi.fn() }) }));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));

// Resolver seam, not vi.mock: detached continuations can bypass vi.mock's
// dynamic-import interception and load the real SDK.
const sandboxDestroy = vi.hoisted(() => vi.fn(async () => {}));

import { CodingOrchestrator, type OrchestratorState } from "../src/agents/orchestrator.js";
import { sendWorkerRequest, productionEnvStubs, setStateLikeProduction } from "./orchestrator-host.js";
import type { TokenRecord } from "../src/agent-tokens.js";
import type { Env } from "../src/env.js";
import { setSandboxHandleResolver } from "../src/sandbox/lifecycle.js";

setSandboxHandleResolver(() => ({ destroy: sandboxDestroy }));
import { createToolRegistry } from "../src/mcp-gateway.js";
import { registerEmailTools } from "../src/mcp-email-tools.js";
import { registerMemoryTools } from "../src/mcp-memory-tools.js";
import { registerRunTools } from "../src/mcp-run-tools.js";
import { createRun } from "../src/runs.js";

class FakeD1 {
  readonly rows: unknown[][] = [];
  prepare(sql: string) {
    const rows = this.rows;
    return {
      run: async () => ({ success: true, meta: { changes: 1 } }),
      bind: (...params: unknown[]) => ({
        run: async () => {
          if (sql.startsWith("INSERT INTO audit_log")) rows.push(params);
          return { success: true, meta: { changes: 1 } };
        },
      }),
    };
  }
}

const agent: TokenRecord = { principal: "claude-code", scopes: ["sandbox:exec", "runs:read"], created: 0, revoked: false };

function setup() {
  const orchestrator = Object.assign(Object.create(CodingOrchestrator.prototype) as CodingOrchestrator, {
    env: {
      ...productionEnvStubs(),
      Sandbox: {},
      GITHUB_TOKEN: "test-token",
      DASHBOARD_APPROVERS: "human",
      // listApprovals kicks the stale-draft sweep; an empty directory keeps it quiet.
      Mailbox: { idFromName: (n: string) => n, get: () => ({ fetch: async () => Response.json({ mailboxes: [] }) }) },
    },
    name: "default", messages: [],
    state: { runs: [] } as OrchestratorState,
    setState(state: OrchestratorState) {
      setStateLikeProduction(this, state);
    },
    // resolveApproval dispatches under keepAliveWhile; the fake has no
    // DO context, so run the dispatch inline like the base method does.
    keepAliveWhile(fn: () => Promise<unknown>) {
      return fn();
    },
  });
  route.names.length = 0;
  route.fetch = (request) => orchestrator.onRequest(request);
  const d1 = new FakeD1();
  const env = { INTERNAL_SIGNING_KEY: orchestrator.env.INTERNAL_SIGNING_KEY, AGENT_AUDIT: d1, CodingOrchestrator: {} } as unknown as Env;
  const registry = createToolRegistry(env);
  registerRunTools(registry, env);
  // Audit row params: [id, ts, principal, tool, args_hash, outcome, detail].
  const outcomes = () => d1.rows.map((row) => `${row[3]}:${row[5]}`);
  return { orchestrator, registry, env, outcomes };
}

const data = (result: { structuredContent?: unknown }) => result.structuredContent as Record<string, unknown>;

describe("registerRunTools", () => {
  it("queue_run freezes the input as a pending approval on the default orchestrator", async () => {
    const { orchestrator, registry, outcomes } = setup();
    const result = await registry.invoke(
      "queue_run",
      {
        repoUrl: "https://github.com/o/r",
        task: "fix the flaky test",
        baseBranch: "dev",
        publishPullRequest: true,
        testCommand: ["pnpm", "test"],
        commandId: "mcp-queue-1",
        kind: "email_send", // must not reach the orchestrator
      },
      agent,
    );
    expect(result.isError).toBeUndefined();
    const { approvalId, runId, status } = data(result);
    expect(status).toBe("pending_approval");
    expect(runId).toBe(`agent-tool:${String(approvalId)}`);
    expect(data(result).approvalLink).toBe(`/links/approvals/${encodeURIComponent(String(approvalId))}`);
    expect(orchestrator.state.runs).toEqual([]);
    expect(orchestrator.state.pendingApprovals).toEqual([
      expect.objectContaining({
        approvalId,
        threadKey: "default",
        repoUrl: "https://github.com/o/r",
        task: "fix the flaky test",
        baseBranch: "dev",
        publishPullRequest: true,
        testCommand: ["pnpm", "test"],
        status: "pending",
      }),
    ]);
    expect(orchestrator.state.pendingApprovals?.[0]?.kind ?? "run").toBe("run");
    expect(route.names).toEqual(["default"]);

    const replayed = await registry.invoke(
      "queue_run",
      { repoUrl: "https://github.com/o/r", task: "fix the flaky test", baseBranch: "dev", publishPullRequest: true, testCommand: ["pnpm", "test"], commandId: "mcp-queue-1" },
      agent,
    );
    expect(data(replayed).approvalId).toBe(approvalId);
    expect(data(replayed).deduped).toBe(true);
    expect(route.names).toEqual(["default", "default"]);
    expect(orchestrator.state.pendingApprovals).toHaveLength(1);

    const listed = await registry.invoke("list_approvals", {}, agent);
    expect((data(listed).approvals as Array<{ approvalId: string }>).map((a) => a.approvalId)).toEqual([approvalId]);
    expect((data(listed).approvals as Array<{ approvalLink?: string }>)[0]?.approvalLink).toBe(`/links/approvals/${encodeURIComponent(String(approvalId))}`);
    expect(outcomes()).toEqual(["queue_run:pending_approval", "queue_run:pending_approval", "list_approvals:ok"]);
  });

  it("refuses a token without sandbox:exec before reaching the orchestrator", async () => {
    const { orchestrator, registry, outcomes } = setup();
    const reader: TokenRecord = { ...agent, scopes: ["email:read", "memory:read"] };
    const result = await registry.invoke("queue_run", { repoUrl: "https://github.com/o/r", task: "t" }, reader);
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain('missing scope "sandbox:exec"');
    expect(route.names).toEqual([]);
    expect(orchestrator.state.pendingApprovals ?? []).toEqual([]);
    expect(outcomes()).toEqual(["queue_run:denied"]);
  });

  it("refuses reads to a sandbox:exec-only token and queueing to a runs:read-only token", async () => {
    const { orchestrator, registry, outcomes } = setup();
    const execOnly: TokenRecord = { ...agent, scopes: ["sandbox:exec"] };
    const readOnly: TokenRecord = { ...agent, scopes: ["runs:read"] };
    const status = await registry.invoke("run_status", { runId: "r1" }, execOnly);
    expect(status.isError).toBe(true);
    expect((status.content[0] as { text: string }).text).toContain('missing scope "runs:read"');
    const queued = await registry.invoke("queue_run", { repoUrl: "https://github.com/o/r", task: "t" }, readOnly);
    expect(queued.isError).toBe(true);
    expect((queued.content[0] as { text: string }).text).toContain('missing scope "sandbox:exec"');
    expect(route.names).toEqual([]);
    expect(orchestrator.state.pendingApprovals ?? []).toEqual([]);
    expect(outcomes()).toEqual(["run_status:denied", "queue_run:denied"]);
  });

  it("cancel_run and archive_run return only mutation acknowledgements to exec-only tokens", async () => {
    const { orchestrator, registry } = setup();
    const execOnly: TokenRecord = { ...agent, scopes: ["sandbox:exec"] };
    orchestrator.setState({
      runs: [{
        ...createRun({
          runId: "owned-run",
          sandboxId: "s-owned-run",
          repoUrl: "https://github.com/o/r",
          task: "secret task text",
          baseBranch: "main",
          publishPullRequest: false,
          queuedBy: "claude-code",
        }),
        status: "running",
        diff: "secret diff",
        summary: "secret summary",
      }],
    });

    const cancelled = await registry.invoke("cancel_run", { runId: "owned-run" }, execOnly);
    expect(cancelled.isError).toBeUndefined();
    expect(data(cancelled)).toEqual({ ok: true, runId: "owned-run" });

    const archived = await registry.invoke("archive_run", { runId: "owned-run" }, execOnly);
    expect(archived.isError).toBeUndefined();
    expect(data(archived)).toEqual({ ok: true, runId: "owned-run" });

    const serialized = JSON.stringify([data(cancelled), data(archived)]);
    expect(serialized).not.toMatch(/secret task text|secret diff|secret summary|"run"|status/);
    const read = await registry.invoke("run_status", { runId: "owned-run" }, execOnly);
    expect(read.isError).toBe(true);
    expect((read.content[0] as { text: string }).text).toContain('missing scope "runs:read"');
  });

  it("refuses an invalid repo via the orchestrator's own validation", async () => {
    const { orchestrator, registry, outcomes } = setup();
    for (const repoUrl of ["https://gitlab.com/o/r", "not a url", 42]) {
      const result = await registry.invoke("queue_run", { repoUrl, task: "t" }, agent);
      expect(result.isError).toBe(true);
    }
    expect(orchestrator.state.pendingApprovals ?? []).toEqual([]);
    expect(outcomes()).toEqual(["queue_run:error", "queue_run:error", "queue_run:error"]);
  });

  it("reads runs newest first and hides email approvals", async () => {
    const { orchestrator, registry } = setup();
    const run = (runId: string) =>
      // Agent reads are scoped to queuedBy — these belong to the fixture principal.
      createRun({ runId, sandboxId: `s-${runId}`, repoUrl: "https://github.com/o/r", task: "t", baseBranch: "main", publishPullRequest: false, queuedBy: "claude-code" });
    orchestrator.setState({
      runs: [run("r1"), run("r2"), run("r3")],
      pendingApprovals: [
        { threadKey: "default", approvalId: "e1", repoUrl: "a@x.dev", task: "send", kind: "email_send", payload: { body_text: "secret" }, status: "pending", createdAt: Date.now() },
      ],
    });
    const activeArchive = await registry.invoke("archive_run", { runId: "r1" }, agent);
    expect(activeArchive.isError).toBe(true);
    expect((activeArchive.content[0] as { text: string }).text).toContain("Agent principals can archive only terminal runs");

    const listed = await registry.invoke("list_runs", { limit: 2 }, agent);
    expect((data(listed).runs as Array<{ runId: string }>).map((r) => r.runId)).toEqual(["r3", "r2"]);
    const one = await registry.invoke("run_status", { runId: "r2" }, agent);
    expect((data(one).run as { runId: string }).runId).toBe("r2");
    expect((await registry.invoke("run_status", { runId: "nope" }, agent)).isError).toBe(true);
    expect(data(await registry.invoke("list_approvals", {}, agent)).approvals).toEqual([]);
  });

  it("registers no approve tool anywhere on the gateway", () => {
    const { registry, env } = setup();
    registerEmailTools(registry, env);
    registerMemoryTools(registry, env);
    const names = registry.tools().map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["queue_run", "run_status", "list_runs", "list_approvals", "cancel_run", "archive_run"]));
    expect(names.filter((n) => /approve|decide|resolve/i.test(n))).toEqual([]);
    expect(
      Object.fromEntries(
        registry.tools().filter((t) => ["queue_run", "run_status", "list_runs", "list_approvals", "cancel_run", "archive_run"].includes(t.name)).map((t) => [t.name, t.scope]),
      ),
    ).toEqual({ queue_run: "sandbox:exec", cancel_run: "sandbox:exec", archive_run: "sandbox:exec", run_status: "runs:read", list_runs: "runs:read", list_approvals: "runs:read" });
  });

  it("scopes runs and approvals to the calling principal", async () => {
    const { orchestrator, registry } = setup();
    const other: TokenRecord = { principal: "other-agent", scopes: ["sandbox:exec", "runs:read"], created: 0, revoked: false };
    const queued = await registry.invoke(
      "queue_run",
      { repoUrl: "https://github.com/o/r", task: "mine" },
      agent,
    );
    const { approvalId } = data(queued);
    expect(orchestrator.state.pendingApprovals?.[0]?.queuedBy).toBe("claude-code");

    // Operator decision (no principal) mints the run with queuedBy carried over.
    const decided = await orchestrator.onRequest(
      new Request("https://internal/api/approvals", {
        method: "POST",
        body: JSON.stringify({ threadKey: "default", approvalId, approved: true, decidedBy: "human", expectedInputHash: storedApprovalInputHash(orchestrator.state.pendingApprovals?.find((approval) => approval.approvalId === approvalId) as never) }),
      }),
    );
    expect(decided.status).toBe(200);
    const runId = `agent-tool:${String(approvalId)}`;
    expect(orchestrator.state.runs.find((r) => r.runId === runId)?.queuedBy).toBe("claude-code");

    // The queuing principal sees its run and its decided approval;
    // another principal sees neither.
    expect((data(await registry.invoke("run_status", { runId }, agent)).run as { runId: string }).runId).toBe(runId);
    expect((await registry.invoke("run_status", { runId }, other)).isError).toBe(true);
    expect((data(await registry.invoke("list_runs", {}, agent)).runs as unknown[]).length).toBe(1);
    expect(data(await registry.invoke("list_runs", {}, other)).runs).toEqual([]);
    const mine = data(await registry.invoke("list_approvals", {}, agent));
    expect((mine.decided as Array<{ approvalId: string }>).map((a) => a.approvalId)).toEqual([approvalId]);
    const theirs = data(await registry.invoke("list_approvals", {}, other));
    expect(theirs.approvals).toEqual([]);
    expect(theirs.decided).toEqual([]);

    // An agent principal can never decide approvals or clear the registry.
    const agentPost = await sendWorkerRequest(orchestrator,
      new Request("https://internal/api/approvals", {
        method: "POST",
        headers: { "X-Agent-Principal": "other-agent" },
        body: JSON.stringify({ threadKey: "default", approvalId, approved: false, expectedInputHash: storedApprovalInputHash(orchestrator.state.pendingApprovals?.find((approval) => approval.approvalId === approvalId) as never) }),
      }),
    );
    expect(agentPost.status).toBe(403);
    const agentClear = await sendWorkerRequest(orchestrator,
      new Request("https://internal/api/runs", { method: "DELETE", headers: { "X-Agent-Principal": "other-agent" } }),
    );
    expect(agentClear.status).toBe(403);
    const foreignCancel = await sendWorkerRequest(orchestrator,
      new Request(`https://internal/api/runs/${encodeURIComponent(runId)}`, {
        method: "DELETE",
        headers: { "X-Agent-Principal": "other-agent" },
      }),
    );
    expect(foreignCancel.status).toBe(404);

    // The same operation contract is exposed to scoped MCP callers: the owner
    // may cancel and later archive its own run, while the foreign principal
    // remains hidden at the DO boundary above.
    const cancelled = await registry.invoke("cancel_run", { runId }, agent);
    expect(cancelled.isError).toBeUndefined();
    expect(data(cancelled)).toEqual({ ok: true, runId });
    const archived = await registry.invoke("archive_run", { runId }, agent);
    expect(archived.isError).toBeUndefined();
    expect(data(archived)).toEqual({ ok: true, runId });
  });
});

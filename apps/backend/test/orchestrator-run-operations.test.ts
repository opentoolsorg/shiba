import { AGENT_PRINCIPAL_HEADER } from "@shiba/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkOrchestrator, type OrchestratorState } from "../src/agents/orchestrator.js";
import { formatAgentResult } from "../src/opencode-input.js";
import { createRun, type DelegatedRun } from "../src/runs.js";
import { setSandboxHandleResolver } from "../src/sandbox/lifecycle.js";
import {
  productionEnvStubs,
  sendWorkerRequest,
  setStateLikeProduction,
} from "./orchestrator-host.js";

const mocks = vi.hoisted(() => {
  const background: Promise<unknown>[] = [];
  return {
    destroy: vi.fn(),
    execute: vi.fn(),
    background,
    keepAliveWhile: vi.fn((fn: () => Promise<unknown>) => {
      const pending = fn();
      background.push(pending);
      return pending;
    }),
    schedule: vi.fn(async (..._args: unknown[]) => ({})),
  };
});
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
setSandboxHandleResolver(() => ({ destroy: mocks.destroy }));

function agent() {
  return Object.assign(Object.create(WorkOrchestrator.prototype) as WorkOrchestrator, {
    name: "default",
    messages: [],
    env: {
      ...productionEnvStubs(),
      Sandbox: {},
      GITHUB_TOKEN: "test-token",
      DASHBOARD_APPROVERS: "U1",
    },
    state: { runs: [] } as OrchestratorState,
    setState(state: OrchestratorState) {
      setStateLikeProduction(this, state);
    },
  });
}

function run(runId: string, index: number, patch: Partial<DelegatedRun> = {}): DelegatedRun {
  return {
    ...createRun({
      runId,
      sandboxId: `sbx-${runId}`,
      repoUrl: "https://github.com/o/r",
      task: "t",
      baseBranch: "main",
      publishPullRequest: false,
    }),
    status: "completed",
    createdAt: index + 1,
    updatedAt: index + 1,
    ...patch,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.destroy.mockResolvedValue(undefined);
  mocks.execute.mockResolvedValue(
    formatAgentResult({
      status: "completed",
      summary: "Done",
      exitCode: 0,
      stderrTail: "",
      changedFiles: [],
      diff: "",
      files: [],
    }),
  );
});

afterEach(async () => {
  await Promise.allSettled(mocks.background);
  mocks.background.length = 0;
});

describe("orchestrator run registry operations", () => {
  it("tells the Library which runs have a stored page preview", async () => {
    const instance = agent();
    instance.setState({ ...instance.state, runs: [run("seen", 0, { screenshotUrl: "https://app.test/api/screenshots/sbx-seen" }), run("none", 1, { screenshotUrl: null })] });
    const response = await instance.onRequest(new Request("https://internal/internal/operational-state"));
    const { runs } = (await response.json()) as { runs: Array<{ runId: string; screenshotUrl?: string }> };
    expect(runs.map((item) => [item.runId, item.screenshotUrl])).toEqual([["seen", "https://app.test/api/screenshots/sbx-seen"], ["none", undefined]]);
  });

  it("keeps the default newest-slice contract while exposing aggregate-safe offset pages", async () => {
    const instance = agent();
    instance.setState({
      ...instance.state,
      runs: Array.from({ length: 501 }, (_, index) => run(`r${index}`, index)),
    });

    const unbounded = await instance.onRequest(new Request("https://internal/api/runs"));
    const unboundedBody = (await unbounded.json()) as {
      runs: Array<{ runId: string }>;
      truncated?: boolean;
    };
    expect(unboundedBody.runs).toHaveLength(500);
    expect(unboundedBody.runs[0]?.runId).toBe("r1");
    expect(unboundedBody.runs.at(-1)?.runId).toBe("r500");
    expect(unboundedBody.truncated).toBe(true);

    const first = await instance.onRequest(new Request("https://internal/api/runs?offset=0"));
    const firstBody = (await first.json()) as {
      runs: Array<{ runId: string }>;
      total: number;
      hasMore: boolean;
      nextOffset?: number;
    };
    expect(firstBody.runs.map((item) => item.runId)).toEqual(
      Array.from({ length: 500 }, (_, index) => `r${index}`),
    );
    expect(firstBody).toMatchObject({ total: 501, hasMore: true, nextOffset: 500 });

    const second = await instance.onRequest(new Request("https://internal/api/runs?offset=500"));
    const secondBody = (await second.json()) as {
      runs: Array<{ runId: string }>;
      total: number;
      hasMore: boolean;
    };
    expect(secondBody.runs.map((item) => item.runId)).toEqual(["r500"]);
    expect(secondBody).toMatchObject({ total: 501, hasMore: false });

    const bounded = await instance.onRequest(new Request("https://internal/api/runs?limit=2"));
    expect(
      ((await bounded.json()) as { runs: Array<{ runId: string }> }).runs.map((item) => item.runId),
    ).toEqual(["r500", "r499"]);
  });

  it("lets operator/UI callers archive active runs while agent principals stay terminal-only", async () => {
    const instance = agent();
    instance.setState({
      ...instance.state,
      runs: [run("active", 0, { status: "running", queuedBy: "agent-a" })],
    });

    const operatorArchive = await instance.onRequest(
      new Request("https://internal/api/runs/active/archive", { method: "POST" }),
    );
    expect(operatorArchive.status).toBe(200);
    expect(
      ((await operatorArchive.json()) as { run: { archivedAt?: number } }).run.archivedAt,
    ).toBeTypeOf("number");
  });

  it("keeps active archive closed to agent principals but allows their terminal runs", async () => {
    const instance = agent();
    instance.setState({
      ...instance.state,
      runs: [
        run("active", 0, { status: "running", queuedBy: "agent-a" }),
        run("done", 1, { status: "completed", queuedBy: "agent-a" }),
      ],
    });
    const headers = { [AGENT_PRINCIPAL_HEADER]: "agent-a" };

    const active = await sendWorkerRequest(
      instance,
      new Request("https://internal/api/runs/active/archive", { method: "POST", headers }),
    );
    expect(active.status).toBe(409);
    expect(await active.json()).toMatchObject({ error: expect.stringContaining("terminal") });

    const terminal = await sendWorkerRequest(
      instance,
      new Request("https://internal/api/runs/done/archive", { method: "POST", headers }),
    );
    expect(terminal.status).toBe(200);
    expect(((await terminal.json()) as { run: { archivedAt?: number } }).run.archivedAt).toBeTypeOf(
      "number",
    );
  });
});

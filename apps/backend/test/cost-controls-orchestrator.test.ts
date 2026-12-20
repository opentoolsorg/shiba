import { describe, expect, it, vi } from "vitest";
import { APPROVAL_TTL_MS, type DelegatedRun, type PendingApproval } from "@shiba/shared";

vi.mock("@cloudflare/think", () => ({ Think: class {
  setState(next: unknown) { Object.assign(this, { state: next }); }
} }));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));

import { WorkOrchestrator, type OrchestratorState } from "../src/agents/orchestrator.js";
import { createRun } from "../src/runs.js";
import { defaultUsageBudgetPolicy } from "../src/usage.js";

function host(state: OrchestratorState = { runs: [] }) {
  return Object.assign(Object.create(WorkOrchestrator.prototype) as WorkOrchestrator, {
    state, env: { INSTANCE_TYPE: "basic", USAGE_BUDGET_USD: "5" }, name: "owner@example.test",
  });
}

describe("orchestrator cost policy persistence", () => {
  it("stamps only the first terminal transition and preserves it through later writes", () => {
    const run: DelegatedRun = { ...createRun({ runId: "r", sandboxId: "s", repoUrl: "https://github.com/o/r", task: "fix", baseBranch: "main", publishPullRequest: false, now: 1000 }),
      status: "running", signals: [{ kind: "sandbox.ready", at: 1000 }] };
    const instance = host({ runs: [run] });
    instance.setState({ runs: [{ ...run, status: "completed", updatedAt: 2000 }] });
    const frozen = instance.state.runs[0]?.sandboxMeter;
    expect(frozen).toMatchObject({ status: "estimated", cpuSeconds: .25, ramGbSeconds: 1, diskGbSeconds: 4,
      provenance: { instanceType: "basic", startedAt: 1000, endedAt: 2000 } });
    instance.setState({ runs: [{ ...instance.state.runs[0]!, updatedAt: 9000, sandboxMeter: undefined }] });
    expect(instance.state.runs[0]?.sandboxMeter).toEqual(frozen);
    const legacy = host({ runs: [{ ...run, status: "completed" }] });
    legacy.setState({ runs: [{ ...run, status: "completed", updatedAt: 9000 }] });
    expect(legacy.state.runs[0]?.sandboxMeter).toBeUndefined();
  });

  it("persists a validated policy in DO state and survives a new host", async () => {
    const instance = host();
    const read = () => new Request("https://internal/api/usage/budget");
    expect(await (await instance.onRequest(read())).json()).toMatchObject({ policy: { dailyLimitUsd: 5 } });
    const policy = { ...defaultUsageBudgetPolicy({}), dailyLimitUsd: 2, onExceed: "stop" as const, updatedBy: "owner@example.test", updatedAt: 1000 };
    const put = (body: unknown) => new Request("https://internal/api/usage/budget", { method: "PUT", body: JSON.stringify(body) });
    expect((await instance.onRequest(put({ ...policy, monthlyLimitUsd: -1 }))).status).toBe(400);
    expect((await instance.onRequest(put(policy))).status).toBe(200);
    expect(instance.state.usageBudgetPolicy).toEqual(policy);
    expect(await (await host(structuredClone(instance.state)).onRequest(read())).json()).toEqual({ policy });
    expect((await instance.onRequest(new Request(read(), { method: "POST" }))).status).toBe(405);
    expect((await instance.onRequest(new Request(read(), { headers: { "X-Agent-Principal": "agent" } }))).status).toBe(403);
  });

  it("persists a zero-limit policy on a fresh orchestrator with no prior state", async () => {
    const instance = host();
    instance.state = undefined as unknown as OrchestratorState;
    const policy = { ...defaultUsageBudgetPolicy({}), dailyLimitUsd: 0, monthlyLimitUsd: 0, perRunLimitUsd: 0,
      onExceed: "stop" as const, updatedBy: "owner@example.test", updatedAt: 1000 };
    const response = await instance.onRequest(new Request("https://internal/api/usage/budget", {
      method: "PUT", body: JSON.stringify(policy),
    }));
    expect(response.status).toBe(200);
    expect(instance.state?.usageBudgetPolicy).toEqual(policy);
    expect(instance.state?.runs).toEqual([]);
  });
});

describe("orchestrator budget enforcement", () => {
  function budgetHost(
    policy: Parameters<typeof defaultUsageBudgetPolicy>[0] extends object ? Partial<ReturnType<typeof defaultUsageBudgetPolicy>> : never,
    runs: DelegatedRun[],
  ) {
    const instance = host({
      runs,
      usageBudgetPolicy: { ...defaultUsageBudgetPolicy({}), ...policy, updatedAt: 1, updatedBy: "owner@example.test" },
    } as OrchestratorState);
    return instance;
  }

  function running(runId: string, extra: Partial<DelegatedRun> = {}): DelegatedRun {
    return {
      ...createRun({ runId, sandboxId: `s-${runId}`, repoUrl: "https://github.com/o/r", task: "fix", baseBranch: "main", publishPullRequest: false, now: 1000 }),
      status: "running",
      signals: [{ kind: "sandbox.ready", at: 1000 }],
      ...extra,
    };
  }

  it("stops an active run when the per-run limit is crossed (onExceed=stop)", async () => {
    const instance = budgetHost({ dailyLimitUsd: null, monthlyLimitUsd: null, perRunLimitUsd: 0.00001, onExceed: "stop" }, [running("r1")]);
    await (instance as unknown as { enforceUsageBudget(now: number): Promise<void> }).enforceUsageBudget(10_000);
    const run = instance.state.runs[0]!;
    expect(run.status).toBe("cancelled");
    expect(run.errorCode).toBe("budget_exceeded");
  });

  it("holds an active run behind a budget_override approval (onExceed=ask)", async () => {
    const instance = budgetHost({ dailyLimitUsd: null, monthlyLimitUsd: null, perRunLimitUsd: 0.00001, onExceed: "ask" }, [running("r1")]);
    await (instance as unknown as { enforceUsageBudget(now: number): Promise<void> }).enforceUsageBudget(10_000);
    const run = instance.state.runs[0]!;
    expect(run.status).toBe("pending");
    expect(run.budgetHold?.blockedPeriods).toContain("run");
    const override = instance.state.pendingApprovals?.find((approval) => approval.kind === "budget_override");
    expect(override?.budgetHoldRunId).toBe("r1");
    expect(override?.status).toBe("pending");
  });

  it("does not mint a second approval while a hold is already pending", async () => {
    const instance = budgetHost({ perRunLimitUsd: 0.00001, onExceed: "ask" }, [running("r1")]);
    const enforce = instance as unknown as { enforceUsageBudget(now: number): Promise<void> };
    await enforce.enforceUsageBudget(10_000);
    await enforce.enforceUsageBudget(11_000);
    expect(instance.state.pendingApprovals?.filter((approval) => approval.kind === "budget_override")).toHaveLength(1);
  });

  it("an approved override releases the held run on the next gate", async () => {
    const instance = budgetHost({ perRunLimitUsd: 0.00001, onExceed: "ask" }, [running("r1")]);
    const internals = instance as unknown as {
      enforceUsageBudget(now: number): Promise<void>;
      gateRunOnUsageBudget(run: DelegatedRun, record: unknown): Promise<boolean>;
    };
    await internals.enforceUsageBudget(10_000);
    const override = instance.state.pendingApprovals!.find((approval) => approval.kind === "budget_override")!;
    instance.state.pendingApprovals = [{ ...override, status: "approved" as const }];
    const held = instance.state.runs[0]!;
    expect(await internals.gateRunOnUsageBudget(held, { ...override, status: "approved" })).toBe(false);
    expect(instance.state.runs[0]!.budgetHold).toBeUndefined();
  });

  it("stops the held run when the budget override is denied", async () => {
    const instance = budgetHost({ perRunLimitUsd: 0.00001, onExceed: "ask" }, [running("r1")]);
    const internals = instance as unknown as {
      enforceUsageBudget(now: number): Promise<void>;
      stopRunForBudget(run: DelegatedRun): Promise<void>;
    };
    await internals.enforceUsageBudget(10_000);
    const held = instance.state.runs[0]!;
    await internals.stopRunForBudget(held);
    expect(instance.state.runs[0]!.status).toBe("cancelled");
    expect(instance.state.runs[0]!.budgetHold).toBeUndefined();
  });

  it("blocks a fresh dispatch while the daily limit is reached (onExceed=stop)", async () => {
    const big = running("old", { usage: { costUsd: 10 } });
    const fresh = running("new");
    const instance = budgetHost({ dailyLimitUsd: 1, onExceed: "stop" }, [big, fresh]);
    const blocked = await (instance as unknown as {
      gateRunOnUsageBudget(run: DelegatedRun, record: unknown): Promise<boolean>;
    }).gateRunOnUsageBudget(fresh, undefined);
    expect(blocked).toBe(true);
    expect(instance.state.runs.find((run) => run.runId === "new")!.status).toBe("cancelled");
  });
  it("meters an executing run before the sandbox.ready signal lands", async () => {
    const live = running("live", { signals: undefined, checkpoint: "executing" });
    const instance = budgetHost({ dailyLimitUsd: null, monthlyLimitUsd: null, perRunLimitUsd: 0.00001, onExceed: "stop" }, [live]);
    await (instance as unknown as { enforceUsageBudget(now: number): Promise<void> }).enforceUsageBudget(10_000);
    expect(instance.state.runs[0]!.status).toBe("cancelled");
    expect(instance.state.runs[0]!.errorCode).toBe("budget_exceeded");
  });

  it("fences the generation when a run is held so the aborted execution cannot terminalize it", async () => {
    const live = running("held", { signals: undefined, checkpoint: "executing" });
    const instance = budgetHost({ dailyLimitUsd: null, monthlyLimitUsd: null, perRunLimitUsd: 0.00001, onExceed: "ask" }, [live]);
    const before = instance.state.runs[0]!.generation;
    await (instance as unknown as { holdRunForBudget(run: DelegatedRun, blockedPeriods: ("daily" | "monthly" | "run")[], now: number): Promise<void> })
      .holdRunForBudget(instance.state.runs[0]!, ["run"], 10_000);
    const after = instance.state.runs[0]!;
    expect(after.status).toBe("pending");
    expect(after.budgetHold?.blockedPeriods).toContain("run");
    expect(after.generation).toBe(before + 1);
  });

  it("stops a held run when its budget override has expired", async () => {
    const held = running("expired", {
      status: "pending",
      checkpoint: "dispatching",
      signals: undefined,
      budgetHold: { approvalId: "budget-override:expired:1", blockedPeriods: ["run"], at: 1000 },
    });
    const approval = {
      threadKey: "owner@example.test",
      approvalId: "budget-override:expired:1",
      repoUrl: "https://github.com/o/r",
      task: "fix",
      kind: "budget_override",
      budgetHoldRunId: "expired",
      status: "pending",
      createdAt: 1000,
    } as PendingApproval;
    const instance = budgetHost({ dailyLimitUsd: null, monthlyLimitUsd: null, perRunLimitUsd: null, onExceed: "ask" }, [held]);
    instance.state.pendingApprovals = [approval];
    await (instance as unknown as { enforceUsageBudget(now: number): Promise<void> })
      .enforceUsageBudget(1000 + APPROVAL_TTL_MS + 1);
    expect(instance.state.runs[0]!.status).toBe("cancelled");
    expect(instance.state.runs[0]!.budgetHold).toBeUndefined();
  });

  it("redispatches an approved override under the held run's original tool call id", async () => {
    const approval = {
      approvalId: "orig",
      decidedBy: "owner@example.test",
      decidedAt: 1,
      inputHash: "hash",
    } as NonNullable<DelegatedRun["approval"]>;
    const held = {
      ...running("agent-tool:orig", { status: "pending", checkpoint: "dispatching", signals: undefined }),
      approval,
      budgetHold: { approvalId: "budget-override:orig:1", blockedPeriods: ["run"], at: 1 },
    };
    const override = {
      threadKey: "owner@example.test",
      approvalId: "budget-override:orig:1",
      repoUrl: "https://github.com/o/r",
      task: "fix",
      kind: "budget_override",
      budgetHoldRunId: "agent-tool:orig",
      status: "approved",
      createdAt: 1,
      decidedBy: "owner@example.test",
      decidedAt: 2,
    } as PendingApproval;
    const execute = vi.fn(async (_input: unknown, _options?: { toolCallId?: string }) => "ok");
    const instance = host({ runs: [held], pendingApprovals: [override] } as OrchestratorState);
    const internals = instance as unknown as {
      dispatchApprovedRun(run: DelegatedRun, record: PendingApproval | undefined, approvalId: string): void;
      approvedRunDelegate(): { execute: typeof execute };
      gateRunOnUsageBudget(run: DelegatedRun, record: PendingApproval | undefined): Promise<boolean>;
      keepAliveWhile(work: () => Promise<void>): Promise<void>;
    };
    internals.gateRunOnUsageBudget = async () => false;
    internals.approvedRunDelegate = () => ({ execute });
    internals.keepAliveWhile = (work) => work();
    internals.dispatchApprovedRun(instance.state.runs[0]!, override, override.approvalId);
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    expect(execute.mock.calls[0]?.[1]).toEqual({ toolCallId: "orig" });
  });

});


describe("orchestrator credit ledger", () => {
  /** The minimum D1 surface the credit path touches, so a sweep can be observed. */
  function creditDb(options: { creditedMicroUsd?: number; accountCreatedAt?: number | null; failReads?: number; failWrites?: boolean } = {}) {
    const state = {
      debits: new Map<string, { runId: string; amount: number }>(),
      attribution: new Map<string, unknown[]>(),
      pending: new Map<string, number>(),
      creditedMicroUsd: options.creditedMicroUsd ?? 0,
      accountCreatedAt: options.accountCreatedAt === undefined ? 0 : options.accountCreatedAt,
      reads: options.failReads ?? 0,
      failWrites: options.failWrites ?? false,
    };
    const maybeFailRead = () => {
      if (state.reads > 0) { state.reads -= 1; throw new Error("D1 transient"); }
    };
    const maybeFailWrite = () => {
      if (state.failWrites) throw new Error("D1 write failed");
    };
    const submit = (sql: string, params: unknown[]) => {
      if (sql.includes("workspace_billing_accounts")) { maybeFailWrite(); return { changes: 0 }; }
      if (sql.includes("INSERT OR REPLACE INTO workspace_billing_pending")) {
        maybeFailWrite();
        const [subject, runId, amount] = params as [string, string, number];
        state.pending.set(subject + "/" + runId, amount);
        return { changes: 1 };
      }
      if (sql.includes("DELETE FROM workspace_billing_pending")) {
        maybeFailWrite();
        const [subject, runId] = params as [string, string];
        state.pending.delete(subject + "/" + runId);
        return { changes: 1 };
      }
      if (sql.includes("INSERT OR IGNORE INTO workspace_billing_debits")) {
        maybeFailWrite();
        const [entryId, , runId, amount] = params as [string, string, string, number];
        if (state.debits.has(entryId)) return { changes: 0 };
        state.debits.set(entryId, { runId, amount });
        return { changes: 1 };
      }
      if (sql.includes("INSERT OR IGNORE INTO workspace_billing_run_attribution")) {
        const key = `${String(params[0])}/${String(params[1])}`;
        if (state.attribution.has(key)) return { changes: 0 };
        state.attribution.set(key, params.slice(2, 7));
        return { changes: 1 };
      }
      maybeFailWrite();
      return { changes: 0 };
    };
    const first = (sql: string, params: unknown[]) => {
      maybeFailRead();
      if (sql.includes("workspace_billing_accounts")) {
        return state.accountCreatedAt === null ? null : { owner: String(params[0]), stripe_customer_id: null, created_at: state.accountCreatedAt };
      }
      if (sql.includes("kind='refund') AS total")) return { total: state.creditedMicroUsd };
      if (sql.includes("FROM workspace_billing_pending")) {
        const subject = String(params[0]);
        let total = 0;
        for (const [key, amount] of state.pending) if (key.startsWith(subject + "/")) total += amount;
        return { total };
      }
      if (sql.includes("FROM workspace_billing_debits WHERE subject=? AND kind='run'")) {
        return { total: [...state.debits.values()].reduce((sum, entry) => sum + entry.amount, 0) };
      }
      return null;
    };
    const db = {
      state,
      prepare: (sql: string) => {
        const bound: unknown[] = [];
        const call = {
          bind: (...params: unknown[]) => { bound.length = 0; bound.push(...params); return call; },
          run: async () => ({ meta: submit(sql, bound) }),
          first: async () => first(sql, bound),
          all: async () => {
            maybeFailRead();
            if (sql.includes("SELECT run_id FROM workspace_billing_debits")) {
              return { results: [...state.debits.values()].map((entry) => ({ run_id: entry.runId })) };
            }
            return { results: [] };
          },
        };
        return call;
      },
    };
    return db;
  }
  function ledgerHost(runs: DelegatedRun[], db: ReturnType<typeof creditDb>) {
    const instance = host({ runs });
    instance.env = { INSTANCE_TYPE: "basic", STRIPE_SECRET_KEY: "sk_test_1", STRIPE_WEBHOOK_SECRET: "whsec_1", AGENT_AUDIT: db } as unknown as typeof instance.env;
    return instance as unknown as {
      state: OrchestratorState;
      env: Record<string, unknown>;
      clearRuns(): Promise<void>;
      enforceUsageBudget(now: number): Promise<void>;
      settleCreditDebits(now: number): Promise<boolean>;
      gateRunOnUsageBudget(run: DelegatedRun, record: unknown): Promise<boolean>;
    };
  }
  const finished = (runId: string, costUsd: number, extra: Partial<DelegatedRun> = {}): DelegatedRun => ({
    ...createRun({ runId, sandboxId: "s-" + runId, repoUrl: "https://github.com/o/r", task: "fix", baseBranch: "main", publishPullRequest: false, now: 1000 }),
    status: "completed", queuedBy: "owner@example.test", usage: { costUsd }, ...extra,
  });

  const kvStore = (entries: [string, unknown][] = []) => {
    const kv = new Map<string, unknown>(entries);
    const storage = { kv: { get: (key: string) => kv.get(key), put: (key: string, value: unknown) => kv.set(key, value), delete: (key: string) => kv.delete(key) } };
    return { kv, ctx: { storage } };
  };
  /** Sandbox objects whose egress recorded each run's model calls, keyed by sandbox id. */
  const sandboxes = (recorded: Record<string, unknown>) => ({
    idFromName: (name: string) => name,
    idFromString: (id: string) => id,
    get: (sandboxId: string) => ({
      readModelFunding: async () => {
        const value = recorded[sandboxId];
        if (value instanceof Error) throw value;
        return value ?? null;
      },
    }),
  });

  it("bills a run by the funding answer it stored, then forgets it", async () => {
    const db = creditDb({ creditedMicroUsd: 5_000_000 });
    const { kv, ctx } = kvStore([["model-funding:client-run", { funding: "client", source: "lookup" }]]);
    const instance = ledgerHost([finished("client-run", 2), finished("shared-run", 2)], db);
    Object.assign(instance, { ctx });
    await instance.settleCreditDebits(10_000);
    // The client's own key paid the model, so only compute (none here) is charged.
    expect([...db.state.debits.values()].map((entry) => entry.amount)).toEqual([2_000_000]);
    expect(kv.get("model-funding:client-run")).toEqual({ funding: "client", source: "lookup", final: true });
    expect(kv.has("model-funding:shared-run")).toBe(false);
  });

  it("stores a run's funding answer only after it dispatched", async () => {
    const db = creditDb({ creditedMicroUsd: 5_000_000 });
    const { kv, ctx } = kvStore();
    const queued = { ...finished("queued-run", 0), status: "running" as const, signals: [] };
    const instance = ledgerHost([queued], db);
    Object.assign(instance, { ctx });
    await instance.settleCreditDebits(10_000);
    // A key added before the first model call can still change who pays.
    expect(kv.has("model-funding:queued-run")).toBe(false);
    instance.state.runs = [{ ...queued, signals: [{ kind: "sandbox.ready", at: 2_000 }] }];
    await instance.settleCreditDebits(11_000);
    expect(kv.get("model-funding:queued-run")).toEqual({ funding: "deployment", source: "lookup" });
  });

  it("bills a fast run by what its egress recorded, though the client's key is gone", async () => {
    const db = creditDb({ creditedMicroUsd: 5_000_000 });
    const { kv, ctx } = kvStore();
    // The run ended before any sweep, and no key is saved now, so a key
    // lookup alone would say the deployment paid.
    const recorded: Record<string, unknown> = { "s-fast-run": "client" };
    const instance = ledgerHost([finished("fast-run", 2)], db);
    instance.env.Sandbox = sandboxes(recorded);
    Object.assign(instance, { ctx });
    await instance.settleCreditDebits(10_000);
    expect(db.state.debits.size).toBe(0);
    expect(kv.get("model-funding:fast-run")).toEqual({ funding: "client", source: "egress", final: true });
    // The settled answer is final: later sweeps do not read the sandbox again.
    recorded["s-fast-run"] = new Error("sandbox gone");
    expect(await instance.settleCreditDebits(11_000)).toBe(true);
    expect(db.state.debits.size).toBe(0);
  });

  it("bills the model cost when any call of the run used the deployment's access", async () => {
    const db = creditDb({ creditedMicroUsd: 5_000_000 });
    const running = { ...finished("mixed-run", 2), status: "running" as const, signals: [{ kind: "sandbox.ready" as const, at: 2_000 }] };
    const { kv, ctx } = kvStore();
    const recorded: Record<string, unknown> = { "s-mixed-run": "client" };
    const instance = ledgerHost([running], db);
    instance.env.Sandbox = sandboxes(recorded);
    Object.assign(instance, { ctx });
    await instance.settleCreditDebits(10_000);
    expect(kv.get("model-funding:mixed-run")).toEqual({ funding: "client", source: "egress" });
    // A later call fell back to the deployment's access.
    recorded["s-mixed-run"] = "deployment";
    instance.state.runs = [{ ...running, status: "completed" }];
    await instance.settleCreditDebits(11_000);
    expect([...db.state.debits.values()].map((entry) => entry.amount)).toEqual([2_000_000]);
  });

  it("retries a run whose sandbox record could not be read, and bills nothing meanwhile", async () => {
    const db = creditDb({ creditedMicroUsd: 5_000_000 });
    const { kv, ctx } = kvStore();
    const recorded: Record<string, unknown> = { "s-flaky-run": new Error("sandbox unreachable") };
    const instance = ledgerHost([finished("flaky-run", 2)], db);
    instance.env.Sandbox = sandboxes(recorded);
    Object.assign(instance, { ctx });
    db.state.pending.set("user:owner@example.test/flaky-run", 1_500_000);
    expect(await instance.settleCreditDebits(10_000)).toBe(false);
    expect(db.state.debits.size).toBe(0);
    // The run's hold stays until its bill is known, so the balance cannot rise.
    expect([...db.state.pending.keys()]).toEqual(["user:owner@example.test/flaky-run"]);
    expect(kv.has("model-funding:flaky-run")).toBe(false);
    recorded["s-flaky-run"] = "client";
    expect(await instance.settleCreditDebits(11_000)).toBe(true);
    expect(db.state.debits.size).toBe(0);
    expect(db.state.pending.size).toBe(0);
  });

  it("debits a settled run once, so a repeated sweep cannot bill it twice", async () => {
    const db = creditDb({ creditedMicroUsd: 5_000_000 });
    const instance = ledgerHost([finished("r1", 2)], db);
    await instance.settleCreditDebits(10_000);
    expect([...db.state.debits.values()].map((entry) => entry.amount)).toEqual([2_000_000]);
    await instance.settleCreditDebits(11_000);
    expect(db.state.debits.size).toBe(1);
  });

  it("labels each new debit with who and what it paid for", async () => {
    const db = creditDb({ creditedMicroUsd: 5_000_000 });
    const run = finished("r1", 2, {
      customAgentId: "emp_1", routineRun: { automationId: "auto_1", test: false },
      route: { purpose: "coding", connectionId: null, modelId: "anthropic/claude-sonnet-5-5", harness: "claude-code", policyVersion: 1 },
    });
    await ledgerHost([run], db).settleCreditDebits(10_000);
    expect([...db.state.attribution.values()]).toEqual([
      ["owner@example.test", "emp_1", "session:default", "auto_1", "anthropic/claude-sonnet-5-5"],
    ]);
  });

  it("never debits runs that started before billing existed for the payer", async () => {
    const db = creditDb({ creditedMicroUsd: 5_000_000, accountCreatedAt: 5_000 });
    const instance = ledgerHost([finished("old", 3, { createdAt: 1_000 }), finished("new", 1, { createdAt: 6_000 })], db);
    await instance.settleCreditDebits(10_000);
    expect([...db.state.debits.values()].map((entry) => entry.runId)).toEqual(["new"]);
  });

  it("publishes the account's executing runs so every thread sees the same balance", async () => {
    const db = creditDb({ creditedMicroUsd: 5_000_000 });
    const running: DelegatedRun = { ...finished("r2", 1.5), status: "running" };
    const instance = ledgerHost([running], db);
    await instance.settleCreditDebits(10_000);
    expect([...db.state.pending.values()]).toEqual([1_500_000]);
    instance.state.runs = [{ ...instance.state.runs[0]!, status: "completed" }];
    await instance.settleCreditDebits(11_000);
    expect(db.state.pending.size).toBe(0);
    expect(db.state.debits.size).toBe(1);
  });

  it("stops a running run only once a reading proves the balance is spent", async () => {
    const db = creditDb({ creditedMicroUsd: 0 });
    const running: DelegatedRun = { ...finished("r3", 0), status: "running" };
    const instance = ledgerHost([running], db);
    await instance.enforceUsageBudget(10_000);
    expect(instance.state.runs[0]).toMatchObject({ status: "cancelled", errorCode: "budget_exceeded" });
  });

  it("refuses a new dispatch but leaves running work alone when the ledger read fails", async () => {
    const db = creditDb({ creditedMicroUsd: 5_000_000, failReads: 2 });
    const queuedRun: DelegatedRun = { ...finished("r4", 0), status: "pending" };
    const running: DelegatedRun = { ...finished("r5", 0), status: "running" };
    const instance = ledgerHost([queuedRun, running], db);
    expect(await instance.gateRunOnUsageBudget(queuedRun, undefined)).toBe(true);
    expect(instance.state.runs.find((run) => run.runId === "r4")).toMatchObject({ status: "cancelled" });
    db.state.reads = 2;
    await instance.enforceUsageBudget(10_000);
    expect(instance.state.runs.find((run) => run.runId === "r5")?.status).toBe("running");
  });

  it("keeps run history when a debit cannot be written", async () => {
    const db = creditDb({ creditedMicroUsd: 5_000_000, failWrites: true });
    const instance = ledgerHost([finished("r6", 1)], db);
    expect(await instance.settleCreditDebits(10_000)).toBe(false);
    await expect(instance.clearRuns()).rejects.toThrow(/credit ledger unavailable/i);
    expect(instance.state.runs).toHaveLength(1);
  });

  it("exempts plan and paired-computer runs only when the switch is off", async () => {
    const subscription: DelegatedRun = { ...finished("r7", 0), status: "pending", authAccount: "plan" };
    const strict = ledgerHost([subscription], creditDb({ creditedMicroUsd: 0 }));
    expect(await strict.gateRunOnUsageBudget(subscription, undefined)).toBe(true);
    const lenient = ledgerHost([subscription], creditDb({ creditedMicroUsd: 0 }));
    lenient.env = { ...lenient.env, SHIBA_CREDITS_GATE_USER_FUNDED_RUNS: "0" };
    expect(await lenient.gateRunOnUsageBudget(subscription, undefined)).toBe(false);
    expect(lenient.state.runs[0]?.status).toBe("pending");
  });

  it("bills a team run to its workspace, not to the person running it", async () => {
    const db = creditDb({ creditedMicroUsd: 0 });
    const instance = ledgerHost([finished("r8", 1, { orgId: "team:ws_0123456789abcdef01234567" })], db);
    await instance.settleCreditDebits(10_000);
    const entries = [...db.state.debits.keys()];
    expect(entries).toHaveLength(1);
    expect(entries[0]).toContain("team:ws_0123456789abcdef01234567");
  });

  it("leaves runs whose payer cannot be resolved alone, neither charged nor stopped", async () => {
    const db = creditDb({ creditedMicroUsd: 0 });
    const slackHost = host({ runs: [{ ...finished("r9", 1), queuedBy: undefined }] });
    slackHost.name = "slack:thread";
    slackHost.env = { INSTANCE_TYPE: "basic", STRIPE_SECRET_KEY: "sk_test_1", STRIPE_WEBHOOK_SECRET: "whsec_1", AGENT_AUDIT: db } as unknown as typeof slackHost.env;
    const instance = slackHost as unknown as ReturnType<typeof ledgerHost>;
    await instance.settleCreditDebits(10_000);
    expect(db.state.debits.size).toBe(0);
    await instance.enforceUsageBudget(10_000);
    expect(instance.state.runs[0]?.status).toBe("completed");
  });
});

describe("orchestrator credit cutoff", () => {
  function plainDb(accountCreatedAt: number | null) {
    const state = { debits: new Map<string, number>(), pending: new Map<string, number>() };
    const rows = (sql: string, params: unknown[]) => {
      if (sql.includes("workspace_billing_accounts")) return accountCreatedAt === null ? null : { owner: String(params[0]), stripe_customer_id: null, created_at: accountCreatedAt };
      if (sql.includes("kind='refund') AS total")) return { total: 0 };
      if (sql.includes("FROM workspace_billing_pending")) {
        const subject = String(params[0]);
        return { total: [...state.pending].filter(([key]) => key.startsWith(subject + "/")).reduce((sum, [, amount]) => sum + amount, 0) };
      }
      if (sql.includes("FROM workspace_billing_debits WHERE subject=? AND kind='run'")) return { total: [...state.debits.values()].reduce((sum, amount) => sum + amount, 0) };
      return null;
    };
    const db = {
      state,
      prepare: (sql: string) => {
        const bound: unknown[] = [];
        const call = {
          bind: (...params: unknown[]) => { bound.length = 0; bound.push(...params); return call; },
          run: async () => {
            if (sql.includes("INSERT OR IGNORE INTO workspace_billing_debits")) {
              const [entryId, , runId, amount] = bound as [string, string, string, number];
              if (state.debits.has(entryId)) return { meta: { changes: 0 } };
              state.debits.set(entryId, amount);
              void runId;
              return { meta: { changes: 1 } };
            }
            if (sql.includes("INSERT OR REPLACE INTO workspace_billing_pending")) {
              const [subject, runId, amount] = bound as [string, string, number];
              state.pending.set(subject + "/" + runId, amount);
              return { meta: { changes: 1 } };
            }
            if (sql.includes("DELETE FROM workspace_billing_pending")) {
              const [subject, runId] = bound as [string, string];
              state.pending.delete(subject + "/" + runId);
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          },
          first: async () => rows(sql, bound),
          all: async () => ({ results: sql.includes("SELECT run_id FROM workspace_billing_debits") ? [...state.debits.keys()].map((id) => ({ run_id: id.split("_").at(-1) })) : [] }),
        };
        return call;
      },
    };
    return db;
  }
  function instanceFor(runs: DelegatedRun[], db: ReturnType<typeof plainDb>) {
    const instance = host({ runs });
    instance.env = { INSTANCE_TYPE: "basic", STRIPE_SECRET_KEY: "sk_test_1", STRIPE_WEBHOOK_SECRET: "whsec_1", AGENT_AUDIT: db } as unknown as typeof instance.env;
    return instance as unknown as { state: OrchestratorState; settleCreditDebits(now: number): Promise<boolean> };
  }
  const runAt = (runId: string, createdAt: number, extra: Partial<DelegatedRun> = {}): DelegatedRun => ({
    ...createRun({ runId, sandboxId: "s-" + runId, repoUrl: "https://github.com/o/r", task: "fix", baseBranch: "main", publishPullRequest: false, now: createdAt }),
    status: "completed", queuedBy: "owner@example.test", usage: { costUsd: 1 }, ...extra,
  });

  it("applies the cutoff to every run, not only the first one it sees for a payer", async () => {
    const db = plainDb(5_000);
    const instance = instanceFor([runAt("new", 6_000), runAt("old-a", 1_000), runAt("old-b", 2_000)], db);
    await instance.settleCreditDebits(10_000);
    expect([...db.state.debits.keys()].map((id) => id.split("_").at(-1))).toEqual(["new"]);
  });

  it("charges nothing for a payer who has no account yet", async () => {
    const db = plainDb(null);
    const instance = instanceFor([runAt("a", 6_000), runAt("b", 7_000)], db);
    await instance.settleCreditDebits(10_000);
    expect(db.state.debits.size).toBe(0);
  });

  it("charges a run queued before billing when it dispatched after it", async () => {
    const db = plainDb(5_000);
    const queuedEarly: DelegatedRun = runAt("late-dispatch", 1_000, { signals: [{ kind: "sandbox.ready", at: 7_000 }] });
    const neverStarted = runAt("never-started", 1_000);
    const instance = instanceFor([queuedEarly, neverStarted], db);
    await instance.settleCreditDebits(10_000);
    expect([...db.state.debits.keys()].map((id) => id.split("_").at(-1))).toEqual(["late-dispatch"]);
  });
});

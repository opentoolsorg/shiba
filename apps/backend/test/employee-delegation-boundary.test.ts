import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";

const childAgent = {
  id: "emp-child",
  orgId: "self-hosted",
  slug: "research-specialist",
  version: 3,
  createdAt: 1,
  updatedAt: 2,
  config: {
    name: "Research specialist",
    title: "Researcher",
    department: "operations",
    instructions: "Compare options and cite evidence.",
    expectedDeliverables: ["source table"],
    model: "child-primary-model",
  },
};

vi.mock("../src/custom-agents-store.js", () => ({
  listCustomAgents: vi.fn(async () => [childAgent]),
  getCustomAgentById: vi.fn(async (_env: unknown, _orgId: string, employeeId: string) => employeeId === "emp-child" ? childAgent : null),
}));

const resolveContext = vi.hoisted(() => vi.fn(async () => ({
  employeeId: "emp-parent",
  employeeVersion: 1,
  actorId: "owner@example.test",
  role: "owner",
  principal: { kind: "agent", principal: "owner@example.test", orgId: "self-hosted", scopes: [], created: 0, revoked: false },
  allowed: ["mcp:shiba:one", "mcp:shiba:two"],
  resources: { "mcp:shiba:one": ["resource"], "mcp:shiba:two": ["resource"] },
})));

vi.mock("../src/employee-run-tools.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/employee-run-tools.js")>(),
  createEmployeeRunTools: vi.fn(() => ({})),
  resolveEmployeeRunToolContext: resolveContext,
}));

vi.mock("workers-ai-provider", () => ({
  createWorkersAI: () => (modelId: string) => ({ modelId }),
}));

vi.mock("ai", async (importOriginal) => ({
  ...await importOriginal<typeof import("ai")>(),
  generateText: vi.fn(async () => ({ text: "model answer" })),
}));

vi.mock("agents", () => ({
  Agent: class {
    initialState = { startedAt: 0 };
    private currentState: { startedAt: number } | undefined;
    constructor(protected ctx: DurableObjectState, protected env: unknown) {}
    get state(): { startedAt: number } { return this.currentState ?? this.initialState; }
    setState(state: { startedAt: number }): void { this.currentState = state; }
    get sessionAffinity(): string { return "test-employee-runtime"; }
    keepAliveWhile<T>(run: () => Promise<T>): Promise<T> { return run(); }
    async listSchedules(): Promise<[]> { return []; }
  },
}));

import { generateText } from "ai";
import { EmployeeRuntime } from "../src/employee-runtime-do.js";
import type { Env } from "../src/env.js";
import { decideEmployeeActionApproval, listEmployeeActionApprovals } from "../src/employee-tool-store.js";
import { EMPLOYEE_DELEGATION_CAPABILITY_ID, setEmployeeToolLevel, type EmployeeToolLevel } from "../src/employee-tool-levels.js";
import { EMPLOYEE_DELEGATION_REJECTION_COOLDOWN_MS } from "../src/employee-delegation-approval.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

function ctxFor(db: DatabaseSync): DurableObjectState {
  return {
    storage: {
      sql: {
        exec(sql: string, ...params: SQLInputValue[]) {
          const statement = db.prepare(sql);
          let rows: unknown[] = [];
          if (statement.columns().length) rows = statement.all(...params);
          else statement.run(...params);
          return { toArray: () => rows };
        },
      },
    },
    blockConcurrencyWhile(callback: () => Promise<void>) { void callback(); },
  } as unknown as DurableObjectState;
}

function fixture() {
  const d1 = customAgentD1();
  const instances = new Map<string, EmployeeRuntime>();
  const databases = new Map<string, DatabaseSync>();
  const namespace = {
    idFromName: (name: string) => name,
    get: (name: string) => ({
      fetch: (input: Request | string, init?: RequestInit) => {
        const request = typeof input === "string" ? new Request(input, init) : input;
        const runtime = instances.get(name);
        if (!runtime) return Promise.resolve(Response.json({ error: "missing test runtime" }, { status: 503 }));
        return runtime.onRequest(request);
      },
    }),
  };
  const tripped: string[] = [];
  const tripwire = (binding: string) => new Proxy({}, { get: (_target, property) => { tripped.push(`${binding}.${String(property)}`); throw new Error(`${binding} must not be used by inference-only delegation`); } });
  const env = {
    AI: {},
    AGENT_AUDIT: d1.database,
    ORCHESTRATOR_MODEL: "parent-primary-model",
    REVIEW_MODEL: "backup-model",
    EmployeeRuntime: namespace,
    WorkOrchestrator: tripwire("WorkOrchestrator"),
    Sandbox: tripwire("Sandbox"),
    OpenCodeAgent: tripwire("OpenCodeAgent"),
    ConversationRoom: tripwire("ConversationRoom"),
    LocalDispatch: tripwire("LocalDispatch"),
  } as unknown as Env;
  const make = (employeeId: string) => {
    const db = new DatabaseSync(":memory:");
    const runtime = new EmployeeRuntime(ctxFor(db), env);
    void runtime.onStart();
    instances.set(`employee-runtime:self-hosted:${employeeId}`, runtime);
    databases.set(employeeId, db);
    return runtime;
  };
  const parent = make("emp-parent");
  make("emp-child");
  return { env, parent, instances, databases, d1, tripped };
}

const parentProfile = {
  orgId: "self-hosted",
  employeeId: "emp-parent",
  employeeVersion: 1,
  name: "Workspace chief",
  instructions: "Coordinate specialists.",
  model: "parent-primary-model",
};

async function turnAndTools(runtime: EmployeeRuntime, message = "coordinate this work") {
  const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/chat", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ profile: parentProfile, conversationId: "default", message, mode: "chat", toolActorId: "owner@example.test" }),
  }));
  expect(response.status).toBe(200);
  const call = vi.mocked(generateText).mock.calls.at(-1)?.[0] as { tools?: Record<string, { execute: (input: never, options: never) => Promise<unknown> }> } | undefined;
  const { list_agents, delegate_agent } = call?.tools ?? {};
  if (!list_agents || !delegate_agent) throw new Error("delegation tools were not exposed");
  return { list: (input: object = {}) => list_agents.execute(input as never, options) as Promise<{ status?: string; agents: unknown[]; count?: number }>,
    delegate: (input: object) => delegate_agent.execute(input as never, options) as Promise<{ status: string; approvalId?: string; delegationId?: string }> };
}

const options = { toolCallId: "test-call", messages: [], abortSignal: new AbortController().signal } as never;
const request = { description: "research specialist for vendor evidence", task: "Compare two vendors against the stated constraints." };

type Fixture = ReturnType<typeof fixture>;
const bindings = (f: Fixture) => ({ AGENT_AUDIT: f.d1.database }) as never;
const setLevel = (f: Fixture, level: EmployeeToolLevel) =>
  setEmployeeToolLevel(bindings(f), { orgId: "self-hosted", employeeId: "emp-parent", capabilityId: EMPLOYEE_DELEGATION_CAPABILITY_ID, level, setBy: "manager@example.test" });
const decide = (f: Fixture, approvalId: string, approved: boolean) =>
  decideEmployeeActionApproval(bindings(f), { orgId: "self-hosted", employeeId: "emp-parent", approvalId, approved, decidedBy: "owner@example.test", requirePendingTransition: true });
const count = (db: DatabaseSync, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const childRows = (f: Fixture) => count(f.databases.get("emp-child") as DatabaseSync, "employee_runtime_messages")
  + count(f.databases.get("emp-child") as DatabaseSync, "employee_runtime_executions");
const delegationRows = (f: Fixture) => count(f.databases.get("emp-parent") as DatabaseSync, "employee_runtime_delegations");
const tableCounts = (f: Fixture) => Object.fromEntries((f.d1.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>)
  .map(({ name }) => [name, count(f.d1.sqlite, `"${name}"`)]));

describe("employee delegation boundary", () => {
  beforeEach(() => {
    vi.mocked(generateText).mockReset();
    vi.mocked(generateText).mockResolvedValue({ text: "model answer" } as never);
  });

  it("an admitted inference-only delegation creates no run, approval, sandbox or orchestrator state", async () => {
    const f = fixture();
    const before = tableCounts(f);
    const tools = await turnAndTools(f.parent);
    expect(await tools.list()).toMatchObject({ count: 1 });
    expect(await tools.delegate(request)).toMatchObject({ status: "completed" });
    expect(delegationRows(f)).toBe(1);
    expect(tableCounts(f)).toEqual(before);
    expect(f.tripped).toEqual([]);
  });

  it("a delegation that Ask admits after approval creates only the approval it consumed", async () => {
    const f = fixture();
    await setLevel(f, "ask");
    const before = tableCounts(f);
    const tools = await turnAndTools(f.parent);
    const pending = await tools.delegate(request);
    await decide(f, pending.approvalId ?? "", true);
    expect(await tools.delegate(request)).toMatchObject({ status: "completed" });
    const after = tableCounts(f);
    const changed = Object.keys(after).filter((table) => after[table] !== before[table]);
    expect(changed).toEqual(["employee_tool_approvals"]);
    expect(after.employee_tool_approvals).toBe((before.employee_tool_approvals ?? 0) + 1);
    expect(f.tripped).toEqual([]);
  });

  it("an Ask rejection leaves no child conversation, execution or delegation row, however often it is retried", async () => {
    const f = fixture();
    await setLevel(f, "ask");
    const tools = await turnAndTools(f.parent);
    const asked = await tools.delegate(request);
    expect(asked).toMatchObject({ status: "pending_approval" });
    await decide(f, asked.approvalId ?? "", false);
    for (let retry = 0; retry < 5; retry += 1) {
      expect(await tools.delegate(request)).toMatchObject({ status: "denied", approvalId: asked.approvalId });
      expect(childRows(f)).toBe(0);
      expect(delegationRows(f)).toBe(0);
    }
    expect(await listEmployeeActionApprovals(bindings(f), { orgId: "self-hosted", status: "pending", limit: 20 })).toEqual([]);
    expect(f.tripped).toEqual([]);
  });

  it("a rejected request is not re-asked during the cooldown, but a changed or later request is", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const f = fixture();
      await setLevel(f, "ask");
      const tools = await turnAndTools(f.parent);
      const first = await tools.delegate(request);
      await decide(f, first.approvalId ?? "", false);
      expect(await tools.delegate(request)).toMatchObject({ status: "denied", approvalId: first.approvalId });
      const changed = await tools.delegate({ ...request, task: "Compare three vendors instead." });
      expect(changed).toMatchObject({ status: "pending_approval" });
      expect(changed.approvalId).not.toBe(first.approvalId);
      vi.setSystemTime(Date.now() + EMPLOYEE_DELEGATION_REJECTION_COOLDOWN_MS + 1000);
      const later = await tools.delegate(request);
      expect(later).toMatchObject({ status: "pending_approval" });
      expect(later.approvalId).not.toBe(first.approvalId);
      expect(childRows(f)).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Off refuses list_agents and delegate_agent on every call, including calls that carry an old approval", async () => {
    const f = fixture();
    await setLevel(f, "ask");
    const tools = await turnAndTools(f.parent);
    const asked = await tools.delegate(request);
    await decide(f, asked.approvalId ?? "", true);
    await setLevel(f, "off");
    const before = tableCounts(f);
    for (let call = 0; call < 3; call += 1) {
      expect(await tools.list({ query: "research" })).toMatchObject({ status: "blocked", agents: [], count: 0 });
      expect(await tools.delegate(request)).toMatchObject({ status: "blocked" });
      expect(await tools.delegate({ ...request, task: `Different task ${call}` })).toMatchObject({ status: "blocked" });
    }
    expect(childRows(f)).toBe(0);
    expect(delegationRows(f)).toBe(0);
    expect(tableCounts(f)).toEqual(before);
    expect(d1Consumed(f, asked.approvalId ?? "")).toBeNull();
    const next = vi.mocked(generateText).mock.calls.length;
    await f.parent.onRequest(new Request("https://do/internal/employee-runtime/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile: parentProfile, conversationId: "default", message: "next turn", mode: "chat", toolActorId: "owner@example.test" }),
    }));
    const nextCall = vi.mocked(generateText).mock.calls.at(next)?.[0] as { tools?: Record<string, unknown> } | undefined;
    const nextTools = nextCall?.tools ?? {};
    expect(nextCall).toBeDefined();
    expect(nextTools).not.toHaveProperty("list_agents");
    expect(nextTools).not.toHaveProperty("delegate_agent");
  });

  it("repeated identical asks in one turn raise one pending approval, not one per call", async () => {
    const f = fixture();
    await setLevel(f, "ask");
    const tools = await turnAndTools(f.parent);
    const ids = new Set<string | undefined>();
    for (let call = 0; call < 6; call += 1) ids.add((await tools.delegate(request)).approvalId);
    expect(ids.size).toBe(1);
    expect(await listEmployeeActionApprovals(bindings(f), { orgId: "self-hosted", status: "pending", limit: 20 })).toHaveLength(1);
  });
});

function d1Consumed(f: Fixture, approvalId: string): string | null {
  const row = f.d1.sqlite.prepare("SELECT consumed_invocation_id AS id FROM employee_tool_approvals WHERE approval_id=?").get(approvalId) as { id: string | null } | undefined;
  return row?.id ?? null;
}

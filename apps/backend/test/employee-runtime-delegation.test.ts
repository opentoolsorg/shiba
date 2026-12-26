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
import { clampEmployeeRunToolContext } from "../src/employee-delegation.js";
import { createEmployeeRunTools } from "../src/employee-run-tools.js";
import { decideEmployeeActionApproval, listEmployeeActionApprovals } from "../src/employee-tool-store.js";
import { EMPLOYEE_DELEGATION_CAPABILITY_ID, setEmployeeToolLevel, type EmployeeToolLevel } from "../src/employee-tool-levels.js";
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
  const env = {
    AI: {},
    AGENT_AUDIT: d1.database,
    ORCHESTRATOR_MODEL: "parent-primary-model",
    REVIEW_MODEL: "backup-model",
    EmployeeRuntime: namespace,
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
  return { env, parent, instances, databases, d1 };
}

const parentProfile = {
  orgId: "self-hosted",
  employeeId: "emp-parent",
  employeeVersion: 1,
  name: "Workspace chief",
  instructions: "Coordinate specialists.",
  model: "parent-primary-model",
};

function chatBody(extra: Record<string, unknown> = {}) {
  return {
    profile: parentProfile,
    conversationId: "default",
    message: "coordinate this work",
    mode: "chat",
    toolActorId: "owner@example.test",
    ...extra,
  };
}

async function turnAndTools(runtime: EmployeeRuntime, extra: Record<string, unknown> = {}) {
  const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/chat", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(chatBody(extra)),
  }));
  expect(response.status).toBe(200);
  const call = vi.mocked(generateText).mock.calls.at(-1)?.[0] as { tools?: Record<string, { execute: (input: never, options: never) => Promise<unknown> }> } | undefined;
  if (!call?.tools?.list_agents || !call.tools.delegate_agent) throw new Error("delegation tools were not exposed");
  return call.tools;
}

function requiredTool(tools: Record<string, { execute: (input: never, options: never) => Promise<unknown> } | undefined>, name: string) {
  const value = tools[name];
  if (!value) throw new Error(`${name} tool missing`);
  return value;
}

function requiredDb(databases: Map<string, DatabaseSync>, employeeId: string): DatabaseSync {
  const db = databases.get(employeeId);
  if (!db) throw new Error(`${employeeId} database missing`);
  return db;
}

const options = { toolCallId: "test-call", messages: [], abortSignal: new AbortController().signal } as never;

describe("EmployeeRuntime agent delegation", () => {
  beforeEach(() => {
    vi.mocked(generateText).mockReset();
    vi.mocked(generateText).mockResolvedValue({ text: "model answer" } as never);
    resolveContext.mockClear();
  });

  it("list_agents returns visible employees with live server-derived runtime status", async () => {
    const { parent, databases } = fixture();
    requiredDb(databases, "emp-child").prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
      VALUES('run_child_live','default','chat','running','inference','{}',1,2)`).run();
    const tools = await turnAndTools(parent);
    const listed = await requiredTool(tools, "list_agents").execute({} as never, options) as { agents: Array<Record<string, unknown>> };
    expect(listed.agents).toHaveLength(1);
    expect(listed.agents[0]).toMatchObject({
      id: "emp-child",
      name: "Research specialist",
      profileVersion: 3,
      delegationEligible: true,
      liveStatus: { state: "attention", running: 0 },
    });
    expect(listed.agents[0]).not.toHaveProperty("instructions");
  });

  it("hands a cut child answer to the parent and says that it was cut", async () => {
    const { parent, databases } = fixture();
    const tools = await turnAndTools(parent);
    vi.mocked(generateText).mockResolvedValueOnce({ text: "half a table", finishReason: "length" } as never);
    const result = await requiredTool(tools, "delegate_agent").execute({
      description: "research specialist for vendor evidence", task: "Compare two vendors.",
    } as never, options) as { status: string; reply: string };
    expect(result).toMatchObject({ status: "completed", reply: "half a table\n\n[This answer was cut off.]" });
    expect(requiredDb(databases, "emp-child").prepare("SELECT status,error_code FROM employee_runtime_executions").get()).toEqual({ status: "failed", error_code: "cut_off" });
  });

  it("delegates by description with server-derived lineage, isolated child conversation, and narrowed permissions", async () => {
    const { parent, databases } = fixture();
    const tools = await turnAndTools(parent);
    const result = await requiredTool(tools, "delegate_agent").execute({
      description: "research specialist for vendor evidence",
      task: "Compare two vendors against the stated constraints.",
      context: "Use only the supplied constraints.",
      permissions: ["mcp:shiba:one"],
    } as never, options) as Record<string, never>;
    expect(result).toMatchObject({
      ok: true,
      status: "completed",
      child: { id: "emp-child", profileVersion: 3 },
      permissionCeiling: ["mcp:shiba:one"],
      lineage: {
        rootDelegationId: result.delegationId,
        parentDelegationId: null,
        hop: 1,
        employeePath: ["emp-parent", "emp-child"],
        permissionCeiling: ["mcp:shiba:one"],
      },
    });
    const parentRow = requiredDb(databases, "emp-parent").prepare("SELECT * FROM employee_runtime_delegations WHERE id=?").get(String(result.delegationId)) as Record<string, unknown>;
    expect(parentRow).toMatchObject({ status: "completed", child_employee_id: "emp-child" });
    expect(JSON.parse(String(parentRow.lineage_json))).toMatchObject({ hop: 1, employeePath: ["emp-parent", "emp-child"] });
    const childMessages = requiredDb(databases, "emp-child").prepare("SELECT role,content,conversation_id FROM employee_runtime_messages ORDER BY rowid").all() as Array<{ role: string; content: string; conversation_id: string }>;
    expect(childMessages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(childMessages[0]?.content).toContain("Compare two vendors");
    expect(childMessages[0]?.content).toContain("Use only the supplied constraints");
    expect(childMessages[0]?.content).not.toContain("coordinate this work");
    expect(childMessages[0]?.conversation_id).toMatch(/^delegation:[a-f0-9]{40}$/);
    expect(childMessages[0]?.conversation_id).not.toContain("owner@example.test");
  });

  it("gives a child one browser owner for each root conversation, so its next task can continue after a person helps", async () => {
    const { parent, instances } = fixture();
    const askChild = async (task: string, extra: Record<string, unknown> = {}) => {
      const tools = await turnAndTools(parent, extra);
      await requiredTool(tools, "delegate_agent").execute({ description: "research specialist", task } as never, options);
      const call = vi.mocked(createEmployeeRunTools).mock.calls.at(-1)!;
      expect(call[1]()).toBe("emp-child");
      return (await call[6]!())?.conversationId;
    };
    const first = await askChild("Open the vendor page.");
    expect(first).toMatch(/^delegated:[a-f0-9]{40}$/);
    expect(await askChild("Continue on the vendor page.")).toBe(first);
    expect(await askChild("Open the vendor page.", { conversationId: "another-chat" })).not.toBe(first);
    expect(await askChild("Open the vendor page.", { toolActorId: "second@example.test" })).not.toBe(first);
    // The child's own chat is not part of the tree.
    await turnAndTools(instances.get("employee-runtime:self-hosted:emp-child")!, { profile: { ...parentProfile, employeeId: "emp-child", employeeVersion: 3 } });
    expect((await vi.mocked(createEmployeeRunTools).mock.calls.at(-1)![6]!())?.conversationId).toBe("default");
  });

  it("serves one delegation by id inside its parent conversation and only the child's delegated messages", async () => {
    const { parent, instances, databases } = fixture();
    const child = instances.get("employee-runtime:self-hosted:emp-child");
    if (!child) throw new Error("child runtime missing");
    const tools = await turnAndTools(parent);
    const result = await requiredTool(tools, "delegate_agent").execute({
      description: "research specialist", task: "Compare two vendors.", permissions: ["mcp:shiba:one"],
    } as never, options) as { delegationId: string };
    const get = (runtime: EmployeeRuntime, path: string, query: Record<string, string | undefined>) =>
      runtime.onRequest(new Request(`https://do/internal/employee-runtime/${path}?${new URLSearchParams(Object.entries(query).flatMap(([key, value]) => value === undefined ? [] : [[key, value]]))}`));

    const found = await get(parent, "delegation", { conversationId: "default", delegationId: result.delegationId });
    expect(found.status).toBe(200);
    const { delegation } = await found.json() as { delegation: { id: string; childConversationId: string; childEmployeeId: string } };
    expect(delegation).toMatchObject({ id: result.delegationId, childEmployeeId: "emp-child" });

    for (const query of [
      { conversationId: "another-conversation", delegationId: result.delegationId },
      { conversationId: "default", delegationId: "del_000000000000000000000000" },
      { delegationId: result.delegationId },
      { conversationId: "default" },
    ]) {
      const missing = await get(parent, "delegation", query);
      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({ error: "Not found." });
    }

    const messages = await get(child, "delegation/messages", { conversationId: delegation.childConversationId });
    expect(messages.status).toBe(200);
    const body = await messages.json() as { messages: Array<Record<string, unknown>> };
    expect(body.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(Object.keys(body.messages[0] ?? {}).sort()).toEqual(["content", "createdAt", "id", "role"]);

    requiredDb(databases, "emp-child").prepare(`INSERT INTO employee_runtime_messages(id,conversation_id,role,content,created_at) VALUES('msg_private','default','user','private chat',1)`).run();
    for (const conversationId of ["default", "delegation:nothexnothexnothexnothexnothexnothexnoth", ""]) {
      const refused = await get(child, "delegation/messages", { conversationId });
      expect(refused.status).toBe(404);
    }
  });

  it("refuses permission widening with the required blocked lines and does not invoke the child", async () => {
    const { parent, databases } = fixture();
    const tools = await turnAndTools(parent);
    const result = await requiredTool(tools, "delegate_agent").execute({
      description: "research specialist",
      task: "Read this mailbox.",
      permissions: ["mcp:shiba:missing"],
    } as never, options) as { status: string; reply: string };
    expect(result.status).toBe("blocked");
    expect(result.reply.split("\n").map((line) => line.split(":", 1)[0])).toEqual(["Status", "Result", "Evidence", "Unblock"]);
    expect(result.reply).toContain("exceed the parent delegation ceiling");
    expect(requiredDb(databases, "emp-child").prepare("SELECT COUNT(*) AS n FROM employee_runtime_messages").get()).toMatchObject({ n: 0 });
  });

  it("enforces the server-derived hop cap", async () => {
    const { parent, databases } = fixture();
    const envelope = {
      delegationId: `del_${"a".repeat(24)}`,
      rootDelegationId: `del_${"a".repeat(24)}`,
      parentDelegationId: null,
      hop: 6,
      employeePath: ["emp-0", "emp-1", "emp-2", "emp-3", "emp-4", "emp-5", "emp-parent"],
      permissionCeiling: [],
    };
    const tools = await turnAndTools(parent, { delegation: envelope });
    const result = await requiredTool(tools, "delegate_agent").execute({
      description: "research specialist",
      task: "Continue the tree.",
    } as never, options) as { status: string; reply: string };
    expect(result.status).toBe("blocked");
    expect(result.reply).toContain("hop 7 exceeds cap 6");
    expect(requiredDb(databases, "emp-child").prepare("SELECT COUNT(*) AS n FROM employee_runtime_messages").get()).toMatchObject({ n: 0 });
  });

  it("removes capabilities whose child resources are disjoint from the parent ceiling and never loosens levels", () => {
    const clamped = clampEmployeeRunToolContext({
      employeeId: "emp-child", employeeVersion: 3, actorId: "owner@example.test", role: "member",
      principal: { kind: "agent", principal: "owner@example.test", orgId: "self-hosted", scopes: [], created: 0, revoked: false },
      allowed: ["mcp:shiba:one"], resources: { "mcp:shiba:one": ["mailbox-b"] }, levels: { "mcp:shiba:one": "auto" },
    }, {
      permissionCeiling: ["mcp:shiba:one"], resourceCeiling: { "mcp:shiba:one": ["mailbox-a"] }, levelCeiling: { "mcp:shiba:one": "ask" },
    });
    expect(clamped.allowed).toEqual([]);
    expect(clamped.resources).toEqual({});
    const intersected = clampEmployeeRunToolContext({
      employeeId: "emp-child", employeeVersion: 3, actorId: "owner@example.test", role: "member",
      principal: { kind: "agent", principal: "owner@example.test", orgId: "self-hosted", scopes: [], created: 0, revoked: false },
      allowed: ["mcp:shiba:one"], resources: { "mcp:shiba:one": ["mailbox-a", "mailbox-b"] }, levels: { "mcp:shiba:one": "auto" },
    }, {
      permissionCeiling: ["mcp:shiba:one"], resourceCeiling: { "mcp:shiba:one": ["mailbox-a"] }, levelCeiling: { "mcp:shiba:one": "ask" },
    });
    expect(intersected.resources["mcp:shiba:one"]).toEqual(["mailbox-a"]);
    expect(intersected.levels?.["mcp:shiba:one"]).toBe("ask");
  });

  it("keeps the parent's approval for refunds when the child lets refunds run", () => {
    const execute = "mcp:shiba:integrations.execute", money = `${execute}:money`, message = `${execute}:message`;
    const clamped = clampEmployeeRunToolContext({
      employeeId: "emp-child", employeeVersion: 3, actorId: "owner@example.test", role: "member",
      principal: { kind: "agent", principal: "owner@example.test", orgId: "self-hosted", scopes: [], created: 0, revoked: false },
      allowed: [execute], resources: { [execute]: ["shopify"] }, levels: { [execute]: "auto", [money]: "auto", [message]: "ask" },
    }, { permissionCeiling: [execute], resourceCeiling: { [execute]: ["shopify"] }, levelCeiling: { [execute]: "auto", [money]: "ask", [message]: "auto" } });
    expect(clamped.levels).toEqual({ [execute]: "auto", [money]: "ask", [message]: "ask" });
  });

  it("retries exactly once on the backup model when the primary returns empty text", async () => {
    const { parent } = fixture();
    vi.mocked(generateText)
      .mockResolvedValueOnce({ text: "" } as never)
      .mockResolvedValueOnce({ text: "backup answer" } as never);
    const response = await parent.onRequest(new Request("https://do/internal/employee-runtime/chat", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(chatBody()),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ answer: "backup answer" });
    const models = vi.mocked(generateText).mock.calls.map((call) => String((call[0] as { model: { modelId: string } }).model.modelId));
    expect(models).toEqual(["parent-primary-model", "backup-model"]);
  });
  it("cancellation fences the child tree and late child receipts cannot revive it", async () => {
    const { parent, databases } = fixture();
    await turnAndTools(parent);
    const parentDb = requiredDb(databases, "emp-parent");
    const childDb = requiredDb(databases, "emp-child");
    const childConversation = "delegation:test-tree";
    parentDb.prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
      VALUES('run_parent_cancel','default','chat','running','inference','{}',1,1)`).run();
    childDb.prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
      VALUES('run_child_cancel',?,'chat','running','inference','{}',2,2)`).run(childConversation);
    parentDb.prepare(`INSERT INTO employee_runtime_delegations(id,conversation_id,parent_execution_id,child_employee_id,child_conversation_id,status,task,lineage_json,permission_ceiling_json,created_at,updated_at)
      VALUES('del_parentcancel00000001','default','run_parent_cancel','emp-child',?,'pending','child task',?, '[]',3,3)`)
      .run(childConversation, JSON.stringify({
        delegationId: "del_parentcancel00000001",
        rootDelegationId: "del_parentcancel00000001",
        parentDelegationId: null,
        hop: 1,
        employeePath: ["emp-parent", "emp-child"],
      }));

    const response = await parent.onRequest(new Request("https://do/internal/employee-runtime/cancel", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId: "default", executionId: "run_parent_cancel" }),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ cancelled: true, delegatedTreesCancelled: 1 });
    expect(parentDb.prepare("SELECT status,cancelled_at,cancellation_reason FROM employee_runtime_delegations WHERE id='del_parentcancel00000001'").get())
      .toMatchObject({ status: "cancelled" });
    expect(childDb.prepare("SELECT status,checkpoint FROM employee_runtime_executions WHERE id='run_child_cancel'").get())
      .toMatchObject({ status: "cancelled", checkpoint: "cancelled" });

    const late = parentDb.prepare("UPDATE employee_runtime_delegations SET status='completed',result='late result',receipt_json='{}' WHERE id='del_parentcancel00000001' AND status='pending'");
    expect(late.run().changes).toBe(0);
    expect(parentDb.prepare("SELECT status,result FROM employee_runtime_delegations WHERE id='del_parentcancel00000001'").get())
      .toMatchObject({ status: "cancelled", result: null });
  });

  it("persists a hash-bearing child receipt for admitted completed delegations", async () => {
    const { parent, databases } = fixture();
    const tools = await turnAndTools(parent);
    const result = await requiredTool(tools, "delegate_agent").execute({
      description: "research specialist",
      task: "Return a concise research answer.",
    } as never, options) as { delegationId: string; status: string };
    expect(result.status).toBe("completed");
    const row = requiredDb(databases, "emp-parent").prepare("SELECT status,child_execution_id,receipt_json FROM employee_runtime_delegations WHERE id=?").get(result.delegationId) as Record<string, unknown>;
    expect(row.status).toBe("completed");
    expect(row.child_execution_id).toEqual(expect.any(String));
    const receipt = JSON.parse(String(row.receipt_json)) as { outcome?: string; answerHash?: string; recordedAt?: number };
    expect(receipt.outcome).toBe("completed");
    expect(receipt.answerHash).toMatch(/^[a-f0-9]{64}$/);
    expect(receipt.recordedAt).toEqual(expect.any(Number));
  });

  it("dedupes an exact retry instead of admitting a second child tree", async () => {
    const { parent, databases } = fixture();
    const tools = await turnAndTools(parent);
    const input = { description: "research specialist", task: "Compare exactly one vendor.", context: "Same constraints." } as never;
    const first = await requiredTool(tools, "delegate_agent").execute(input, options) as { delegationId: string; status: string };
    const retry = await requiredTool(tools, "delegate_agent").execute(input, options) as { delegationId: string; status: string; deduped?: boolean };
    expect(retry).toMatchObject({ delegationId: first.delegationId, status: first.status, deduped: true });
    expect(requiredDb(databases, "emp-parent").prepare("SELECT COUNT(*) AS n FROM employee_runtime_delegations").get()).toMatchObject({ n: 1 });
    expect(requiredDb(databases, "emp-child").prepare("SELECT COUNT(*) AS n FROM employee_runtime_messages WHERE role='user'").get()).toMatchObject({ n: 1 });
  });

  it("persists a pre-dispatch cancellation fence that stops child work before message or execution creation", async () => {
    const { instances, databases } = fixture();
    const child = instances.get("employee-runtime:self-hosted:emp-child");
    if (!child) throw new Error("child runtime missing");
    const rootDelegationId = `del_${"f".repeat(24)}`;
    const childConversation = "delegation:pre-dispatch-fence";
    const cancelled = await child.onRequest(new Request("https://do/internal/employee-runtime/delegation/cancel", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId: childConversation, rootDelegationId, reason: "parent tree cancelled before dispatch" }),
    }));
    expect(cancelled.status).toBe(200);
    expect(await cancelled.json()).toMatchObject({ cancelled: true, executionsCancelled: 0 });

    const response = await child.onRequest(new Request("https://do/internal/employee-runtime/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        profile: { orgId: "self-hosted", employeeId: "emp-child", employeeVersion: 3, name: "Research specialist", instructions: "Compare options." },
        conversationId: childConversation,
        message: "late delegated dispatch",
        mode: "chat",
        delegation: {
          delegationId: rootDelegationId,
          rootDelegationId,
          parentDelegationId: null,
          hop: 1,
          employeePath: ["emp-parent", "emp-child"],
          permissionCeiling: [],
        },
      }),
    }));

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ cancelled: true });
    const childDb = requiredDb(databases, "emp-child");
    expect(childDb.prepare("SELECT COUNT(*) AS n FROM employee_runtime_messages WHERE conversation_id=?").get(childConversation)).toMatchObject({ n: 0 });
    expect(childDb.prepare("SELECT COUNT(*) AS n FROM employee_runtime_executions WHERE conversation_id=?").get(childConversation)).toMatchObject({ n: 0 });
  });

  it("does not recover interrupted delegated work after its cancellation fence lands", async () => {
    const { instances, databases } = fixture();
    const child = instances.get("employee-runtime:self-hosted:emp-child");
    if (!child) throw new Error("child runtime missing");
    const rootDelegationId = `del_${"e".repeat(24)}`;
    const childConversation = "delegation:recovery-fence";
    const lineage = {
      delegationId: rootDelegationId,
      rootDelegationId,
      parentDelegationId: null,
      hop: 1,
      employeePath: ["emp-parent", "emp-child"],
      permissionCeiling: [],
    };
    const cancelled = await child.onRequest(new Request("https://do/internal/employee-runtime/delegation/cancel", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId: childConversation, rootDelegationId, reason: "parent tree cancelled before recovery" }),
    }));
    expect(cancelled.status).toBe(200);
    const childDb = requiredDb(databases, "emp-child");
    childDb.prepare(`INSERT INTO employee_runtime_profiles(conversation_id,profile_json,updated_at) VALUES(?,?,1)`)
      .run(childConversation, JSON.stringify({ orgId: "self-hosted", employeeId: "emp-child", employeeVersion: 3, name: "Research specialist", instructions: "Compare options." }));
    childDb.prepare(`INSERT INTO employee_runtime_messages(id,conversation_id,role,content,created_at) VALUES('msg_fenced_recovery',?,'user','recover delegated work',1)`).run(childConversation);
    childDb.prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
      VALUES('run_fenced_recovery',?,'chat','interrupted','recovery_required',?,1,1)`)
      .run(childConversation, JSON.stringify({ userMessageId: "msg_fenced_recovery", delegation: lineage }));

    const recovery = await child.onRequest(new Request("https://do/internal/employee-runtime/recover", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: childConversation }),
    }));

    expect(recovery.status).toBe(200);
    expect(await recovery.json()).toMatchObject({ recovered: 0, failed: 0, skipped: 1 });
    expect(childDb.prepare("SELECT status,checkpoint FROM employee_runtime_executions WHERE id='run_fenced_recovery'").get())
      .toMatchObject({ status: "cancelled", checkpoint: "cancelled" });
    expect(childDb.prepare("SELECT COUNT(*) AS n FROM employee_runtime_messages WHERE conversation_id=? AND role='assistant'").get(childConversation)).toMatchObject({ n: 0 });
  });

  it("does not admit a child after successful parent cancellation lands before delegation admission", async () => {
    const { parent, databases } = fixture();
    const tools = await turnAndTools(parent);
    const parentDb = requiredDb(databases, "emp-parent");
    const execution = parentDb.prepare("SELECT id FROM employee_runtime_executions ORDER BY created_at DESC LIMIT 1").get() as { id: string };
    parentDb.prepare("UPDATE employee_runtime_executions SET status='running' WHERE id=?").run(execution.id);
    let releaseContext: (() => void) | undefined;
    resolveContext.mockImplementationOnce(() => new Promise((resolve) => {
      releaseContext = () => resolve({
        employeeId: "emp-parent",
        employeeVersion: 1,
        actorId: "owner@example.test",
        role: "owner",
        principal: { kind: "agent", principal: "owner@example.test", orgId: "self-hosted", scopes: [], created: 0, revoked: false },
        allowed: ["mcp:shiba:one", "mcp:shiba:two"],
        resources: { "mcp:shiba:one": ["resource"], "mcp:shiba:two": ["resource"] },
      });
    }));
    const delegation = requiredTool(tools, "delegate_agent").execute({
      description: "research specialist",
      task: "Start only if the parent is still active.",
    } as never, options) as Promise<{ status: string; reply?: string }>;
    await vi.waitFor(() => expect(resolveContext).toHaveBeenCalled());

    const cancelled = await parent.onRequest(new Request("https://do/internal/employee-runtime/cancel", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId: "default", executionId: execution.id }),
    }));
    expect(cancelled.status).toBe(200);
    expect(await cancelled.json()).toMatchObject({ cancelled: true, delegatedTreesCancelled: 0 });
    releaseContext?.();

    await expect(delegation).resolves.toMatchObject({ status: "cancelled", reply: "Delegation cancelled before child admission." });
    expect(parentDb.prepare("SELECT COUNT(*) AS n FROM employee_runtime_delegations").get()).toMatchObject({ n: 0 });
    expect(requiredDb(databases, "emp-child").prepare("SELECT COUNT(*) AS n FROM employee_runtime_messages").get()).toMatchObject({ n: 0 });
  });

  it("propagates and receipts exact nested cancellation failures instead of treating HTTP 200 as success", async () => {
    const { parent, databases } = fixture();
    await turnAndTools(parent);
    const parentDb = requiredDb(databases, "emp-parent");
    const childDb = requiredDb(databases, "emp-child");
    const rootDelegationId = `del_${"b".repeat(24)}`;
    const grandchildDelegationId = `del_${"c".repeat(24)}`;
    const childConversation = "delegation:nested-tree";
    parentDb.prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
      VALUES('run_parent_nested','default','chat','running','inference','{}',1,1)`).run();
    parentDb.prepare(`INSERT INTO employee_runtime_delegations(id,conversation_id,parent_execution_id,child_employee_id,child_conversation_id,status,task,lineage_json,permission_ceiling_json,created_at,updated_at)
      VALUES(?,'default','run_parent_nested','emp-child',?,'pending','child task',?, '[]',2,2)`)
      .run(rootDelegationId, childConversation, JSON.stringify({
        delegationId: rootDelegationId,
        rootDelegationId,
        parentDelegationId: null,
        hop: 1,
        employeePath: ["emp-parent", "emp-child"],
      }));
    childDb.prepare(`INSERT INTO employee_runtime_profiles(conversation_id,profile_json,updated_at) VALUES(?,?,1)`)
      .run(childConversation, JSON.stringify({ orgId: "self-hosted", employeeId: "emp-child", employeeVersion: 3, name: "Research specialist", instructions: "Compare options." }));
    childDb.prepare(`INSERT INTO employee_runtime_delegations(id,conversation_id,parent_execution_id,child_employee_id,child_conversation_id,status,task,lineage_json,permission_ceiling_json,created_at,updated_at)
      VALUES(?,?,'run_child_nested','emp-missing','delegation:grandchild','pending','grandchild task',?, '[]',3,3)`)
      .run(grandchildDelegationId, childConversation, JSON.stringify({
        delegationId: grandchildDelegationId,
        rootDelegationId,
        parentDelegationId: rootDelegationId,
        hop: 2,
        employeePath: ["emp-parent", "emp-child", "emp-missing"],
      }));

    const response = await parent.onRequest(new Request("https://do/internal/employee-runtime/cancel", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId: "default", executionId: "run_parent_nested" }),
    }));

    expect(response.status).toBe(200);
    const payload = await response.json() as {
      delegatedTreesCancelled?: number;
      delegationPropagationFailures?: number;
      delegationCancellationFailures?: Array<Record<string, unknown>>;
    };
    expect(payload).toMatchObject({ delegatedTreesCancelled: 1, delegationPropagationFailures: 1 });
    expect(payload.delegationCancellationFailures).toEqual([expect.objectContaining({
      delegationId: grandchildDelegationId,
      childEmployeeId: "emp-missing",
      childConversationId: "delegation:grandchild",
    })]);
    expect(String(payload.delegationCancellationFailures?.[0]?.error)).toContain("HTTP 503");
    const parentReceipt = JSON.parse(String(parentDb.prepare("SELECT receipt_json FROM employee_runtime_delegations WHERE id=?").get(rootDelegationId)?.receipt_json)) as {
      outcome?: string;
      cancellation?: { propagated?: boolean; failures?: Array<Record<string, unknown>> };
    };
    expect(parentReceipt).toMatchObject({ outcome: "cancelled", cancellation: { propagated: false } });
    expect(parentReceipt.cancellation?.failures?.[0]).toMatchObject({ delegationId: grandchildDelegationId, childEmployeeId: "emp-missing" });
    const childReceipt = JSON.parse(String(childDb.prepare("SELECT receipt_json FROM employee_runtime_delegations WHERE id=?").get(grandchildDelegationId)?.receipt_json)) as {
      outcome?: string;
      cancellation?: { propagated?: boolean; failures?: Array<Record<string, unknown>> };
    };
    expect(childReceipt).toMatchObject({ outcome: "cancelled", cancellation: { propagated: false } });
    expect(childReceipt.cancellation?.failures?.[0]).toMatchObject({ delegationId: grandchildDelegationId, childEmployeeId: "emp-missing" });
  });

  describe("per-employee delegation level", () => {
    const delegation = { description: "research specialist for vendor evidence", task: "Compare two vendors against the stated constraints.", context: "Use only the supplied constraints." } as never;
    const setLevel = (d1: ReturnType<typeof customAgentD1>, level: EmployeeToolLevel) =>
      setEmployeeToolLevel({ AGENT_AUDIT: d1.database } as never, { orgId: "self-hosted", employeeId: "emp-parent", capabilityId: EMPLOYEE_DELEGATION_CAPABILITY_ID, level, setBy: "manager@example.test" });
    const childMessageCount = (databases: Map<string, DatabaseSync>) =>
      requiredDb(databases, "emp-child").prepare("SELECT COUNT(*) AS n FROM employee_runtime_messages").get();
    const decide = (d1: ReturnType<typeof customAgentD1>, approvalId: string, approved: boolean) =>
      decideEmployeeActionApproval({ AGENT_AUDIT: d1.database } as never, { orgId: "self-hosted", employeeId: "emp-parent", approvalId, approved, decidedBy: "owner@example.test", requirePendingTransition: true });

    it("Off removes both delegation tools from the turn and refuses a stale call", async () => {
      const { parent, d1 } = fixture();
      await setLevel(d1, "off");
      const response = await parent.onRequest(new Request("https://do/internal/employee-runtime/chat", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(chatBody()),
      }));
      expect(response.status).toBe(200);
      const call = vi.mocked(generateText).mock.calls.at(-1)?.[0] as { tools?: Record<string, unknown> };
      expect(call.tools).not.toHaveProperty("list_agents");
      expect(call.tools).not.toHaveProperty("delegate_agent");
    });

    it("Off refuses list_agents captured by an already-started turn, and an unreadable level does too", async () => {
      const { env, parent, d1 } = fixture();
      const tools = await turnAndTools(parent);
      const listed = await requiredTool(tools, "list_agents").execute({} as never, options) as { agents: unknown[] };
      expect(listed.agents).toHaveLength(1);
      await setLevel(d1, "off");
      const refused = await requiredTool(tools, "list_agents").execute({} as never, options) as { status: string; reply: string; agents: unknown[]; count: number };
      expect(refused).toMatchObject({ status: "blocked", agents: [], count: 0 });
      expect(refused.reply).toContain("turned off");
      await setLevel(d1, "auto");
      expect((await requiredTool(tools, "list_agents").execute({} as never, options) as { agents: unknown[] }).agents).toHaveLength(1);
      (env as { AGENT_AUDIT?: unknown }).AGENT_AUDIT = { prepare: () => { throw new Error("D1 unavailable"); } };
      expect(await requiredTool(tools, "list_agents").execute({} as never, options)).toMatchObject({ status: "blocked", agents: [] });
    });

    it("Off set after the turn began blocks admission without creating a child conversation", async () => {
      const { parent, databases, d1 } = fixture();
      const tools = await turnAndTools(parent);
      await setLevel(d1, "off");
      const result = await requiredTool(tools, "delegate_agent").execute(delegation, options) as { status: string; reply: string };
      expect(result.status).toBe("blocked");
      expect(result.reply).toContain("turned off");
      expect(childMessageCount(databases)).toMatchObject({ n: 0 });
    });

    it("Ask admits no child until the exact request is approved, then admits exactly one", async () => {
      const { parent, databases, d1 } = fixture();
      await setLevel(d1, "ask");
      const tools = await turnAndTools(parent);
      const first = await requiredTool(tools, "delegate_agent").execute(delegation, options) as { status: string; approvalId: string; child: { id: string; profileVersion: number } };
      expect(first).toMatchObject({ ok: false, status: "pending_approval", child: { id: "emp-child", profileVersion: 3 } });
      expect(childMessageCount(databases)).toMatchObject({ n: 0 });
      expect(requiredDb(databases, "emp-parent").prepare("SELECT COUNT(*) AS n FROM employee_runtime_delegations").get()).toMatchObject({ n: 0 });
      const [pending] = await listEmployeeActionApprovals({ AGENT_AUDIT: d1.database } as never, { orgId: "self-hosted", status: "pending", limit: 10 });
      expect(pending).toMatchObject({ approvalId: first.approvalId, action: "delegate_agent", actorId: "owner@example.test", resourceId: "emp-child",
        payload: { kind: "employee_delegation", target: { employeeId: "emp-child", employeeVersion: 3 }, task: "Compare two vendors against the stated constraints.", context: "Use only the supplied constraints." } });

      const again = await requiredTool(tools, "delegate_agent").execute(delegation, options) as { status: string; approvalId: string };
      expect(again).toMatchObject({ status: "pending_approval", approvalId: first.approvalId });

      await decide(d1, first.approvalId, true);
      const admitted = await requiredTool(tools, "delegate_agent").execute(delegation, options) as { status: string; delegationId: string };
      expect(admitted.status).toBe("completed");
      expect(childMessageCount(databases)).toMatchObject({ n: 2 });
      expect(d1.sqlite.prepare("SELECT consumed_invocation_id AS id, level_at_execution AS level FROM employee_tool_approvals WHERE approval_id=?").get(first.approvalId))
        .toMatchObject({ id: admitted.delegationId, level: "ask" });

      const nextTools = await turnAndTools(parent, { message: "ask again" });
      const repeat = await requiredTool(nextTools, "delegate_agent").execute(delegation, options) as { status: string; approvalId: string };
      expect(repeat.status).toBe("pending_approval");
      expect(repeat.approvalId).not.toBe(first.approvalId);
    });

    it("Ask: a rejection creates no child conversation and the same request is not asked again", async () => {
      const { parent, databases, d1 } = fixture();
      await setLevel(d1, "ask");
      const tools = await turnAndTools(parent);
      const first = await requiredTool(tools, "delegate_agent").execute(delegation, options) as { approvalId: string };
      await decide(d1, first.approvalId, false);
      const denied = await requiredTool(tools, "delegate_agent").execute(delegation, options) as { status: string; approvalId: string };
      expect(denied.status).toBe("denied");
      expect(denied.approvalId).toBe(first.approvalId);
      expect(childMessageCount(databases)).toMatchObject({ n: 0 });
      expect(requiredDb(databases, "emp-parent").prepare("SELECT COUNT(*) AS n FROM employee_runtime_delegations").get()).toMatchObject({ n: 0 });
    });

    it("Ask: an approval covers only the exact task, context and target", async () => {
      const { parent, databases, d1 } = fixture();
      await setLevel(d1, "ask");
      const tools = await turnAndTools(parent);
      const first = await requiredTool(tools, "delegate_agent").execute(delegation, options) as { approvalId: string };
      await decide(d1, first.approvalId, true);
      const changed = await requiredTool(tools, "delegate_agent").execute({ ...(delegation as object), task: "Compare three vendors instead." } as never, options) as { status: string; approvalId: string };
      expect(changed.status).toBe("pending_approval");
      expect(changed.approvalId).not.toBe(first.approvalId);
      expect(childMessageCount(databases)).toMatchObject({ n: 0 });
    });

    it("a missing approval store or a failing level read closes to Off", async () => {
      const { env, parent } = fixture();
      const toolsAfterTurn = async () => {
        const response = await parent.onRequest(new Request("https://do/internal/employee-runtime/chat", {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(chatBody()),
        }));
        expect(response.status).toBe(200);
        return (vi.mocked(generateText).mock.calls.at(-1)?.[0] as { tools?: Record<string, unknown> }).tools ?? {};
      };
      const original = env.AGENT_AUDIT;
      (env as { AGENT_AUDIT?: unknown }).AGENT_AUDIT = undefined;
      expect(await toolsAfterTurn()).not.toHaveProperty("delegate_agent");
      (env as { AGENT_AUDIT?: unknown }).AGENT_AUDIT = { prepare: () => { throw new Error("D1 unavailable"); } };
      const tools = await toolsAfterTurn();
      expect(tools).not.toHaveProperty("delegate_agent");
      expect(tools).not.toHaveProperty("list_agents");
      (env as { AGENT_AUDIT?: unknown }).AGENT_AUDIT = original;
      expect(await toolsAfterTurn()).toHaveProperty("delegate_agent");
    });

    it("Ask: a widened resource or level ceiling is a different request needing its own approval", async () => {
      const { parent, databases, d1 } = fixture();
      await setLevel(d1, "ask");
      const tools = await turnAndTools(parent);
      const first = await requiredTool(tools, "delegate_agent").execute(delegation, options) as { approvalId: string };
      await decide(d1, first.approvalId, true);
      const base = await resolveContext() as { resources: Record<string, string[]> };
      resolveContext.mockResolvedValueOnce({ ...base, resources: { ...base.resources, "mcp:shiba:one": ["resource", "extra"] } } as never);
      const widened = await requiredTool(tools, "delegate_agent").execute(delegation, options) as { status: string; approvalId: string };
      expect(widened.status).toBe("pending_approval");
      expect(widened.approvalId).not.toBe(first.approvalId);
      expect(childMessageCount(databases)).toMatchObject({ n: 0 });
    });

    it("Ask without a person on the turn blocks instead of admitting", async () => {
      const { parent, databases, d1 } = fixture();
      await setLevel(d1, "ask");
      const response = await parent.onRequest(new Request("https://do/internal/employee-runtime/chat", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...chatBody(), toolActorId: undefined }),
      }));
      expect(response.status).toBe(200);
      const tools = (vi.mocked(generateText).mock.calls.at(-1)?.[0] as { tools: Record<string, { execute: (input: never, options: never) => Promise<unknown> }> }).tools;
      const result = await requiredTool(tools, "delegate_agent").execute(delegation, options) as { status: string; reply: string };
      expect(result.status).toBe("blocked");
      expect(childMessageCount(databases)).toMatchObject({ n: 0 });
    });
  });

});

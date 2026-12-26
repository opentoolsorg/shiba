import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { EmployeeRuntimeProfile, EmployeeRuntimeState } from "@shiba/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async (request: Request) => request.headers.has("X-Fixture-User"),
  resolveUserId: async (request: Request) => request.headers.get("X-Fixture-User"),
}));

import { createCustomApi } from "../src/custom-api-store.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { EmployeeRuntime } from "../src/employee-runtime-do.js";
import { setEmployeeToolLevel } from "../src/employee-tool-levels.js";
import { handleEmployeeTools } from "../src/employee-tool-routes.js";
import { replaceEmployeeToolGrants } from "../src/employee-tool-store.js";
import type { Env } from "../src/env.js";
import { setOrgModelKey } from "../src/org-model-keys-store.js";
import { readTeamStart } from "../src/team-start.js";
import { createTeamWorkspace, getTeamWorkspaceMembership } from "../src/team-workspaces-store.js";
import { countWorkspaceAiReplies, saveWorkspaceAiSettings } from "../src/workspace-ai-settings-store.js";
import { getIntegrationProvider } from "../src/ports/connector/registry.js";
import { createWorkspaceConnection, reconcileWorkspaceConnection, saveWorkspaceGrant } from "../src/workspace-integrations-store.js";
import { COMPOSIO_FIXTURE_ENV, composioFixture } from "./fixtures/composio.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const MEMBER = "member@example.test";
const NO_KEY = { code: "no_key", error: "An owner or admin needs to connect an AI key first." };
const AT_LIMIT = { code: "daily_limit", error: "Your company reached its daily limit of AI replies. An owner or admin can change it." };

type ModelRequest = { key: string | null; model: string; system: string; body: { stream?: boolean; tools?: Array<{ name: string }> } };
type ModelAnswer = { text?: string; tool?: { name: string; input: unknown }; refuse?: { status: number; message: string } };

/** Answers as the Anthropic API does, and records which key paid for each call. */
function provider(answer: (request: ModelRequest, index: number) => ModelAnswer | Promise<ModelAnswer>) {
  const requests: ModelRequest[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init: RequestInit) => {
    expect(String(input)).toBe("https://api.anthropic.com/v1/messages");
    const body = JSON.parse(String(init.body)) as ModelRequest["body"] & { model: string; system: unknown };
    const request = { key: new Headers(init.headers).get("x-api-key"), model: body.model, system: JSON.stringify(body.system), body };
    requests.push(request);
    const { text, tool, refuse } = await answer(request, requests.length - 1);
    if (refuse) return Response.json({ type: "error", error: { type: "api_error", message: refuse.message } }, { status: refuse.status });
    const content = [...(text ? [{ type: "text", text }] : []), ...(tool ? [{ type: "tool_use", id: `toolu_${requests.length}`, ...tool }] : [])];
    const stop_reason = tool ? "tool_use" : "end_turn", usage = { input_tokens: 1, output_tokens: 1 };
    const message = { id: "msg_1", type: "message", role: "assistant", model: body.model, stop_sequence: null, usage };
    if (!body.stream) return Response.json({ ...message, content, stop_reason });
    const events = [
      { type: "message_start", message: { ...message, content: [], stop_reason: null } },
      ...content.flatMap((block, index) => [
        { type: "content_block_start", index, content_block: "text" in block ? { type: "text", text: "" } : { ...block, input: {} } },
        { type: "content_block_delta", index, delta: "text" in block ? { type: "text_delta", text: block.text } : { type: "input_json_delta", partial_json: JSON.stringify(tool?.input) } },
        { type: "content_block_stop", index },
      ]),
      { type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage },
      { type: "message_stop" },
    ];
    return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
  }));
  return requests;
}

async function fixture(overrides: Partial<Env> = {}) {
  const { database, sqlite } = customAgentD1();
  const secrets = new Map<string, string>();
  const objects = new Map<string, { runtime: EmployeeRuntime; db: DatabaseSync }>();
  const aiRun = vi.fn(async () => ({ response: "Shiba paid for this." }));
  const env = {
    AGENT_AUDIT: database,
    MODEL_CREDENTIAL_KEY: "ab".repeat(32),
    AGENT_TOKENS: { get: async (key: string) => secrets.get(key) ?? null, put: async (key: string, value: string) => void secrets.set(key, value) },
    AI: { run: aiRun },
    ...overrides,
  } as unknown as Env;
  const open = (name: string) => {
    const known = objects.get(name);
    if (known) return known;
    const db = new DatabaseSync(":memory:");
    const exec = (sql: string, ...params: SQLInputValue[]) => {
      const statement = db.prepare(sql);
      if (statement.columns().length) {
        const rows = statement.all(...params);
        return { toArray: () => rows };
      }
      statement.run(...params);
      return { toArray: () => [] };
    };
    const runtime = new EmployeeRuntime({ storage: { sql: { exec } } } as unknown as DurableObjectState, env);
    void runtime.onStart();
    objects.set(name, { runtime, db });
    return { runtime, db };
  };
  env.EmployeeRuntime = {
    idFromName: (name: string) => name,
    get: (name: unknown) => ({ fetch: (input: string | URL, init?: RequestInit) => open(String(name)).runtime.onRequest(new Request(input, init)) }),
  } as unknown as Env["EmployeeRuntime"];

  /** One company with a member and employees. Its key is set only when the test gives one. */
  const company = async (name: string, key: string | null, dailyReplyLimit?: number) => {
    const { workspaceId } = await createTeamWorkspace(env, `owner-${name}@example.test`, { name });
    const orgId = `team:${workspaceId}`;
    sqlite.prepare(`INSERT INTO team_workspace_memberships(tenant_id,workspace_id,user_id,role,status,version,joined_at) VALUES('self-hosted',?,?,'member','active',1,1)`).run(workspaceId, MEMBER);
    if (key) await setOrgModelKey(env, orgId, "anthropic", key);
    if (dailyReplyLimit !== undefined) {
      await saveWorkspaceAiSettings(env, orgId, { provider: "anthropic", model: "reply-model", backgroundModel: "background-model", dailyReplyLimit }, "owner");
    }
    const hire = async (slug: string, title: string) => {
      const agent = await createCustomAgent(env, orgId, slug, { name: title, title, instructions: "Be helpful." });
      const profile: EmployeeRuntimeProfile = { orgId, employeeId: agent.id, employeeVersion: agent.version, name: title, instructions: "Be helpful." };
      return { profile, ...open(`employee-runtime:${orgId}:${agent.id}`) };
    };
    const grant = async ({ profile: { employeeId } }: Employee, resourcesByCapability: Record<string, string[]>) => {
      const capabilityIds = Object.keys(resourcesByCapability);
      sqlite.prepare("UPDATE org_custom_agents SET config_json=json_set(config_json,'$.toolScopes',json(?)) WHERE id=?").run(JSON.stringify(capabilityIds), employeeId);
      await replaceEmployeeToolGrants(env, { orgId, employeeId, employeeVersion: 1, actorId: MEMBER, role: "member", capabilityIds, resourcesByCapability });
    };
    /** The approvals address as a signed-in member of this workspace reads and answers it. */
    const approvals = async (user: string, decision?: { approvalId: string; employeeId: string; approved: boolean }) => (await handleEmployeeTools(new Request(
      `https://x/api/employee-tools/approvals${decision ? `/${decision.approvalId}` : ""}`,
      { method: decision ? "POST" : "GET", headers: { "X-Fixture-User": user, "X-Shiba-Workspace": workspaceId }, ...(decision ? { body: JSON.stringify(decision) } : {}) },
    ), env))!;
    const removeMember = () => sqlite.prepare("UPDATE team_workspace_memberships SET status='removed' WHERE workspace_id=? AND user_id=?").run(workspaceId, MEMBER);
    return { orgId, hire, grant, approvals, removeMember, replies: () => countWorkspaceAiReplies(env, orgId, Date.now()) };
  };
  return { env, aiRun, company };
}

type Employee = { profile: EmployeeRuntimeProfile; runtime: EmployeeRuntime; db: DatabaseSync };

function call(employee: Employee, path: string, body: Record<string, unknown>): Promise<Response> {
  return employee.runtime.onRequest(new Request(`https://do/internal/employee-runtime/${path}`, { method: "POST", body: JSON.stringify(body) }));
}
const send = (employee: Employee, message: string, path = "chat") =>
  call(employee, path, { profile: employee.profile, conversationId: "default", message, toolActorId: MEMBER });
async function readState(employee: Employee): Promise<EmployeeRuntimeState> {
  return await (await employee.runtime.onRequest(new Request("https://do/internal/employee-runtime/state?conversationId=default"))).json();
}
/** A turn that a restart cut before it wrote any text. */
function interruptedTurn({ db, profile }: Employee): void {
  db.prepare("INSERT INTO employee_runtime_profiles(conversation_id,profile_json,updated_at) VALUES('default',?,1)").run(JSON.stringify(profile));
  db.prepare("INSERT INTO employee_runtime_messages(id,conversation_id,role,content,created_at) VALUES('msg_user','default','user','recover this',1)").run();
  db.prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
    VALUES('run_dead','default','chat','running','inference',?,1,1)`).run(JSON.stringify({ userMessageId: "msg_user", toolActorId: MEMBER }));
}

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => undefined); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("EmployeeRuntime in a team workspace", () => {
  it("pays for chat, stream, delegation, summary and memory review with the company's own key", async () => {
    const { aiRun, company } = await fixture();
    const acme = await company("acme", "sk-company-a", 50);
    await company("other", "sk-company-b", 50);
    const lead = await acme.hire("lead", "Team lead");
    const analyst = await acme.hire("analyst", "Invoice analyst");
    for (let index = 0; index < 40; index += 1) {
      lead.db.prepare("INSERT INTO employee_runtime_messages(id,conversation_id,role,content,created_at) VALUES(?,'default',?,?,?)").run(`old_${index}`, index % 2 ? "assistant" : "user", `old ${index}`, index + 1);
    }
    for (let index = 0; index < 4; index += 1) {
      lead.db.prepare("INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at) VALUES(?,'default','chat','completed','terminal','{}',1,1)").run(`done_${index}`);
    }
    const review = { actions: [{ type: "add", kind: "fact", content: "Invoices close on Friday" }], skillSuggestions: [] };
    const requests = provider(({ system, body }, index) => {
      if (system.includes("Review recent turns")) return body.tools?.some((item) => item.name === "json") ? { tool: { name: "json", input: review } } : { text: JSON.stringify(review) };
      if (system.includes("Summarize the employee conversation")) return { text: "Short summary." };
      if (index === 0) return { tool: { name: "delegate_agent", input: { description: "Invoice analyst", task: "Count the invoices." } } };
      return { text: system.includes("You are Invoice analyst") ? "There are three." : "Done: three." };
    });

    expect(await (await send(lead, "How many invoices?")).json()).toMatchObject({ answer: "Done: three.", execution: { status: "completed" } });
    expect(await (await send(lead, "And now?", "chat/stream")).text()).toContain('"type":"done"');
    await vi.waitFor(async () => expect((await readState(lead)).memories).toMatchObject([{ content: "Invoices close on Friday" }]));

    const state = await readState(lead);
    expect(state.conversationSummary?.summary).toBe("Short summary.");
    expect(state.delegations).toMatchObject([{ status: "completed", result: "There are three." }]);
    expect((analyst.db.prepare("SELECT status FROM employee_runtime_executions").all())).toEqual([{ status: "completed" }]);
    expect(new Set(requests.map((request) => request.key))).toEqual(new Set(["sk-company-a"]));
    for (const { system, model } of requests) {
      expect(model).toBe(/Review recent turns|Summarize the employee/.test(system) ? "background-model" : "reply-model");
      expect(system).not.toContain("Turn into task");
    }
    expect(aiRun).not.toHaveBeenCalled();
    // The buffered chat, its delegated employee and the stream. Background work does not count.
    expect(await acme.replies()).toBe(3);
  });

  it.each(["chat", "chat/stream"])("refuses %s without the company's key and keeps nothing", async (path) => {
    const { aiRun, company } = await fixture();
    await company("other", "sk-company-b");
    const employee = await (await company("acme", null)).hire("lead", "Team lead");
    const requests = provider(() => ({ text: "never" }));
    const refused = await send(employee, "hello", path);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual(NO_KEY);
    expect((await readState(employee)).messages).toEqual([]);
    expect(requests).toEqual([]);
    expect(aiRun).not.toHaveBeenCalled();
  });

  it.each(["chat", "chat/stream"])("says in plain words that the company's key was refused in %s, and stores no provider text", async (path) => {
    const { aiRun, company } = await fixture();
    const acme = await company("acme", "sk-company-a");
    const employee = await acme.hire("lead", "Team lead");
    const requests = provider(() => ({ refuse: { status: 401, message: "invalid x-api-key: sk-company-a" } }));
    const answered = await (await send(employee, "hello", path)).text();
    expect(answered).toContain('"code":"bad_key"');
    expect(answered).toContain("Your company's AI key was refused. An owner or admin can replace it.");
    const stored = ["executions", "stream_events", "messages"].map((table) => employee.db.prepare(`SELECT * FROM employee_runtime_${table}`).all());
    expect(JSON.stringify([answered, stored, vi.mocked(console.warn).mock.calls])).not.toContain("sk-company");
    // No answer and no cost, so the company's day stays whole.
    expect(await acme.replies()).toBe(0);
    expect(requests).toHaveLength(1);
    expect(aiRun).not.toHaveBeenCalled();
  });

  it.each(["chat", "chat/stream"])("does not take a failed %s message for a first result, and still counts it", async (path) => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2027, 0, 4) });
    const { env, company } = await fixture();
    const acme = await company("acme", "sk-company-a", 2);
    const employee = await acme.hire("lead", "Team lead");
    const answered = async () => (await readTeamStart(env, acme.orgId.replace("team:", ""), MEMBER)).employeeAnswered;
    provider((_request, index) => index === 0 ? { refuse: { status: 529, message: "Overloaded" } } : { text: "ok" });
    await (await send(employee, "one", path)).text();
    // It uses up the day, so nobody can send failing messages without an end.
    expect(await acme.replies()).toBe(1);
    expect(await answered()).toBe(false);
    await (await send(employee, "two", path)).text();
    expect(await answered()).toBe(true);
    expect(await acme.replies()).toBe(2);
    expect((await send(employee, "three", path)).status).toBe(429);
  });

  it("shares one daily limit between employees, and a delegated employee hears why it was refused", async () => {
    const { company } = await fixture();
    const acme = await company("acme", "sk-company-a", 2);
    const lead = await acme.hire("lead", "Team lead");
    const analyst = await acme.hire("analyst", "Invoice analyst");
    const requests = provider((_request, index) => index === 1 ? { tool: { name: "delegate_agent", input: { description: "Invoice analyst", task: "Count the invoices." } } } : { text: "ok" });
    expect((await send(analyst, "one")).status).toBe(200);
    expect((await send(lead, "two")).status).toBe(200);
    expect((await readState(lead)).delegations?.[0]?.result).toContain(AT_LIMIT.error);
    const refused = await send(analyst, "three", "chat/stream");
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual(AT_LIMIT);
    expect((await readState(analyst)).messages.map((message) => message.content)).toEqual(["one", "ok"]);
    expect(requests).toHaveLength(3);
    expect(await acme.replies()).toBe(2);
  });

  it("counts two sends at the same moment as one reply", async () => {
    const { company } = await fixture();
    const acme = await company("acme", "sk-company-a", 5);
    const employee = await acme.hire("lead", "Team lead");
    provider(() => ({ text: "ok" }));
    const answers = await Promise.all([send(employee, "first"), send(employee, "second")]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 409]);
    expect(await acme.replies()).toBe(1);
  });

  it("refuses a turn while the hosted provider kill switch is on", async () => {
    const { company } = await fixture({ SHIBA_HOSTED_PROVIDER_KILL_SWITCH: "1" });
    const acme = await company("acme", "sk-company-a");
    const requests = provider(() => ({ text: "never" }));
    const refused = await send(await acme.hire("lead", "Team lead"), "hello");
    expect(refused.status).toBe(503);
    expect(await refused.json()).toEqual({ code: "failed", error: "AI replies are paused on this Shiba server. Try again later." });
    expect(requests).toEqual([]);
    expect(await acme.replies()).toBe(0);
  });

  it("recovers on the company's key within the limit, and leaves a refused turn for later", async () => {
    const { env, aiRun, company } = await fixture();
    const acme = await company("acme", "sk-company-a", 0);
    const employee = await acme.hire("lead", "Team lead");
    interruptedTurn(employee);
    const requests = provider(() => ({ text: "Recovered." }));
    const refused = await call(employee, "recover", { conversationId: "default" });
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ ...AT_LIMIT, recovered: 0, failed: 0 });
    expect((await readState(employee)).executions).toMatchObject([{ status: "interrupted", recoverable: true }]);

    await saveWorkspaceAiSettings(env, acme.orgId, { provider: "anthropic", model: "m", backgroundModel: "b", dailyReplyLimit: 1 }, "owner");
    expect(await (await call(employee, "recover", { conversationId: "default" })).json()).toMatchObject({ recovered: 1 });
    expect((await readState(employee)).messages.at(-1)?.content).toBe("Recovered.");
    expect(requests.map((request) => request.key)).toEqual(["sk-company-a"]);
    expect(await acme.replies()).toBe(1);
    expect(aiRun).not.toHaveBeenCalled();
  });

  it("stops before the next model step when the person left the workspace, and keeps the text", async () => {
    const { company } = await fixture();
    const acme = await company("acme", "sk-company-a");
    const employee = await acme.hire("lead", "Team lead");
    const requests = provider(() => {
      acme.removeMember();
      return { text: "Half an answer", tool: { name: "list_agents", input: {} } };
    });
    await (await send(employee, "hello", "chat/stream")).text();
    expect(requests).toHaveLength(1);
    const { messages, executions } = await readState(employee);
    expect(messages.at(-1)).toMatchObject({ role: "assistant", content: "Half an answer" });
    expect(executions).toMatchObject([{ status: "cancelled", error: "This person is no longer a member of the workspace." }]);
  });

  it("closes a resumed stream soon after the reader left the workspace", async () => {
    const { company } = await fixture();
    const acme = await company("acme", "sk-company-a");
    const employee = await acme.hire("lead", "Team lead");
    provider(() => new Promise(() => undefined));
    void send(employee, "hello", "chat/stream");
    const executionId = await vi.waitFor(async () => {
      const [running] = (await readState(employee)).executions;
      if (!running) throw new Error("The turn has not started.");
      return running.id;
    });
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    let closed = false;
    void (await call(employee, "chat/stream/resume", { conversationId: "default", executionId, afterSeq: 0 })).text().then(() => { closed = true; });
    await vi.advanceTimersByTimeAsync(10_200);
    expect(closed).toBe(false);
    acme.removeMember();
    await vi.advanceTimersByTimeAsync(10_200);
    expect(closed).toBe(true);
  });

  it("does not offer the tool that queues a sandbox run", async () => {
    const { company } = await fixture();
    const acme = await company("acme", "sk-company-a");
    const employee = await acme.hire("lead", "Team lead");
    const repoUrl = "https://github.com/acme/demo";
    await acme.grant(employee, { "mcp:shiba:queue_run": [repoUrl], "mcp:shiba:run_status": ["run_1"] });
    const queue = { repoUrl, task: "Fix the build" };
    provider((_request, index) => [
      { tool: { name: "employee_tool_catalog", input: {} } },
      { tool: { name: "employee_tool_call", input: { tool: "queue_run", args: queue } } },
      { tool: { name: "tool_call", input: { name: "queue_run", args: queue } } },
    ][index] ?? { text: "ok" });
    const events = (await (await send(employee, "Which tools?", "chat/stream")).text()).split("\n\n");
    const catalog = events.find((event) => event.includes('"toolName":"employee_tool_catalog","state":"result"'));
    expect(catalog).toContain('"tool":"run_status"');
    expect(catalog).not.toContain("queue_run");
    expect(events.filter((event) => event.includes('"state":"error"') && event.includes("unavailable under the current policy"))).toHaveLength(2);
    expect((await (await acme.approvals(MEMBER)).json())).toMatchObject({ approvals: [] });
  });

  it("keeps a person's own notes and files out of a conversation in Slack", async () => {
    const { company } = await fixture();
    const acme = await company("acme", "sk-company-a");
    const employee = await acme.hire("lead", "Team lead");
    await acme.grant(employee, { "mcp:shiba:tasks_list": ["workspace"], "mcp:shiba:notes_list": ["workspace"], "mcp:shiba:knowledge_search": ["workspace"] });
    const catalog = async (surfaceNote?: string) => {
      const runtime = employee.runtime as unknown as { runtimeTools(body: object, executionId: string): Promise<Record<string, { execute(input: object, options: object): Promise<unknown> }>> };
      const tools = await runtime.runtimeTools({ profile: employee.profile, conversationId: "default", message: "hi", toolActorId: MEMBER, ...(surfaceNote ? { surfaceNote } : {}) }, "run_1");
      return JSON.stringify(await tools.employee_tool_catalog!.execute({}, { toolCallId: "call_1", messages: [] }));
    };
    const dashboard = await catalog();
    for (const tool of ["tasks_list", "notes_list", "knowledge_search"]) expect(dashboard).toContain(`"tool":"${tool}"`);
    const slack = await catalog("This conversation is in Slack.");
    expect(slack).toContain('"tool":"tasks_list"');
    expect(slack).not.toMatch(/notes_list|knowledge_search/);
  });

  it("uses the browser as one conversation, although each turn has its own run id", async () => {
    const owners: unknown[] = [];
    const { company } = await fixture({ BrowserSession: {
      idFromName: (name: string) => name,
      get: () => ({ fetch: async (_url: string, init: RequestInit) => { owners.push(JSON.parse(String(init.body)).owner); return Response.json({ text: "page", title: "t", url: "https://a.test/" }); } }),
    } } as never);
    const acme = await company("acme", "sk-company-a");
    const employee = await acme.hire("lead", "Team lead");
    await acme.grant(employee, { "mcp:shiba:browser_read": [employee.profile.employeeId] });
    const runtime = employee.runtime as unknown as { runtimeTools(body: object, executionId: string): Promise<Record<string, { execute(input: object, options: object): Promise<unknown> }>> };
    for (const [conversationId, executionId] of [["chat-a", "run_1"], ["chat-a", "run_2"], ["chat-b", "run_3"]]) {
      const tools = await runtime.runtimeTools({ profile: employee.profile, conversationId, message: "hi", toolActorId: MEMBER }, executionId!);
      await tools.employee_tool_call!.execute({ tool: "browser_read", args: {} }, { toolCallId: `call_${executionId}`, messages: [] });
    }
    expect(owners).toEqual(["chat-a", "chat-a", "chat-b"]);
  });

  it("gives an enrolled person's app tools to nobody else, not even to an owner", async () => {
    const { company } = await fixture();
    const acme = await company("acme", "sk-company-a");
    const employee = await acme.hire("lead", "Team lead");
    await acme.grant(employee, { "mcp:shiba:tasks_list": ["workspace"] });
    provider((_request, index) => [
      { tool: { name: "employee_tool_catalog", input: {} } },
      { tool: { name: "tool_call", input: { name: "tasks_list", args: {} } } },
    ][index % 3] ?? { text: "ok" });
    const ask = async (toolActorId: string) => await (await call(employee, "chat/stream", { profile: employee.profile, conversationId: toolActorId, message: "Tasks?", toolActorId })).text();
    expect(await ask(MEMBER)).toContain('"tasks":[]');
    const other = await ask("owner-acme@example.test");
    expect(other).toContain('"actions":[]');
    expect(other).toContain("Employee tool is unavailable under the current policy.");
    expect(other).not.toContain('"tasks":[]');
  });

  it("asks only the person who chats, and runs the approved request once when they say go on", async () => {
    const { company } = await fixture();
    const acme = await company("acme", "sk-company-a");
    const other = await company("other", "sk-company-b");
    const employee = await acme.hire("lead", "Team lead");
    await acme.grant(employee, { "mcp:shiba:tasks_create": ["workspace"] });
    const input = { tool: "tasks_create", args: { title: "Send the invoice" } };
    const requests = provider((_request, index) => index % 2 ? { text: "ok" } : { tool: { name: "employee_tool_call", input } });
    const approved = `- employee_tool_call ${JSON.stringify(input)}`;
    const seen = (index: number) => (JSON.parse(requests[index]!.system) as Array<{ text: string }>).map((part) => part.text).join("");

    expect(await (await send(employee, "Add a task", "chat/stream")).text()).toContain('"status":"pending_approval"');
    expect(await (await acme.approvals("owner-acme@example.test")).json()).toMatchObject({ approvals: [] });
    expect(await (await other.approvals(MEMBER)).json()).toMatchObject({ approvals: [] });
    // Access can spell the same email with capitals.
    const { approvals: [pending] } = await (await acme.approvals("Member@Example.test")).json() as { approvals: Array<{ approvalId: string; payload: unknown }> };
    expect(pending).toMatchObject({ action: "tasks_create", payload: input.args });
    const decision = { approvalId: pending!.approvalId, employeeId: employee.profile.employeeId, approved: true };
    expect((await acme.approvals("owner-acme@example.test", decision)).status).toBe(404);
    expect((await acme.approvals("Member@Example.test", decision)).status).toBe(200);

    const done = await (await send(employee, "Go on", "chat/stream")).text();
    expect(seen(0)).not.toContain(approved);
    expect(seen(2)).toContain(approved);
    expect(done).toContain('"title":"Send the invoice"');
    expect(done).not.toContain("pending_approval");
    // The approval is used up, so the same request asks again.
    expect(await (await send(employee, "Again", "chat/stream")).text()).toContain('"status":"pending_approval"');
    expect(seen(4)).not.toContain(approved);
  });

  it("gives the approved custom API call and the approved colleague request back to the next turn", async () => {
    const { env, company } = await fixture({ SHIBA_CUSTOM_API: "1" } as Partial<Env>);
    const acme = await company("acme", "sk-company-a");
    const lead = await acme.hire("lead", "Team lead");
    const analyst = await acme.hire("analyst", "Invoice analyst");
    const { orgId, employeeId } = lead.profile;
    await setEmployeeToolLevel(env, { orgId, employeeId, capabilityId: "mcp:shiba:delegate_agent", level: "ask", setBy: "owner", previousLevel: "auto" });
    const api = await createCustomApi(env, { orgId, actorId: "owner", name: "Shop", baseUrl: "https://shop.example.com", authScheme: "none",
      operations: [{ key: "close", method: "POST", pathTemplate: "/orders/{id}/close", description: "Close an order", paramsSchema: {} }] });
    const calls = [
      { name: "tool_call", input: { name: api.operations[0]!.toolName, args: { id: "ord_7" } } },
      { name: "delegate_agent", input: { description: "Invoice analyst", task: "Count the invoices." } },
    ];
    const requests = provider((_request, index) => calls[index] ? { tool: calls[index] } : { text: "ok" });
    await send(lead, "Close it and count");
    const { approvals } = await (await acme.approvals(MEMBER)).json() as { approvals: Array<{ approvalId: string }> };
    expect(approvals).toHaveLength(2);
    for (const { approvalId } of approvals) expect((await acme.approvals(MEMBER, { approvalId, employeeId, approved: true })).status).toBe(200);
    await send(lead, "Go on");
    const system = (JSON.parse(requests.at(-1)!.system) as Array<{ text: string }>).map((part) => part.text).join("");
    expect(system).toContain(`- tool_call ${JSON.stringify(calls[0]!.input)}`);
    expect(system).toContain(`- delegate_agent {"description":"Invoice analyst (${analyst.profile.employeeId})","task":"Count the invoices."`);
    // The line that the prompt gives is the request that the person approved.
    const line = system.split("\n").find((item) => item.startsWith("- delegate_agent "))!;
    calls[requests.length] = { name: "delegate_agent", input: JSON.parse(line.slice("- delegate_agent ".length)) };
    await send(lead, "Now ask the analyst");
    expect((await readState(lead)).delegations).toMatchObject([{ status: "completed", childEmployeeId: analyst.profile.employeeId }]);
  });

  /** A company whose owner shares one GitHub account and lets one person use it through one employee. */
  async function sharedAccount(person: string) {
    const { env, company } = await fixture(COMPOSIO_FIXTURE_ENV as Partial<Env>);
    const acme = await company("acme", "sk-company-a");
    const employee = await acme.hire("lead", "Team lead");
    const composio = composioFixture();
    vi.stubGlobal("fetch", composio.transport);
    const workspaceId = acme.orgId.replace("team:", ""), OWNER = "owner-acme@example.test";
    for (const email of [OWNER, MEMBER]) {
      await env.AGENT_AUDIT.prepare(`INSERT INTO "user"(id,email,emailVerified,name,createdAt,updatedAt) VALUES(?,?,1,'Fixture',1,1)`).bind(`id-${email}`, email).run();
      await env.AGENT_AUDIT.prepare("INSERT INTO shiba_auth_account_policy(account_id,email,kind,invitation_id,workspace_id) VALUES(?,?,'invited','fixture-invite','fixture-workspace')").bind(`id-${email}`, email).run();
    }
    const owner = { ...(await getTeamWorkspaceMembership(env, workspaceId, OWNER))!, accountId: `id-${OWNER}` };
    const started = await createWorkspaceConnection(env, owner, "github", "https://shiba.test");
    composio.signIn();
    const connection = await reconcileWorkspaceConnection(env, owner, started.row.id, started.row.version, started.pendingId, started.authorizationFingerprint);
    const target = (await getTeamWorkspaceMembership(env, workspaceId, person))!;
    await saveWorkspaceGrant(env, owner, connection.id, { employeeId: employee.profile.employeeId, employeeVersion: employee.profile.employeeVersion, actorId: person,
      actorMembershipVersion: target.version, expectedConnectionVersion: connection.version, expectedGrantVersion: null, permissions: ["discover", "execute"] });
    expect(getIntegrationProvider(env).id).toBe("composio");
    /** The model provider and Composio share one global fetch. */
    const answer = (reply: Parameters<typeof provider>[0]) => {
      const requests = provider(reply), model = globalThis.fetch;
      vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => String(input).includes("api.anthropic.com") ? model(input, init) : composio.transport(input, init)));
      return requests;
    };
    return { env, employee, composio, answer, OWNER };
  }
  const issue = { name: "tool_call", input: { name: "github.create_issue", args: { title: "From chat" } } };

  it("runs an action on a shared account in chat once, also when the turn is recovered", async () => {
    const { env, employee, composio, answer, OWNER } = await sharedAccount(MEMBER);
    const { orgId, employeeId } = employee.profile;
    // The shared grant alone does not opt the employee into Auto. This scenario
    // exercises recovery of an action the workspace owner explicitly enabled.
    await setEmployeeToolLevel(env, { orgId, employeeId, capabilityId: "mcp:shiba:integrations.execute", level: "auto", setBy: OWNER, previousLevel: "ask" });
    answer((_request, index) => index % 2 ? { text: "Done." } : { tool: issue });
    expect(await (await send(employee, "Create the issue")).json()).toMatchObject({ answer: "Done.", execution: { status: "completed" } });
    expect(composio.effects).toEqual([{ title: "From chat" }]);
    employee.db.prepare("DELETE FROM employee_runtime_messages WHERE role='assistant'").run();
    employee.db.prepare("UPDATE employee_runtime_executions SET status='interrupted',checkpoint='interrupted'").run();
    expect(await (await call(employee, "recover", { conversationId: "default" })).json()).toMatchObject({ recovered: 1 });
    expect(composio.effects).toHaveLength(1);
    expect((await env.AGENT_AUDIT.prepare("SELECT status,decision_id FROM workspace_app_approvals").all()).results).toEqual([{ status: "completed", decision_id: null }]);
  });

  it("tells the next turn which shared-account request a manager approved", async () => {
    const { env, employee, composio, answer } = await sharedAccount(MEMBER);
    const { orgId, employeeId } = employee.profile;
    await setEmployeeToolLevel(env, { orgId, employeeId, capabilityId: "mcp:shiba:integrations.execute", level: "ask", setBy: "owner" });
    const requests = answer((_request, index) => index % 2 ? { text: "ok" } : { tool: issue });
    await send(employee, "Create the issue");
    expect(composio.effects).toHaveLength(0);
    await env.AGENT_AUDIT.prepare("UPDATE workspace_app_approvals SET status='approved',decision_id=?,decision_account_id=?,decision_version=1,decision_role='owner'").bind("owner-acme@example.test", "id-owner-acme@example.test").run();
    await send(employee, "Go on");
    const seen = (index: number) => (JSON.parse(requests[index]!.system) as Array<{ text: string }>).map((part) => part.text).join("");
    expect(seen(0)).not.toContain(`- tool_call ${JSON.stringify(issue.input)}`);
    expect(seen(2)).toContain(`- tool_call ${JSON.stringify(issue.input)}`);
    expect(composio.effects).toHaveLength(1);
  });

  it("uses in Slack only the grants of the person who shares their apps, and none for a delegated turn", async () => {
    const { employee, OWNER } = await sharedAccount("owner-acme@example.test");
    const runtime = employee.runtime as unknown as { runtimeTools(body: object, executionId: string): Promise<Record<string, { execute(input: object, options: object): Promise<{ matches: Array<{ source: string }> }> }>> };
    const tools = (extra: object) => runtime.runtimeTools({ profile: employee.profile, conversationId: "slack", message: "hi", surfaceNote: "This conversation is in Slack.", ...extra }, "run_1");
    const sources = async (extra: object) => (await (await tools(extra)).tool_search!.execute({ queries: ["github"] }, { toolCallId: "call_1", messages: [] })).matches.map((match) => match.source);
    expect(await sources({ toolActorId: OWNER })).toEqual(["shared_app"]);
    expect(await sources({ toolActorId: MEMBER })).toEqual([]);
    expect(await sources({ toolActorId: OWNER, delegation: { permissionCeiling: ["mcp:shiba:integrations.execute"] } })).toEqual([]);
    expect(await tools({})).toEqual({});
  });

  it("does not run a scheduled routine", async () => {
    const { company } = await fixture();
    const acme = await company("acme", "sk-company-a");
    const employee = await acme.hire("lead", "Team lead");
    const requests = provider(() => ({ text: "ok" }));
    await send(employee, "hello");
    await employee.runtime.runEmployeeRoutine({ conversationId: "default", name: "Daily", prompt: "Report", createdAt: 1 });
    expect(requests).toHaveLength(1);
    expect((await readState(employee)).executions).toHaveLength(1);
  });
});

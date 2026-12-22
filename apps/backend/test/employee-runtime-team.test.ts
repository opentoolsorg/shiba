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

import { createCustomAgent } from "../src/custom-agents-store.js";
import { EmployeeRuntime } from "../src/employee-runtime-do.js";
import { replaceEmployeeToolGrants } from "../src/employee-tool-store.js";
import type { Env } from "../src/env.js";
import { setOrgModelKey } from "../src/org-model-keys-store.js";
import { createTeamWorkspace } from "../src/team-workspaces-store.js";
import { countWorkspaceAiReplies, saveWorkspaceAiSettings } from "../src/workspace-ai-settings-store.js";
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
    const removeMember = () => sqlite.prepare("UPDATE team_workspace_memberships SET status='removed' WHERE workspace_id=? AND user_id=?").run(workspaceId, MEMBER);
    return { orgId, hire, removeMember, replies: () => countWorkspaceAiReplies(env, orgId, Date.now()) };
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
    const employee = await (await company("acme", "sk-company-a")).hire("lead", "Team lead");
    const requests = provider(() => ({ refuse: { status: 401, message: "invalid x-api-key: sk-company-a" } }));
    const answered = await (await send(employee, "hello", path)).text();
    expect(answered).toContain('"code":"bad_key"');
    expect(answered).toContain("Your company's AI key was refused. An owner or admin can replace it.");
    const stored = ["executions", "stream_events", "messages"].map((table) => employee.db.prepare(`SELECT * FROM employee_runtime_${table}`).all());
    expect(JSON.stringify([answered, stored, vi.mocked(console.warn).mock.calls])).not.toContain("sk-company");
    expect(requests).toHaveLength(1);
    expect(aiRun).not.toHaveBeenCalled();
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
    const { env, company } = await fixture();
    const acme = await company("acme", "sk-company-a");
    const employee = await acme.hire("lead", "Team lead");
    const { orgId, employeeId } = employee.profile;
    const granted = ["mcp:shiba:queue_run", "mcp:shiba:run_status"];
    await env.AGENT_AUDIT.prepare("UPDATE org_custom_agents SET config_json=json_set(config_json,'$.toolScopes',json(?)) WHERE id=?").bind(JSON.stringify(granted), employeeId).run();
    await replaceEmployeeToolGrants(env, {
      orgId, employeeId, employeeVersion: 1, actorId: MEMBER, role: "member", capabilityIds: granted,
      resourcesByCapability: { "mcp:shiba:queue_run": ["https://github.com/acme/demo"], "mcp:shiba:run_status": ["run_1"] },
    });
    provider((_request, index) => index === 0 ? { tool: { name: "employee_tool_catalog", input: {} } } : { text: "ok" });
    const events = await (await send(employee, "Which tools?", "chat/stream")).text();
    expect(events).toContain('"tool":"run_status"');
    expect(events).not.toContain("queue_run");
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

import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/employee-run-tools.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/employee-run-tools.js")>(),
  createEmployeeRunTools: vi.fn(() => ({})),
}));

vi.mock("../src/custom-agents-store.js", () => ({
  getCustomAgentById: vi.fn(async (_env: unknown, _orgId: string, employeeId: string) => ({
    id: employeeId,
    version: 2,
    archivedAt: null,
    config: { name: "Riley", instructions: "Be helpful." },
  })),
}));

vi.mock("ai", async (importOriginal) => ({
  ...await importOriginal<typeof import("ai")>(),
  generateText: vi.fn(async () => ({ text: "Recovered deterministic answer." })),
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
    private schedules: Array<{ id: string; callback: string; payload: unknown; type: "interval"; time: number; intervalSeconds: number }> = [];
    private scheduleCounter = 0;
    async scheduleEvery(intervalSeconds: number, callback: string, payload?: unknown): Promise<{ id: string; callback: string; payload: unknown; type: "interval"; time: number; intervalSeconds: number }> {
      const duplicate = this.schedules.find((schedule) => schedule.callback === callback && schedule.intervalSeconds === intervalSeconds && JSON.stringify(schedule.payload) === JSON.stringify(payload));
      if (duplicate) return duplicate;
      this.scheduleCounter += 1;
      const schedule = { id: `schedule_${this.scheduleCounter}`, callback, payload, type: "interval" as const, time: Math.floor(Date.now() / 1000) + intervalSeconds, intervalSeconds };
      this.schedules.push(schedule);
      return schedule;
    }
    async listSchedules(criteria?: { type?: string }): Promise<Array<{ id: string; callback: string; payload: unknown; type: "interval"; time: number; intervalSeconds: number }>> {
      return this.schedules.filter((schedule) => !criteria?.type || schedule.type === criteria.type);
    }
    async getScheduleById(id: string): Promise<{ id: string; callback: string; payload: unknown; type: "interval"; time: number; intervalSeconds: number } | undefined> {
      return this.schedules.find((schedule) => schedule.id === id);
    }
    async cancelSchedule(id: string): Promise<boolean> {
      const before = this.schedules.length;
      this.schedules = this.schedules.filter((schedule) => schedule.id !== id);
      return this.schedules.length !== before;
    }
  },
}));

import { EmployeeRuntime } from "../src/employee-runtime-do.js";
import { createEmployeeRunTools } from "../src/employee-run-tools.js";
import { APICallError, generateText } from "ai";
import type { Env } from "../src/env.js";
import { TURN_DEADLINE_MS } from "../src/runtime-guards.js";
import { saveWorkspaceBehaviour } from "../src/workspace-behaviour-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

function fixture(envOverrides: Partial<Env> = {}) {
  const db = new DatabaseSync(":memory:");
  const ctx = {
    storage: {
      sql: {
        exec(sql: string, ...params: SQLInputValue[]) {
          const statement = db.prepare(sql);
          const rows = statement.columns().length ? statement.all(...params) : (statement.run(...params), []);
          return { toArray: () => rows };
        },
      },
    },
    blockConcurrencyWhile(callback: () => Promise<void>) { void callback(); },
  } as unknown as DurableObjectState;
  const env = {
    SHIBA_VERIFY_STANDIN: "1",
    GITHUB_API_BASE: "http://127.0.0.1:9",
    AGENT_AUDIT: {},
    ...envOverrides,
  } as Env;
  const runtime = new EmployeeRuntime(ctx, env);
  void runtime.onStart();
  return { runtime, db };
}

const profile = {
  orgId: "self-hosted",
  employeeId: "emp-1",
  employeeVersion: 2,
  name: "Riley",
  instructions: "Be helpful.",
};

function chat(message: string): Request {
  return new Request("https://do/internal/employee-runtime/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ profile, conversationId: "default", message, mode: "chat" }),
  });
}

type AiRun = (model: string, input: { stream?: boolean }) => unknown;

/** A Workers AI binding: `run` answers a stream the way the platform does. */
function aiFixture(run: AiRun, envOverrides: Partial<Env> = {}) {
  return fixture({ SHIBA_VERIFY_STANDIN: undefined, AGENT_AUDIT: undefined, AI: { run: async (...args: Parameters<AiRun>) => run(...args) } as unknown as Env["AI"], ...envOverrides });
}

function sse(...events: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({ start(controller) { for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${event}\n\n`)); controller.close(); } });
}

const textChunk = (response: string) => JSON.stringify({ response });
const finishChunk = (finish_reason: string) => JSON.stringify({ choices: [{ delta: {}, finish_reason }] });

function streamChat(message: string, extra: Record<string, unknown> = {}): Request {
  return new Request("https://do/internal/employee-runtime/chat/stream", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ profile, conversationId: "default", message, mode: "chat", ...extra }),
  });
}

type StreamedEvent = { type: string; text?: string; answer?: string; error?: string; code?: string; message?: { content: string }; execution?: { id: string; status: string } };
async function readEvents(response: Response): Promise<StreamedEvent[]> {
  return (await response.text()).trim().split("\n\n").map((event) => JSON.parse(event.split("\n").find((line) => line.startsWith("data: "))!.slice(6)) as StreamedEvent);
}

async function readState(runtime: EmployeeRuntime) {
  const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/state?conversationId=default"));
  return await response.json() as { messages: Array<{ role: string; content: string }>; executions: Array<{ id: string; status: string; code?: string; error?: string; recoverable?: boolean }> };
}

describe("EmployeeRuntime turns end once and say why", () => {
  const refusedKey = () => { throw new APICallError({ message: "Incorrect API key provided: sk-secret-tail", url: "https://provider.test", requestBodyValues: {}, statusCode: 401, responseBody: "sk-secret-tail" }); };

  it.each([
    ["self-hosted", "The AI key was refused. Replace it and try again."],
    ["team:ws_test", "Your company's AI key was refused. An owner or admin can replace it."],
  ])("ends a refused key as failed with a plain sentence for %s", async (orgId, sentence) => {
    vi.mocked(generateText).mockRejectedValueOnce(new Error("backup refused"));
    const logs = [vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    const { runtime, db } = aiFixture(refusedKey);
    const events = await readEvents(await runtime.onRequest(streamChat("hello", { profile: { ...profile, orgId } })));
    expect(events.at(-1)).toMatchObject({ type: "error", error: sentence, code: "bad_key", execution: { status: "failed", code: "bad_key", error: sentence } });
    const stored = JSON.stringify([events, db.prepare("SELECT * FROM employee_runtime_executions").all(), db.prepare("SELECT * FROM employee_runtime_stream_events").all(), db.prepare("SELECT * FROM employee_runtime_messages").all(), logs.map((spy) => spy.mock.calls.map(String))]);
    logs.forEach((spy) => { spy.mockRestore(); });
    expect(stored).not.toContain("sk-secret-tail");
    expect((await readState(runtime)).messages.map((message) => message.role)).toEqual(["user"]);
  });

  it("still tries the backup model when the reply model fails before any text", async () => {
    const { runtime } = aiFixture(refusedKey);
    const events = await readEvents(await runtime.onRequest(streamChat("hello")));
    expect(events.at(-1)).toMatchObject({ type: "done", answer: "Recovered deterministic answer." });
  });

  it.each([
    ["the token limit", [textChunk("Half an "), textChunk("answer"), finishChunk("length"), "[DONE]"], "answer_cut_off"],
    ["a stream that dies", [textChunk("Half an "), textChunk("answer")], "answer_cut_off"],
  ])("keeps the text that arrived before %s", async (_name, chunks, checkpoint) => {
    const { runtime, db } = aiFixture(() => sse(...chunks));
    const events = await readEvents(await runtime.onRequest(streamChat("hello")));
    expect(events.at(-1)).toMatchObject({ type: "error", code: "cut_off", error: "The answer was cut off. The text so far is saved." });
    const state = await readState(runtime);
    expect(state.messages.at(-1)).toMatchObject({ role: "assistant", content: "Half an answer" });
    expect(state.executions[0]).toMatchObject({ status: "failed", code: "cut_off" });
    expect(db.prepare("SELECT checkpoint FROM employee_runtime_executions").get()).toEqual({ checkpoint });
  });

  it("does not call an unfinished turn without text an answer", async () => {
    vi.mocked(generateText).mockResolvedValueOnce({ text: "" } as never);
    const { runtime } = aiFixture(() => sse(finishChunk("length"), "[DONE]"));
    expect((await readEvents(await runtime.onRequest(streamChat("hello")))).at(-1)).toMatchObject({ type: "error", code: "failed", error: "Employee inference failed." });
  });

  it("answers a buffered chat with the cut text, or with a coded error", async () => {
    const { runtime } = aiFixture(refusedKey);
    vi.mocked(generateText).mockResolvedValueOnce({ text: "Half", finishReason: "length" } as never);
    const cut = await runtime.onRequest(chat("hello"));
    expect(cut.status).toBe(200);
    expect(await cut.json()).toMatchObject({ answer: "Half", code: "cut_off", execution: { status: "failed" } });
    vi.mocked(generateText).mockRejectedValueOnce(new APICallError({ message: "slow down", url: "https://provider.test", requestBodyValues: {}, statusCode: 429 }));
    const busy = await runtime.onRequest(chat("again"));
    expect(busy.status).toBe(502);
    expect(await busy.json()).toMatchObject({ error: "The AI provider is busy. Try again in a minute.", code: "busy", execution: { status: "failed" } });
  });

  it("refuses a second send while a turn runs, and saves nothing for it", async () => {
    let release: (stream: ReadableStream<Uint8Array>) => void = () => undefined;
    const held = new Promise<ReadableStream<Uint8Array>>((resolve) => { release = resolve; });
    const { runtime } = aiFixture(() => held);
    const [first, second, buffered, otherChat] = await Promise.all([
      runtime.onRequest(streamChat("first")), runtime.onRequest(streamChat("second")), runtime.onRequest(chat("third")),
      runtime.onRequest(new Request("https://do/internal/employee-runtime/chat", { method: "POST", body: JSON.stringify({ profile, conversationId: "other", message: "hi" }) })),
    ]);
    expect([first.status, second.status, buffered.status, otherChat.status]).toEqual([200, 409, 409, 200]);
    expect(await second.json()).toEqual({ error: "This employee is still answering. Wait for the reply, then send your message again." });
    expect((await readState(runtime)).messages.map((message) => message.content)).toEqual(["first"]);
    release(sse(textChunk("Done"), finishChunk("stop"), "[DONE]"));
    expect((await readEvents(first)).at(-1)).toMatchObject({ type: "done", answer: "Done" });
    expect((await runtime.onRequest(chat("fourth"))).status).toBe(200);
  });

  it("saves the text so far on cancel and frees the chat at once", async () => {
    const { runtime, db } = aiFixture(() => new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(`data: ${textChunk("Started")}\n\n`)); } }));
    const response = await runtime.onRequest(streamChat("hello"));
    await vi.waitFor(() => expect(db.prepare("SELECT COUNT(*) AS n FROM employee_runtime_stream_events WHERE event_json LIKE '%Started%'").get()).toEqual({ n: 1 }));
    const executionId = (await readState(runtime)).executions[0]!.id;
    const cancelled = await runtime.onRequest(new Request("https://do/internal/employee-runtime/cancel", { method: "POST", body: JSON.stringify({ executionId, conversationId: "default" }) }));
    expect(await cancelled.json()).toMatchObject({ cancelled: true, execution: { status: "cancelled" } });
    expect((await runtime.onRequest(chat("next"))).status).toBe(200);
    expect((await readEvents(response)).at(-1)).toMatchObject({ type: "error", error: "Employee execution was cancelled." });
    expect((await readState(runtime)).messages.map((message) => message.content)).toEqual(["hello", "Started", "next", "Recovered deterministic answer."]);
  });

  it("stores and streams an answer that is too long for one event", async () => {
    const long = "long \"answer\" ".repeat(2000).trim();
    const { runtime } = aiFixture(() => sse(textChunk(long), finishChunk("stop"), "[DONE]"));
    const events = await readEvents(await runtime.onRequest(streamChat("hello")));
    expect(events.filter((event) => event.type === "delta").map((event) => event.text).join("")).toBe(long);
    expect(events.at(-1)).toMatchObject({ type: "done", answer: "", message: { content: "" }, execution: { status: "completed" } });
    expect((await readState(runtime)).messages.at(-1)?.content).toBe(long);
  });

  it("ends a turn at its deadline when the provider never answers, and frees the chat", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { runtime } = aiFixture(refusedKey);
      vi.mocked(generateText).mockReturnValueOnce(new Promise(() => undefined) as never);
      const stuck = runtime.onRequest(chat("hello"));
      await vi.waitFor(async () => expect((await readState(runtime)).executions[0]?.status).toBe("running"));
      await vi.advanceTimersByTimeAsync(TURN_DEADLINE_MS - 60_000);
      expect((await runtime.onRequest(chat("too early"))).status).toBe(409);
      await vi.advanceTimersByTimeAsync(60_000);
      const response = await stuck;
      expect(response.status).toBe(502);
      expect(await response.json()).toMatchObject({ code: "failed", execution: { status: "failed" } });
      expect((await runtime.onRequest(chat("next"))).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes a cancelled turn at once when the provider ignores the cancel", async () => {
    const { runtime } = aiFixture(refusedKey);
    vi.mocked(generateText).mockReturnValueOnce(new Promise(() => undefined) as never);
    const stuck = runtime.onRequest(chat("hello"));
    await vi.waitFor(async () => expect((await readState(runtime)).executions[0]?.status).toBe("running"));
    const executionId = (await readState(runtime)).executions[0]!.id;
    await runtime.onRequest(new Request("https://do/internal/employee-runtime/cancel", { method: "POST", body: JSON.stringify({ executionId, conversationId: "default" }) }));
    const response = await stuck;
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ execution: { status: "cancelled" } });
  });

  it("drops the oldest messages from the prompt when long answers fill it", async () => {
    const { runtime, db } = aiFixture(refusedKey);
    const add = db.prepare("INSERT INTO employee_runtime_messages(id,conversation_id,role,content,created_at) VALUES(?,'default',?,?,?)");
    add.run("m1", "user", "first question", 1);
    add.run("m2", "assistant", "a".repeat(100_000), 2);
    add.run("m3", "user", "second question", 3);
    add.run("m4", "assistant", "b".repeat(100_000), 4);
    vi.mocked(generateText).mockClear();
    expect((await runtime.onRequest(chat("third question"))).status).toBe(200);
    const { messages } = vi.mocked(generateText).mock.calls[0]![0] as { messages: Array<{ content: string }> };
    expect(messages.map((message) => message.content.slice(0, 15))).toEqual(["second question", "b".repeat(15), "third question"]);
  });

  it("holds the object awake for the whole turn", async () => {
    const { runtime } = fixture();
    const awake = vi.spyOn(runtime as unknown as { keepAliveWhile(run: () => Promise<unknown>): Promise<unknown> }, "keepAliveWhile");
    await readEvents(await runtime.onRequest(streamChat("hello")));
    expect(awake).toHaveBeenCalled();
  });

  it("settles a turn that a restart killed, and recovery replaces its partial text", async () => {
    const { runtime, db } = fixture();
    db.prepare("INSERT INTO employee_runtime_profiles(conversation_id,profile_json,updated_at) VALUES('default',?,1)").run(JSON.stringify(profile));
    db.prepare("INSERT INTO employee_runtime_messages(id,conversation_id,role,content,created_at) VALUES('msg_user','default','user','hello',1)").run();
    db.prepare("INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at) VALUES('run_dead','default','chat','running','inference',?,1,1)")
      .run(JSON.stringify({ userMessageId: "msg_user", stream: true }));
    const addEvent = db.prepare("INSERT INTO employee_runtime_stream_events(execution_id,conversation_id,seq,event_json,created_at) VALUES('run_dead','default',?,?,2)");
    addEvent.run(1, JSON.stringify({ type: "delta", text: "Half an " }));
    addEvent.run(2, JSON.stringify({ type: "delta", text: "answer" }));

    await runtime.onStart();
    const dead = await readState(runtime);
    expect(dead.messages.map((message) => message.content)).toEqual(["hello", "Half an answer"]);
    expect(dead.executions[0]).toMatchObject({ status: "interrupted", code: "cut_off", recoverable: true });
    const resumed = await readEvents(await runtime.onRequest(new Request("https://do/internal/employee-runtime/chat/stream/resume", {
      method: "POST", body: JSON.stringify({ conversationId: "default", executionId: "run_dead", afterSeq: 2 }),
    })));
    expect(resumed).toMatchObject([{ type: "error", code: "cut_off" }]);

    const recovery = await runtime.onRequest(new Request("https://do/internal/employee-runtime/recover", { method: "POST", body: "{}" }));
    expect(await recovery.json()).toMatchObject({ recovered: 1, completed: 0, failed: 0 });
    const recovered = await readState(runtime);
    expect(recovered.messages).toHaveLength(2);
    expect(recovered.messages[1]?.content).toContain("Synthetic employee runtime response");
    expect(recovered.executions[0]).toMatchObject({ status: "completed" });
    expect(recovered.executions[0]?.code).toBeUndefined();
  });

  it("does not recover a chat while a routine holds it", async () => {
    const { runtime, db } = aiFixture(refusedKey, { AGENT_AUDIT: {} as Env["AGENT_AUDIT"] });
    db.prepare("INSERT INTO employee_runtime_profiles(conversation_id,profile_json,updated_at) VALUES('default',?,1)").run(JSON.stringify(profile));
    db.prepare("INSERT INTO employee_runtime_messages(id,conversation_id,role,content,created_at) VALUES('msg_user','default','user','hello',1)").run();
    db.prepare("INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at) VALUES('run_dead','default','chat','interrupted','recovery_required',?,1,1)")
      .run(JSON.stringify({ userMessageId: "msg_user" }));
    let answerRoutine: (value: unknown) => void = () => undefined;
    vi.mocked(generateText).mockReturnValueOnce(new Promise((resolve) => { answerRoutine = resolve; }) as never);
    const routine = runtime.runEmployeeRoutine({ conversationId: "default", name: "Morning check", prompt: "Summarize", createdAt: 1 }, { id: "schedule_1" });
    await vi.waitFor(async () => expect((await readState(runtime)).executions[0]?.status).toBe("running"));
    const recover = async () => (await runtime.onRequest(new Request("https://do/internal/employee-runtime/recover", { method: "POST", body: "{}" }))).json();
    expect(await recover()).toMatchObject({ recovered: 0, skipped: 1 });
    answerRoutine({ text: "Routine answer." });
    await routine;
    expect(await recover()).toMatchObject({ recovered: 1, skipped: 0 });
  });

  it("keeps the partial text when the recovery fails too", async () => {
    const { runtime, db } = aiFixture(refusedKey);
    db.prepare("INSERT INTO employee_runtime_profiles(conversation_id,profile_json,updated_at) VALUES('default',?,1)").run(JSON.stringify(profile));
    db.prepare("INSERT INTO employee_runtime_messages(id,conversation_id,role,content,execution_id,created_at) VALUES('msg_user','default','user','hello',NULL,1),('msg_half','default','assistant','Half','run_dead',2)").run();
    db.prepare("INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,error_code,created_at,updated_at) VALUES('run_dead','default','chat','interrupted','recovery_required',?,'cut_off',1,1)")
      .run(JSON.stringify({ userMessageId: "msg_user" }));
    vi.mocked(generateText).mockRejectedValueOnce(new Error("socket closed"));
    const recovery = await runtime.onRequest(new Request("https://do/internal/employee-runtime/recover", { method: "POST", body: "{}" }));
    expect(await recovery.json()).toMatchObject({ recovered: 0, failed: 1 });
    const state = await readState(runtime);
    expect(state.messages.map((message) => message.content)).toEqual(["hello", "Half"]);
    expect(state.executions[0]).toMatchObject({ status: "failed", code: "cut_off" });
  });
});

describe("EmployeeRuntime Durable Object", () => {
  it("answers standin chat without repository, sandbox, harness, or model inference", async () => {
    const { runtime } = fixture();
    const response = await runtime.onRequest(chat("hello"));
    expect(response.status).toBe(200);
    const body = await response.json() as { answer: string; execution: { status: string; checkpoint: string } };
    expect(body.answer).toContain("No sandbox, repository, harness, or model provider");
    expect(body.execution).toMatchObject({ status: "completed", checkpoint: "terminal" });

    const state = await runtime.onRequest(new Request("https://do/internal/employee-runtime/state?conversationId=default"));
    const persisted = await state.json() as { messages: Array<{ role: string }>; executions: Array<{ status: string; resumable?: boolean }> };
    expect(persisted.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(persisted.executions[0]?.status).toBe("completed");
    expect(persisted.executions[0]?.resumable).toBeUndefined();
  });

  it("streams standin chat and persists the completed assistant message", async () => {
    const { runtime } = fixture();
    const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/chat/stream", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile, conversationId: "default", message: "stream hello", mode: "chat" }),
    }));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const events = (await response.text()).trim().split("\n\n").map((event) => JSON.parse(event.split("\n").find((line) => line.startsWith("data: "))!.slice(6)) as { type: string; text?: string; answer?: string });
    expect(events[0]?.type).toBe("execution");
    expect(events.filter((event) => event.type === "delta").map((event) => event.text).join("")).toContain("Synthetic employee runtime response");
    expect(events.at(-1)).toMatchObject({ type: "done" });
    const state = await runtime.onRequest(new Request("https://do/internal/employee-runtime/state?conversationId=default"));
    const persisted = await state.json() as { messages: Array<{ role: string; content: string }>; executions: Array<{ resumable?: boolean }> };
    expect(persisted.messages.at(-1)).toMatchObject({ role: "assistant" });
    expect(persisted.executions[0]?.resumable).toBe(true);
  });

  it("does not advertise stream resume while an interrupted stream is replaying through recovery", async () => {
    const { runtime, db } = fixture();
    const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/chat/stream", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile, conversationId: "default", message: "stream hello", mode: "chat" }),
    }));
    expect(response.status).toBe(200);
    await response.text();
    const executionId = String((db.prepare("SELECT id FROM employee_runtime_executions WHERE conversation_id='default' ORDER BY created_at DESC LIMIT 1").get() as { id: string }).id);
    db.prepare("UPDATE employee_runtime_executions SET status='running', checkpoint='recovery_inference' WHERE id=?").run(executionId);
    const state = await runtime.onRequest(new Request("https://do/internal/employee-runtime/state?conversationId=default"));
    const persisted = await state.json() as { executions: Array<{ status: string; checkpoint: string; resumable?: boolean }> };
    expect(persisted.executions[0]).toMatchObject({ status: "running", checkpoint: "recovery_inference" });
    expect(persisted.executions[0]?.resumable).toBeUndefined();
  });

  it("resumes a stream from durable events after the client disconnects", async () => {
    const { runtime, db } = fixture();
    const first = await runtime.onRequest(new Request("https://do/internal/employee-runtime/chat/stream", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile, conversationId: "default", message: "disconnect while streaming", mode: "chat" }),
    }));
    expect(first.status).toBe(200);
    const reader = first.body!.getReader();
    await reader.read();
    await reader.cancel();
    const executionId = String((db.prepare("SELECT id FROM employee_runtime_executions WHERE conversation_id='default' ORDER BY created_at DESC LIMIT 1").get() as { id: string }).id);
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const status = (db.prepare("SELECT status FROM employee_runtime_executions WHERE id=?").get(executionId) as { status: string } | undefined)?.status;
      if (status === "completed") break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect((db.prepare("SELECT status FROM employee_runtime_executions WHERE id=?").get(executionId) as { status: string }).status).toBe("completed");
    expect((db.prepare("SELECT COUNT(*) AS n FROM employee_runtime_stream_events WHERE execution_id=?").get(executionId) as { n: number }).n).toBeGreaterThan(0);

    const resumed = await runtime.onRequest(new Request("https://do/internal/employee-runtime/chat/stream/resume", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId: "default", executionId, afterSeq: 0 }),
    }));
    expect(resumed.status).toBe(200);
    const replay = await resumed.text();
    expect(replay).toContain("id: ");
    expect(replay).toContain('"type":"execution"');
    expect(replay).toContain('"type":"done"');
  });

  it("stores and retrieves employee-private memory through internal routes", async () => {
    const { runtime } = fixture();
    const write = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "employee", kind: "preference", content: "Prefer concise status updates", essential: true, manager: true }),
    }));
    expect(write.status).toBe(201);
    const search = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/search?q=concise"));
    expect(await search.json()).toMatchObject({ memories: [{ content: "Prefer concise status updates", essential: true }] });
  });

  it("fails recovery clearly when the interrupted input cannot be replayed", async () => {
    const { runtime, db } = fixture();
    db.prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
      VALUES('run_test','default','chat','running','inference','{}',1,1)`).run();
    const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/recover", { method: "POST", body: "{}" }));
    expect(await response.json()).toMatchObject({ interrupted: 1, recovered: 0, completed: 0, failed: 1 });
    expect(db.prepare("SELECT status,checkpoint FROM employee_runtime_executions WHERE id='run_test'").get()).toMatchObject({ status: "failed", checkpoint: "recovery_input_missing" });
  });
  it("replays an interrupted execution from its pinned profile and exact user message", async () => {
    const { runtime, db } = fixture();
    db.prepare(`INSERT INTO employee_runtime_profiles(conversation_id,profile_json,updated_at) VALUES('default',?,1)`).run(JSON.stringify(profile));
    db.prepare(`INSERT INTO employee_runtime_messages(id,conversation_id,role,content,created_at) VALUES('msg_user','default','user','recover this',1)`).run();
    const inputJson = JSON.stringify({ conversationId: "default", mode: "chat", employeeVersion: 2, userMessageId: "msg_user", messageLength: 12 });
    db.prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
      VALUES('run_replay','default','chat','running','inference',?,1,1)`).run(inputJson);
    const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/recover", { method: "POST", body: "{}" }));
    expect(await response.json()).toMatchObject({ interrupted: 1, recovered: 1, failed: 0 });
    expect(db.prepare("SELECT status,checkpoint FROM employee_runtime_executions WHERE id='run_replay'").get()).toMatchObject({ status: "completed", checkpoint: "terminal" });
    const messages = db.prepare("SELECT role,content FROM employee_runtime_messages WHERE conversation_id='default' ORDER BY rowid").all() as Array<{ role: string; content: string }>;
    expect(messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(messages[1]?.content).toContain("Synthetic employee runtime response");
  });

  it("marks interrupted work completed without duplicating an already persisted assistant", async () => {
    const { runtime, db } = fixture();
    db.prepare(`INSERT INTO employee_runtime_profiles(conversation_id,profile_json,updated_at) VALUES('default',?,1)`).run(JSON.stringify(profile));
    db.prepare(`INSERT INTO employee_runtime_messages(id,conversation_id,role,content,execution_id,created_at) VALUES
      ('msg_user','default','user','recover this',NULL,1),('msg_assistant','default','assistant','already saved','run_persisted',2)`).run();
    const inputJson = JSON.stringify({ conversationId: "default", mode: "chat", employeeVersion: 2, userMessageId: "msg_user" });
    db.prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
      VALUES('run_persisted','default','chat','running','inference',?,1,1)`).run(inputJson);
    const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/recover", { method: "POST", body: "{}" }));
    expect(await response.json()).toMatchObject({ interrupted: 1, recovered: 0, completed: 1, failed: 0 });
    expect(db.prepare("SELECT COUNT(*) AS count FROM employee_runtime_messages WHERE conversation_id='default'").get()).toMatchObject({ count: 2 });
    expect(db.prepare("SELECT status,checkpoint FROM employee_runtime_executions WHERE id='run_persisted'").get()).toMatchObject({ status: "completed", checkpoint: "terminal" });
  });

  it("fails closed instead of replaying direct inference for a team employee", async () => {
    const { runtime, db } = fixture({ SHIBA_VERIFY_STANDIN: undefined });
    const teamProfile = { ...profile, orgId: "team:ws_test" };
    db.prepare(`INSERT INTO employee_runtime_profiles(conversation_id,profile_json,updated_at) VALUES('default',?,1)`).run(JSON.stringify(teamProfile));
    db.prepare(`INSERT INTO employee_runtime_messages(id,conversation_id,role,content,created_at) VALUES('msg_user','default','user','recover this',1)`).run();
    const inputJson = JSON.stringify({ conversationId: "default", mode: "chat", employeeVersion: 2, userMessageId: "msg_user" });
    db.prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
      VALUES('run_team','default','chat','running','inference',?,1,1)`).run(inputJson);
    const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/recover", { method: "POST", body: "{}" }));
    expect(await response.json()).toMatchObject({ interrupted: 1, recovered: 0, failed: 1 });
    expect(db.prepare("SELECT status,checkpoint,error FROM employee_runtime_executions WHERE id='run_team'").get()).toMatchObject({ status: "failed", checkpoint: "funding_required" });
    expect(db.prepare("SELECT COUNT(*) AS count FROM employee_runtime_messages WHERE conversation_id='default'").get()).toMatchObject({ count: 1 });
  });

  it("scopes manager recovery to the requested conversation", async () => {
    const { runtime, db } = fixture();
    for (const conversationId of ["default", "other"]) {
      db.prepare(`INSERT INTO employee_runtime_profiles(conversation_id,profile_json,updated_at) VALUES(?,?,1)`).run(conversationId, JSON.stringify(profile));
      db.prepare(`INSERT INTO employee_runtime_messages(id,conversation_id,role,content,created_at) VALUES(?,?,?,?,1)`).run(`msg_${conversationId}`, conversationId, "user", "recover this");
      db.prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
        VALUES(?,?,'chat','running','inference',?,1,1)`).run(`run_${conversationId}`, conversationId, JSON.stringify({ userMessageId: `msg_${conversationId}` }));
    }
    const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/recover", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: "default" }),
    }));
    expect(await response.json()).toMatchObject({ interrupted: 1, recovered: 1 });
    expect(db.prepare("SELECT status FROM employee_runtime_executions WHERE id='run_default'").get()).toEqual({ status: "completed" });
    expect(db.prepare("SELECT status FROM employee_runtime_executions WHERE id='run_other'").get()).toEqual({ status: "running" });
  });

  it("instructs chat employees to coordinate specialist work before refusing", () => {
    const { runtime } = fixture();
    const prompt = (runtime as unknown as { inferencePrompt(body: { profile: typeof profile; conversationId: string; message: string; mode: "chat" }): { system: string } })
      .inferencePrompt({ profile, conversationId: "default", message: "research current SEO", mode: "chat" });
    expect(prompt.system).toContain("act as a coordinator");
    expect(prompt.system).toContain("list_agents");
    expect(prompt.system).toContain("delegate_agent");
    expect(prompt.system).toContain("Never claim a capability is unavailable before checking those options");
  });

  it("places owner/admin workspace guidance before the employee's own instructions", async () => {
    const { database, sqlite } = customAgentD1();
    await saveWorkspaceBehaviour({ AGENT_AUDIT: database } as Env, "self-hosted", {
      expectedVersion: 0, instructions: "Use British spelling.", responseStyle: "direct",
      brand: { primaryColor: "", accentColor: "", fontFamily: "", voice: "" },
    }, "owner@example.test");
    const { runtime } = fixture({ AGENT_AUDIT: database });
    const body = { profile: { ...profile, responseStyle: "friendly" as const }, conversationId: "default", message: "hi", mode: "chat" as const };
    const internals = runtime as unknown as { workspaceContext(input: typeof body): Promise<string>; inferencePrompt(input: typeof body, replay: undefined, context: string): { system: string } };
    const { system } = internals.inferencePrompt(body, undefined, await internals.workspaceContext(body));
    expect(system).toContain("Use British spelling.");
    expect(system).toContain("Response style (Friendly, set for this employee)");
    expect(system.indexOf("<workspace_context>")).toBeLessThan(system.indexOf("Be helpful."));
    sqlite.close();
  });

  it("consolidates older conversation context into a bounded working summary", async () => {
    const { runtime, db } = fixture();
    for (let index = 0; index < 36; index += 1) {
      db.prepare(`INSERT INTO employee_runtime_messages(id,conversation_id,role,content,created_at) VALUES(?,?,?,?,?)`)
        .run(`old_${index}`, "default", index % 2 === 0 ? "user" : "assistant", `old fact ${index}`, index + 1);
    }
    const response = await runtime.onRequest(chat("trigger consolidation"));
    expect(response.status).toBe(200);
    const summary = db.prepare(`SELECT * FROM employee_runtime_summaries WHERE conversation_id='default'`).get() as { summary: string; message_count: number } | undefined;
    expect(summary?.summary).toContain("Synthetic summary");
    expect(summary?.message_count).toBe(26);
    const prompt = (runtime as unknown as { inferencePrompt(body: { profile: typeof profile; conversationId: string; message: string; mode: "chat" }): { system: string; history: Array<{ content: string }> } })
      .inferencePrompt({ profile, conversationId: "default", message: "next", mode: "chat" });
    expect(prompt.system).toContain("Conversation summary so far");
    expect(prompt.history.some((message) => message.content === "old fact 0")).toBe(false);
    expect(prompt.history.some((message) => message.content === "trigger consolidation")).toBe(true);
    expect((await runtime.onRequest(chat("one more turn"))).status).toBe(200);
    expect(db.prepare(`SELECT message_count AS n FROM employee_runtime_summaries WHERE conversation_id='default'`).get()).toMatchObject({ n: 26 });
  });

  it("clears conversation summaries with the owning conversation", async () => {
    const { runtime, db } = fixture();
    db.prepare(`INSERT INTO employee_runtime_messages(id,conversation_id,role,content,created_at) VALUES('m','default','user','secret transcript',1)`).run();
    db.prepare(`INSERT INTO employee_runtime_summaries(conversation_id,summary,through_message_id,message_count,created_at,updated_at) VALUES('default','derived secret','m',1,1,1)`).run();
    const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/clear", { method: "POST", body: JSON.stringify({ conversationId: "default" }) }));
    expect(response.status).toBe(200);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM employee_runtime_summaries`).get()).toMatchObject({ n: 0 });
  });

  it("wires the server-resolved tool actor into runtime tool authority and recovery metadata", async () => {
    const { runtime, db } = fixture();
    const request = new Request("https://do/internal/employee-runtime/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile, conversationId: "default", message: "use tools if available", mode: "chat", toolActorId: "owner@example.test" }),
    });
    const response = await runtime.onRequest(request);
    expect(response.status).toBe(200);
    const inputJson = db.prepare(`SELECT input_json AS json, id FROM employee_runtime_executions LIMIT 1`).get() as { json: string; id: string };
    expect(JSON.parse(inputJson.json)).toMatchObject({ toolActorId: "owner@example.test" });
    const valid = await runtime.onRequest(new Request(`https://do/internal/employee-runtime/execution-context?executionId=${inputJson.id}&actorId=owner%40example.test`));
    expect(valid.status).toBe(200);
    const wrongActor = await runtime.onRequest(new Request(`https://do/internal/employee-runtime/execution-context?executionId=${inputJson.id}&actorId=other%40example.test`));
    expect(wrongActor.status).toBe(404);
    const factory = vi.mocked(createEmployeeRunTools);
    await (runtime as unknown as { runtimeTools(body: { profile: typeof profile; conversationId: string; message: string; mode: "chat"; toolActorId: string }, executionId: string): Promise<unknown> }).runtimeTools(
      { profile, conversationId: "default", message: "use tools if available", mode: "chat", toolActorId: "owner@example.test" }, "run_test",
    );
    expect(factory).toHaveBeenCalled();
    const args = factory.mock.calls.at(-1) ?? [];
    expect(args[1]?.()).toBe(profile.employeeId);
    expect(args[2]?.()).toBe("run_test");
    expect(args[3]?.()).toBe(profile.orgId);
    expect(args[4]?.()).toBe("owner@example.test");
  });


  it("inference-only turns expose no app or delegation tools and reject contradictory authority", async () => {
    const { runtime } = fixture();
    const body = { profile, conversationId: "default", message: "answer only", mode: "chat" as const, inferenceOnly: true, toolActorId: "owner@example.test" };
    expect(await (runtime as unknown as { runtimeTools(value: typeof body, executionId: string): Promise<Record<string, unknown>> }).runtimeTools(body, "run_test")).toEqual({});
    const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile, conversationId: "default", message: "answer only", mode: "chat", inferenceOnly: true, toolActorId: "owner@example.test" }),
    }));
    expect(response.status).toBe(400);
  });

  it("marks abandoned running executions recoverable in state", async () => {
    const { runtime, db } = fixture();
    db.prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
      VALUES('run_abandoned','default','chat','running','inference','{}',1,1)`).run();
    const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/state?conversationId=default"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ executions: [{ id: "run_abandoned", status: "running", recoverable: true }] });
  });

  it("does not cancel an execution from a different conversation", async () => {
    const { runtime, db } = fixture();
    db.prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
      VALUES('run_scoped','u_actor_conv','chat','running','inference','{}',1,1)`).run();
    const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/cancel", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ executionId: "run_scoped", conversationId: "u_actor_other" }),
    }));
    expect(response.status).toBe(404);
    expect(db.prepare("SELECT status FROM employee_runtime_executions WHERE id='run_scoped'").get()).toEqual({ status: "running" });
  });

  it("stores bounded structured input metadata for execution checkpoints", async () => {
    const { runtime, db } = fixture();
    const response = await runtime.onRequest(chat("hello"));
    expect(response.status).toBe(200);
    const row = db.prepare("SELECT input_json FROM employee_runtime_executions").get() as { input_json: string };
    const input = JSON.parse(row.input_json) as Record<string, unknown>;
    expect(input).toMatchObject({ conversationId: "default", mode: "chat", employeeVersion: 2, messageLength: 5, messagePreview: "hello" });
    expect(input).not.toHaveProperty("message");
  });
  it("updates and deletes employee memory through internal routes", async () => {
    const { runtime } = fixture();
    const write = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "employee", kind: "preference", content: "Prefer concise updates", essential: false, manager: true }),
    }));
    const { memory } = await write.json() as { memory: { id: string } };
    const update = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/update", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ memoryId: memory.id, content: "Prefer detailed evidence", essential: true, manager: true }),
    }));
    expect(update.status).toBe(200);
    expect(await update.json()).toMatchObject({ memory: { content: "Prefer detailed evidence", essential: true } });
    const remove = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/delete", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ memoryId: memory.id, manager: true }),
    }));
    expect(remove.status).toBe(200);
    const search = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/search?q=detailed"));
    expect(await search.json()).toEqual({ memories: [] });
  });

  it("clears runtime messages, executions, and pinned profile without deleting memories", async () => {
    const { runtime } = fixture();
    expect((await runtime.onRequest(chat("clear me"))).status).toBe(200);
    const memory = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "thread", kind: "fact", conversationId: "default", content: "Remember this thread fact" }),
    }));
    expect(memory.status).toBe(201);
    const clear = await runtime.onRequest(new Request("https://do/internal/employee-runtime/clear", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: "default" }),
    }));
    expect(clear.status).toBe(200);
    const state = await runtime.onRequest(new Request("https://do/internal/employee-runtime/state?conversationId=default"));
    const body = await state.json() as { messages: unknown[]; executions: unknown[]; memories: Array<{ content: string }> };
    expect(body.messages).toEqual([]);
    expect(body.executions).toEqual([]);
    expect(body.memories).toMatchObject([{ content: "Remember this thread fact" }]);
  });

  it("pages runtime state memories beyond the first hundred", async () => {
    const { runtime } = fixture();
    for (let index = 0; index < 105; index += 1) {
      const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope: "thread", kind: "fact", conversationId: "default", content: `memory-${String(index).padStart(3, "0")}` }),
      }));
      expect(response.status).toBe(201);
    }
    const first = await runtime.onRequest(new Request("https://do/internal/employee-runtime/state?conversationId=default&memoryLimit=100"));
    const firstBody = await first.json() as { memories: Array<{ content: string }> };
    expect(firstBody.memories).toHaveLength(100);
    const second = await runtime.onRequest(new Request("https://do/internal/employee-runtime/state?conversationId=default&memoryLimit=100&memoryOffset=100"));
    const secondBody = await second.json() as { memories: Array<{ content: string }> };
    expect(secondBody.memories.length).toBeGreaterThan(0);
    expect(secondBody.memories.some((memory) => firstBody.memories.some((item) => item.content === memory.content))).toBe(false);
  });

  it("accepts encoded internal conversation ids on memory mutations", async () => {
    const { runtime } = fixture();
    const conversationId = `u_${"a".repeat(32)}_${"x".repeat(500)}`;
    const write = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "thread", kind: "fact", conversationId, content: "Encoded thread fact" }),
    }));
    const { memory } = await write.json() as { memory: { id: string } };
    const update = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/update", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ memoryId: memory.id, conversationId, content: "Updated encoded thread fact" }),
    }));
    expect(update.status).toBe(200);
  });

  it("accepts manager authority and storage-length ids on memory undo", async () => {
    const { runtime } = fixture();
    const conversationId = `u_${"a".repeat(32)}_${"x".repeat(500)}`;
    const write = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "thread", kind: "fact", conversationId, content: "Undo this fact" }),
    }));
    expect(write.status).toBe(201);
    const undo = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/undo", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId, manager: true }),
    }));
    expect(undo.status).toBe(200);
    expect(await undo.json()).toMatchObject({ undone: true, action: "create" });
  });

  it("authorizes the exact employee-memory undo candidate even after two hundred ineligible rows", async () => {
    const { runtime } = fixture();
    const employee = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "employee", kind: "fact", content: "Shared fact", manager: true }),
    }));
    expect(employee.status).toBe(201);
    for (let index = 0; index < 101; index += 1) {
      const write = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope: "thread", kind: "fact", conversationId: "default", content: `Noise ${index}` }),
      }));
      expect(write.status).toBe(201);
      const undo = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/undo", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: "default" }),
      }));
      expect(undo.status).toBe(200);
    }
    const denied = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/undo", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: "default" }),
    }));
    expect(denied.status).toBe(403);
    const allowed = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/undo", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: "default", manager: true }),
    }));
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toMatchObject({ undone: true, action: "create" });
  });

  it("replays only the conversation prefix that existed at the interrupted prompt", async () => {
    const { runtime, db } = fixture({ SHIBA_VERIFY_STANDIN: "0", AI: {} as Env["AI"] });
    db.prepare(`INSERT INTO employee_runtime_profiles(conversation_id,profile_json,updated_at) VALUES('default',?,1)`).run(JSON.stringify(profile));
    db.prepare(`INSERT INTO employee_runtime_messages(id,conversation_id,role,content,origin,created_at) VALUES('msg_interactive','default','user','finish the interactive answer','interactive',1)`).run();
    db.prepare(`INSERT INTO employee_runtime_messages(id,conversation_id,role,content,origin,created_at) VALUES('msg_routine_user','default','user','routine prompt','routine',2)`).run();
    db.prepare(`INSERT INTO employee_runtime_messages(id,conversation_id,role,content,origin,created_at) VALUES('msg_routine_assistant','default','assistant','routine answer','routine',3)`).run();
    db.prepare(`INSERT INTO employee_runtime_summaries(conversation_id,summary,through_message_id,message_count,created_at,updated_at) VALUES('default','summary through the interrupted prompt','msg_interactive',1,1,1)`).run();
    const inputJson = JSON.stringify({ conversationId: "default", mode: "chat", employeeVersion: 2, userMessageId: "msg_interactive", messageLength: 28 });
    db.prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
      VALUES('run_prefix','default','chat','running','inference',?,1,1)`).run(inputJson);
    vi.mocked(generateText).mockClear();
    const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/recover", { method: "POST", body: "{}" }));
    expect(await response.json()).toMatchObject({ recovered: 1, failed: 0 });
    const call = vi.mocked(generateText).mock.calls[0]?.[0] as { messages?: Array<{ role: string; content: string }> } | undefined;
    expect(call?.messages).toEqual([{ role: "user", content: "finish the interactive answer" }]);
    expect(JSON.stringify(call?.messages)).not.toContain("routine prompt");
  });

  it("does not let an automatic routine prompt supersede interactive recovery", async () => {
    const { runtime, db } = fixture();
    db.prepare(`INSERT INTO employee_runtime_profiles(conversation_id,profile_json,updated_at) VALUES('default',?,1)`).run(JSON.stringify(profile));
    db.prepare(`INSERT INTO employee_runtime_messages(id,conversation_id,role,content,origin,created_at) VALUES('msg_human','default','user','finish this interactive answer','interactive',1)`).run();
    db.prepare(`INSERT INTO employee_runtime_messages(id,conversation_id,role,content,origin,created_at) VALUES('msg_routine','default','user','Scheduled routine','routine',2)`).run();
    const inputJson = JSON.stringify({ conversationId: "default", mode: "chat", employeeVersion: 2, userMessageId: "msg_human", messageLength: 29 });
    db.prepare(`INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at)
      VALUES('run_interrupted','default','chat','running','inference',?,1,1)`).run(inputJson);
    const response = await runtime.onRequest(new Request("https://do/internal/employee-runtime/recover", { method: "POST", body: "{}" }));
    expect(await response.json()).toMatchObject({ interrupted: 1, recovered: 1, failed: 0, skipped: 0 });
    expect(db.prepare("SELECT status,checkpoint FROM employee_runtime_executions WHERE id='run_interrupted'").get()).toMatchObject({ status: "completed", checkpoint: "terminal" });
  });

  it("creates, deduplicates, lists, and clears actor-scoped routines", async () => {
    const { runtime } = fixture();
    const write = () => runtime.onRequest(new Request("https://do/internal/employee-runtime/routines", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile, conversationId: "default", name: "Morning check", prompt: "Summarize the plan", intervalSeconds: 300 }),
    }));
    const created = await write();
    expect(created.status).toBe(201);
    const first = await created.json() as { routine: { id: string } };
    const duplicate = await write();
    expect(await duplicate.json()).toMatchObject({ deduplicated: true, routine: { id: first.routine.id } });
    const list = await runtime.onRequest(new Request("https://do/internal/employee-runtime/routines?conversationId=default"));
    expect(await list.json()).toMatchObject({ routines: [{ id: first.routine.id, name: "Morning check", intervalSeconds: 300 }] });
    const clear = await runtime.onRequest(new Request("https://do/internal/employee-runtime/clear", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: "default" }),
    }));
    expect(clear.status).toBe(200);
    const empty = await runtime.onRequest(new Request("https://do/internal/employee-runtime/routines?conversationId=default"));
    expect(await empty.json()).toEqual({ routines: [] });
  });

  it("runs a routine once without tools and persists the completed turn", async () => {
    const { runtime } = fixture();
    const created = await runtime.onRequest(new Request("https://do/internal/employee-runtime/routines", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile, conversationId: "default", name: "Morning check", prompt: "Summarize the plan", intervalSeconds: 300 }),
    }));
    const { routine } = await created.json() as { routine: { id: string; prompt: string; name: string } };
    await runtime.runEmployeeRoutine({ conversationId: "default", name: routine.name, prompt: routine.prompt, createdAt: Date.now() }, { id: routine.id });
    const state = await runtime.onRequest(new Request("https://do/internal/employee-runtime/state?conversationId=default"));
    const body = await state.json() as { messages: Array<{ role: string; content: string }>; executions: Array<{ status: string }> };
    expect(body.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(body.messages[0]?.content).toContain("Scheduled routine");
    expect(body.messages[1]?.content).toContain("Synthetic employee runtime response");
    expect(body.executions).toMatchObject([{ status: "completed" }]);
    expect(vi.mocked(createEmployeeRunTools)).not.toHaveBeenCalled();
  });

  it("deletes only routines owned by the exact conversation", async () => {
    const { runtime } = fixture();
    const created = await runtime.onRequest(new Request("https://do/internal/employee-runtime/routines", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile, conversationId: "u_actor_one", name: "Private routine", prompt: "Check privately", intervalSeconds: 300 }),
    }));
    const { routine } = await created.json() as { routine: { id: string } };
    const wrong = await runtime.onRequest(new Request("https://do/internal/employee-runtime/routines/delete", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: "u_actor_two", routineId: routine.id }),
    }));
    expect(wrong.status).toBe(404);
    const owned = await runtime.onRequest(new Request("https://do/internal/employee-runtime/routines/delete", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: "u_actor_one", routineId: routine.id }),
    }));
    expect(owned.status).toBe(200);
    expect(await owned.json()).toMatchObject({ ok: true, deleted: true });
  });

  it("does not update or delete thread memory from another conversation", async () => {
    const { runtime } = fixture();
    const write = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "thread", kind: "fact", conversationId: "u_actor_one", content: "Private thread fact" }),
    }));
    const { memory } = await write.json() as { memory: { id: string } };
    for (const action of ["update", "delete"]) {
      const body: Record<string, unknown> = { memoryId: memory.id, conversationId: "u_actor_two" };
      if (action === "update") body.content = "tampered";
      const response = await runtime.onRequest(new Request(`https://do/internal/employee-runtime/memory/${action}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      }));
      expect(response.status).toBe(404);
    }
    const search = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/search?q=Private&conversationId=u_actor_one"));
    expect(await search.json()).toMatchObject({ memories: [{ content: "Private thread fact" }] });
  });


  it("promotes thread memory one way into employee scope without mutating the private source", async () => {
    const { runtime } = fixture();
    const write = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "thread", kind: "fact", conversationId: "u_actor_one", topic: "launch", content: "Private launch constraint" }),
    }));
    const { memory: source } = await write.json() as { memory: { id: string; conversationId: string } };
    const denied = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/promote", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ memoryId: source.id, conversationId: "u_actor_one" }),
    }));
    expect(denied.status).toBe(403);
    const wrongScope = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/promote", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ memoryId: source.id, conversationId: "u_actor_two", manager: true }),
    }));
    expect(wrongScope.status).toBe(404);
    const promoted = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/promote", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ memoryId: source.id, conversationId: "u_actor_one", manager: true }),
    }));
    expect(promoted.status).toBe(201);
    const body = await promoted.json() as { oneWay: boolean; memory: { id: string; scope: string; conversationId?: string; content: string } };
    expect(body.oneWay).toBe(true);
    expect(body.memory).toMatchObject({ scope: "employee", content: "Private launch constraint" });
    expect(body.memory.id).not.toBe(source.id);
    expect(body.memory.conversationId).toBeUndefined();
    const again = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/promote", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ memoryId: body.memory.id, conversationId: "u_actor_one", manager: true }),
    }));
    expect(again.status).toBe(409);
    const personal = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/search?q=Private&conversationId=u_actor_one"));
    const workspace = await runtime.onRequest(new Request("https://do/internal/employee-runtime/memory/search?q=Private"));
    expect((await personal.json() as { memories: unknown[] }).memories.length).toBeGreaterThanOrEqual(1);
    expect((await workspace.json() as { memories: Array<{ scope: string }> }).memories.some((memory) => memory.scope === "employee")).toBe(true);
  });

});

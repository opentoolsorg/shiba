import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { TeamRoutine, TeamRoutineInput } from "@shiba/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("agents", () => ({
  Agent: class {
    initialState = { startedAt: 0 };
    private current: { startedAt: number } | undefined;
    constructor(protected ctx: DurableObjectState, protected env: unknown) {}
    get state() { return this.current ?? this.initialState; }
    setState(state: { startedAt: number }) { this.current = state; }
    get sessionAffinity() { return "test"; }
    keepAliveWhile<T>(run: () => Promise<T>) { return run(); }
    async listSchedules() { return []; }
  },
}));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true,
  resolveUserId: async (request: Request) => request.headers.get("X-Fixture-User"),
}));

import { handleCustomAgents } from "../src/custom-agents-routes.js";
import { createCustomAgent, setCustomAgentArchived } from "../src/custom-agents-store.js";
import { EmployeeRuntime } from "../src/employee-runtime-do.js";
import type { Env } from "../src/env.js";
import { setEmployeeAccess } from "../src/governance/employee-access.js";
import { enforceEmployeeRouteAccess } from "../src/governance/employee-route-auth.js";
import { setOrgModelKey } from "../src/org-model-keys-store.js";
import { handleTeamRoutines, tickTeamRoutines } from "../src/team-routines.js";
import { nextRoutineRun } from "../src/team-routines-store.js";
import { acceptTeamWorkspaceInvitation, changeTeamWorkspaceMember, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { saveWorkspaceAiSettings } from "../src/workspace-ai-settings-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const ASHA = "asha@example.test", BEN = "ben@example.test";
const NOW = Date.UTC(2026, 11, 24, 3, 0); // A Thursday, 08:30 in India.
const DAY = 86_400_000;
const daily: TeamRoutineInput = { name: "Morning ideas", prompt: "Write three post ideas.", mode: "daily", hour: 9, minute: 0, weekday: null, timezone: "Asia/Kolkata", enabled: true };
const NINE = Date.UTC(2026, 11, 24, 3, 30);

/** The provider that the company's own key pays for. */
function provider(answer: () => string | Promise<string>, stop: string) {
  const asked: { system: string; message: string; tools: number }[] = [];
  vi.stubGlobal("fetch", async (_input: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { system: unknown; tools?: unknown[]; messages: Array<{ content: string | Array<{ text: string }> }> };
    const last = body.messages.at(-1)!.content;
    asked.push({ system: JSON.stringify(body.system), message: typeof last === "string" ? last : last.map(({ text }) => text).join(""), tools: body.tools?.length ?? 0 });
    return Response.json({
      id: "msg_1", type: "message", role: "assistant", model: "reply-model", stop_reason: stop, stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: await answer() }],
    });
  });
  return asked;
}

async function fixture({ answer = () => "Three ideas." as string | Promise<string>, key = true, stop = "end_turn" } = {}) {
  const asked = provider(answer, stop);
  const { database, sqlite } = customAgentD1();
  const secrets = new Map<string, string>();
  const runtimes = new Map<string, { runtime: EmployeeRuntime; db: DatabaseSync }>();
  const env = {
    AGENT_AUDIT: database,
    MODEL_CREDENTIAL_KEY: "ab".repeat(32),
    AGENT_TOKENS: { get: async (name: string) => secrets.get(name) ?? null, put: async (name: string, value: string) => void secrets.set(name, value) },
    EmployeeRuntime: { idFromName: (name: string) => name, get: (name: string) => ({ fetch: (url: string, init?: RequestInit) => open(name).runtime.onRequest(new Request(url, init)) }) },
  } as unknown as Env;
  const start = (db: DatabaseSync) => {
    const exec = (sql: string, ...params: SQLInputValue[]) => {
      const statement = db.prepare(sql);
      const rows = statement.columns().length ? statement.all(...params) : (statement.run(...params), []);
      return { toArray: () => rows };
    };
    const runtime = new EmployeeRuntime({ storage: { sql: { exec } } } as unknown as DurableObjectState, env);
    void runtime.onStart();
    return runtime;
  };
  function open(name: string) {
    let known = runtimes.get(name);
    if (!known) {
      const db = new DatabaseSync(":memory:");
      known = { db, runtime: start(db) };
      runtimes.set(name, known);
    }
    return known;
  }
  const { workspaceId } = await createTeamWorkspace(env, ASHA, { name: "Acme" });
  const orgId = `team:${workspaceId}`;
  const invitation = await createTeamWorkspaceInvitation(env, workspaceId, ASHA, { email: BEN, role: "member" });
  await acceptTeamWorkspaceInvitation(env, BEN, invitation.token);
  if (key) await setOrgModelKey(env, orgId, "anthropic", "test-company-key");
  await saveWorkspaceAiSettings(env, orgId, { provider: "anthropic", model: "reply-model", backgroundModel: "background-model", dailyReplyLimit: 50 }, ASHA);
  const { id: mia } = await createCustomAgent(env, orgId, "mia", { name: "Mia", title: "Writer", instructions: "Be brief." });
  const send = async (user: string, method: string, path: string, body?: unknown) => {
    const request = () => new Request(`https://worker.test/api/custom-agents/${path}`, {
      method, headers: { "content-type": "application/json", origin: "https://worker.test", "X-Fixture-User": user, "X-Shiba-Workspace": workspaceId },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const response = (await enforceEmployeeRouteAccess(request(), env)) ?? (await handleCustomAgents(request(), env))!;
    return { status: response.status, ...await response.json() as { routines?: TeamRoutine[]; results?: unknown[]; error?: string } };
  };
  const routines = async () => (await send(ASHA, "GET", `${mia}/team-routines`)).routines!;
  const create = async (over: Partial<TeamRoutineInput> = {}) => {
    const made = await send(ASHA, "POST", `${mia}/team-routines`, { ...daily, ...over });
    expect(made.status).toBe(201);
    return made.routines!.at(-1)!;
  };
  /** Moves the clock, runs the scheduler and waits until the employee has no open work. */
  const tick = async (now: number) => {
    vi.setSystemTime(now);
    await tickTeamRoutines(env, now);
    await quiet();
  };
  const quiet = () => vi.waitFor(() => {
    for (const { db } of runtimes.values()) expect(db.prepare("SELECT event_id FROM employee_surface_messages WHERE state='open'").all()).toEqual([]);
  });
  const runtime = () => open(`employee-runtime:${orgId}:${mia}`);
  return { env, sqlite, workspaceId, orgId, mia, asked, start, send, routines, create, tick, quiet, runtime };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("the time of a routine", () => {
  it.each([
    ["daily, later today", daily, NOW, NINE],
    ["daily, already past", daily, NINE, NINE + DAY],
    ["weekdays, after Friday", { ...daily, mode: "weekdays" as const }, NINE + DAY, NINE + 4 * DAY],
    ["weekly on Sunday", { ...daily, mode: "weekly" as const, weekday: 0 }, NOW, NINE + 3 * DAY],
    ["the day after the clocks change in New York", { ...daily, timezone: "America/New_York" }, Date.UTC(2026, 2, 7, 15), Date.UTC(2026, 2, 8, 13)],
    ["a time that comes twice, the first time", { ...daily, hour: 1, minute: 30, timezone: "America/New_York" }, Date.UTC(2026, 9, 31, 12), Date.UTC(2026, 10, 1, 5, 30)],
    ["a time that comes twice, only once", { ...daily, hour: 1, minute: 30, timezone: "America/New_York" }, Date.UTC(2026, 10, 1, 5, 30), Date.UTC(2026, 10, 2, 6, 30)],
    ["a time that does not exist, one hour later", { ...daily, mode: "weekly" as const, weekday: 0, hour: 2, minute: 30, timezone: "America/New_York" }, Date.UTC(2026, 2, 7, 12), Date.UTC(2026, 2, 8, 7, 30)],
    ["a zone with half an hour", { ...daily, hour: 0, timezone: "Australia/Lord_Howe" }, Date.UTC(2026, 6, 1), Date.UTC(2026, 6, 1, 13, 30)],
  ])("finds the next start: %s", (_, routine, from, next) => expect(nextRoutineRun(routine, from)).toBe(next));
});

describe("a due routine", () => {
  it("runs once at its time, with no tools, and keeps the answer for the team", async () => {
    const f = await fixture();
    expect(await f.create()).toMatchObject({ enabled: true, nextRunAt: NINE, runs: [] });
    await f.tick(NOW);
    expect(f.asked).toEqual([]);
    await Promise.all([f.tick(NINE + 60_000), tickTeamRoutines(f.env, NINE + 60_000)]);
    await f.quiet();
    expect(f.asked).toHaveLength(1);
    expect(f.asked[0]).toMatchObject({ tools: 0, message: expect.stringMatching(/Morning ideas.*Thursday,? 24 December 2026.*Write three post ideas\./s), system: expect.stringContaining("no connected apps") });
    expect(await f.routines()).toEqual([expect.objectContaining({ nextRunAt: NINE + DAY, runs: [expect.objectContaining({ status: "ready", scheduledFor: NINE, result: "Three ideas.", error: null })] })]);
    expect((await f.send(BEN, "GET", "team-routine-results")).results).toEqual([expect.objectContaining({ routineName: "Morning ideas", employeeName: "Mia", run: expect.objectContaining({ result: "Three ideas." }) })]);
    // The words are in the run only.
    expect(f.runtime().db.prepare("SELECT content FROM employee_runtime_messages WHERE content<>''").all()).toEqual([]);
  });

  it("saves why there is no answer, and goes on the next day", async () => {
    const f = await fixture({ key: false });
    await f.create();
    await f.tick(NINE);
    expect(f.asked).toEqual([]);
    expect(await f.routines()).toEqual([expect.objectContaining({ enabled: true, nextRunAt: NINE + DAY, runs: [expect.objectContaining({ status: "failed", result: null, error: "An owner or admin needs to connect an AI key first." })] })]);
  });

  it("stops when the responsible person is no longer an owner or admin", async () => {
    const f = await fixture();
    const version = (user: string) => (f.sqlite.prepare("SELECT version FROM team_workspace_memberships WHERE user_id=?").get(user) as { version: number }).version;
    await changeTeamWorkspaceMember(f.env, f.workspaceId, ASHA, BEN, { role: "admin", expectedVersion: version(BEN) });
    expect((await f.send(BEN, "POST", `${f.mia}/team-routines`, daily)).status).toBe(201);
    await changeTeamWorkspaceMember(f.env, f.workspaceId, ASHA, BEN, { role: "member", expectedVersion: version(BEN) });
    await f.tick(NINE);
    expect(f.asked).toEqual([]);
    const [routine] = await f.routines();
    expect(routine).toMatchObject({ enabled: false, nextRunAt: null, pausedReason: "The person who saved this routine is no longer an owner or admin.", runs: [{ status: "failed" }] });
    // Asha saves it, so she is responsible now.
    expect((await f.send(ASHA, "PATCH", `${f.mia}/team-routines/${routine!.id}`, { expectedVersion: routine!.version, routine: daily })).routines).toEqual([expect.objectContaining({ enabled: true, pausedReason: null, nextRunAt: NINE + DAY })]);
  });

  it("stops for an archived employee, and goes away with a deleted one", async () => {
    const f = await fixture();
    await f.create();
    await setCustomAgentArchived(f.env, f.orgId, f.mia, true);
    await f.tick(NINE);
    expect(await f.routines()).toEqual([expect.objectContaining({ enabled: false, pausedReason: "This AI employee was archived." })]);
    expect((await f.send(ASHA, "DELETE", f.mia)).status).toBe(200);
    expect(f.sqlite.prepare("SELECT (SELECT COUNT(*) FROM team_routines)+(SELECT COUNT(*) FROM team_routine_runs) AS n").get()).toEqual({ n: 0 });
  });

  it("keeps the employee when its routines cannot be deleted, so the person can try again", async () => {
    const f = await fixture();
    await f.create();
    f.sqlite.exec("CREATE TRIGGER busy BEFORE DELETE ON team_routines BEGIN SELECT RAISE(ABORT, 'busy'); END");
    expect((await f.send(ASHA, "DELETE", f.mia)).status).not.toBe(200);
    f.sqlite.exec("DROP TRIGGER busy");
    expect(await f.routines()).toHaveLength(1);
    expect((await f.send(ASHA, "DELETE", f.mia)).status).toBe(200);
  });

  it("sends a run again when the employee did not get it, and closes a run that nobody finished", async () => {
    const f = await fixture();
    await f.create();
    const namespace = f.env.EmployeeRuntime;
    f.env.EmployeeRuntime = { idFromName: (name: string) => name, get: () => ({ fetch: async () => { throw new Error("offline"); } }) } as never;
    await tickTeamRoutines(f.env, NINE);
    expect((await f.routines())[0]!.runs).toMatchObject([{ status: "queued" }]);
    f.env.EmployeeRuntime = namespace;
    await f.tick(NINE + 5 * 60_000);
    expect((await f.routines())[0]!.runs).toMatchObject([{ status: "ready" }]);
    f.sqlite.exec("UPDATE team_routine_runs SET status='running', result=NULL");
    await f.tick(NINE + 2 * 3_600_000);
    expect((await f.routines())[0]!.runs).toMatchObject([{ status: "failed", error: expect.stringContaining("stopped before it finished") }]);
  });

  it("closes a run that never reached the employee, and still keeps the 30 newest", async () => {
    const f = await fixture();
    const { id } = await f.create();
    for (let count = 0; count < 30; count++) f.sqlite.prepare("INSERT INTO team_routine_runs VALUES(?,?,?,?,?,'ready','Old',NULL,?,?)").run(`old_${count}`, id, f.orgId, f.mia, count, count, count);
    f.env.EmployeeRuntime = { idFromName: (name: string) => name, get: () => ({ fetch: async () => { throw new Error("offline"); } }) } as never;
    await tickTeamRoutines(f.env, NINE);
    await tickTeamRoutines(f.env, NINE + 2 * 3_600_000 + 1);
    expect((await f.routines())[0]!.runs[0]).toMatchObject({ status: "failed", error: "This run could not start. Press Run now to start it again." });
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM team_routine_runs").get()).toEqual({ n: 30, oldest: 1 });
  });

  it("asks no model when a person deletes the routine just before the start", async () => {
    const f = await fixture();
    await f.create();
    const database = f.env.AGENT_AUDIT;
    f.env.AGENT_AUDIT = new Proxy(database, { get: (target, name) => {
      if (name === "prepare") return (sql: string) => { if (/SET status='running'/.test(sql)) f.sqlite.exec("DELETE FROM team_routine_runs; DELETE FROM team_routines"); return target.prepare(sql); };
      const value: unknown = Reflect.get(target, name);
      return typeof value === "function" ? value.bind(target) : value;
    } });
    await f.tick(NINE);
    expect(f.asked).toEqual([]);
    expect(f.runtime().db.prepare("SELECT status FROM employee_runtime_executions").all()).toEqual([{ status: "failed" }]);
  });

  it("tries again later when the storage failed at the start", async () => {
    const f = await fixture();
    await f.create();
    const database = f.env.AGENT_AUDIT;
    let broken = false;
    f.env.AGENT_AUDIT = new Proxy(database, { get: (target, name) => {
      if (name === "prepare") return (sql: string) => { if (broken && /status='queued'"?$|SET status=\?/.test(sql)) throw new Error("D1 is busy"); return target.prepare(sql); };
      const value: unknown = Reflect.get(target, name);
      return typeof value === "function" ? value.bind(target) : value;
    } });
    broken = true;
    await f.tick(NINE);
    broken = false;
    expect((await f.routines())[0]!.runs).toMatchObject([{ status: "queued" }]);
    await f.tick(NINE + 31 * 60_000);
    expect(f.asked).toHaveLength(1);
    expect((await f.routines())[0]!.runs).toMatchObject([{ status: "ready" }]);
  });

  it("keeps a start that is due when only the words change, and marks an answer that was cut", async () => {
    const f = await fixture({ stop: "max_tokens" });
    const { id, version } = await f.create();
    vi.setSystemTime(NINE + 60_000);
    await f.send(ASHA, "PATCH", `${f.mia}/team-routines/${id}`, { expectedVersion: version, routine: { ...daily, name: "Ideas" } });
    await f.tick(NINE + 2 * 60_000);
    expect(await f.routines()).toMatchObject([{ name: "Ideas", nextRunAt: NINE + DAY, runs: [{ status: "ready", result: "Three ideas.\n\n(The answer was too long, so it stops here.)" }] }]);
  });

  it("works on its routines one after the other, and keeps the 30 newest results", async () => {
    const waiting: ((text: string) => void)[] = [];
    const f = await fixture({ answer: () => new Promise<string>((resolve) => { waiting.push(resolve); }) });
    const { id } = await f.create();
    await f.create({ name: "Second" });
    for (let count = 0; count < 31; count++) f.sqlite.prepare("INSERT INTO team_routine_runs VALUES(?,?,?,?,?,'ready','Old',NULL,?,?)").run(`old_${count}`, id, f.orgId, f.mia, count, count, count);
    vi.setSystemTime(NINE);
    await tickTeamRoutines(f.env, NINE);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(waiting).toHaveLength(1);
    waiting[0]!("One.");
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]!("Two.");
    await f.quiet();
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM team_routine_runs WHERE routine_id=?").get(id)).toEqual({ n: 30, oldest: 2 });
  });

  it("does nothing before the database step", async () => {
    const f = await fixture();
    f.sqlite.exec("DROP TABLE team_routines; DROP TABLE team_routine_runs");
    await tickTeamRoutines(f.env, NINE);
    expect(await f.send(ASHA, "GET", `${f.mia}/team-routines`)).toMatchObject({ status: 200, routines: [], canChange: false });
    expect(await f.send(ASHA, "GET", "team-routine-results")).toMatchObject({ status: 200, results: [] });
    expect(await f.send(ASHA, "POST", `${f.mia}/team-routines`, daily)).toMatchObject({ status: 503, error: "Routines are not set up on this installation yet." });
  });
});

describe("after a restart of the employee", () => {
  it.each([[null, "ready"], ["", "failed"]])("with the sign %j the run is %s", async (sign, status) => {
    const f = await fixture();
    const routine = await f.create();
    f.sqlite.prepare("INSERT INTO team_routine_runs VALUES('rrn_1',?,?,?,?,?,NULL,NULL,?,?)").run(routine.id, f.orgId, f.mia, NOW, sign === null ? "queued" : "running", NOW, NOW);
    const { db } = f.runtime();
    db.prepare("INSERT INTO employee_surface_messages(event_id,surface,payload_json,sign,state,created_at) VALUES('x','routine',?,?,'open',?)").run(JSON.stringify({ routineId: routine.id, runId: "rrn_1", attempt: 0 }), sign, NOW);
    f.start(db);
    await f.quiet();
    expect((await f.routines())[0]!.runs).toMatchObject([{ status }]);
  });
});

describe("the routes", () => {
  it("lets a member read, and only an owner or admin change", async () => {
    const f = await fixture();
    const { id, version } = await f.create();
    // Ben manages this employee, but a routine spends the company's AI key.
    await setEmployeeAccess(f.env, f.workspaceId, f.mia, ASHA, { principalKind: "user", principalId: BEN, level: "manage" });
    expect(await f.send(BEN, "GET", `${f.mia}/team-routines`)).toMatchObject({ status: 200, routines: [{ id }], canChange: false });
    for (const [method, path, body] of [["POST", "", daily], ["PATCH", `/${id}`, { expectedVersion: version, routine: daily }], ["DELETE", `/${id}`], ["POST", `/${id}/run`, {}]] as const)
      expect((await f.send(BEN, method, `${f.mia}/team-routines${path}`, body)).status).toBe(403);
    await setEmployeeAccess(f.env, f.workspaceId, f.mia, ASHA, { principalKind: "user", principalId: BEN, level: "none" });
    await f.tick(NINE);
    expect((await f.send(BEN, "GET", `${f.mia}/team-routines`)).status).toBe(404);
    expect((await f.send(BEN, "GET", "team-routine-results")).results).toEqual([]);
    const key = new Request(`https://worker.test/api/custom-agents/${f.mia}/team-routines`);
    expect((await handleTeamRoutines(key, f.env, { orgId: f.orgId, principal: { kind: "api_key" } } as never)).status).toBe(403);
  });

  it("starts now, one run at a time", async () => {
    let release = (_: string) => {};
    const f = await fixture({ answer: () => new Promise<string>((resolve) => { release = resolve; }) });
    const { id } = await f.create({ enabled: false });
    expect((await f.send(ASHA, "POST", `${f.mia}/team-routines/${id}/run`, {})).status).toBe(202);
    await vi.waitFor(() => expect(f.asked).toHaveLength(1));
    expect(await f.send(ASHA, "POST", `${f.mia}/team-routines/${id}/run`, {})).toMatchObject({ status: 409, error: "This routine is running now. Wait for its result." });
    release("Done.");
    await f.quiet();
    expect(await f.routines()).toMatchObject([{ enabled: false, nextRunAt: null, runs: [{ status: "ready", result: "Done." }] }]);
  });

  it("starts a due run after the one that a person started", async () => {
    let release = (_: string) => {};
    const f = await fixture({ answer: () => new Promise<string>((resolve) => { release = resolve; }) });
    const { id } = await f.create();
    vi.setSystemTime(NINE - 60_000);
    await f.send(ASHA, "POST", `${f.mia}/team-routines/${id}/run`, {});
    await vi.waitFor(() => expect(f.asked).toHaveLength(1));
    await tickTeamRoutines(f.env, NINE);
    expect(await f.routines()).toMatchObject([{ nextRunAt: NINE, runs: [{ status: "running" }] }]);
    release("First.");
    await f.quiet();
    await tickTeamRoutines(f.env, NINE + 5 * 60_000);
    await vi.waitFor(() => expect(f.asked).toHaveLength(2));
    release("Second.");
    await f.quiet();
    expect(await f.routines()).toMatchObject([{ nextRunAt: NINE + DAY, runs: [{ scheduledFor: NINE, result: "Second." }, { result: "First." }] }]);
  });

  it("refuses a wrong routine, an old version, and more than the limit", async () => {
    const f = await fixture();
    for (const wrong of [{ timezone: "Mars/Base" }, { mode: "weekly" }, { weekday: 2 }, { hour: 24 }, { prompt: " " }])
      expect((await f.send(ASHA, "POST", `${f.mia}/team-routines`, { ...daily, ...wrong })).status).toBe(400);
    const { id, version } = await f.create();
    expect((await f.send(ASHA, "PATCH", `${f.mia}/team-routines/${id}`, { expectedVersion: version, routine: { ...daily, enabled: false } })).routines).toMatchObject([{ enabled: false, nextRunAt: null }]);
    expect((await f.send(ASHA, "PATCH", `${f.mia}/team-routines/${id}`, { expectedVersion: version, routine: daily })).status).toBe(409);
    for (let count = 0; count < 4; count++) await f.create();
    expect((await f.send(ASHA, "POST", `${f.mia}/team-routines`, daily)).status).toBe(409);
    expect((await f.send(ASHA, "DELETE", `${f.mia}/team-routines/${id}`)).routines).toHaveLength(4);
  });
});

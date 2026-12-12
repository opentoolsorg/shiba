import { afterEach, describe, expect, it, vi } from "vitest";
import type { DelegatedRun } from "@shiba/shared";
import { WorkOrchestrator, type OrchestratorState } from "../src/agents/orchestrator.js";
import {
  MAX_CONCURRENT_PULL_REFRESHES,
  OPEN_PULL_REFRESH_MS,
  PULL_OBSERVATION_PERSIST_MS,
  PULL_STALE_AFTER_MS,
} from "../src/run-pull-state.js";
import { productionEnvStubs, setStateLikeProduction } from "./orchestrator-host.js";

vi.mock("@cloudflare/think", () => ({ Think: class {} }));
vi.mock("agents/agent-tools", () => ({ agentTool: () => ({}) }));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const PULL_URL = "https://github.com/o/r/pull/7";
const run = (patch: Partial<DelegatedRun> = {}) => ({
  runId: "run-1", repoUrl: "https://github.com/o/r", task: "Ship it", status: "completed", pullUrl: PULL_URL,
  approval: { approvalId: "a1", decidedBy: "owner", decidedAt: 1, inputHash: "h" }, ...patch,
}) as unknown as DelegatedRun;

function host(runs: DelegatedRun[]) {
  const held: Promise<unknown>[] = [];
  const instance: WorkOrchestrator = Object.assign(Object.create(WorkOrchestrator.prototype) as WorkOrchestrator, {
    name: "session:pull-state",
    env: { ...productionEnvStubs(), GITHUB_TOKEN: "ghp_test", GITHUB_API_BASE: "https://gh.test" },
    state: { runs } as OrchestratorState,
    ctx: { waitUntil(promise: Promise<unknown>) { held.push(promise); } },
    setState(next: OrchestratorState) { setStateLikeProduction(this, next); },
  });
  Object.defineProperty(instance, "store", { value: { add: vi.fn(), get: (id: string) => runs.find((item) => item.runId === id), list: () => runs } });
  const priv = instance as unknown as {
    serializeRun(run: DelegatedRun): DelegatedRun;
    handlePrLifecycleWake(body: Record<string, unknown>): Promise<Response>;
  };
  const settle = async () => { while (held.length) await held.splice(0).pop(); };
  return { instance, priv, settle };
}

const delivery = (action: string, pull: Record<string, unknown>, updatedAt?: string) => ({
  githubEvent: "pull_request",
  mapped: { event: "pull_request", action, repo: "o/r", pullNumber: 7 },
  payload: { action, pull_request: { number: 7, state: "open", merged: false, draft: false,
    base: { repo: { name: "r", owner: { login: "o" } } }, ...(updatedAt ? { updated_at: updatedAt } : {}), ...pull } },
});
const stubGithub = (body: Record<string, unknown> | (() => Record<string, unknown>)) => {
  const fetchMock = vi.fn(async () => Response.json(typeof body === "function" ? body() : body));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

describe("run row pull request projection", () => {
  it("serializes identity with no state until a truthful read lands, then the read state", async () => {
    const github = stubGithub({ state: "open", merged: false, draft: true, html_url: PULL_URL });
    const { instance, priv, settle } = host([run()]);
    const first = priv.serializeRun(run());
    expect(first.pullUrl).toBe(PULL_URL);
    expect(first.pullRequest).toEqual({ owner: "o", repo: "r", number: 7, url: PULL_URL });
    await settle();
    const second = priv.serializeRun(run());
    expect(second.pullRequest).toMatchObject({ state: "open", draft: true, source: "api" });
    expect(instance.state.prStates?.["o/r#7"]?.state).toBe("open");
    expect(github).toHaveBeenCalledTimes(1);
  });

  it("does not poll: repeated list reads inside the throttle window cost no GitHub request", async () => {
    const github = stubGithub({ state: "open", merged: false, draft: false });
    const { priv, settle } = host([run()]);
    priv.serializeRun(run());
    priv.serializeRun(run());
    await settle();
    for (let index = 0; index < 20; index += 1) priv.serializeRun(run());
    await settle();
    expect(github).toHaveBeenCalledTimes(1);
  });

  it("re-reads an open PR once its throttle expires, and picks up a merge", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let state: Record<string, unknown> = { state: "open", merged: false, draft: false };
    const github = stubGithub(() => state);
    const { priv, settle } = host([run()]);
    priv.serializeRun(run());
    await settle();
    state = { state: "closed", merged: true, draft: false };
    vi.setSystemTime(Date.now() + OPEN_PULL_REFRESH_MS + 1);
    priv.serializeRun(run());
    await settle();
    expect(priv.serializeRun(run()).pullRequest).toMatchObject({ state: "merged" });
    expect(github).toHaveBeenCalledTimes(2);
  });

  it("backs off after a failed read instead of retrying on every list", async () => {
    const github = vi.fn(async () => new Response("nope", { status: 500 }));
    vi.stubGlobal("fetch", github);
    const { priv, settle } = host([run()]);
    priv.serializeRun(run());
    await settle();
    priv.serializeRun(run());
    await settle();
    expect(github).toHaveBeenCalledTimes(1);
    expect(priv.serializeRun(run()).pullRequest?.state).toBeUndefined();
  });

  it("bounds simultaneous reads when many runs have never been read", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const github = vi.fn(async () => { await gate; return Response.json({ state: "open", merged: false, draft: false }); });
    vi.stubGlobal("fetch", github);
    const runs = Array.from({ length: 30 }, (_, index) => run({ runId: `run-${index}`, pullUrl: `https://github.com/o/r/pull/${index + 1}` }));
    const { priv, settle } = host(runs);
    for (const item of runs) priv.serializeRun(item);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(github).toHaveBeenCalledTimes(MAX_CONCURRENT_PULL_REFRESHES);
    release?.();
    await settle();
  });

  it("ignores a pullUrl that points outside the run's repository: no projection, no GitHub read", async () => {
    const github = stubGithub({ state: "open", merged: false, draft: false });
    const foreign = run({ pullUrl: "https://github.com/other/private/pull/1" });
    const { priv, settle } = host([foreign]);
    expect(priv.serializeRun(foreign).pullRequest).toBeUndefined();
    await settle();
    expect(github).not.toHaveBeenCalled();
  });

  it("projects nothing for a run with no pull request", () => {
    const github = stubGithub({});
    const { priv } = host([]);
    expect(priv.serializeRun(run({ pullUrl: undefined })).pullRequest).toBeUndefined();
    expect(github).not.toHaveBeenCalled();
  });
});

describe("commit discipline and backoff", () => {
  const commitCounter = (instance: WorkOrchestrator) => {
    const commits = vi.fn();
    const original = instance.setState.bind(instance);
    instance.setState = (next: OrchestratorState) => { commits(); original(next); };
    return commits;
  };
  const advance = (ms: number) => vi.setSystemTime(Date.now() + ms);

  it("commits once for the first observation and never for unchanged refreshes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const github = stubGithub({ state: "open", merged: false, draft: false });
    const { instance, priv, settle } = host([run()]);
    const commits = commitCounter(instance);
    priv.serializeRun(run());
    await settle();
    for (let index = 0; index < 3; index += 1) {
      advance(OPEN_PULL_REFRESH_MS + 1);
      priv.serializeRun(run());
      await settle();
    }
    expect(github).toHaveBeenCalledTimes(4);
    expect(commits).toHaveBeenCalledTimes(1);
  });

  it("re-persists an unchanged observation only once the stored one is old enough to matter", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    stubGithub({ state: "open", merged: false, draft: false });
    const { instance, priv, settle } = host([run()]);
    const commits = commitCounter(instance);
    priv.serializeRun(run());
    await settle();
    advance(PULL_OBSERVATION_PERSIST_MS + 1);
    priv.serializeRun(run());
    await settle();
    expect(commits).toHaveBeenCalledTimes(2);
  });

  it("does not commit after a failed read, and waits out the last known state's interval before retrying", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let fail = false;
    const github = vi.fn(async () => (fail ? new Response("nope", { status: 500 }) : Response.json({ state: "open", merged: false, draft: false })));
    vi.stubGlobal("fetch", github);
    const { instance, priv, settle } = host([run()]);
    const commits = commitCounter(instance);
    priv.serializeRun(run());
    await settle();
    fail = true;
    advance(OPEN_PULL_REFRESH_MS + 1);
    priv.serializeRun(run());
    await settle();
    advance(OPEN_PULL_REFRESH_MS - 1000);
    priv.serializeRun(run());
    await settle();
    expect(github).toHaveBeenCalledTimes(2);
    advance(1001);
    priv.serializeRun(run());
    await settle();
    expect(github).toHaveBeenCalledTimes(3);
    expect(commits).toHaveBeenCalledTimes(1);
  });

  it("stops serving an open state that reads keep failing to confirm, and shows it again once re-confirmed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let fail = false;
    vi.stubGlobal("fetch", vi.fn(async () => (fail ? new Response("revoked", { status: 401 }) : Response.json({ state: "open", merged: false, draft: false }))));
    const { priv, settle } = host([run()]);
    priv.serializeRun(run());
    await settle();
    expect(priv.serializeRun(run()).pullRequest?.state).toBe("open");
    fail = true;
    advance(PULL_STALE_AFTER_MS + 1);
    priv.serializeRun(run());
    await settle();
    expect(priv.serializeRun(run()).pullRequest).toEqual({ owner: "o", repo: "r", number: 7, url: PULL_URL });
    fail = false;
    advance(OPEN_PULL_REFRESH_MS + 1);
    priv.serializeRun(run());
    await settle();
    expect(priv.serializeRun(run()).pullRequest?.state).toBe("open");
  });

  it("keeps a merged state however old it is: only open states can go stale", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    stubGithub({ state: "closed", merged: true, draft: false });
    const { priv, settle } = host([run()]);
    priv.serializeRun(run());
    await settle();
    advance(30 * PULL_STALE_AFTER_MS);
    expect(priv.serializeRun(run()).pullRequest?.state).toBe("merged");
  });

  it("drops projection entries that no run names any more on the next commit", async () => {
    stubGithub({ state: "open", merged: false, draft: false });
    const { instance, priv, settle } = host([run()]);
    setStateLikeProduction(instance, {
      ...instance.state,
      prStates: { "gone/repo#9": { owner: "gone", repo: "repo", number: 9, url: "https://github.com/gone/repo/pull/9", state: "open", observedAt: 1 } },
    });
    priv.serializeRun(run());
    await settle();
    expect(Object.keys(instance.state.prStates ?? {})).toEqual(["o/r#7"]);
  });
});

describe("webhook-driven transitions", () => {
  const stateOf = (instance: WorkOrchestrator) => instance.state.prStates?.["o/r#7"];

  it("follows open → draft → ready → merged from signed deliveries without any GitHub read", async () => {
    const github = stubGithub({});
    const { instance, priv } = host([run()]);
    await priv.handlePrLifecycleWake(delivery("converted_to_draft", { draft: true }));
    expect(stateOf(instance)).toMatchObject({ state: "open", draft: true, source: "webhook" });
    await priv.handlePrLifecycleWake(delivery("ready_for_review", { draft: false }));
    expect(stateOf(instance)).toMatchObject({ state: "open", draft: false });
    await priv.handlePrLifecycleWake(delivery("closed", { state: "closed", merged: true }));
    expect(stateOf(instance)).toMatchObject({ state: "merged" });
    expect(priv.serializeRun(run()).pullRequest).toMatchObject({ state: "merged", source: "webhook" });
    expect(github).not.toHaveBeenCalled();
  });

  it("shows a closed-unmerged PR as closed and a reopen as open again", async () => {
    stubGithub({});
    const { instance, priv } = host([run()]);
    await priv.handlePrLifecycleWake(delivery("closed", { state: "closed" }, "2026-12-12T10:00:00Z"));
    expect(stateOf(instance)?.state).toBe("closed");
    await priv.handlePrLifecycleWake(delivery("reopened", { state: "open" }, "2026-12-12T10:05:00Z"));
    expect(stateOf(instance)?.state).toBe("open");
  });

  it("does not let a delayed older delivery undo a newer one", async () => {
    stubGithub({});
    const { instance, priv } = host([run()]);
    await priv.handlePrLifecycleWake(delivery("closed", { state: "closed", merged: true }, "2026-12-12T10:05:00Z"));
    await priv.handlePrLifecycleWake(delivery("synchronize", { state: "open" }, "2026-12-12T10:00:00Z"));
    expect(stateOf(instance)?.state).toBe("merged");
  });

  it("does not let a REST read that started before a webhook overwrite it", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.stubGlobal("fetch", vi.fn(async () => { await gate; return Response.json({ state: "open", merged: false, draft: false }); }));
    const { instance, priv, settle } = host([run()]);
    priv.serializeRun(run());
    await priv.handlePrLifecycleWake(delivery("closed", { state: "closed", merged: true }));
    release?.();
    await settle();
    expect(stateOf(instance)).toMatchObject({ state: "merged", source: "webhook" });
  });

  it("never binds a different pull request that merely shares a number prefix with a run's pull request", async () => {
    stubGithub({});
    const owner = run({ pullUrl: "https://github.com/o/r/pull/17" });
    const { instance, priv } = host([owner]);
    const human = delivery("closed", { number: 1, state: "closed", merged: true });
    await priv.handlePrLifecycleWake({ ...human, mapped: { ...human.mapped, pullNumber: 1 } });
    expect(instance.state.prStates).toBeUndefined();
    const own = delivery("closed", { number: 17, state: "closed", merged: true });
    await priv.handlePrLifecycleWake({ ...own, mapped: { ...own.mapped, pullNumber: 17 } });
    expect(instance.state.prStates?.["o/r#17"]).toMatchObject({ state: "merged", url: "https://github.com/o/r/pull/17" });
    expect(instance.state.prStates?.["o/r#1"]).toBeUndefined();
  });

  it("records nothing for a pull request no run in this orchestrator owns, or one in a different repository", async () => {
    stubGithub({});
    const none = host([]);
    await none.priv.handlePrLifecycleWake(delivery("closed", { state: "closed", merged: true }));
    expect(none.instance.state.prStates).toBeUndefined();
    const foreign = host([run({ repoUrl: "https://github.com/someone/else" })]);
    await foreign.priv.handlePrLifecycleWake(delivery("closed", { state: "closed", merged: true }));
    expect(foreign.instance.state.prStates).toBeUndefined();
  });
});

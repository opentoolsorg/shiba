/**
 * PLAN-V2-NEXT computer-use surface: screen_action argv validation,
 * the scoped exec trail, the DO route, and the MCP tool registrations.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkOrchestrator } from "../src/agents/orchestrator.js";
import type { OrchestratorState } from "../src/agents/orchestrator.js";
import { COMPUTER_TOOL_NAMES, LOCAL_INTAKE_HEADER, runInputHash, type RunSignal } from "@shiba/shared";
import {
  runScreenAction,
  ScreenActionError,
  screenActionArgv,
  validateScreenAction,
  readScreenRequest,
} from "../src/screen-control.js";
import type { ExecResult, SandboxOps } from "../src/runtime.js";
import { createRun } from "../src/runs.js";
import {
  setSandboxHandleResolver,
  setSandboxOpsFactory,
} from "../src/sandbox/lifecycle.js";
import { sendWorkerRequest, productionEnvStubs, setStateLikeProduction } from "./orchestrator-host.js";
import { tokenizeCommand } from "../src/exec-allowlist.js";
import { AGENT_MEDIA_TOOL_DEFAULTS } from "../src/employee-tool-policy.js";
import { createChatScreenTools } from "../src/tools/chat-screen-tools.js";

const mocks = vi.hoisted(() => ({
  destroy: vi.fn(),
  execute: vi.fn(),
  keepAliveWhile: vi.fn((fn: () => Promise<unknown>) => fn()),
  schedule: vi.fn(async (..._args: unknown[]) => ({})),
}));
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

const AGENT_PRINCIPAL_HEADER = "X-Agent-Principal";
const PNG_FIXTURE = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jT1sAAAAASUVORK5CYII=";

function fakeOps(exec: SandboxOps["exec"]): SandboxOps {
  return {
    exec,
    gitCheckout: async () => {},
    writeFile: async () => {},
    readFile: async () => ({ kind: "utf8" as const, content: "" }),
  };
}

const okExec = vi.fn(async (_cmd: string): Promise<ExecResult> => ({
  stdout: "",
  stderr: "",
  exitCode: 0,
}));

function agent() {
  const storage = new Map<string, unknown>();
  return Object.assign(Object.create(WorkOrchestrator.prototype) as WorkOrchestrator, {
    env: { ...productionEnvStubs(), Sandbox: {} },
    name: "dashboard:test",
    ctx: { storage: { kv: {
      get: (key: string) => structuredClone(storage.get(key)),
      put: (key: string, value: unknown) => storage.set(key, structuredClone(value)),
    } }, waitUntil: (promise: Promise<unknown>) => void promise.catch(() => undefined) },
    state: { runs: [] } as OrchestratorState,
    setState(this: WorkOrchestrator, next: OrchestratorState) {
      setStateLikeProduction(this, next);
    },
  });
}

function seedRun(instance: WorkOrchestrator, status: "running" | "completed") {
  const run = {
    ...createRun({
      runId: "run-1",
      sandboxId: "sbx-1",
      repoUrl: "https://github.com/o/r",
      task: "t",
      baseBranch: "main",
      publishPullRequest: false,
      computer: true,
      runtime: "sandbox",
      sandboxProvider: "cloudflare",
    }),
    status,
  };
  const approved = { ...run, approval: { approvalId: "approval-1", decidedBy: "tester", decidedAt: 1, inputHash: runInputHash(run) } };
  instance.state.runs = [approved];
  return approved;
}

const screenPost = (
  runId: string,
  action: Record<string, unknown>,
  principal?: string,
) =>
  new Request(`https://internal/api/runs/${encodeURIComponent(runId)}/screen`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(principal ? { [AGENT_PRINCIPAL_HEADER]: principal } : { [LOCAL_INTAKE_HEADER]: "screen:user-alpha" }),
    },
    body: JSON.stringify({ action }),
  });

const controlPost = (operation: "take" | "release" | "done", actorId = "user-alpha", reason?: string) =>
  new Request("https://internal/api/runs/run-1/screen", {
    method: "POST", headers: { [LOCAL_INTAKE_HEADER]: `screen:${actorId}` },
    body: JSON.stringify({ control: operation, ...(reason ? { reason } : {}) }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.destroy.mockResolvedValue(undefined);
  mocks.execute.mockResolvedValue("ok");
  okExec.mockClear();
  okExec.mockResolvedValue({ stdout: "", stderr: "", exitCode: 0 });
  setSandboxOpsFactory(() => fakeOps(okExec));
});

describe("screenActionArgv", () => {
  it("click emits move+click with validated coords and button", () => {
    expect(screenActionArgv({ type: "click", x: 10, y: 20 })).toEqual([
      ["xdotool", "mousemove", "10", "20"],
      ["xdotool", "click", "1"],
    ]);
    expect(screenActionArgv({ type: "click", x: 1, y: 2, button: "right" })[1]).toEqual([
      "xdotool", "click", "3",
    ]);
    expect(screenActionArgv({ type: "click", x: 1, y: 2, button: 2 })[1]![2]).toBe("2");
  });

  it("honors the frozen display size and requires confirm for risky clicks", () => {
    expect(() => screenActionArgv({ type: "click", x: 1439, y: 899 })).toThrow(ScreenActionError);
    expect(screenActionArgv({ type: "click", x: 1439, y: 899 }, "1440x900")[0]).toEqual(["xdotool", "mousemove", "1439", "899"]);
    expect(() => screenActionArgv({ type: "click", x: 10, y: 10, risk: "submit" })).toThrow(/confirm:true/);
    expect(() => screenActionArgv({ type: "click", x: 10, y: 10, risk: "buy", confirm: false })).toThrow(ScreenActionError);
    expect(screenActionArgv({ type: "click", x: 10, y: 10, risk: "delete", confirm: true })[1]).toEqual(["xdotool", "click", "1"]);
  });

  it("validates bounded batches before any step executes", () => {
    expect(() => validateScreenAction({ type: "steps", steps: [
      { type: "click", x: 1, y: 1 },
      { type: "key", keys: "Return" },
      { type: "shot" },
    ] })).not.toThrow();
    expect(() => validateScreenAction({ type: "steps", steps: [] })).toThrow(ScreenActionError);
    expect(() => validateScreenAction({ type: "steps", steps: [{ type: "click", x: 1, y: 1, risk: "submit" }] })).toThrow(/confirm:true/);
    expect(() => validateScreenAction({ type: "steps", steps: [{ type: "steps", steps: [] }] as never })).toThrow(ScreenActionError);
    expect(() => validateScreenAction({ type: "steps", steps: Array.from({ length: 13 }, () => ({ type: "shot" as const })) })).toThrow(ScreenActionError);
  });

  it("accepts a largest valid ASCII batch at the screen intake boundary", async () => {
    const body = { type: "steps", steps: Array.from({ length: 12 }, () => ({ type: "type", text: "x".repeat(4000) })) };
    const parsed = await readScreenRequest(new Request("https://internal/api/runs/run-1/screen", {
      method: "POST",
      body: JSON.stringify(body),
    }));
    expect(parsed).toMatchObject({ type: "steps" });
    expect((parsed?.steps as unknown[]).length).toBe(12);
  });

  it("type keeps metacharacters literal as one argv element", () => {
    const argv = screenActionArgv({ type: "type", text: "a; rm -rf / && $(x)" });
    expect(argv).toHaveLength(1);
    expect(argv[0]![5]).toBe("a; rm -rf / && $(x)");
  });

  it("scroll maps to wheel-button clicks", () => {
    expect(screenActionArgv({ type: "scroll", dx: 0, dy: 240 })).toEqual([
      ["xdotool", "click", "--repeat", "2", "5"],
    ]);
    expect(screenActionArgv({ type: "scroll", dx: -240, dy: 0 })[0]![4]).toBe("6");
  });

  it("rejects malformed input before it becomes argv", () => {
    const bad: unknown[] = [
      { type: "click", x: -1, y: 0 },
      { type: "click", x: 1.5, y: 0 },
      { type: "click", x: 0, y: 200_000 },
      { type: "click", x: 0, y: 0, button: 4 },
      { type: "type", text: "" },
      { type: "scroll", dx: 0, dy: 0 },
      { type: "key", keys: "a; rm -rf /" },
      { type: "key", keys: "ctrl+s && x" },
      { type: "key", keys: "$(whoami)" },
      { type: "key", keys: "exec" },
    ];
    for (const action of bad) {
      expect(() => screenActionArgv(action as never)).toThrow(ScreenActionError);
    }
    expect(() => screenActionArgv({ type: "nope" } as never)).toThrow(ScreenActionError);
  });

  it("shot emits scrot + base64", () => {
    expect(screenActionArgv({ type: "shot" })).toEqual([
      ["scrot", "-o", "/tmp/shiba-screen.png"],
      ["base64", "-w0", "/tmp/shiba-screen.png"],
    ]);
  });
});

describe("runScreenAction", () => {
  it("drives validated argv in one active-only operation and records the exec", async () => {
    const signals: RunSignal[] = [];
    const result = await runScreenAction(
      fakeOps(okExec),
      { type: "click", x: 3, y: 4 },
      "agent",
      signals,
    );
    expect(result).toEqual({ ok: true });
    expect(okExec).toHaveBeenCalledTimes(1);
    expect(okExec).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ activeOnly: true }));
    const argv = tokenizeCommand(okExec.mock.calls[0]![0])!;
    expect(argv.slice(0, 3)).toEqual(["shiba-run-computer", "action", "agent"]);
    expect(JSON.parse(argv[3]!)).toEqual([["xdotool", "mousemove", "3", "4"], ["xdotool", "click", "1"]]);
    expect(signals.map((s) => s.kind)).toEqual(["exec.invoked", "exec.settled"]);
  });

  it("returns the base64 payload on shot", async () => {
    const shotExec = vi.fn(async (cmd: string): Promise<ExecResult> =>
      cmd.includes("base64")
        ? { stdout: PNG_FIXTURE, stderr: "", exitCode: 0 }
        : { stdout: "", stderr: "", exitCode: 0 });
    const result = await runScreenAction(fakeOps(shotExec), { type: "shot" }, "agent");
    expect(result).toEqual({ ok: true, screenshotBase64: PNG_FIXTURE });
  });

  it("executes a batch through the dedicated steps command and returns its final shot", async () => {
    const batchExec = vi.fn(async (_cmd: string): Promise<ExecResult> => ({
      stdout: JSON.stringify({ ok: true, steps: 2, screenshotBase64: PNG_FIXTURE }),
      stderr: "",
      exitCode: 0,
    }));
    const result = await runScreenAction(fakeOps(batchExec), {
      type: "steps",
      steps: [{ type: "click", x: 3, y: 4 }, { type: "shot" }],
    }, "agent");
    expect(result).toEqual({ ok: true, steps: 2, screenshotBase64: PNG_FIXTURE });
    const argv = tokenizeCommand(batchExec.mock.calls[0]![0])!;
    expect(argv.slice(0, 3)).toEqual(["shiba-run-computer", "steps", "agent"]);
    expect(JSON.parse(argv[3]!)).toMatchObject({ type: "steps", steps: [{ type: "click" }, { type: "shot" }] });
  });

  it("stops at the first nonzero exit", async () => {
    const failExec = vi.fn(async (): Promise<ExecResult> => ({
      stdout: "",
      stderr: "no display",
      exitCode: 1,
    }));
    const result = await runScreenAction(
      fakeOps(failExec),
      { type: "click", x: 1, y: 1 },
      "agent",
    );
    expect(result.ok).toBe(false);
    expect(result).toEqual({ ok: false });
    expect(failExec).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/runs/<id>/screen", () => {
  it("404s unknown runs and hides other principals' runs", async () => {
    const instance = agent();
    expect((await sendWorkerRequest(instance, screenPost("run-nope", { type: "click", x: 0, y: 0 }))).status).toBe(404);
    const run = seedRun(instance, "running");
    instance.state.runs = [{ ...run, queuedBy: "agent-alpha" }];
    expect(
      (await sendWorkerRequest(instance, screenPost("run-1", { type: "click", x: 0, y: 0 }, "agent-beta"))).status,
    ).toBe(404);
  });

  it("requires Worker-vouched authority and refuses runs without intact approval", async () => {
    const instance = agent();
    const run = seedRun(instance, "running");
    expect((await instance.onRequest(screenPost("run-1", { type: "shot" }))).status).toBe(401);
    const unauthenticated = new Request("https://internal/api/runs/run-1/screen", {
      method: "POST", body: JSON.stringify({ action: { type: "shot" } }),
    });
    expect((await instance.onRequest(unauthenticated)).status).toBe(403);
    for (const mismatched of [{ ...run, computer: false }, { ...run, approval: undefined }, { ...run, task: "changed" }]) {
      instance.state.runs = [mismatched];
      expect((await sendWorkerRequest(instance, screenPost("run-1", { type: "shot" }))).status).toBe(409);
    }
    expect(okExec).not.toHaveBeenCalled();
  });

  it("409s when the run is not running — no screen to drive", async () => {
    const instance = agent();
    seedRun(instance, "completed");
    const res = await sendWorkerRequest(instance, screenPost("run-1", { type: "click", x: 0, y: 0 }));
    expect(res.status).toBe(409);
    expect(okExec).not.toHaveBeenCalled();
  });

  it("400s a malformed action without touching the sandbox", async () => {
    const instance = agent();
    seedRun(instance, "running");
    const res = await sendWorkerRequest(instance, screenPost("run-1", { type: "key", keys: "$(x)" }));
    expect(res.status).toBe(400);
    expect(okExec).not.toHaveBeenCalled();
  });

  it("drives the action, records signals on the run, emits run.progress", async () => {
    const instance = agent();
    const run = seedRun(instance, "running");
    instance.state.runs = [{ ...run, queuedBy: "agent-alpha" }];
    const res = await sendWorkerRequest(instance,
      screenPost("run-1", { type: "type", text: "private input" }, "agent-alpha"),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ok: boolean }).ok).toBe(true);
    expect(okExec).toHaveBeenCalledTimes(1);
    expect(okExec.mock.calls[0]![0]).toContain('"xdotool","type"');
    expect(okExec.mock.calls[0]![0]).toContain("private input");

    const latest = instance.state.runs.find((r) => r.runId === "run-1");
    expect(latest?.signals?.map((s) => s.kind)).toEqual(["exec.invoked", "exec.settled"]);
    expect(JSON.stringify(latest?.signals)).not.toContain("private input");
    const progress = (instance.state.events ?? []).find(
      (e) => e.kind === "run.progress" && e.runId === "run-1",
    );
    expect(progress).toBeDefined();
    expect((progress!.payload as { summary: string }).summary).toContain("screen_type");
  });

  it("returns the screenshot payload for shot", async () => {
    okExec.mockImplementation(async (cmd: string): Promise<ExecResult> =>
      cmd.includes("base64")
        ? { stdout: PNG_FIXTURE, stderr: "", exitCode: 0 }
        : { stdout: "", stderr: "", exitCode: 0 });
    const instance = agent();
    seedRun(instance, "running");
    const res = await sendWorkerRequest(instance, screenPost("run-1", { type: "shot" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, control: "agent", screenshotBase64: PNG_FIXTURE });
    expect(instance.state.runs[0]?.signals ?? []).toEqual([]);
  });

  it("hands one authenticated person control, pauses the agent, and records take and release", async () => {
    const instance = agent();
    const run = seedRun(instance, "running");
    instance.state.runs = [{ ...run, queuedBy: "agent-alpha" }];
    const input = { type: "key", keys: "Return" };
    expect((await sendWorkerRequest(instance, screenPost("run-1", input))).status).toBe(409);
    expect(okExec).not.toHaveBeenCalled();
    expect(await (await sendWorkerRequest(instance, controlPost("take"))).json()).toMatchObject({ ok: true, control: "you" });
    expect((await sendWorkerRequest(instance, controlPost("take", "user-beta"))).status).toBe(409);
    expect((await sendWorkerRequest(instance, controlPost("release", "user-beta"))).status).toBe(409);
    expect((await sendWorkerRequest(instance, controlPost("done", "user-beta"))).status).toBe(409);
    const betaInput = new Request("https://internal/api/runs/run-1/screen", {
      method: "POST", headers: { [LOCAL_INTAKE_HEADER]: "screen:user-beta" }, body: JSON.stringify({ action: input }),
    });
    expect((await sendWorkerRequest(instance, betaInput)).status).toBe(409);
    expect(await (await sendWorkerRequest(instance, screenPost("run-1", { type: "shot" }, "agent-alpha"))).json())
      .toMatchObject({ ok: false, paused: true, refused: "human_control" });
    const refusedInput = await sendWorkerRequest(instance, screenPost("run-1", input, "agent-alpha"));
    expect(refusedInput.status).toBe(409);
    expect(await refusedInput.json()).toMatchObject({ ok: false, paused: true, refused: "human_control" });
    expect(okExec).toHaveBeenCalledTimes(1);
    expect((await sendWorkerRequest(instance, screenPost("run-1", input))).status).toBe(200);
    expect((await sendWorkerRequest(instance, controlPost("release"))).status).toBe(200);
    expect((await sendWorkerRequest(instance, screenPost("run-1", input, "agent-alpha"))).status).toBe(200);
    expect(instance.state.runs[0]?.receipts?.filter(({ kind }) => kind === "computer").map(({ message }) => message)).toEqual([
      "Control taken by user-alpha.", "Control handed back by user-alpha.",
    ]);
  });

  it.each(["sign_in", "captcha", "payment", "other"] as const)("accepts takeover reason %s", async (reason) => {
    const instance = agent();
    seedRun(instance, "running");
    const response = await sendWorkerRequest(instance, controlPost("take", "user-alpha", reason));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, control: "you", takeoverReason: reason });
  });

  it("uses explicit Done handoff with its sign-in reason and structured agent refusal", async () => {
    const instance = agent();
    const run = seedRun(instance, "running");
    instance.state.runs = [{ ...run, queuedBy: "agent-alpha" }];
    const take = await sendWorkerRequest(instance, controlPost("take", "user-alpha", "sign_in"));
    expect(take.status).toBe(200);
    expect(await take.json()).toMatchObject({ ok: true, control: "you", takeoverReason: "sign_in" });
    const invalid = await sendWorkerRequest(instance, controlPost("done", "user-alpha", "not-a-reason"));
    expect(invalid.status).toBe(400);
    const done = await sendWorkerRequest(instance, controlPost("done"));
    expect(done.status).toBe(200);
    expect(await done.json()).toMatchObject({ ok: true, control: "agent" });
    expect(instance.state.runs[0]?.receipts?.filter(({ kind }) => kind === "computer").map(({ message }) => message)).toEqual([
      "Control taken by user-alpha.", "Done handoff after sign-in by user-alpha.",
    ]);
    expect((instance.state.events ?? []).some((event) =>
      event.kind === "run.progress" && (event.payload as { summary?: string }).summary === "computer_done_handoff_sign_in"
    )).toBe(true);
  });

  it("renews idle control on input but not on view-only live frames", async () => {
    vi.useFakeTimers();
    try {
      const start = 1_000_000;
      vi.setSystemTime(start);
      okExec.mockImplementation(async (cmd: string): Promise<ExecResult> =>
        cmd.includes("base64")
          ? { stdout: PNG_FIXTURE, stderr: "", exitCode: 0 }
          : { stdout: "", stderr: "", exitCode: 0 });
      const instance = agent();
      const run = seedRun(instance, "running");
      instance.state.runs = [{ ...run, queuedBy: "agent-alpha" }];
      expect((await sendWorkerRequest(instance, controlPost("take"))).status).toBe(200);
      vi.setSystemTime(start + 31_000);
      expect((await sendWorkerRequest(instance, screenPost("run-1", { type: "shot" }))).status).toBe(200);
      vi.setSystemTime(start + 62_000);
      expect((await sendWorkerRequest(instance, screenPost("run-1", { type: "key", keys: "Return" }, "agent-alpha"))).status).toBe(200);

      vi.setSystemTime(start + 100_000);
      expect((await sendWorkerRequest(instance, controlPost("take"))).status).toBe(200);
      vi.setSystemTime(start + 131_000);
      expect((await sendWorkerRequest(instance, screenPost("run-1", { type: "key", keys: "Return" }))).status).toBe(200);
      expect(okExec.mock.calls.filter(([cmd]) => tokenizeCommand(cmd)?.slice(0, 3).join(" ") === "shiba-run-computer control take")).toHaveLength(3);
      vi.setSystemTime(start + 180_000);
      const denied = await sendWorkerRequest(instance, screenPost("run-1", { type: "key", keys: "Return" }, "agent-alpha"));
      expect(denied.status).toBe(409);
      vi.setSystemTime(start + 192_000);
      expect((await sendWorkerRequest(instance, screenPost("run-1", { type: "key", keys: "Return" }, "agent-alpha"))).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not return a frame after a run ends during capture", async () => {
    const instance = agent();
    const run = seedRun(instance, "running");
    okExec.mockImplementationOnce(async () => {
      instance.state.runs = [{ ...run, status: "completed" }];
      return { stdout: PNG_FIXTURE, stderr: "", exitCode: 0 };
    });
    const res = await sendWorkerRequest(instance, screenPost("run-1", { type: "shot" }));
    expect(res.status).toBe(503);
    expect(await res.json()).not.toHaveProperty("screenshotBase64");
  });


  it("streams bounded JPEG frames over the authenticated read-only SSE lane", async () => {
    const frame = { type: "frame", sequence: 1, at: 1_000, width: 1280, height: 800, jpegBase64: "/9j/4AAQSkZJRg==" };
    const end = { type: "end", reason: "duration", sequence: 1 };
    okExec.mockImplementation(async (_cmd: string, opts?: Parameters<SandboxOps["exec"]>[1]): Promise<ExecResult> => {
      opts?.onOutput?.("stdout", `${JSON.stringify(frame)}\n${JSON.stringify(end)}\n`);
      return { stdout: "", stderr: "", exitCode: 0 };
    });
    const instance = agent();
    seedRun(instance, "running");
    const res = await sendWorkerRequest(instance, new Request("https://internal/api/runs/run-1/screen/stream", {
      method: "GET", headers: { [LOCAL_INTAKE_HEADER]: "screen:user-alpha" },
    }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const body = await res.text();
    expect(body).toContain("event: ready");
    expect(body).toContain("event: frame");
    expect(body).toContain(frame.jpegBase64);
    expect(body).toContain("event: control");
    expect(body).toContain("event: end");
    expect(tokenizeCommand(okExec.mock.calls[0]![0] ?? "")?.slice(0, 2)).toEqual(["shiba-run-computer", "stream"]);
    expect(okExec.mock.calls.some(([cmd]) => tokenizeCommand(cmd)?.slice(0, 3).join(" ") === "shiba-run-computer control take")).toBe(false);
  });

  const watch = (instance: ReturnType<typeof agent>, intake: string) =>
    sendWorkerRequest(instance, new Request("https://internal/api/runs/run-1/screen/stream", {
      method: "GET", headers: { [LOCAL_INTAKE_HEADER]: intake },
    }));

  it("shows one picture to every viewer and stops it when the last one leaves", async () => {
    const line = (value: object) => `${JSON.stringify(value)}\n`;
    let options: Parameters<SandboxOps["exec"]>[1];
    let finish: (value: ExecResult) => void = () => {};
    okExec.mockImplementation(async (_cmd: string, opts?: Parameters<SandboxOps["exec"]>[1]) => {
      options = opts;
      return new Promise<ExecResult>((resolve) => { finish = resolve; });
    });
    const instance = agent();
    seedRun(instance, "running");
    const [first, second, third] = [await watch(instance, "screen:a"), await watch(instance, "screen:b"), await watch(instance, "screen:c")];
    expect(okExec).toHaveBeenCalledOnce();
    await third!.body?.cancel();
    options?.onOutput?.("stdout", line({ type: "frame", sequence: 1, at: 1_000, width: 1280, height: 800, jpegBase64: "/9j/4AAQSkZJRg==" }));
    options?.onOutput?.("stdout", line({ type: "end", reason: "duration", sequence: 1 }));
    finish({ stdout: "", stderr: "", exitCode: 0 });
    for (const viewer of [first!, second!]) expect(await viewer.text()).toContain("/9j/4AAQSkZJRg==");
    const last = await watch(instance, "screen:a");
    expect(okExec).toHaveBeenCalledTimes(2);
    expect(options?.signal?.aborted).toBe(false);
    await last.body?.cancel();
    expect(options?.signal?.aborted).toBe(true);
  });

  it("opens the screen of a room task only through its room, and a private screen only through its owner", async () => {
    const roomShot = () => sendWorkerRequest(instance, new Request("https://internal/api/runs/run-1/screen", {
      method: "POST", headers: { [LOCAL_INTAKE_HEADER]: "room-screen:user-alpha" }, body: JSON.stringify({ control: "take" }),
    }));
    const instance = agent();
    const run = seedRun(instance, "running");
    expect((await roomShot()).status).toBe(404);
    expect((await watch(instance, "room-screen:user-alpha")).status).toBe(404);
    const shared = { ...run, orgId: "team:ws_fixture", collaborationHandoffId: "handoff-1", queuedBy: "agent-alpha" };
    instance.state.runs = [{ ...shared, approval: { ...run.approval, inputHash: runInputHash(shared) } }];
    expect((await sendWorkerRequest(instance, controlPost("take"))).status).toBe(404);
    expect((await sendWorkerRequest(instance, screenPost("run-1", { type: "shot" }, "agent-alpha"))).status).toBe(404);
    expect((await watch(instance, "screen:user-alpha")).status).toBe(404);
    expect(okExec).not.toHaveBeenCalled();
    expect(await (await roomShot()).json()).toMatchObject({ ok: true, control: "you" });
  });

  it("405s non-POST", async () => {
    const instance = agent();
    seedRun(instance, "running");
    const res = await instance.onRequest(
      new Request("https://internal/api/runs/run-1/screen", { method: "GET" }),
    );
    expect(res.status).toBe(405);
  });
});

describe("chat screen tool policy", () => {
  it("only exposes and executes screen tools for the live run selected by the latest Chat message", async () => {
    const instance = agent();
    const run = seedRun(instance, "running");
    instance.state.runs.push({ ...run, runId: "run-2" });
    Object.assign(instance, { name: "person@example.test", messages: [] });
    const turn = async (runId?: string) => {
      Object.assign(instance, { messages: [...instance.messages, { role: "user", metadata: { shibaMode: "chat", shibaComputerRunId: runId } }] });
      const tools = instance.getTools();
      return { tools, ...await instance.beforeTurn({ tools, system: instance.getSystemPrompt() } as never) };
    };
    expect((await turn()).activeTools).toEqual([]);
    expect((await turn("other")).activeTools).toEqual([]);
    const selected = await turn("run-1");
    expect(selected.activeTools?.sort()).toEqual([...COMPUTER_TOOL_NAMES, "screen_run_steps"].sort());
    expect(selected.instructions).toContain("run-1");
    const execute = selected.tools.screen_scroll?.execute;
    if (!execute) throw new Error("The selected screen has no scroll tool.");
    const scroll = (input: { runId: string; dx: number; dy: number }) =>
      execute(input, { toolCallId: "scroll", messages: [], context: undefined });
    expect(await scroll({ runId: "run-2", dx: 0, dy: 1 })).toMatchObject({ error: expect.any(String) });
    expect(okExec).not.toHaveBeenCalled();
    expect(await scroll({ runId: "run-1", dx: 0, dy: 1 })).toMatchObject({ ok: true });
    expect((await turn()).tools).not.toHaveProperty("screen_scroll");
    expect(await scroll({ runId: "run-1", dx: 0, dy: 1 })).toMatchObject({ error: expect.any(String) });
    instance.state.runs[0] = { ...run, task: "Changed after approval." };
    expect((await turn("run-1")).activeTools).toEqual([]);
    instance.state.runs[0] = { ...run, status: "completed" };
    expect((await turn("run-1")).activeTools).toEqual([]);
  });

  it("requires confirmation to click, type or send keys, and treats screenshots as reads", () => {
    const tools = createChatScreenTools({} as never, { userId: "u", workspaceId: "w", act: vi.fn() });
    for (const name of ["screen_click", "screen_type", "screen_key", "screen_run_steps"]) {
      expect(tools[name]?.needsApproval).toBe(true);
      expect(AGENT_MEDIA_TOOL_DEFAULTS[name]?.risk).toBe("approval_required");
    }
    expect(tools.screen_shot?.needsApproval).toBeUndefined();
    expect(AGENT_MEDIA_TOOL_DEFAULTS.screen_shot?.risk).toBe("read");
  });
});

describe("screen_* MCP tools", () => {
  it("register under sandbox:exec like the other mutating tools", async () => {
    const { createToolRegistry } = await import("../src/mcp-gateway.js");
    const { registerScreenTools } = await import("../src/mcp-screen-tools.js");
    const env = { AGENT_AUDIT: undefined, WorkOrchestrator: {} } as never;
    const registry = createToolRegistry(env);
    registerScreenTools(registry, env);
    const tools = registry.tools();
    for (const name of ["screen_click", "screen_type", "screen_scroll", "screen_key", "screen_shot", "screen_run_steps"]) {
      const tool = tools.find((t) => t.name === name);
      expect(tool, name).toBeDefined();
      expect(tool!.scope).toBe("sandbox:exec");
    }
    // A token without the scope is refused before the orchestrator.
    const denied = await registry.invoke(
      "screen_key",
      { runId: "run-1", keys: "Return" },
      { principal: "a", scopes: ["runs:read"], created: 0, revoked: false },
    );
    expect(denied.isError).toBe(true);
  });
});

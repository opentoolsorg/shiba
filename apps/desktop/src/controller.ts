import type { DaemonStatusMessage, DesktopStatus } from "@shiba/shared";
import { createRestartPolicy, QUIT_WAIT_MS } from "./supervisor.js";
import type { ExitContext } from "./supervisor.js";
import { originOf } from "./navigation.js";

// Electron-free daemon/probe state machine (DESKTOP-PLAN §3.4); main.ts injects fork/fetch/timers.
export const REPROBE_MS = 60_000;
export const KILL_WAIT_MS = 1000;

/** The slice of electron's UtilityProcess the controller and pairing IPC use. */
export interface ChildLike {
  on(event: "message", listener: (message: unknown) => void): unknown;
  once(event: "exit", listener: (code: number | null) => void): unknown;
  stderr: { on(event: "data", listener: (chunk: { toString(): string }) => void): unknown } | null;
  kill(): unknown;
  pid?: number;
}

/** Fixed-shape event the supervisor reports; the log sink decides the fields. */
export interface ControllerEvent {
  event: "daemon-exit" | "daemon-kill";
  state?: string;
  code?: number;
  /** Output bytes seen during the run: a diagnostic count, never the text. */
  bytes?: number;
}

export interface LocalConfig {
  workerUrl?: string;
  machineId?: string;
}

export interface ControllerDeps {
  /** Sink for daemon output; the controller only counts it, never stores or logs it. */

  getOrigin(): string;
  /** session.defaultSession.fetch with credentials:"include", redirect:"manual". */
  probeFetch(url: string): Promise<{ status: number }>;
  readLocalConfig(): LocalConfig | null;
  fork(
    args: string[],
    hooks: { onLog(chunk: string): void; onMessage(msg: unknown): void; onExit(code: number | null): void },
  ): ChildLike;
  onStatus(status: DesktopStatus): void;
  onSettled(msg: Extract<DaemonStatusMessage, { state: "settled" }>): void;
  /** Structured state changes; never free daemon text. */
  event(fields: ControllerEvent): void;
  /** SIGKILL escalation for a daemon that ignored kill(); defaults to process.kill. */
  killPid?(pid: number): void;
  now?(): number;
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
}

export function createController(deps: ControllerDeps) {
  const now = deps.now ?? Date.now;
  const setT = deps.setTimeoutFn ?? setTimeout;
  const clearT = deps.clearTimeoutFn ?? clearTimeout;
  const killPid = deps.killPid ?? ((pid: number) => process.kill(pid, "SIGKILL"));
  let policy = createRestartPolicy();
  let status: DesktopStatus = { state: "signed-out" };
  let child: ChildLike | null = null;
  let ctx: ExitContext | null = null;
  let stopping = false;
  let restartTimer: ReturnType<typeof setTimeout> | undefined;
  let reprobeTimer: ReturnType<typeof setTimeout> | undefined;
  let probing = false;
  let probeGeneration = 0;
  let probeAgain = false;
  let disposed = false;
  let retry = false;
  let lastIdle: DesktopStatus = { state: "idle" };
  // §3.4: "offline" needs 2 consecutive heartbeat {ok:false}; any other
  // status message proves the daemon is alive and resets the count.
  let heartbeatMisses = 0;
  let outputBytes = 0;

  function set(next: DesktopStatus): void {
    status = next;
    deps.onStatus(status);
  }

  function translate(msg: unknown): void {
    const m = msg as DaemonStatusMessage | null;
    if (m?.type !== "status") return;
    if (m.state !== "heartbeat") heartbeatMisses = 0;
    if (m.state === "polling") {
      if (ctx) ctx.sawPolling = true;
      lastIdle = { state: "idle", machineId: m.machineId, harnesses: m.harnesses };
      set(lastIdle);
    } else if (m.state === "claimed") {
      // The repo slug stays out of status: the page names the run from its own data.
      set({ ...lastIdle, state: "busy", activeRunId: m.runId });
    } else if (m.state === "settled") {
      set(lastIdle);
      deps.onSettled(m);
    } else if (m.state === "heartbeat" && status.state !== "busy") {
      if (m.ok) {
        heartbeatMisses = 0;
        set(lastIdle);
      } else if (++heartbeatMisses >= 2) {
        set({ ...lastIdle, state: "offline" });
      }
    }
  }

  function handleExit(code: number | null, exited: ChildLike, exitCtx: ExitContext): void {
    if (child !== exited) return;
    child = null;
    ctx = null;
    if (stopping) return;
    const action = policy(code, exitCtx, now());
    deps.event({ event: "daemon-exit", state: action.kind, code: code ?? -1, bytes: outputBytes });
    switch (action.kind) {
      case "revoked": set({ state: "revoked", machineId: lastIdle.machineId }); return;
      case "conflict": set({ state: "conflict" }); return;
      case "crashed": set({ state: "crashed", reason: "exit", exitCode: code ?? undefined }); return;
      case "stopped": set({ state: "offline", reason: "daemon-stopped" }); return;
      case "restart":
        set({ ...lastIdle, state: "offline", reason: "retrying", retryInMs: action.delayMs });
        restartTimer = setT(() => start([]), action.delayMs);
    }
  }

  function start(args: string[]): ChildLike {
    // A probe during restart backoff must not leave the timer to fork a duplicate.
    clearT(restartTimer);
    restartTimer = undefined;
    stopping = false;
    const exitCtx: ExitContext = { sawPolling: false, startedAt: now() };
    ctx = exitCtx;
    outputBytes = 0;
    set({ ...lastIdle, state: "starting" });
    const spawned: ChildLike = deps.fork(args, {
      onLog: (chunk) => { outputBytes += chunk.length; },
      onMessage: (msg) => { if (child === spawned) translate(msg); },
      onExit: (code) => handleExit(code, spawned, exitCtx),
    });
    child = spawned;
    return spawned;
  }

  async function stop(): Promise<void> {
    // A delayed cookie probe must not restart a daemon after the user stops
    // or replaces its deployment while the request is still in flight.
    probeGeneration += 1;
    probeAgain = false;
    retry = false;
    clearT(reprobeTimer);
    reprobeTimer = undefined;
    clearT(restartTimer);
    const current = child;
    if (!current) return;
    stopping = true;
    const exited = new Promise<void>((resolve) => current.once("exit", () => resolve()));
    const waitExit = (ms: number) =>
      new Promise<boolean>((resolve) => {
        const timer = setT(() => resolve(false), ms);
        void exited.then(() => { clearT(timer); resolve(true); });
      });
    current.kill();
    // utilityProcess.kill() takes no signal; a daemon ignoring SIGTERM would outlive the app.
    if (!(await waitExit(QUIT_WAIT_MS)) && current.pid !== undefined) {
      deps.event({ event: "daemon-kill", state: "sigkill" });
      try {
        killPid(current.pid);
      } catch {
        // already gone
      }
      await waitExit(KILL_WAIT_MS);
    }
    if (child === current) { child = null; ctx = null; }
  }

  /** User "Retry" from conflict/crashed: clear the crash window and latch, then re-probe. */
  function retryDaemon(): Promise<DesktopStatus> {
    policy = createRestartPolicy();
    set({ ...lastIdle, state: "offline", reason: "retrying" });
    return probe();
  }

  /** The next sign-in can change the answer, so these states are probed again. */
  function dependsOnAccount(): boolean {
    return status.state === "signed-out" || status.reason === "operator-only";
  }

  function scheduleReprobe(): void {
    clearT(reprobeTimer);
    if (dependsOnAccount() || retry) reprobeTimer = setT(() => void probe(), REPROBE_MS);
  }

  async function probe(): Promise<DesktopStatus> {
    if (disposed) return status;
    if (probing) { probeAgain = true; return status; }
    probing = true;
    const generation = probeGeneration;
    try {
      const origin = deps.getOrigin();
      if (!origin) { set({ state: "signed-out" }); return status; }
      let code: number;
      try {
        code = (await deps.probeFetch(`${origin}/api/computers`)).status;
      } catch {
        code = 0;
      }
      if (disposed || generation !== probeGeneration) return status;
      if (origin !== deps.getOrigin()) { probeAgain = true; return status; }
      retry = code === 405 || code >= 500;
      if (retry) {
        // 405/5xx are outside §3.4: keep the current state and retry in 60s.
        return status;
      }
      if (code === 404) {
        await stop();
        set({ state: "disabled" });
      } else if (code === 403) {
        // Signed in, but only a deployment operator may use local runs. The
        // daemon has its own credential, so a paired one keeps running.
        set({ state: "disabled", reason: "operator-only" });
      } else if (code !== 200) {
        // 401, redirects (opaque/3xx) and network errors all mean "not signed in yet".
        set({ state: "signed-out" });
      } else {
        const local = deps.readLocalConfig();
        if (!local?.workerUrl) {
          await stop();
          set({ state: "unpaired" });
        } else if (originOf(local.workerUrl) !== origin) {
          await stop();
          set({ state: "paired-elsewhere", machineId: local.machineId, pairedTo: originOf(local.workerUrl) });
        } else if (!child) {
          lastIdle = { state: "idle", machineId: local.machineId };
          // revoked/conflict/crashed latch until the user acts (§3.4: no
          // restart) — a reprobe on resume or set-url must not respawn.
          if (status.state !== "revoked" && status.state !== "conflict" && status.state !== "crashed") {
            start([]);
          }
        }
      }
      return status;
    } finally {
      probing = false;
      if (!disposed && probeAgain) {
        probeAgain = false;
        void probe();
      } else if (!disposed && generation === probeGeneration) scheduleReprobe();
    }
  }

  return {
    status: () => status,
    dependsOnAccount,
    probe,
    stop,
    retry: retryDaemon,
    setStatus: set,
    dispose: () => {
      disposed = true;
      probeGeneration += 1;
      probeAgain = false;
      clearT(reprobeTimer);
      clearT(restartTimer);
    },
  };
}

export type Controller = ReturnType<typeof createController>;

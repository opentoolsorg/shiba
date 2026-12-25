import { Effect } from "effect";
import { runWorkerEffect, tryRunPromise } from "../effect/runtime.js";
import { getSandboxInstance, type SandboxRegistry } from "../ports/sandbox/registry.js";
import { instanceToPreviewSandbox } from "../sandbox/preview-bridge.js";
import type { Env } from "../env.js";
import { isValidSandboxId } from "../sandbox-routes.js";
import { createSandboxPortGateway, type SandboxPortForwardSource } from "./port-gateway.js";
import { allowSameOriginOnly } from "./request-policy.js";
import {
  NAV_TIMEOUT_MS,
  PORT_READY_TIMEOUT_MS,
  PREVIEW_PORT,
  type PreviewBrowserDeps,
  type PreviewPuppeteerBrowser,
  type PreviewPuppeteerPage,
  type PreviewSandbox,
} from "./types.js";

export interface StaticPreviewContext {
  previewUrl: string;
  page: PreviewPuppeteerPage;
  sandbox: PreviewSandbox;
  sandboxId: string;
  workdir: string;
}

import type { SandboxSelectionContext } from "../sandbox/selection.js";

export interface StaticPreviewDeps extends PreviewBrowserDeps {
  sandbox?: PreviewSandbox;
  registry?: Pick<SandboxRegistry, "get">;
  selection?: SandboxSelectionContext;
}

/**
 * Serve the workdir on PREVIEW_PORT, expose it once, and run a Browser
 * Rendering callback with same-origin interception enabled.
 */
export async function withStaticPreview<T>(
  env: Env,
  input: { sandboxId: string; workdir?: string },
  run: (ctx: StaticPreviewContext) => Promise<T>,
  deps: StaticPreviewDeps = {},
): Promise<T | null> {
  if (!env.BROWSER) return null;
  const hostname = env.WORKER_HOSTNAME?.trim();
  if (!hostname || !isValidSandboxId(input.sandboxId)) return null;

  const raw =
    deps.sandbox ??
    instanceToPreviewSandbox(await (deps.registry ? deps.registry.get(input.sandboxId, deps.selection ?? {}) : getSandboxInstance(env, input.sandboxId, deps.selection ?? {})));
  const portSource = raw as PreviewSandbox & SandboxPortForwardSource;
  const portGateway =
    typeof raw.expose === "function" ? raw : createSandboxPortGateway(portSource);
  const sandbox: PreviewSandbox =
    typeof raw.expose === "function"
      ? raw
      : {
          exec: (command, options) => raw.exec(command, options),
          startProcess: (command, options) => raw.startProcess(command, options),
          expose: (port, options) => portGateway.expose(port, options),
          unexpose: (port) => portGateway.unexpose(port),
        };
  const workdir = input.workdir ?? `/workspace/${input.sandboxId}`;

  const launch =
    deps.launch ?? (async (b: Fetcher) =>
      (await import("@cloudflare/puppeteer")).default.launch(b) as unknown as Promise<PreviewPuppeteerBrowser>);
  const browserBinding = env.BROWSER;
  // Each part is closed again, newest first, also when a later part does not start.
  return runWorkerEffect(Effect.scoped(Effect.gen(function* () {
    const proc = yield* Effect.acquireRelease(
      tryRunPromise(() => sandbox.startProcess(`python3 -m http.server ${PREVIEW_PORT} --bind 0.0.0.0`, { cwd: workdir })),
      (started) => close(() => started.kill?.()),
    );
    const browser = yield* Effect.acquireRelease(tryRunPromise(() => launch(browserBinding)), (started) => close(() => started.close()));
    yield* tryRunPromise(() => proc.waitForPort(PREVIEW_PORT, { timeout: PORT_READY_TIMEOUT_MS }));
    // Registered before the port opens: an open call that fails can still leave the port open.
    yield* Effect.addFinalizer(() => close(() => sandbox.unexpose(PREVIEW_PORT)));
    const { url: previewUrl } = yield* tryRunPromise(() => sandbox.expose(PREVIEW_PORT, { hostname }));
    const page = yield* tryRunPromise(() => browser.newPage());
    const previewOrigin = new URL(previewUrl).origin;
    yield* tryRunPromise(() => page.evaluateOnNewDocument((allowedOrigin: string) => {
      const NativeWebSocket = WebSocket;
      function Proxy(url: string | URL, protocols?: string | string[]) {
        const resolved = new URL(String(url), allowedOrigin);
        if (resolved.origin !== allowedOrigin) {
          throw new Error("Cross-origin WebSocket connections are blocked.");
        }
        return protocols === undefined
          ? new NativeWebSocket(resolved.toString())
          : new NativeWebSocket(resolved.toString(), protocols);
      }
      Object.setPrototypeOf(Proxy, NativeWebSocket);
      Proxy.prototype = NativeWebSocket.prototype;
      (globalThis as typeof globalThis & { WebSocket: typeof WebSocket }).WebSocket =
        Proxy as unknown as typeof WebSocket;
    }, previewOrigin));
    yield* tryRunPromise(() => page.setRequestInterception(true));
    page.on("request", (request) => {
      allowSameOriginOnly(request, previewUrl).catch(() => undefined);
    });
    return yield* tryRunPromise(() => run({ previewUrl, page, sandbox, sandboxId: input.sandboxId, workdir }));
  })));
}

/** A close that fails must not hide the result or stop the next close. */
const close = (stop: () => Promise<unknown> | undefined) =>
  tryRunPromise(async () => { await stop(); }).pipe(Effect.ignore);

export async function gotoPreview(
  page: PreviewPuppeteerPage,
  previewUrl: string,
  path: string,
  timeoutMs = NAV_TIMEOUT_MS,
): Promise<void> {
  const base = new URL(previewUrl);
  const next = new URL(path.startsWith("/") ? path : `/${path}`, base);
  if (next.origin !== base.origin) {
    throw new Error("E2E path must stay on the preview origin.");
  }
  await page.goto(next.toString(), { waitUntil: "networkidle0", timeout: timeoutMs });
}

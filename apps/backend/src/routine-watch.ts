import { InputError, redactSecrets } from "./security.js";

/** Declarative watch attached to a schedule trigger. URL watches are evaluated by the Worker before any model wake. */
export interface UrlRoutineWatch {
  kind: "url";
  /** Exact HTTPS URL. Credentials, fragments and query-secret-bearing localhost targets are rejected. */
  url: string;
}

export type RoutineWatch = UrlRoutineWatch;

export interface RoutineWatchState {
  outputHash?: string;
  /** Latest observed change that has not yet reached the durable approval queue. */
  pendingOutputHash?: string;
  pendingOutput?: string;
  pendingBytes?: number;
  lastCheckedAt?: number;
  lastChangedAt?: number;
  lastError?: string;
  consecutiveErrors?: number;
}

export interface RoutineWatchSuccess {
  ok: true;
  outputHash: string;
  output: string;
  bytes: number;
  attempts: number;
}

export interface RoutineWatchFailure {
  ok: false;
  error: string;
  attempts: number;
}

export type RoutineWatchProbe = RoutineWatchSuccess | RoutineWatchFailure;
export type RoutineWatchChange =
  | { action: "baseline" | "unchanged" | "error"; state: RoutineWatchState }
  | { action: "changed"; state: RoutineWatchState; output: string; outputHash: string; bytes: number; attempts: number };

export const ROUTINE_WATCH_MAX_BYTES = 16_384;
export const ROUTINE_WATCH_TIMEOUT_MS = 5_000;
export const ROUTINE_WATCH_LEASE_MS = 60_000;

export function parseRoutineWatch(input: unknown): RoutineWatch {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new InputError("Routine watch must be an object.");
  }
  const record = input as Record<string, unknown>;
  if (record.kind !== "url" || typeof record.url !== "string") {
    throw new InputError("Only URL routine watches are currently supported.");
  }
  let url: URL;
  try { url = new URL(record.url); } catch { throw new InputError("Routine watch URL must be a valid absolute HTTPS URL."); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new InputError("Routine watch URL must be HTTPS without credentials or a fragment.");
  }
  const secretQueryNames = new Set(["access_token", "api_key", "apikey", "auth", "authorization", "credential", "credentials", "key", "password", "secret", "sig", "signature", "token"]);
  if ([...url.searchParams.keys()].some((name) => secretQueryNames.has(name.toLowerCase()))) {
    throw new InputError("Routine watch URLs must not carry credentials or signed tokens in query parameters.");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const privateV4 = /^127\.|^10\.|^172\.(1[6-9]|2\d|3[01])\.|^192\.168\.|^169\.254\.|^0\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host);
  const privateV6 = host === "::1" || host === "0:0:0:0:0:0:0:1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":") || privateV4 || privateV6) {
    throw new InputError("Routine watch URL must be a public HTTPS host.");
  }
  if (record.url.length > 2048) throw new InputError("Routine watch URL is too long.");
  return { kind: "url", url: url.toString() };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function boundedText(response: Response): Promise<{ text: string; bytes: number } | null> {
  if (!response.body) return { text: "", bytes: 0 };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > ROUTINE_WATCH_MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  const joined = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
  return { text: new TextDecoder().decode(joined), bytes };
}

async function probeOnce(watch: UrlRoutineWatch, fetchImpl: typeof fetch): Promise<RoutineWatchProbe> {
  try {
    const response = await fetchImpl(watch.url, {
      method: "GET",
      // workerd does not implement redirect:"error" — it only accepts "follow"
      // and "manual". "manual" plus the explicit redirect rejection below gives
      // the same never-follow guarantee on both workerd and undici.
      redirect: "manual",
      signal: AbortSignal.timeout(ROUTINE_WATCH_TIMEOUT_MS),
      headers: { accept: "text/plain, text/html, application/json;q=0.9, */*;q=0.1" },
    });
    if (response.type === "opaqueredirect" || response.status === 0 || (response.status >= 300 && response.status < 400)) {
      return { ok: false, error: `Watch fetch was redirected (${response.status || "redirect"}); redirects are not followed.`, attempts: 1 };
    }
    if (!response.ok) return { ok: false, error: `Watch fetch failed (${response.status}).`, attempts: 1 };
    const body = await boundedText(response);
    if (!body) return { ok: false, error: `Watch output exceeded ${ROUTINE_WATCH_MAX_BYTES} bytes.`, attempts: 1 };
    return { ok: true, outputHash: await sha256Hex(body.text), output: body.text, bytes: body.bytes, attempts: 1 };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `Watch fetch failed: ${redactSecrets(message).slice(0, 240)}`, attempts: 1 };
  }
}

/** Evaluate a watch. Any failure gets exactly one immediate retry — never a retry storm. */
export async function probeRoutineWatch(watch: RoutineWatch, fetchImpl: typeof fetch = fetch): Promise<RoutineWatchProbe> {
  const first = await probeOnce(watch, fetchImpl);
  if (first.ok) return first;
  const second = await probeOnce(watch, fetchImpl);
  return second.ok ? { ...second, attempts: 2 } : { ok: false, error: second.error, attempts: 2 };
}

/** Fold a probe into durable state. The first successful read is a baseline and does not wake the model. */
export function applyRoutineWatchProbe(
  previous: RoutineWatchState | undefined,
  probe: RoutineWatchProbe,
  nowMs: number,
): RoutineWatchChange {
  if (!probe.ok) {
    return {
      action: "error",
      state: {
        ...(previous ?? {}),
        lastCheckedAt: nowMs,
        lastError: probe.error,
        consecutiveErrors: (previous?.consecutiveErrors ?? 0) + 1,
      },
    };
  }
  const base = {
    ...(previous ?? {}),
    lastCheckedAt: nowMs,
    consecutiveErrors: 0,
  } satisfies RoutineWatchState;
  delete base.lastError;
  if (previous?.outputHash === undefined) {
    return { action: "baseline", state: { ...base, outputHash: probe.outputHash, lastChangedAt: nowMs } };
  }
  if (previous.outputHash === probe.outputHash) {
    if (!previous.pendingOutputHash || previous.pendingOutputHash === probe.outputHash) {
      const state = { ...base };
      delete state.pendingOutputHash;
      delete state.pendingOutput;
      delete state.pendingBytes;
      return { action: "unchanged", state };
    }
    if (previous.pendingOutput !== undefined) {
      return {
        action: "changed",
        state: base,
        output: previous.pendingOutput,
        outputHash: previous.pendingOutputHash,
        bytes: previous.pendingBytes ?? previous.pendingOutput.length,
        attempts: probe.attempts,
      };
    }
  }
  // outputHash is the last hash whose wake was durably queued. The latest
  // changed observation is retained separately until queueing acknowledges it;
  // otherwise a transient revert to the acknowledged value could erase the
  // only evidence that the watch ever changed.
  return {
    action: "changed",
    state: {
      ...base,
      lastChangedAt: nowMs,
      pendingOutputHash: probe.outputHash,
      pendingOutput: redactSecrets(probe.output),
      pendingBytes: probe.bytes,
    },
    output: probe.output,
    outputHash: probe.outputHash,
    bytes: probe.bytes,
    attempts: probe.attempts,
  };
}

/** Acknowledge that a changed output reached the durable approval queue. */
export function acknowledgeRoutineWatchState(state: RoutineWatchState | undefined, outputHash: string): RoutineWatchState {
  if (state?.pendingOutputHash !== outputHash) return { ...(state ?? {}), consecutiveErrors: 0 };
  const next = { ...state, outputHash, consecutiveErrors: 0 };
  delete next.pendingOutputHash;
  delete next.pendingOutput;
  delete next.pendingBytes;
  return next;
}

/** Public, non-secret display form for a configured watch URL. */
export function displayRoutineWatchUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    return `${url.origin}${url.pathname}${url.search ? "?[query-redacted]" : ""}`;
  } catch {
    return "[invalid-watch-url]";
  }
}

/** Escape watch output before embedding it as untrusted data in a model prompt. */
export function escapeWatchOutput(text: string): string {
  return redactSecrets(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").slice(0, ROUTINE_WATCH_MAX_BYTES);
}

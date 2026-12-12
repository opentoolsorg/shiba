import type { DashboardObservation } from "@shiba/shared";
import type { Env } from "./env.js";
import { runTraceId, runTraceSpanId, type RunTraceKind } from "./run-trace.js";
import { redactSecrets } from "./security.js";
import { fetchNoRedirect } from "./no-redirect-fetch.js";

type ErrorSource = "worker" | "queue" | "scheduled" | "email";
type RunOutcome = "completed" | "failed" | "cancelled";
type Observation =
  | { event: "error"; source: ErrorSource; errorKind: string }
  | { event: `run.${RunOutcome}`; source: "run"; errorKind: "Error" }
  | { event: DashboardObservation["event"]; source: "dashboard"; errorKind: "Error" };

export type { RunTraceKind } from "./run-trace.js";
export type TraceAttributeValue = string | number | boolean;

export interface RunTraceIdentity {
  runId: string;
  approvalId?: string;
  inputHash?: string;
  envelopeHash?: string;
}

export interface RunTraceSpanInput {
  kind: RunTraceKind;
  name: string;
  startTime: number;
  endTime?: number;
  parentSpanId?: string;
  spanId?: string;
  ok?: boolean;
  attributes?: Record<string, TraceAttributeValue>;
}

export interface RunTracer {
  start(
    kind: RunTraceKind,
    name: string,
    attributes?: Record<string, TraceAttributeValue>,
    parentSpanId?: string,
    at?: number,
  ): string | null;
  end(
    spanId: string | null,
    options?: { endTime?: number; ok?: boolean; attributes?: Record<string, TraceAttributeValue> },
  ): void;
  record(input: RunTraceSpanInput): void;
  event(
    kind: RunTraceKind,
    name: string,
    attributes?: Record<string, TraceAttributeValue>,
    parentSpanId?: string,
    at?: number,
  ): void;
  flush(): Promise<void>;
  readonly droppedSpans: number;
}

// Destinations are operator configuration, never taken from a request or event.
function httpsEndpoint(value: string | undefined): URL | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash ? url : null;
  } catch { return null; }
}

function sentryDestination(env: Env): { endpoint: URL; key: string } | null {
  if (env.SHIBA_ERROR_REPORTING !== "sentry" || !env.SENTRY_DSN) return null;
  try {
    const dsn = new URL(env.SENTRY_DSN.trim());
    if (dsn.protocol !== "https:" || !/^[a-zA-Z0-9]+$/.test(dsn.username) || dsn.password || dsn.search || dsn.hash ||
      !/^\/(?:[a-zA-Z0-9_-]+\/)*\d+$/.test(dsn.pathname)) return null;
    const key = dsn.username;
    dsn.username = "";
    const slash = dsn.pathname.lastIndexOf("/");
    dsn.pathname = `${dsn.pathname.slice(0, slash)}/api/${dsn.pathname.slice(slash + 1)}/envelope/`;
    return { endpoint: dsn, key };
  } catch { return null; }
}

function posthogDestination(env: Env): URL | null {
  if (env.SHIBA_ANALYTICS !== "posthog" || !env.POSTHOG_API_KEY?.trim()) return null;
  const host = httpsEndpoint(env.POSTHOG_HOST);
  if (!host) return null;
  host.pathname = `${host.pathname.replace(/\/$/, "")}/i/v0/e/`;
  return host;
}

function metricDestination(env: Env): URL | null {
  return env.SHIBA_OPEN_TELEMETRY === "1" ? httpsEndpoint(env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT) : null;
}

function traceDestination(env: Env): URL | null {
  return env.SHIBA_OPEN_TELEMETRY === "1" ? httpsEndpoint(env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) : null;
}

export function observabilityStatus(env: Env): { errors: boolean; analytics: boolean; metrics: boolean; traces: boolean } {
  return {
    errors: sentryDestination(env) !== null,
    analytics: posthogDestination(env) !== null,
    metrics: metricDestination(env) !== null,
    traces: traceDestination(env) !== null,
  };
}

function otlpHeaders(value: string | undefined): Headers {
  const headers = new Headers();
  if (value?.trim()) {
    for (const entry of value.split(",")) {
      const separator = entry.indexOf("=");
      if (separator < 1) throw new Error("Invalid exporter headers");
      const key = entry.slice(0, separator).trim();
      if (!/^[a-zA-Z0-9_-]+$/.test(key) || /^(host|content-type|content-length)$/i.test(key)) throw new Error("Invalid exporter header");
      headers.set(key, decodeURIComponent(entry.slice(separator + 1).trim()));
    }
  }
  headers.set("Content-Type", "application/json");
  return headers;
}

async function deliver(provider: "sentry" | "posthog" | "otlp", endpoint: URL, body: string, headers: HeadersInit): Promise<void> {
  try {
    const response = await fetchNoRedirect(fetch, endpoint, {
      method: "POST", headers, body, signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) console.warn(`Optional ${provider} delivery failed.`);
    await response.body?.cancel();
  } catch {
    // Never log collector responses, credentials, request data or error text.
    console.warn(`Optional ${provider} delivery failed.`);
  }
}

function attributes(values: Record<string, string>) {
  return Object.entries(values).map(([key, stringValue]) => ({ key, value: { stringValue } }));
}

function typedAttributes(values: Record<string, TraceAttributeValue>) {
  return Object.entries(values).map(([key, value]) => ({
    key,
    value: typeof value === "boolean" ? { boolValue: value }
      : typeof value === "number" && Number.isInteger(value) ? { intValue: String(value) }
        : typeof value === "number" ? { doubleValue: value }
          : { stringValue: value },
  }));
}

function unixNano(ms: number): string {
  return (BigInt(Math.max(0, Math.floor(ms))) * 1_000_000n).toString();
}

function traceString(value: string): string {
  const redacted = redactSecrets(value).trim();
  return /^[A-Za-z0-9][A-Za-z0-9._:/+@-]{0,127}$/.test(redacted) ? redacted : "[redacted]";
}

function traceAttributes(
  identity: RunTraceIdentity,
  values: Record<string, TraceAttributeValue> = {},
): Record<string, TraceAttributeValue> {
  const merged: Record<string, TraceAttributeValue> = {
    "shiba.schema": "1",
    "run_id": identity.runId,
    "shiba.run_id": identity.runId,
    ...(identity.approvalId ? { approval_id: identity.approvalId, "shiba.approval_id": identity.approvalId } : {}),
    ...(identity.inputHash ? { input_hash: identity.inputHash, "shiba.input_hash": identity.inputHash } : {}),
    ...(identity.envelopeHash ? { envelope_hash: identity.envelopeHash, "shiba.envelope_hash": identity.envelopeHash } : {}),
    "langfuse.trace.name": "shiba.run",
    ...values,
  };
  const safe: Record<string, TraceAttributeValue> = {};
  for (const [key, value] of Object.entries(merged)) {
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(key) || /(?:secret|password|authorization|cookie|api[_-]?key)/i.test(key)) continue;
    safe[key] = typeof value === "string" ? traceString(value) : value;
  }
  return safe;
}

function langfuseObservationType(kind: RunTraceKind): string {
  switch (kind) {
    case "model": return "generation";
    case "tool": return "tool";
    case "approval": return "event";
    case "run": return "agent";
    case "effect": return "span";
  }
}

interface CompletedSpan extends Required<Omit<RunTraceSpanInput, "attributes" | "endTime" | "ok" | "parentSpanId" | "spanId">> {
  endTime: number;
  parentSpanId?: string;
  spanId: string;
  ok?: boolean;
  attributes?: Record<string, TraceAttributeValue>;
}

const MAX_TRACE_QUEUE = 128;
const TRACE_BATCH_SIZE = 32;

class OtlpRunTracer implements RunTracer {
  private readonly endpoint: URL | null = null;
  private readonly headers: Headers | null = null;
  private readonly version: string;
  private readonly open = new Map<string, RunTraceSpanInput>();
  private readonly ordinals = new Map<string, number>();
  private queue: CompletedSpan[] = [];
  private draining: Promise<void> | null = null;
  private dropped = 0;

  constructor(
    env: Env,
    private readonly identity: RunTraceIdentity,
    private readonly waitUntil?: (promise: Promise<unknown>) => void,
  ) {
    this.version = env.CF_VERSION_METADATA?.id && /^[a-f0-9-]{36}$/i.test(env.CF_VERSION_METADATA.id)
      ? env.CF_VERSION_METADATA.id : "unknown";
    const endpoint = traceDestination(env);
    if (endpoint) {
      try {
        this.headers = otlpHeaders(env.OTEL_EXPORTER_OTLP_HEADERS);
        this.endpoint = endpoint;
      } catch {
        console.warn("Optional otlp configuration is invalid.");
      }
    }
  }

  get droppedSpans(): number {
    return this.dropped;
  }

  start(
    kind: RunTraceKind,
    name: string,
    values: Record<string, TraceAttributeValue> = {},
    parentSpanId?: string,
    at = Date.now(),
  ): string | null {
    if (!this.endpoint || !this.headers || this.open.size >= MAX_TRACE_QUEUE) return null;
    const key = `${kind}:${name}`;
    const ordinal = this.ordinals.get(key) ?? 0;
    this.ordinals.set(key, ordinal + 1);
    const spanId = runTraceSpanId(this.identity.runId, kind, name, ordinal);
    this.open.set(spanId, { kind, name, startTime: at, ...(parentSpanId ? { parentSpanId } : {}), spanId, attributes: values });
    return spanId;
  }

  end(
    spanId: string | null,
    options: { endTime?: number; ok?: boolean; attributes?: Record<string, TraceAttributeValue> } = {},
  ): void {
    if (!spanId) return;
    const started = this.open.get(spanId);
    if (!started) return;
    this.open.delete(spanId);
    this.record({
      ...started,
      endTime: options.endTime ?? Date.now(),
      ...(options.ok !== undefined ? { ok: options.ok } : {}),
      attributes: { ...(started.attributes ?? {}), ...(options.attributes ?? {}) },
    });
  }

  event(
    kind: RunTraceKind,
    name: string,
    values: Record<string, TraceAttributeValue> = {},
    parentSpanId?: string,
    at = Date.now(),
  ): void {
    this.record({ kind, name, startTime: at, endTime: at + 1, ...(parentSpanId ? { parentSpanId } : {}), attributes: values });
  }

  record(input: RunTraceSpanInput): void {
    if (!this.endpoint || !this.headers || this.queue.length >= MAX_TRACE_QUEUE) {
      if (this.endpoint && this.headers) this.dropped += 1;
      return;
    }
    const key = `${input.kind}:${input.name}`;
    const ordinal = input.spanId ? -1 : this.ordinals.get(key) ?? 0;
    if (!input.spanId) this.ordinals.set(key, ordinal + 1);
    const startTime = Math.max(0, input.startTime);
    const endTime = Math.max(startTime + 1, input.endTime ?? Date.now());
    this.queue.push({
      kind: input.kind,
      name: input.name,
      startTime,
      endTime,
      ...(input.parentSpanId ? { parentSpanId: input.parentSpanId } : {}),
      spanId: input.spanId ?? runTraceSpanId(this.identity.runId, input.kind, input.name, ordinal),
      ...(input.ok !== undefined ? { ok: input.ok } : {}),
      ...(input.attributes ? { attributes: input.attributes } : {}),
    });
    this.pump();
  }

  private pump(): void {
    if (this.draining || !this.endpoint || !this.headers || this.queue.length === 0) return;
    const endpoint = this.endpoint;
    const headers = this.headers;
    const work = (async () => {
      while (this.queue.length > 0) {
        const batch = this.queue.splice(0, TRACE_BATCH_SIZE);
        const spans = batch.map((span) => ({
          traceId: runTraceId(this.identity.runId),
          spanId: span.spanId,
          ...(span.parentSpanId ? { parentSpanId: span.parentSpanId } : {}),
          name: traceString(span.name),
          kind: 1,
          startTimeUnixNano: unixNano(span.startTime),
          endTimeUnixNano: unixNano(span.endTime),
          attributes: typedAttributes(traceAttributes(this.identity, {
            "shiba.span.kind": span.kind,
            "langfuse.observation.type": langfuseObservationType(span.kind),
            ...(span.attributes ?? {}),
          })),
          ...(span.ok !== undefined ? { status: { code: span.ok ? 1 : 2 } } : {}),
        }));
        await deliver("otlp", endpoint, JSON.stringify({ resourceSpans: [{
          resource: { attributes: attributes({ "service.name": "shiba", "service.version": this.version }) },
          scopeSpans: [{ scope: { name: "shiba.runs", version: "1" }, spans }],
        }] }), headers);
      }
    })().catch(() => undefined).finally(() => {
      this.draining = null;
    });
    this.draining = work;
    try {
      this.waitUntil?.(work);
    } catch {
    }
  }

  async flush(): Promise<void> {
    for (;;) {
      const draining = this.draining;
      if (!draining) return;
      await draining;
    }
  }
}

export function createRunTracer(
  env: Env,
  identity: RunTraceIdentity,
  waitUntil?: (promise: Promise<unknown>) => void,
): RunTracer {
  return new OtlpRunTracer(env, identity, waitUntil);
}

async function emit(env: Env, observation: Observation): Promise<void> {
  try {
    const sentry = sentryDestination(env), posthog = posthogDestination(env), otlp = metricDestination(env);
    if (!sentry && !posthog && !otlp) return;
    const now = Date.now();
    const id = crypto.randomUUID();
    const tags = { source: observation.source, event: observation.event, schema: "1" };
    const release = env.CF_VERSION_METADATA?.id;
    const version = release && /^[a-f0-9-]{36}$/i.test(release) ? release : "unknown";
    const jobs: Promise<void>[] = [];
    const isError = observation.event === "error" || observation.event === "run.failed" || observation.event.startsWith("dashboard.") && observation.event !== "dashboard.opened";
    if (sentry && isError) {
      const eventId = id.replaceAll("-", "");
      const payload = JSON.stringify({
        event_id: eventId, timestamp: now / 1000, platform: "javascript", level: "error", release: version,
        environment: "self-hosted", tags,
        exception: { values: [{ type: observation.errorKind, value: `Shiba ${observation.source} failure (details withheld).` }] },
        fingerprint: ["shiba", observation.source, observation.event, observation.errorKind],
      });
      const envelope = `${JSON.stringify({ event_id: eventId, sent_at: new Date(now).toISOString() })}\n${JSON.stringify({ type: "event", length: new TextEncoder().encode(payload).byteLength })}\n${payload}\n`;
      jobs.push(deliver("sentry", sentry.endpoint, envelope, {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${sentry.key}, sentry_client=shiba/1`,
      }));
    }
    // Only explicit lifecycle events; never autocapture, profiles, URLs or stable user identifiers.
    if (posthog && (observation.source === "run" || observation.event === "dashboard.opened")) {
      jobs.push(deliver("posthog", posthog, JSON.stringify({
        api_key: env.POSTHOG_API_KEY, event: `shiba.${observation.event}`, timestamp: new Date(now).toISOString(),
        properties: { ...tags, release: version, distinct_id: id, $process_person_profile: false, $geoip_disable: true },
      }), { "Content-Type": "application/json" }));
    }
    if (otlp) {
      try {
        const headers = otlpHeaders(env.OTEL_EXPORTER_OTLP_HEADERS);
        jobs.push(deliver("otlp", otlp, JSON.stringify({ resourceMetrics: [{
          resource: { attributes: attributes({ "service.name": "shiba", "service.version": version }) },
          scopeMetrics: [{ scope: { name: "shiba.lifecycle", version: "1" }, metrics: [{
            name: "shiba.lifecycle.events", unit: "{event}",
            sum: { aggregationTemporality: 1, isMonotonic: true, dataPoints: [{
              attributes: attributes(tags), asInt: "1",
              startTimeUnixNano: (BigInt(now - 1) * 1_000_000n).toString(), timeUnixNano: (BigInt(now) * 1_000_000n).toString(),
            }] },
          }] }],
        }] }), headers));
      } catch { console.warn("Optional otlp configuration is invalid."); }
    }
    await Promise.allSettled(jobs);
  } catch { console.warn("Optional observability delivery failed."); }
}

export function reportError(env: Env, source: ErrorSource, error: unknown): Promise<void> {
  const errorKind = error instanceof TypeError ? "TypeError" : error instanceof RangeError ? "RangeError" :
    error instanceof SyntaxError ? "SyntaxError" : "Error";
  return emit(env, { event: "error", source, errorKind });
}

export function recordRunOutcome(env: Env, outcome: RunOutcome): Promise<void> {
  return emit(env, { event: `run.${outcome}`, source: "run", errorKind: "Error" });
}

export function recordDashboardObservation(env: Env, observation: DashboardObservation): Promise<void> {
  return emit(env, { event: observation.event, source: "dashboard", errorKind: "Error" });
}

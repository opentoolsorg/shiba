import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { createRunTracer, observabilityStatus, recordDashboardObservation, recordRunOutcome, reportError } from "../src/observability.js";
import { runTraceSpanId } from "../src/run-trace.js";

const enabled: Partial<Env> = {
  SHIBA_ERROR_REPORTING: "sentry", SENTRY_DSN: "https://publickey@errors.example.test/team/42",
  SHIBA_ANALYTICS: "posthog", POSTHOG_HOST: "https://analytics.example.test", POSTHOG_API_KEY: "project-key",
  SHIBA_OPEN_TELEMETRY: "1", OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: "https://metrics.example.test/v1/metrics", OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "https://traces.example.test/v1/traces",
  OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Bearer%20collector-key",
};
const env = (settings: Partial<Env> = {}) => settings as Env;
const setup = () => {
  const fetcher = vi.fn().mockImplementation(async () => new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
};
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("optional outbound observability", () => {
  it("is silent by default and credentials alone do not enable outbound traffic", async () => {
    const fetcher = setup();
    const credentials = env({ ...enabled, SHIBA_ERROR_REPORTING: undefined, SHIBA_ANALYTICS: undefined, SHIBA_OPEN_TELEMETRY: undefined });
    expect(observabilityStatus(env())).toEqual({ errors: false, analytics: false, metrics: false, traces: false });
    await reportError(credentials, "worker", new Error("private prompt"));
    await recordRunOutcome(credentials, "completed");
    await recordDashboardObservation(credentials, { event: "dashboard.opened" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects invalid, non-HTTPS and incomplete destinations", async () => {
    const fetcher = setup();
    for (const bad of ["bad", "http://private.test", "https://user:pass@private.test", "https://private.test/?token=secret"]) {
      const settings = env({ ...enabled, SENTRY_DSN: bad, POSTHOG_HOST: bad, OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: bad, OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: bad });
      expect(observabilityStatus(settings)).toEqual({ errors: false, analytics: false, metrics: false, traces: false });
      await reportError(settings, "worker", new Error());
    }
    expect(observabilityStatus(env({ SHIBA_ANALYTICS: "posthog", SHIBA_ERROR_REPORTING: "sentry", SHIBA_OPEN_TELEMETRY: "1" })))
      .toEqual({ errors: false, analytics: false, metrics: false, traces: false });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sends a Sentry envelope with only fixed fields, not secrets, code or error context", async () => {
    const fetcher = setup();
    const privateError = Object.assign(new TypeError("alice@example.test prompt=private-code secret-value"), {
      name: "secret-name", cause: { authorization: "Bearer private-key" }, user: "alice",
    });
    privateError.stack = "at privateCustomerFunction (/repo/customer.ts:1:1)";
    await reportError(env(enabled), "worker", privateError);
    expect(fetcher).toHaveBeenCalledTimes(2); // Sentry error and OTLP counter, no analytics error autocapture.
    const sentry = fetcher.mock.calls.find(([url]) => String(url).includes("/envelope/"));
    expect(sentry).toBeDefined();
    if (!sentry) throw new Error("Missing Sentry envelope");
    const [url, request] = sentry;
    expect(String(url)).toBe("https://errors.example.test/team/api/42/envelope/");
    expect(request.headers["X-Sentry-Auth"]).toContain("sentry_key=publickey");
    const [header, item, payload] = request.body.split("\n").map((line: string) => line ? JSON.parse(line) : null);
    expect(header.event_id).toMatch(/^[a-f0-9]{32}$/);
    expect(item).toEqual({ type: "event", length: new TextEncoder().encode(request.body.split("\n")[2]).byteLength });
    expect(payload.exception.values).toEqual([{ type: "TypeError", value: "Shiba worker failure (details withheld)." }]);
    expect(payload.fingerprint).toEqual(["shiba", "worker", "error", "TypeError"]);
    const serialized = JSON.stringify(fetcher.mock.calls);
    for (const secret of ["alice", "private-code", "secret-value", "secret-name", "private-key", "customer.ts", "privateCustomerFunction"]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("exports OTLP/HTTP delta lifecycle counters and anonymous PostHog events", async () => {
    const fetcher = setup();
    await recordRunOutcome(env(enabled), "completed");
    expect(fetcher).toHaveBeenCalledTimes(2);
    const posthog = fetcher.mock.calls.find(([url]) => String(url).includes("analytics"));
    if (!posthog) throw new Error("Missing PostHog event");
    expect(String(posthog[0])).toBe("https://analytics.example.test/i/v0/e/");
    const product = JSON.parse(posthog[1].body);
    expect(product).toMatchObject({ api_key: "project-key", event: "shiba.run.completed", properties: {
      source: "run", event: "run.completed", $process_person_profile: false, $geoip_disable: true,
    } });
    expect(product.properties.distinct_id).toMatch(/^[a-f0-9-]{36}$/);
    const otlp = fetcher.mock.calls.find(([url]) => String(url).includes("metrics"));
    if (!otlp) throw new Error("Missing OTLP metric");
    expect(otlp[1].headers.get("Authorization")).toBe("Bearer collector-key");
    const metric = JSON.parse(otlp[1].body).resourceMetrics[0].scopeMetrics[0].metrics[0];
    expect(metric).toMatchObject({ name: "shiba.lifecycle.events", sum: { aggregationTemporality: 1, isMonotonic: true } });
    expect(metric.sum.dataPoints[0]).toMatchObject({ asInt: "1", timeUnixNano: expect.stringMatching(/^\d{19}$/) });
    await recordRunOutcome(env(enabled), "completed");
    const products = fetcher.mock.calls.filter(([url]) => String(url).includes("analytics")).map(([, req]) => JSON.parse(req.body));
    expect(products[0].properties.distinct_id).not.toBe(products[1].properties.distinct_id);
  });

  it("reports run failures and dashboard failures but not normal outcomes to Sentry", async () => {
    const fetcher = setup();
    await recordRunOutcome(env(enabled), "failed");
    await recordRunOutcome(env(enabled), "cancelled");
    await recordDashboardObservation(env(enabled), { event: "dashboard.render_error" });
    await recordDashboardObservation(env(enabled), { event: "dashboard.opened" });
    expect(fetcher.mock.calls.filter(([url]) => String(url).includes("envelope"))).toHaveLength(2);
    expect(fetcher.mock.calls.filter(([url]) => String(url).includes("analytics"))).toHaveLength(3);
  });

  it("bounds deliveries, refuses redirects, and never logs sensitive provider failures", async () => {
    const fetcher = setup().mockRejectedValue(new Error("collector-secret"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(reportError(env(enabled), "queue", "private exception")).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [, request] of fetcher.mock.calls) {
      expect(request.redirect).toBe("manual");
      expect(request.signal).toBeInstanceOf(AbortSignal);
    }
    expect(JSON.stringify(warn.mock.calls)).not.toContain("collector-secret");
    fetcher.mockResolvedValue(new Response("private collector response", { status: 429 }));
    await recordRunOutcome(env(enabled), "completed");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("private collector response");
  });

  it("isolates malformed exporter auth configuration from other adapters", async () => {
    const fetcher = setup();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await recordRunOutcome(env({ ...enabled, OTEL_EXPORTER_OTLP_HEADERS: "Authorization=%invalid" }), "completed");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0]?.[0])).toContain("analytics");
  });

  it("does not reuse configuration across deployments in one isolate", async () => {
    const fetcher = setup();
    await recordRunOutcome(env(enabled), "completed");
    fetcher.mockClear();
    await recordRunOutcome(env(), "completed");
    expect(fetcher).not.toHaveBeenCalled();
  });
});


describe("run trace export", () => {
  const approvalId = "123e4567-e89b-42d3-a456-426614174000";
  const runId = `agent-tool:${approvalId}`;
  const inputHash = "a".repeat(64);
  const traceEnv = () => env({ SHIBA_OPEN_TELEMETRY: "1", OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "https://traces.example.test/v1/traces" });
  const spansFrom = (fetcher: ReturnType<typeof setup>) => fetcher.mock.calls.flatMap(([, request]) =>
    JSON.parse(request.body).resourceSpans[0].scopeSpans[0].spans);
  const attributeMap = (span: { attributes: { key: string; value: Record<string, unknown> }[] }) => Object.fromEntries(
    span.attributes.map(({ key, value }) => [key, value.stringValue ?? value.intValue ?? value.doubleValue ?? value.boolValue]),
  );

  it("exports Langfuse-compatible OTLP/JSON spans with run, approval and hash wiring", async () => {
    const fetcher = setup();
    const waits: Promise<unknown>[] = [];
    const tracer = createRunTracer(traceEnv(), { runId, approvalId, inputHash }, (promise) => waits.push(promise));
    const root = tracer.start("run", "shiba.run", { "shiba.runtime": "sandbox", "gen_ai.request.model": "google/gemini-test" }, undefined, 1_000);
    tracer.record({
      kind: "approval", name: "approval.decided", startTime: 900, endTime: 1_000,
      ...(root ? { parentSpanId: root } : {}), ok: true,
      attributes: { "shiba.approval_status": "approved" },
    });
    tracer.record({
      kind: "model", name: "model.opencode", startTime: 1_100, endTime: 1_300,
      parentSpanId: runTraceSpanId(runId, "tool", "tool.delegate_coding_task"),
      attributes: { "gen_ai.request.model": "google/gemini-test", "gen_ai.usage.input_tokens": 12, "gen_ai.usage.output_tokens": 7 },
    });
    tracer.end(root, { endTime: 1_500, ok: true, attributes: { "shiba.run_status": "completed" } });
    await tracer.flush();
    expect(waits.length).toBeGreaterThan(0);
    expect(fetcher).toHaveBeenCalled();
    for (const [url, request] of fetcher.mock.calls) {
      expect(String(url)).toBe("https://traces.example.test/v1/traces");
      expect(request.headers.get("Content-Type")).toBe("application/json");
      expect(request.redirect).toBe("manual");
    }
    const spans = spansFrom(fetcher);
    const runSpan = spans.find((span: { name: string }) => span.name === "shiba.run");
    const approvalSpan = spans.find((span: { name: string }) => span.name === "approval.decided");
    const modelSpan = spans.find((span: { name: string }) => span.name === "model.opencode");
    expect(runSpan).toBeDefined();
    expect(approvalSpan).toBeDefined();
    expect(modelSpan).toBeDefined();
    expect(runSpan.traceId).toBe(approvalId.replaceAll("-", ""));
    expect(approvalSpan.traceId).toBe(runSpan.traceId);
    expect(modelSpan.traceId).toBe(runSpan.traceId);
    expect(runSpan.spanId).toBe(runTraceSpanId(runId, "run", "shiba.run"));
    expect(approvalSpan.parentSpanId).toBe(runSpan.spanId);
    expect(modelSpan.parentSpanId).toBe(runTraceSpanId(runId, "tool", "tool.delegate_coding_task"));
    const runAttrs = attributeMap(runSpan);
    const approvalAttrs = attributeMap(approvalSpan);
    const modelAttrs = attributeMap(modelSpan);
    expect(runAttrs).toMatchObject({
      run_id: runId,
      approval_id: approvalId,
      input_hash: inputHash,
      "shiba.run_id": runId,
      "shiba.approval_id": approvalId,
      "shiba.input_hash": inputHash,
      "langfuse.trace.name": "shiba.run",
      "langfuse.observation.type": "agent",
    });
    expect(approvalAttrs["langfuse.observation.type"]).toBe("event");
    expect(modelAttrs).toMatchObject({
      "langfuse.observation.type": "generation",
      "gen_ai.usage.input_tokens": "12",
      "gen_ai.usage.output_tokens": "7",
    });
    expect(runSpan.startTimeUnixNano).toBe("1000000000");
    expect(runSpan.endTimeUnixNano).toBe("1500000000");
    expect(runSpan.status).toEqual({ code: 1 });
  });

  it("redacts free text and secret-bearing attributes from spans", async () => {
    const fetcher = setup();
    const tracer = createRunTracer(traceEnv(), { runId, approvalId, inputHash });
    tracer.event("tool", "tool.free text private prompt", {
      "shiba.tool_name": "private prompt with spaces",
      authorization: "Bearer collector-key",
      "shiba.note": "sk-live-secret-value",
    });
    await tracer.flush();
    const serialized = JSON.stringify(fetcher.mock.calls);
    for (const secret of ["private prompt with spaces", "Bearer collector-key", "sk-live-secret-value", "authorization"]) {
      expect(serialized).not.toContain(secret);
    }
    const [span] = spansFrom(fetcher);
    expect(span.name).toBe("[redacted]");
    expect(attributeMap(span)["shiba.tool_name"]).toBe("[redacted]");
  });

  it("is fire-and-forget when the collector hangs or fails", async () => {
    let release!: (response: Response) => void;
    const fetcher = vi.fn().mockImplementation(() => new Promise<Response>((resolve) => { release = resolve; }));
    vi.stubGlobal("fetch", fetcher);
    const tracer = createRunTracer(traceEnv(), { runId, approvalId, inputHash });
    const started = Date.now();
    tracer.event("effect", "effect.pull_request_publish", { "shiba.effect": "pull_request_publish" });
    expect(Date.now() - started).toBeLessThan(50);
    expect(fetcher).toHaveBeenCalledTimes(1);
    release(new Response("collector secret", { status: 500 }));
    await expect(tracer.flush()).resolves.toBeUndefined();
    fetcher.mockRejectedValueOnce(new Error("collector secret"));
    tracer.event("effect", "effect.pull_request_publish");
    await expect(tracer.flush()).resolves.toBeUndefined();
  });

  it("bounds queued spans and drops overflow instead of failing the run path", async () => {
    let release!: (response: Response) => void;
    const fetcher = vi.fn().mockImplementation(() => new Promise<Response>((resolve) => { release = resolve; }));
    vi.stubGlobal("fetch", fetcher);
    const tracer = createRunTracer(traceEnv(), { runId, approvalId, inputHash });
    for (let index = 0; index < 170; index += 1) tracer.event("tool", `tool.call_${index}`);
    expect(tracer.droppedSpans).toBeGreaterThan(0);
    expect(170 - tracer.droppedSpans).toBeLessThanOrEqual(160);
    fetcher.mockImplementation(async () => new Response(null, { status: 200 }));
    release(new Response(null, { status: 200 }));
    await expect(tracer.flush()).resolves.toBeUndefined();
  });

  it("uses the same HTTPS destination guard and never enables traces from headers alone", async () => {
    const fetcher = setup();
    for (const bad of ["bad", "http://traces.example.test/v1/traces", "https://user:pass@traces.example.test/v1/traces", "https://traces.example.test/v1/traces?token=secret"]) {
      const settings = env({ SHIBA_OPEN_TELEMETRY: "1", OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: bad, OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Bearer%20collector-key" });
      expect(observabilityStatus(settings).traces).toBe(false);
      createRunTracer(settings, { runId, approvalId }).event("run", "shiba.run");
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetcher).not.toHaveBeenCalled();
    expect(observabilityStatus(env({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "https://traces.example.test/v1/traces" })).traces).toBe(false);
  });
});

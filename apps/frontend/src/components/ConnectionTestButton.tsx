import { useEffect, useRef, useState, type JSX } from "react";
import { connectionTestResultSchema, type ConnectionTestResult } from "@shiba/shared";

type TestState = { kind: "idle" } | { kind: "pending" } | { kind: "done"; result: ConnectionTestResult };

const OUTCOME: Record<ConnectionTestResult["status"], string> = {
  passed: "Connection works",
  failed: "Connection failed",
  unsupported: "Test unavailable",
};

/**
 * "Test connection": asks the Worker for one live, read-only check and shows the
 * outcome, time and plain-language reason. Never claims success on a malformed reply.
 */
export function ConnectionTestButton({
  endpoint,
  body,
  name,
  className,
}: {
  endpoint: string;
  body?: Record<string, string>;
  /** Human name of the connection, used in the accessible label. */
  name: string;
  className: string;
}): JSX.Element {
  const [state, setState] = useState<TestState>({ kind: "idle" });
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const run = async () => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setState({ kind: "pending" });
    let result: ConnectionTestResult;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });
      const parsed = connectionTestResultSchema.safeParse(await response.json().catch(() => null));
      result = parsed.success
        ? parsed.data
        : { ok: false, status: "failed", checkedAt: Date.now(), detail: "The connection test could not be completed. Try again shortly." };
    } catch {
      if (controller.signal.aborted) return;
      result = { ok: false, status: "failed", checkedAt: Date.now(), detail: "The connection test could not reach Shiba. Try again shortly." };
    }
    if (!controller.signal.aborted) setState({ kind: "done", result });
  };
  const result = state.kind === "done" ? state.result : null;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <button
        type="button"
        className={className}
        aria-label={`Test connection to ${name}`}
        disabled={state.kind === "pending"}
        onClick={() => {
          void run();
        }}
      >
        {state.kind === "pending" ? "Testing…" : "Test connection"}
      </button>
      <p role="status" className={`max-w-sm break-words text-[12px] ${result && !result.ok ? "text-[var(--destructive)]" : "text-[var(--muted-foreground-2)]"}`}>
        {state.kind === "pending" ? `Testing ${name}…` : null}
        {result ? (
          <>
            <span className="font-semibold">{OUTCOME[result.status]}</span>
            {" · "}
            <time dateTime={new Date(result.checkedAt).toISOString()}>{new Date(result.checkedAt).toLocaleTimeString()}</time>
            {" · "}
            {result.detail}
          </>
        ) : null}
      </p>
    </div>
  );
}

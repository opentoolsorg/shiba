import { cyrb53 } from "./security.js";

export type RunTraceKind = "run" | "approval" | "tool" | "model" | "effect";

function normalizedHex32(value: string): string | null {
  const compact = value.trim().toLowerCase().replaceAll("-", "");
  return /^[0-9a-f]{32}$/.test(compact) ? compact : null;
}

export function runTraceId(runId: string): string {
  const identity = runId.startsWith("agent-tool:") ? runId.slice("agent-tool:".length) : runId;
  const direct = normalizedHex32(identity);
  if (direct) return direct;
  return `${cyrb53(runId, 17)}${cyrb53(runId, 18)}${cyrb53(runId, 19)}`.slice(0, 32);
}

export function runTraceSpanId(runId: string, kind: RunTraceKind, name: string, ordinal = 0): string {
  return `${cyrb53(`${runId}\n${kind}\n${name}\n${ordinal}`, 23)}${cyrb53(`${runId}\n${kind}\n${name}\n${ordinal}`, 24)}`.slice(0, 16);
}

import { isActiveStatus, type DelegatedRun } from "@shiba/shared";
import type { V1Context } from "./context.js";

/** Metadata only: never project durable artifact bodies or storage keys. */
export function runDeliverableFields(run: DelegatedRun) {
  return {
    ...(run.expectedDeliverables !== undefined ? { expectedDeliverables: [...run.expectedDeliverables] } : {}),
    ...(run.deliverables !== undefined ? { deliverables: run.deliverables.map((item) => ({
      path: item.path, mediaType: item.mediaType, bytes: item.bytes, sha256: item.sha256,
      ...(item.artifactId ? { artifactId: item.artifactId } : {}),
      ...(item.version ? { version: item.version } : {}),
      ...(item.sourceRunId ? { sourceRunId: item.sourceRunId } : {}),
      ...(item.provenance ? { provenance: item.provenance } : {}),
      ...(item.review ? { review: item.review } : {}),
    })) } : {}),
  };
}

export function runStatus(run: DelegatedRun): "queued" | "running" | "completed" | "cancelled" | "failed" {
  switch (run.status) {
    case "pending": return "queued";
    case "running": return "running";
    case "completed": return "completed";
    case "cancelled": case "aborted": return "cancelled";
    default: return "failed";
  }
}

export async function readRun(ctx: Pick<V1Context, "forward">, id: string): Promise<DelegatedRun | Response> {
  const response = await ctx.forward("GET", `/api/runs/${encodeURIComponent(id)}`);
  if (!response.ok) return response;
  return (await response.json() as { run: DelegatedRun }).run;
}

export function runMessages(run: DelegatedRun) {
  const messages = [{ id: `${run.runId}:user`, threadId: run.runId, runId: run.runId,
    role: "user", kind: "chat", content: run.task, createdAt: new Date(run.createdAt).toISOString() }];
  if (run.summary) messages.push({ id: `${run.runId}:assistant`, threadId: run.runId, runId: run.runId,
    role: "assistant", kind: "chat", content: run.summary, createdAt: new Date(run.updatedAt).toISOString() });
  return messages;
}

export function runActivity(run: DelegatedRun) {
  // Pipeline milestones are the only activity persisted by the current registry.
  return (run.signals ?? []).map((signal, index) => ({ kind: "tool" as const,
    id: `${run.runId}:signal:${index}`, threadId: run.runId, runId: run.runId,
    toolName: signal.kind, status: "completed", createdAt: new Date(signal.at).toISOString(),
    description: signal.kind }));
}

/** Read every visible run through the DO's explicit offset pages; aggregates must never consume a truncated first page as complete. */
export async function readAllRuns(ctx: Pick<V1Context, "forward">): Promise<DelegatedRun[] | Response> {
  const runs: DelegatedRun[] = [];
  for (let offset = 0, pages = 0; pages < 1000; pages += 1) {
    const response = await ctx.forward("GET", `/api/runs?offset=${offset}`);
    if (!response.ok) return response;
    const body = await response.json() as { runs?: DelegatedRun[]; hasMore?: boolean; nextOffset?: number };
    const page = Array.isArray(body.runs) ? body.runs : [];
    runs.push(...page);
    if (body.hasMore !== true) return runs;
    if (!Number.isInteger(body.nextOffset) || Number(body.nextOffset) <= offset) {
      return Response.json({ ok: false, error: "run_pagination_stalled" }, { status: 502 });
    }
    offset = Number(body.nextOffset);
  }
  return Response.json({ ok: false, error: "run_pagination_limit" }, { status: 502 });
}

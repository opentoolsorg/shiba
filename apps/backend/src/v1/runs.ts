import { isActiveStatus, type DelegatedRun } from "@shiba/shared";
import { z } from "zod";
import { publicRunMessage, runTimedOut } from "../public-error.js";
import type { V1Principal } from "../v1-auth.js";
import type { V1Context } from "./context.js";
import { pageAfter, pageLimit } from "./paging.js";
import { v1RunQueueBody } from "./run-intake.js";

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

const iso = (at: number) => new Date(at).toISOString();
const finishedAt = (run: DelegatedRun) => isActiveStatus(run.status) ? null : iso(run.updatedAt);

export function runState(threadId: string, run: DelegatedRun) {
  const messages = runMessages(run);
  return { runId: threadId, status: runStatus(run), finishedAt: finishedAt(run), ...runDeliverableFields(run),
    userMessage: messages[0]!, assistantMessage: messages[1] ?? null };
}

export function runRow(threadId: string, run: DelegatedRun) {
  const startedAt = run.signals?.find((signal) => signal.kind === "harness.started")?.at;
  return { id: threadId, threadId, status: runStatus(run), ...runDeliverableFields(run),
    createdAt: iso(run.createdAt), startedAt: startedAt !== undefined ? iso(startedAt) : null, finishedAt: finishedAt(run) };
}

/** Why a run failed, in words for a person; null when it did not fail. */
export function runFailure(run: DelegatedRun) {
  if (runStatus(run) !== "failed") return null;
  return { code: run.errorCode ?? "unknown", message: publicRunMessage(run) ?? "Sorry, an error occurred", timedOut: runTimedOut(run) };
}

export function activityBounds(run: DelegatedRun) {
  const items = runActivity(run);
  const firstActivityAt = items[0]?.createdAt ?? null;
  const lastActivityAt = items.at(-1)?.createdAt ?? null;
  const durationMs = firstActivityAt && lastActivityAt ? Math.max(0, Date.parse(lastActivityAt) - Date.parse(firstActivityAt)) : null;
  return { firstActivityAt, lastActivityAt, durationMs };
}

export function activityPage(run: DelegatedRun, query: { limit?: string | undefined; cursor?: string | undefined; pagination?: string | undefined }) {
  const limit = pageLimit(query.limit ?? "100");
  if (limit === null || (query.pagination !== undefined && query.pagination !== "cursor")) return "invalid_request";
  const paged = pageAfter(runActivity(run), query.cursor ?? null, limit, (item) => item.id);
  if (!paged) return "invalid_cursor";
  return { items: paged.page, hasMore: paged.nextCursor !== null, nextCursor: paged.nextCursor,
    activitySpanDurationMs: activityBounds(run).durationMs, activeDurationMs: null, activeDurationProvenance: "unknown" as const };
}

/** The body of a stop or a retry. */
export const runActionSchema = z.looseObject({
  clientOperationId: z.string().max(64).refine((id) => id.trim() !== "").optional(),
});

export const idempotencyKeySchema = z.string().max(128).refine((key) => key.trim() !== "").optional();

/** The queue request that starts the same task again. */
export function retryRequest(principal: V1Principal, threadId: string, run: DelegatedRun, key: string | undefined) {
  return v1RunQueueBody(principal, {
    repoUrl: run.repoUrl,
    task: run.task,
    baseBranch: run.baseBranch,
    publishPullRequest: run.publishPullRequest,
    ...(run.route
      ? { harness: run.route.harness, codingModel: run.route.modelId, connectionId: run.route.connectionId }
      : {}),
    ...(run.route?.reasoningEffort ? { reasoningEffort: run.route.reasoningEffort } : {}),
    ...(run.runSetup === true ? { runSetup: true } : {}),
    ...(run.attachments?.length ? { attachments: run.attachments } : {}),
    ...(run.authAccount ? { authAccount: run.authAccount } : {}),
    ...(run.runtime ? { runtime: run.runtime } : {}),
    ...(run.targetMachineId ? { targetMachineId: run.targetMachineId } : {}),
    ...(run.testCommand ? { testCommand: run.testCommand } : {}),
    ...(run.expectedDeliverables !== undefined ? { expectedDeliverables: [...run.expectedDeliverables] } : {}),
    ...(key ? { commandId: `v1:retry:${threadId}:${key}` } : {}),
  });
}

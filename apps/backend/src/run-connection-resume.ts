/**
 * Resume one app-tool call a run paused on.
 *
 * The paused call lives in its `connect_app` question block, which the store
 * holds as the single durable record: the block freezes the request (employee,
 * action, exact arguments) and its status is the pause state. Resuming re-enters
 * the normal employee dispatch, so the current employee version, grants,
 * connection generation and level apply again. On Ask, a write becomes a fresh
 * exact-payload approval. On Auto, it runs. A write that already ran returns its
 * recorded receipt instead of running twice.
 */
import type { Env } from "./env.js";
import { dispatchEmployeeToolForPrincipal } from "./employee-tool-routes.js";
import { resolveEmployeeRunToolContext } from "./employee-run-tools.js";
import { getUiBlock, listUiBlocks } from "./ui-block-store.js";

export type RunConnectionResumeOutcome =
  | { status: "pending_connection"; pauseId: string; resourceId: string }
  | { status: "awaiting_approval"; pauseId: string; approvalId?: string }
  | { status: "completed"; pauseId: string; replayed: boolean }
  | { status: "unknown"; pauseId: string }
  | { status: "not_pending"; pauseId: string; pauseStatus: "answered" | "cancelled" }
  | { status: "failed"; pauseId: string; code: string };

export interface RunConnectionPauseSummary {
  pauseId: string;
  resourceId: string;
  action: string;
  employeeId: string;
  status: "pending" | "answered" | "cancelled";
}

/** Pending or recent connect cards for one run, newest first. */
export async function listRunConnectionPauses(env: Env, input: { ownerId: string; runId: string }): Promise<RunConnectionPauseSummary[]> {
  const blocks = await listUiBlocks(env, input.ownerId, input.runId, true);
  return blocks.flatMap((question) => {
    if (question.block?.type !== "connect_app") return [];
    return [{ pauseId: question.block.id, resourceId: question.block.providerKey, action: question.block.action,
      employeeId: question.block.employeeId, status: question.status }];
  });
}

export async function resumeRunConnectionPause(env: Env, input: {
  ownerId: string; runId: string; blockId: string;
}): Promise<RunConnectionResumeOutcome | null> {
  const question = await getUiBlock(env, input.ownerId, input.runId, input.blockId);
  if (question?.block?.type !== "connect_app") return null;
  const block = question.block;
  if (question.status !== "pending") {
    return { status: "not_pending", pauseId: block.id, pauseStatus: question.status === "cancelled" ? "cancelled" : "answered" };
  }
  let frozen: unknown;
  try { frozen = JSON.parse(block.frozenArguments); } catch { frozen = null; }
  if (!frozen || typeof frozen !== "object" || Array.isArray(frozen)) {
    return { status: "failed", pauseId: block.id, code: "paused_call_unreadable" };
  }
  const context = await resolveEmployeeRunToolContext(env, block.employeeId, block.orgId, input.ownerId, input.runId);
  if (!context) return { status: "failed", pauseId: block.id, code: "run_context_unavailable" };
  const response = await dispatchEmployeeToolForPrincipal(env, block.employeeId, context.principal, block.action,
    frozen as Record<string, unknown>, input.runId, undefined, undefined, undefined, { turnId: `pause:${block.id}` });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    if (body.error === "run_needs_app_connection") {
      return { status: "pending_connection", pauseId: block.id, resourceId: block.providerKey };
    }
    return { status: "failed", pauseId: block.id, code: typeof body.error === "string" ? body.error : `resume_failed_${response.status}` };
  }
  if (body.status === "pending_approval" || body.status === "approved") {
    const approvalId = typeof body.approvalId === "string" ? body.approvalId : undefined;
    return { status: "awaiting_approval", pauseId: block.id, ...(approvalId ? { approvalId } : {}) };
  }
  // A refused or unconfirmed action must not read as completed.
  const result = body.result as { isError?: boolean; _meta?: Record<string, { status?: string; replayed?: boolean } | undefined> } | undefined;
  const receipt = result?._meta?.["com.shiba/invocation"];
  if (receipt?.status === "unknown_outcome" || receipt?.status === "in_progress") return { status: "unknown", pauseId: block.id };
  if (result?.isError || receipt?.status === "failed" || receipt?.status === "denied") return { status: "failed", pauseId: block.id, code: "app_action_failed" };
  return { status: "completed", pauseId: block.id, replayed: Boolean(body.replayed) || receipt?.replayed === true };
}


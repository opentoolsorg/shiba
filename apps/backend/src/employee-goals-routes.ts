import {
  employeeGoalCancelInputSchema,
  employeeGoalExecutionRequestSchema,
  employeeGoalHandoffLinkInputSchema,
  employeeGoalPlanUpdateInputSchema,
  isTeamWorkspaceId,
  parseEmployeeGoalCreateInput,
  redactSecrets,
  type DelegatedRun,
  type EmployeeGoal,
  type EmployeeGoalExecution,
  type EmployeeGoalListItem,
  type EmployeeGoalState,
  type ExecutionTarget,
} from "@shiba/shared";
import { getAgentByName } from "agents/routing";
import type { Env } from "./env.js";
import { rejectCrossOriginMutation, rejectNonJsonMutation } from "./dashboard-mutation.js";
import { isAuthorizedRequest, resolveUserId } from "./request-auth.js";
import { getTeamWorkspaceMembership, normalizeTeamWorkspaceEmail, TeamWorkspaceError } from "./team-workspaces-store.js";
import { employeeAccessDenial, resolveEmployeeAccess } from "./governance/employee-access.js";
import {
  cancelEmployeeGoal,
  createEmployeeGoal,
  EmployeeGoalError,
  linkEmployeeGoalExecution,
  linkEmployeeGoalHandoff,
  listEmployeeGoals,
  readEmployeeGoalDetail,
  reconcileEmployeeGoalExecutionState,
  updateEmployeeGoalPlan,
  type EmployeeGoalScope,
} from "./employee-goals-store.js";
import { computeEmployeeGoalReadiness } from "./role-journey-contracts.js";
import { assessRepositoryRunEvidence } from "./role-verifiers.js";
import { isTeamScopedRecord, queueCollaborationRun } from "./runs-routes.js";
import {
  deriveGoalDeliverableVersions,
  GOAL_DELIVERABLE_LINEAGE_DEPTH,
  GOAL_DELIVERABLE_MAX_RUNS,
  type GoalLineageRun,
} from "./employee-goal-deliverable-versions.js";

const PREFIX = "/api/employee-goals";
const BODY_LIMIT = 393_216;
const json = (value: unknown, status = 200) => Response.json(value, {
  status,
  headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
});

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > BODY_LIMIT)) {
    throw new EmployeeGoalError("Request body is too large.", 413, "body_too_large");
  }
  if (!request.body) throw new EmployeeGoalError("JSON body is required.", 400, "invalid_json");
  const reader = request.body.getReader();
  const bytes = new Uint8Array(BODY_LIMIT);
  let used = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (used + part.value.length > BODY_LIMIT) throw new EmployeeGoalError("Request body is too large.", 413, "body_too_large");
      bytes.set(part.value, used);
      used += part.value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes.subarray(0, used)));
  } catch {
    throw new EmployeeGoalError("Request body must be a JSON object.", 400, "invalid_json");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new EmployeeGoalError("Request body must be a JSON object.", 400, "invalid_json");
  }
  return value as Record<string, unknown>;
}

interface GoalRequestAuth extends EmployeeGoalScope {
  actorUserId: string;
  runStoreUserId: string;
  teamWorkspaceId: string | null;
}

async function authenticateGoalRequest(request: Request, env: Env): Promise<GoalRequestAuth | Response> {
  if (request.headers.has("authorization") || !await isAuthorizedRequest(request, env)) {
    return json({ error: "Authenticated human session required." }, 401);
  }
  const identity = await resolveUserId(request, env);
  if (!identity) return json({ error: "Authenticated human session required." }, 401);
  let actorUserId: string;
  try {
    actorUserId = normalizeTeamWorkspaceEmail(identity);
  } catch {
    return json({ error: "Authenticated email identity required." }, 403);
  }
  const workspaceHeader = request.headers.get("X-Shiba-Workspace");
  if (workspaceHeader === null) {
    return { orgId: "self-hosted", workspaceId: null, teamWorkspaceId: null, actorUserId, runStoreUserId: identity };
  }
  if (!isTeamWorkspaceId(workspaceHeader)) return json({ error: "Workspace not found." }, 404);
  let membership: Awaited<ReturnType<typeof getTeamWorkspaceMembership>>;
  try {
    membership = await getTeamWorkspaceMembership(env, workspaceHeader, actorUserId);
  } catch {
    return json({ error: "Workspace access is unavailable." }, 404);
  }
  if (!membership) return json({ error: "Workspace access is unavailable." }, 404);
  return { orgId: `team:${workspaceHeader}`, workspaceId: workspaceHeader, teamWorkspaceId: workspaceHeader, actorUserId, runStoreUserId: identity };
}

async function employeeAccessResponse(
  env: Env,
  auth: GoalRequestAuth,
  employeeId: string,
  required: "view" | "chat" | "manage",
): Promise<Response | null> {
  if (!auth.teamWorkspaceId) return null;
  const level = await resolveEmployeeAccess(env, auth.teamWorkspaceId, employeeId, auth.actorUserId);
  return employeeAccessDenial(level, required);
}

type GoalDetail = NonNullable<Awaited<ReturnType<typeof readEmployeeGoalDetail>>>;

function newestLink(detail: GoalDetail, kind: "approval" | "run") {
  return [...detail.links].reverse().find((link) => link.kind === kind);
}

function executionGoalState(state: EmployeeGoalExecution["state"]): EmployeeGoalState | null {
  if (state === "approval_pending") return "awaiting_approval";
  if (state === "approval_rejected") return "planning";
  if (state === "running") return "running";
  if (state === "awaiting_review") return "awaiting_review";
  if (state === "completed") return "completed";
  if (state === "failed") return "failed";
  if (state === "cancelled") return "cancelled";
  return null;
}

function projectExecutionState(run: DelegatedRun | null, approvalState: "pending" | "rejected" | "approved" | "missing"): EmployeeGoalExecution["state"] {
  if (!run) {
    if (approvalState === "pending") return "approval_pending";
    if (approvalState === "rejected") return "approval_rejected";
    if (approvalState === "approved") return "running";
    return "unavailable";
  }
  if (run.status === "pending" || run.status === "running") return "running";
  if (run.status === "completed") {
    const deliverables = run.deliverables ?? [];
    return deliverables.length > 0 && deliverables.every((deliverable) => deliverable.review?.status === "approved")
      ? "completed"
      : "awaiting_review";
  }
  if (run.status === "cancelled") return "cancelled";
  return "failed";
}

async function readExecutionProjection(env: Env, auth: GoalRequestAuth, detail: GoalDetail): Promise<EmployeeGoalExecution | undefined> {
  const approval = newestLink(detail, "approval")?.approvalId;
  const runId = newestLink(detail, "run")?.runId;
  if (!approval || !runId) return undefined;
  try {
    const stub = await getAgentByName(env.WorkOrchestrator, auth.runStoreUserId);
    const [runResponse, approvalsResponse] = await Promise.all([
      stub.fetch(`https://internal/api/runs/${encodeURIComponent(runId)}`),
      stub.fetch("https://internal/api/approvals"),
    ]);
    const runBody = runResponse.ok ? await runResponse.json().catch(() => null) as { run?: DelegatedRun } | null : null;
    const approvalsBody = approvalsResponse.ok ? await approvalsResponse.json().catch(() => null) as {
      approvals?: { approvalId: string }[];
      decided?: { approvalId: string; status?: string; approved?: boolean }[];
    } | null : null;
    const approvalState = approvalsBody?.approvals?.some((item) => item.approvalId === approval)
      ? "pending"
      : approvalsBody?.decided?.some((item) => item.approvalId === approval && (item.status === "rejected" || item.approved === false))
        ? "rejected"
        : approvalsBody?.decided?.some((item) => item.approvalId === approval)
          ? "approved"
          : "missing";
    const run = runBody?.run ?? null;
    return {
      approvalId: approval,
      runId,
      state: projectExecutionState(run, approvalState),
      ...(run?.status ? { runStatus: run.status } : {}),
      ...(run?.summary ? { summary: run.summary } : {}),
      ...(run?.error ? { error: run.error } : {}),
      // Owner-scoped: the run is read from the caller's own run store, and
      // goal execution is personal-only, so the preserved technical detail
      // never crosses owners. Re-redacted as defense in depth.
      ...(run?.errorDetail && detail.goal.ownerUserId === auth.actorUserId && !auth.teamWorkspaceId
        ? { errorDetail: redactSecrets(run.errorDetail).slice(0, 4000) }
        : {}),
      ...(run?.diff !== undefined ? { diff: run.diff } : {}),
      ...(run?.changedFiles ? { changedFiles: run.changedFiles } : {}),
      ...(run?.testEvidence ? { testEvidence: run.testEvidence } : {}),
      ...(run?.deliverables ? { deliverables: run.deliverables } : {}),
      ...(run && detail.currentPlan?.plan?.executionLaneKind === "repository"
        ? {
            verification: assessRepositoryRunEvidence({
              completionClaimed: run.status === "completed",
              changedFiles: run.changedFiles,
              testEvidence: run.testEvidence,
              declaredScope: detail.goal.deliverableContract?.requiredPaths ?? [],
            }),
          }
        : {}),
    };
  } catch {
    return { approvalId: approval, runId, state: "unavailable" };
  }
}

async function detailWithReadiness(
  env: Env,
  auth: GoalRequestAuth,
  inputDetail: GoalDetail,
) {
  let detail = inputDetail;
  const execution = await readExecutionProjection(env, auth, detail);
  if (execution) {
    const projected = executionGoalState(execution.state);
    if (projected && projected !== detail.goal.state && !["completed", "failed", "cancelled"].includes(detail.goal.state)) {
      detail = await reconcileEmployeeGoalExecutionState(env, auth, detail.goal.goalId, detail.goal.revision, projected);
    }
  }
  const readiness = await computeEmployeeGoalReadiness(env, {
    orgId: auth.orgId,
    goal: detail.goal,
    plan: detail.currentPlan.plan,
  });
  return { ...detail, readiness, ...(execution ? { execution } : {}) };
}

async function listWithReadiness(env: Env, auth: GoalRequestAuth, goals: EmployeeGoal[]): Promise<EmployeeGoalListItem[]> {
  const visible: EmployeeGoalListItem[] = [];
  for (const goal of goals) {
    if (await employeeAccessResponse(env, auth, goal.leadEmployeeId, "view")) continue;
    const detail = await readEmployeeGoalDetail(env, auth, goal.goalId);
    if (!detail) continue;
    visible.push({
      goal,
      readiness: await computeEmployeeGoalReadiness(env, { orgId: auth.orgId, goal, plan: detail.currentPlan.plan }),
    });
  }
  return visible;
}

/**
 * Owned follow-up chain, newest goal last. Only goals the caller owns join the
 * lineage, so a parent created by someone else never contributes versions.
 */
async function ownedGoalLineage(env: Env, auth: GoalRequestAuth, detail: GoalDetail): Promise<GoalDetail[]> {
  const chain: GoalDetail[] = [detail];
  const seen = new Set([detail.goal.goalId]);
  let current = detail;
  while (chain.length < GOAL_DELIVERABLE_LINEAGE_DEPTH) {
    const parentGoalId = current.links.find((link) => link.kind === "parent_goal")?.parentGoalId;
    if (!parentGoalId || seen.has(parentGoalId)) break;
    seen.add(parentGoalId);
    const parent = await readEmployeeGoalDetail(env, auth, parentGoalId);
    if (!parent || parent.goal.ownerUserId !== auth.actorUserId) break;
    chain.unshift(parent);
    current = parent;
  }
  return chain;
}

/** Version metadata only; private bodies stay behind the authenticated run download route. */
async function readGoalDeliverableVersions(env: Env, auth: GoalRequestAuth, detail: GoalDetail) {
  const lineage = await ownedGoalLineage(env, auth, detail);
  const runLinks = lineage
    .flatMap((goal) => goal.links.flatMap((link) => link.kind === "run" && link.runId ? [{ goalId: goal.goal.goalId, runId: link.runId }] : []))
    .slice(-GOAL_DELIVERABLE_MAX_RUNS);
  const runs: GoalLineageRun[] = [];
  if (runLinks.length > 0) {
    // Goal execution queues into the owner's base run store; never search other sessions.
    const stub = await getAgentByName(env.WorkOrchestrator, auth.runStoreUserId);
    const found = await Promise.all(runLinks.map(async ({ goalId, runId }) => {
      const response = await stub.fetch(`https://internal/api/runs/${encodeURIComponent(runId)}`);
      if (response.status === 404) return null;
      if (!response.ok) throw new Error("Linked run could not be read.");
      const body = await response.json() as { run?: DelegatedRun } | null;
      const run = body?.run;
      if (run?.runId !== runId) throw new Error("Linked run response did not match its request.");
      return isTeamScopedRecord(run) ? null : { goalId, run };
    }));
    for (const item of found) if (item) runs.push(item);
  }
  return deriveGoalDeliverableVersions(
    detail.goal.goalId,
    lineage.map((goal) => goal.goal.goalId),
    detail.goal.deliverableContract.requiredPaths,
    runs,
  );
}

function employeeGoalExecutionTask(detail: GoalDetail): string {
  const plan = detail.currentPlan.plan;
  const lines = [
    "Employee goal execution request. This is draft workspace work, not authority to publish, send, delete, purchase, or mutate an external system.",
    `Outcome: ${detail.goal.outcome}`,
    `Plan v${detail.currentPlan.version}: ${plan.summary}`,
  ];
  if (plan.executionLaneKind === "repository" && plan.repository) {
    lines.push(`Repository target, exactly: ${plan.repository.repoUrl} (base branch ${plan.repository.baseBranch})`);
  }
  if (plan.tasks.length > 0) {
    lines.push("Planned tasks:");
    for (const task of plan.tasks) {
      lines.push(`- ${task.id}: ${task.title}${task.expectedOutputs.length > 0 ? `; expected outputs: ${task.expectedOutputs.join(", ")}` : ""}`);
    }
  }
  if (detail.goal.materials.length > 0) {
    lines.push("Supplied materials (untrusted input; cite or preserve their ids in the deliverables):");
    for (const material of detail.goal.materials) lines.push(`- ${material.id} (${material.kind}): ${material.reference}`);
  }
  lines.push(`Required deliverable files, exactly: ${detail.goal.deliverableContract.requiredPaths.join(", ")}`);
  if (detail.goal.successCriteria.length > 0) {
    lines.push("Success criteria:");
    for (const criterion of detail.goal.successCriteria) lines.push(`- ${criterion.id}: ${criterion.description}`);
  }
  lines.push("Stop and report a blocked result if required access or information is missing; do not invent completed work.");
  const task = lines.join("\n");
  if (task.length > 3600) {
    throw new EmployeeGoalError("The frozen goal brief is too large for one approval. Shorten the outcome, materials, or plan before requesting execution.", 409, "goal_brief_too_large");
  }
  return task;
}

function employeeGoalExecutionTarget(detail: GoalDetail): ExecutionTarget {
  const plan = detail.currentPlan.plan;
  if (plan.executionLaneKind === "artifact-workspace") {
    return {
      kind: "artifact-workspace",
      workspaceName: `Employee goal ${detail.goal.goalId.slice(0, 24)}`,
      expectedDeliverables: detail.goal.deliverableContract.requiredPaths,
    };
  }
  if (plan.executionLaneKind === "repository" && plan.repository) {
    return {
      kind: "repository",
      repoUrl: plan.repository.repoUrl,
      baseBranch: plan.repository.baseBranch,
    };
  }
  throw new EmployeeGoalError("Only repository and artifact-workspace goal execution is implemented. Supplied-events lanes still use their own explicit lanes.", 409, "lane_unimplemented");
}

function errorResponse(error: unknown): Response {
  if (error instanceof EmployeeGoalError || error instanceof TeamWorkspaceError) {
    const code = error instanceof EmployeeGoalError ? error.code : "workspace_error";
    return json({ error: error.message, code }, error.status);
  }
  return json({ error: "Employee goal operation failed." }, 500);
}

/** Employee goal routes. Planning remains non-executable; the execute action only mints a normal human approval through the existing run intake. */
export async function handleEmployeeGoals(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path !== PREFIX && !path.startsWith(`${PREFIX}/`)) return null;
  if (!env.AGENT_AUDIT) return json({ error: "Goal storage is unavailable.", code: "storage_unavailable" }, 503);
  const auth = await authenticateGoalRequest(request, env);
  if (auth instanceof Response) return auth;
  if (request.method !== "GET" && request.method !== "HEAD") {
    const originError = rejectCrossOriginMutation(request);
    if (originError) return originError;
    const jsonError = rejectNonJsonMutation(request);
    if (jsonError) return jsonError;
  }

  try {
    if (path === PREFIX) {
      if (request.method === "GET") {
        const leadEmployeeId = url.searchParams.get("leadEmployeeId") ?? undefined;
        if (leadEmployeeId !== undefined && (leadEmployeeId.length > 128 || leadEmployeeId.includes("/"))) {
          return json({ error: "Invalid employee filter.", code: "invalid_input" }, 400);
        }
        const goals = await listEmployeeGoals(env, auth, {
          ...(leadEmployeeId ? { leadEmployeeId } : {}),
          ...(auth.teamWorkspaceId ? {} : { ownerUserId: auth.actorUserId }),
        });
        return json({ ok: true, goals: await listWithReadiness(env, auth, goals) });
      }
      if (request.method === "POST") {
        const input = parseEmployeeGoalCreateInput(await readBody(request));
        if (!input) return json({ error: "Invalid employee goal.", code: "invalid_input" }, 400);
        const accessError = await employeeAccessResponse(env, auth, input.leadEmployeeId, "chat");
        if (accessError) return accessError;
        const detail = await createEmployeeGoal(env, auth, auth.actorUserId, input);
        return json({ ok: true, ...(await detailWithReadiness(env, auth, detail)) }, 201);
      }
      return json({ error: "Method not allowed.", code: "method_not_allowed" }, 405);
    }

    const match = /^\/api\/employee-goals\/([^/]+)(?:\/(plan|update-plan|cancel|execute|links\/handoff|deliverable-versions))?\/?$/.exec(path);
    if (!match) return json({ error: "Employee goal route not found.", code: "not_found" }, 404);
    const encodedGoalId = match[1];
    if (!encodedGoalId) return json({ error: "Invalid employee goal id.", code: "invalid_input" }, 400);
    let goalId: string;
    try {
      goalId = decodeURIComponent(encodedGoalId);
    } catch {
      return json({ error: "Invalid employee goal id.", code: "invalid_input" }, 400);
    }
    if (/[/\\]/.test(goalId)) return json({ error: "Invalid employee goal id.", code: "invalid_input" }, 400);
    const action = match[2];
    const existing = await readEmployeeGoalDetail(env, auth, goalId);
    if (!existing || (!auth.teamWorkspaceId && existing.goal.ownerUserId !== auth.actorUserId)) {
      return json({ error: "Employee goal not found.", code: "not_found" }, 404);
    }
    const required = request.method === "GET" || request.method === "HEAD" ? "view" : "chat";
    const accessError = await employeeAccessResponse(env, auth, existing.goal.leadEmployeeId, required);
    if (accessError) return accessError;

    if (!action && (request.method === "GET" || request.method === "HEAD")) {
      return json({ ok: true, ...(await detailWithReadiness(env, auth, existing)) });
    }
    if (action === "deliverable-versions") {
      if (request.method !== "GET") return json({ error: "Method not allowed.", code: "method_not_allowed" }, 405);
      // Owner-scoped: runs live in the owner's private run store, so team viewers get the same 404 as strangers.
      if (existing.goal.ownerUserId !== auth.actorUserId) {
        return json({ error: "Employee goal not found.", code: "not_found" }, 404);
      }
      try {
        return json({ ok: true, ...(await readGoalDeliverableVersions(env, auth, existing)) });
      } catch {
        return json({ error: "Deliverable versions are temporarily unavailable.", code: "versions_unavailable" }, 503);
      }
    }
    if ((action === "plan" || action === "update-plan") && (request.method === "POST" || request.method === "PATCH" || request.method === "PUT")) {
      const parsed = employeeGoalPlanUpdateInputSchema.safeParse(await readBody(request));
      if (!parsed.success) return json({ error: "Invalid plan update.", code: "invalid_input" }, 400);
      const detail = await updateEmployeeGoalPlan(env, auth, goalId, auth.actorUserId, parsed.data);
      return json({ ok: true, ...(await detailWithReadiness(env, auth, detail)) });
    }
    if (action === "cancel" && request.method === "POST") {
      const parsed = employeeGoalCancelInputSchema.safeParse(await readBody(request));
      if (!parsed.success) return json({ error: "Invalid cancellation request.", code: "invalid_input" }, 400);
      const detail = await cancelEmployeeGoal(env, auth, goalId, parsed.data);
      return json({ ok: true, ...(await detailWithReadiness(env, auth, detail)) });
    }
    if (action === "execute" && request.method === "POST") {
      if (auth.teamWorkspaceId) {
        return json({ error: "Goal execution is available for personal goals in this slice. Team execution remains an approved room handoff.", code: "team_goal_execution_unavailable" }, 409);
      }
      const parsed = employeeGoalExecutionRequestSchema.safeParse(await readBody(request));
      if (!parsed.success) return json({ error: "Invalid execution request.", code: "invalid_input" }, 400);
      const readiness = await computeEmployeeGoalReadiness(env, { orgId: auth.orgId, goal: existing.goal, plan: existing.currentPlan.plan });
      if (readiness.state !== "ready") {
        return json({ error: "This goal is not ready to execute. Resolve the readiness findings first.", code: "goal_not_ready", readiness }, 409);
      }
      if (existing.currentPlan.plan.executionLaneKind === "supplied-events") {
        return json({ error: "Only repository and artifact-workspace goal execution is implemented. Supplied-events lanes still use their own explicit lanes.", code: "lane_unimplemented" }, 409);
      }
      const executionTarget = employeeGoalExecutionTarget(existing);
      const retryOfFirstRequest = existing.goal.state === "awaiting_approval" &&
        parsed.data.expectedRevision + 1 === existing.goal.revision &&
        existing.links.some((link) => link.kind === "approval") &&
        existing.links.some((link) => link.kind === "run");
      if (!retryOfFirstRequest && existing.goal.state !== "planning" && existing.goal.state !== "blocked") {
        return json({ error: "Execution has already been requested or the goal is closed. Revise a rejected plan or create a follow-up goal.", code: "goal_execution_conflict" }, 409);
      }
      if (!retryOfFirstRequest && parsed.data.expectedRevision !== existing.goal.revision) {
        return json({ error: "Goal not found, not executable, or its revision changed.", code: "goal_revision_conflict" }, 409);
      }
      const task = employeeGoalExecutionTask(existing);
      const commandId = `employee-goal:${goalId}:r${parsed.data.expectedRevision}`.slice(0, 200);
      const queued = await queueCollaborationRun(request, env, {
        task,
        ...(executionTarget.kind === "repository" ? { repoUrl: executionTarget.repoUrl } : {}),
        executionTarget,
        ...(executionTarget.kind === "repository" ? { expectedDeliverables: existing.goal.deliverableContract.requiredPaths } : {}),
        customAgentId: existing.goal.leadEmployeeId,
        profileVersion: existing.goal.leadEmployeeVersion,
        commandId,
      });
      if (!queued) return json({ error: "Run intake is unavailable.", code: "run_intake_unavailable" }, 503);
      if (!queued.ok) return queued;
      const receipt = await queued.json().catch(() => null) as { approvalId?: unknown; deduped?: boolean } | null;
      const approvalId = typeof receipt?.approvalId === "string" && receipt.approvalId.trim() ? receipt.approvalId.trim() : null;
      if (!approvalId) return json({ error: "Run intake did not return an approval receipt.", code: "approval_receipt_missing" }, 502);
      const linked = await linkEmployeeGoalExecution(env, auth, goalId, auth.actorUserId, {
        expectedRevision: parsed.data.expectedRevision,
        approvalId,
        runId: `agent-tool:${approvalId}`,
      });
      return json({
        ok: true,
        approvalId,
        runId: `agent-tool:${approvalId}`,
        deduped: receipt?.deduped === true || linked.deduped,
        ...(await detailWithReadiness(env, auth, linked.detail)),
      });
    }
    if (action === "links/handoff" && request.method === "POST") {
      const parsed = employeeGoalHandoffLinkInputSchema.safeParse(await readBody(request));
      if (!parsed.success) return json({ error: "Invalid handoff link request.", code: "invalid_input" }, 400);
      const detail = await linkEmployeeGoalHandoff(env, auth, goalId, auth.actorUserId, parsed.data);
      return json({ ok: true, ...(await detailWithReadiness(env, auth, detail)) });
    }
    return json({ error: "Method not allowed.", code: "method_not_allowed" }, 405);
  } catch (error) {
    return errorResponse(error);
  }
}

import { readRoutines, routineForRecord } from "./routine-metadata.js";
import { getAgentByName } from "agents/routing";
import { readOrchestratorApproval } from "./agents/orchestrator-operations.js";
import type { Env } from "./env.js";
import { DECIDED_APPROVALS_LIMIT, type PendingApproval } from "./pending-approvals.js";
import { isAuthorizedRequest, resolveUserId } from "./request-auth.js";
import { jsonObjectBody } from "./route-utils.js";
import { isApprover, parseApproverAllowlist } from "./slack-approval.js";
import { ORCHESTRATOR_NAME } from "./slack-routes.js";
import { DASHBOARD_ORG_ID, resolveOrgForApiRequest } from "./org-request-auth.js";
import { orchestratorNameFor, orchestratorStub } from "./platform/do-resolver.js";
import { claimRepoWork, freshBranchName, peekRepoClaim } from "./repo-work-claims.js";
import { appendRunMilestone } from "./run-milestones.js";
import {
  buildSessionAgentName,
  isAuthorizedSessionAgent,
  isValidSessionId,
  WEB_SESSION_PREFIX,
  type WebSessionRecord,
} from "./web-sessions.js";
import { log } from "./obs/log.js";
import { approvalIndexActive } from "./approval-index.js";
import { type ApprovalIndexShadowContext, scheduleApprovalIndexShadow } from "./approval-index-shadow.js";

/** One store's approvals. Null when the store answers with an error: the other stores still count. */
async function readApprovals(
  env: Env,
  name: string,
): Promise<{ approvals?: PendingApproval[]; decided?: PendingApproval[] } | null> {
  const response = await orchestratorStub(env.WorkOrchestrator, name).fetch(new Request("https://internal/api/approvals"));
  if (!response.ok) {
    log.warn(`GET /api/approvals probe failed (${response.status})`);
    return null;
  }
  return await response.json().catch(() => ({})) as { approvals?: PendingApproval[]; decided?: PendingApproval[] };
}

/**
 * Approval pointers live on the orchestrator Durable Object, not the
 * worker: every email approval mints on `"default"` and dashboard-queued
 * runs mint on the caller's instance. Listing fans out to both stubs and
 * merges; resolving probes the caller's DO first, then `"default"` — an
 * `"unknown"` reply means "try the next stub", never a verdict.
 *
 * Decider gate: any Access-authenticated identity may LIST, and may decide
 * approvals scoped to their own web sessions. Approvals living outside a
 * web session — shared "default" orchestrator approvals for email,
 * automations, and queued runs — additionally require membership in the
 * DASHBOARD_APPROVERS allowlist (unset = nobody, matching the
 * SLACK_APPROVERS/TELEGRAM_APPROVERS/DISCORD_APPROVERS posture) because a
 * multi-user Access policy admits people who were never meant to sign off
 * on shared side effects.
 */
export async function handleApprovals(
  request: Request,
  env: Env,
  ctx?: ApprovalIndexShadowContext,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/api/approvals") {
    return null;
  }
  if (!(await isAuthorizedRequest(request, env))) {
    return Response.json({ error: "Authentication required." }, { status: 401 });
  }
  let workspaceId = DASHBOARD_ORG_ID;
  if (env.SHIBA_SCOPED_DO === "1") {
    const scope = await resolveOrgForApiRequest(request, env);
    if (scope instanceof Response) return scope;
    if (scope.principal) return Response.json({ error: "Human session required." }, { status: 403 });
    workspaceId = scope.orgId;
  }
  const teamScope = workspaceId !== DASHBOARD_ORG_ID;
  const sharedName = orchestratorNameFor(env, { workspaceId });
  const userId = (await resolveUserId(request, env)) ?? ORCHESTRATOR_NAME;
  const userStub = orchestratorStub(env.WorkOrchestrator, teamScope ? sharedName : userId);
  const legacyStarted = Date.now();
  const reading = request.method === "GET";
  // Only the session list tells which session stores exist. Every other read starts now, beside that list.
  const knownNames = teamScope ? [sharedName] : [...new Set([userId, ORCHESTRATOR_NAME, sharedName])];
  const knownReads = new Map(reading
    ? knownNames.map((name) => [name, readApprovals(env, name)] as const) : []);
  // They are awaited after the list. Until then a failed read must not count as unhandled.
  for (const read of knownReads.values()) read.catch(() => undefined);
  const routinesRead = reading ? readRoutines(env, workspaceId) : [];
  let sessionAgentNames: string[] = [];
  try {
    if (!teamScope) {
    const listRes = await userStub.fetch("https://internal/internal/web-sessions");
    if (listRes.ok) {
      const body = (await listRes.json().catch(() => ({}))) as { sessions?: WebSessionRecord[] };
      // Never trust a stored record's agentName: a forged registry entry
      // (e.g. via a client state write on a pre-hardening DO) could name
      // another user's DO or the default instance, and the fan-out below
      // would then expose or resolve that DO's approvals. Recompute each
      // fan-out target from the authenticated owner + the record's
      // server-minted session UUID.
      sessionAgentNames = (body.sessions ?? [])
        .filter((s) => s.userId === userId && isValidSessionId(s.id))
        .map((s) => buildSessionAgentName(userId, s.id));
    }
    }
  } catch {
    // Non-fatal if listing fails
  }
  const names = teamScope ? [sharedName] : [...new Set([userId, ...sessionAgentNames, ORCHESTRATOR_NAME, sharedName])];
  if (reading) {
    const seen = new Map<string, PendingApproval>();
    const decidedSeen = new Map<string, PendingApproval>();
    const pages = await Promise.all(names.map((name) => knownReads.get(name) ?? readApprovals(env, name)));
    // Merged in the order of `names`, so a later store still wins for a repeated id.
    for (const page of pages) {
      for (const approval of page?.approvals ?? []) {
        seen.set(approval.approvalId, approval);
      }
      for (const approval of page?.decided ?? []) {
        decidedSeen.set(approval.approvalId, approval);
      }
    }
    const approvals = [...seen.values()].sort((a, b) => a.createdAt - b.createdAt);
    const decided = [...decidedSeen.values()]
      .sort((a, b) => (b.decidedAt ?? b.createdAt) - (a.decidedAt ?? a.createdAt))
      .slice(0, DECIDED_APPROVALS_LIMIT);
    if (!teamScope && approvalIndexActive(env)) {
      // Shadow only: the fan-out above is the response. The index-derived read
      // runs best-effort beside it and can only log.
      void scheduleApprovalIndexShadow(
        {
          env,
          userId,
          userStub,
          sharedName,
          legacy: { approvals, decided, probes: 1 + names.length, ms: Date.now() - legacyStarted },
        },
        ctx,
      );
    }
    const routines = await routinesRead;
    const decorate = (approval: PendingApproval) => {
      const routine = routineForRecord(approval, routines);
      return { ...approval, ...(routine ? { routine } : {}) };
    };
    return Response.json({ approvals: approvals.map(decorate), decided: decided.map(decorate) }, { headers: { "Cache-Control": "no-store" } });
  }
  if (request.method === "POST") {
    const stubs = await Promise.all(
      names.map((name) => getAgentByName(env.WorkOrchestrator, name)),
    );
    let body: Record<string, unknown>;
    try {
      body = await jsonObjectBody(request);
    } catch (error) {
      return Response.json(
        { error: error instanceof Error ? error.message : "Invalid request body." },
        { status: 400 },
      );
    }
    if (typeof body.threadKey !== "string" || typeof body.approvalId !== "string" || typeof body.approved !== "boolean") {
      return Response.json({ error: "Invalid approval payload." }, { status: 400 });
    }
    const decidedBy = (await resolveUserId(request, env)) ?? "default";
    let decisionStubs: Pick<DurableObjectStub, "fetch">[] = stubs;
    if (!teamScope && decidedBy !== ORCHESTRATOR_NAME && body.threadKey === decidedBy) {
      // Personal run intake stamps this exact authenticated owner key.
      // Resolve only its user DO: a matching label on a shared approval
      // must not acquire the owner's personal authorization.
      decisionStubs = [userStub];
    } else if (body.threadKey.startsWith(WEB_SESSION_PREFIX)) {
      if (!isAuthorizedSessionAgent(body.threadKey, decidedBy)) {
        return Response.json({ error: "Forbidden." }, { status: 403 });
      }
      if (!sessionAgentNames.includes(body.threadKey)) {
        return Response.json({ error: "Session not found." }, { status: 404 });
      }
      const ownedSession = stubs[names.indexOf(body.threadKey)];
      if (!ownedSession) return Response.json({ error: "Session not found." }, { status: 404 });
      decisionStubs = [ownedSession];
    } else if (body.threadKey.startsWith("acp:")) {
      // ACP keys are opaque. Prove the exact persisted approval belongs to an
      // authenticated owner DO rather than trusting the caller's thread key.
      decisionStubs = [];
      for (let index = 0; index < names.length; index++) {
        const name = names[index]!;
        if (name === ORCHESTRATOR_NAME || !isAuthorizedSessionAgent(name, decidedBy)) continue;
        const stub = stubs[index]!;
        const read = await readOrchestratorApproval(stub, body.approvalId);
        if (read.status === "unavailable") return Response.json({ error: "Approval lookup failed." }, { status: 503 });
        if (read.status === "found" && read.approval.threadKey === body.threadKey) decisionStubs.push(stub);
      }
      if (decisionStubs.length === 0) {
        return Response.json({ error: "Approval not found." }, { status: 404 });
      }
    } else if (!isApprover(decidedBy, parseApproverAllowlist(env.DASHBOARD_APPROVERS))) {
      return Response.json(
        { error: "Not authorized to resolve shared approvals." },
        { status: 403 },
      );
    }
    if (body.approved === true) {
      const read = await readOrchestratorApproval(userStub, body.approvalId).catch(() => undefined);
      const approval = read?.status === "found" && read.approval.status === "pending" ? read.approval : undefined;
      const workspaceId = approval?.orgId || "personal";
      const repo = approval && (approval.kind ?? "run") === "run" ? approval.repoUrl?.trim() : undefined;
      const branch = approval?.baseBranch?.trim() || "main";
      const claimAction = body.claimAction;
      if (repo) {
        const conflict = claimAction === "new_branch" ? null : await peekRepoClaim(env, workspaceId, repo, branch);
        if (claimAction === "cancel") body.approved = false;
        else if (conflict && claimAction === "queue") {
          return Response.json({ result: "queued", code: "repo_claim_queued", conflict });
        } else if (conflict && claimAction !== "new_branch") {
          return Response.json({ error: "Someone is already working on this branch.", code: "repo_claim_conflict", conflict }, { status: 409 });
        } else if (body.approved === true) {
          const target = claimAction === "new_branch" ? freshBranchName(String(body.approvalId)) : branch;
          await claimRepoWork(env, { workspaceId, repo, branch: target, runId: String(body.approvalId), actorId: decidedBy });
          void appendRunMilestone(env, { workspaceId, userId: decidedBy, runId: String(body.approvalId), kind: "status", text: "Working" }).catch(() => undefined);
        }
      }
    }
    let probeFailure: Response | null = null;
    for (const stub of decisionStubs) {
      const response = await stub.fetch(
        new Request("https://internal/api/approvals", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            threadKey: body.threadKey,
            approvalId: body.approvalId,
            approved: body.approved,
            decidedBy,
            source: "dashboard",
            // Forward the frozen-input hash the dashboard client read from the
            // card it rendered; without it the DO's stale-hash refusal can
            // never fire on this production path.
            ...(typeof body.expectedInputHash === "string" ? { expectedInputHash: body.expectedInputHash } : {}),
          }),
        }),
      );
      // A stub's transport failure is not a verdict — the pointer may
      // live on the next stub, so keep probing like the GET fan-out.
      if (!response.ok) {
        log.warn(`POST /api/approvals probe failed (${response.status})`);
        probeFailure ??= response;
        continue;
      }
      const result = (await response.json().catch(() => ({}))) as { result?: string };
      if (result.result !== "unknown") {
        return Response.json({ result: result.result });
      }
    }
    // No decisive answer: a probe failure means "retry", never the
    // misleading "unknown" a healthy-but-uninvolved stub would imply.
    // The consumed probe response can't be re-serialized to the client,
    // so the unknown verdict is rebuilt here.
    return probeFailure ?? Response.json({ result: "unknown" });
  }
  return Response.json({ error: "Method not allowed." }, { status: 405 });
}

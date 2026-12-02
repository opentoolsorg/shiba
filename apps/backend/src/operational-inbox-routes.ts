import { getAgentByName } from "agents/routing";
import type { DelegatedRun, OperationalInboxResponse } from "@shiba/shared";
import type { Env } from "./env.js";
import { handleApprovals } from "./approvals-routes.js";
import { handleAutomations } from "./automations-routes.js";
import { isAuthorizedRequest, resolveUserId } from "./request-auth.js";
import { DASHBOARD_ORG_ID, resolveOrgForApiRequest } from "./org-request-auth.js";
import { orchestratorNameFor } from "./platform/do-resolver.js";
import { ORCHESTRATOR_NAME } from "./slack-routes.js";
import { buildSessionAgentName, DEFAULT_SESSION_ID, isValidSessionId } from "./web-sessions.js";

import {
  COLLAB_TENANT_ID,
  COLLAB_WORKSPACE_ID,
  listCollaborationHandoffs,
  listCollaborationMemberships,
  listCollaborationRooms,
} from "./collaboration-store.js";
import {
  buildOperationalInbox,
  type InboxAutomationRecord,
  type InboxDelegationRecord,
  type InboxProcessRecord,
  type InboxRunRecord,
} from "./operational-inbox.js";

const INBOX_PATH = "/api/operational-inbox";
const MAX_ORCHESTRATORS = 8;
const MAX_ROOMS = 20;

function scopedRequest(request: Request, path: string): Request {
  const url = new URL(request.url);
  url.pathname = path;
  url.search = "";
  return new Request(url, { method: "GET", headers: request.headers });
}

async function jsonOrEmpty(response: Response | null): Promise<Record<string, unknown>> {
  if (!response?.ok) return {};
  return await response.json().catch(() => ({})) as Record<string, unknown>;
}

async function orchestratorNames(env: Env, userId: string, orgId: string): Promise<string[]> {
  // `scope.orgId` is the orchestrator workspace key used by the approvals
  // fan-out (`team:<workspace>` in a team); do not strip the prefix here.
  const sharedName = orchestratorNameFor(env, { workspaceId: orgId });
  if (orgId !== DASHBOARD_ORG_ID) return [sharedName];
  const owner = userId.trim().toLowerCase() || ORCHESTRATOR_NAME;
  const names = new Set([owner, sharedName, ORCHESTRATOR_NAME]);
  if (owner !== ORCHESTRATOR_NAME) {
    try {
      const ownerStub = await getAgentByName(env.CodingOrchestrator, owner);
      const response = await ownerStub.fetch(new Request("https://internal/internal/web-sessions"));
      if (response.ok) {
        const body = await response.json() as { sessions?: Array<{ id?: string; userId?: string }> };
        for (const session of body.sessions ?? []) {
          if (session.userId === owner && session.id && session.id !== DEFAULT_SESSION_ID && isValidSessionId(session.id)) {
            names.add(buildSessionAgentName(owner, session.id));
          }
        }
      }
    } catch {
      // Session discovery is additive; the base and shared registries still answer.
    }
  }
  return [...names].filter(Boolean).slice(0, MAX_ORCHESTRATORS);
}

async function collectOrchestratorState(env: Env, names: string[]): Promise<{ runs: InboxRunRecord[]; processes: InboxProcessRecord[] }> {
  const states = await Promise.all(names.map(async (name) => {
    try {
      const stub = await getAgentByName(env.CodingOrchestrator, name);
      const response = await stub.fetch(new Request("https://internal/internal/operational-state"));
      if (!response.ok) return { runs: [], processes: [] };
      const body = await response.json() as { runs?: DelegatedRun[]; processes?: InboxProcessRecord[] };
      return {
        runs: (body.runs ?? []).map((run) => ({
          runId: run.runId,
          task: run.task,
          status: run.status,
          createdAt: run.createdAt,
          updatedAt: run.updatedAt,
          ...(run.archivedAt !== undefined ? { archivedAt: run.archivedAt } : {}),
          ...(run.checkpoint !== undefined ? { checkpoint: run.checkpoint } : {}),
          sandboxId: run.sandboxId,
        })),
        processes: (body.processes ?? []).map((process) => ({
          sandboxId: process.sandboxId,
          leakedAt: process.leakedAt,
          ...(process.error ? { error: process.error } : {}),
        })),
      };
    } catch {
      return { runs: [], processes: [] };
    }
  }));
  const runs = new Map<string, InboxRunRecord>();
  const processes = new Map<string, InboxProcessRecord>();
  for (const state of states) {
    for (const run of state.runs) runs.set(run.runId, run);
    for (const process of state.processes) processes.set(process.sandboxId, process);
  }
  const bySandbox = new Map([...runs.values()].map((run) => [run.sandboxId, run]));
  for (const process of processes.values()) {
    const run = bySandbox.get(process.sandboxId);
    if (run) {
      process.runId = run.runId;
      process.task = run.task;
    }
  }
  return { runs: [...runs.values()], processes: [...processes.values()] };
}

async function collectDelegations(request: Request, env: Env, userId: string): Promise<InboxDelegationRecord[]> {
  if (!env.AGENT_AUDIT) return [];
  const workspaceHeader = request.headers.get("X-Shiba-Workspace");
  const workspaceId = workspaceHeader || COLLAB_WORKSPACE_ID;
  try {
    const scope = { tenantId: COLLAB_TENANT_ID, workspaceId, userId };
    const rooms = (await listCollaborationRooms(env, scope)).slice(0, MAX_ROOMS);
    const rows = await Promise.all(rooms.map(async (room) => {
      const [memberships, handoffs] = await Promise.all([
        listCollaborationMemberships(env, scope, room.roomId).catch(() => []),
        listCollaborationHandoffs(env, scope, room.roomId).catch(() => []),
      ]);
      const labels = new Map(memberships.map((member) => [member.actorId, member.displayName]));
      return handoffs.map((handoff) => ({
        handoffId: handoff.handoffId,
        roomId: handoff.roomId,
        roomTitle: room.title,
        recipientLabel: labels.get(handoff.recipientActorId) ?? handoff.recipientActorId,
        taskId: handoff.taskId,
        status: handoff.status,
        createdAt: handoff.createdAt,
        remainingBudget: handoff.remainingBudget,
        currentRootBudget: handoff.currentRootBudget,
        ...(handoff.runId ? { runId: handoff.runId } : {}),
        // A bound executor run is the first durable proof of progress; the owning
        // room remains the place to inspect finer-grained execution state.
        hasProgress: Boolean(handoff.runId),
      }));
    }));
    return rows.flat();
  } catch {
    return [];
  }
}

/** Read-only aggregate for the operational inbox. It never resolves, retries, cancels, or destroys. */
export async function handleOperationalInbox(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== INBOX_PATH) return null;
  if (request.method !== "GET") return Response.json({ error: "Method not allowed." }, { status: 405, headers: { "Cache-Control": "no-store" } });
  const site = request.headers.get("Sec-Fetch-Site");
  const origin = request.headers.get("Origin");
  let crossOrigin = false;
  try { crossOrigin = origin !== null && new URL(origin).origin !== url.origin; } catch { crossOrigin = true; }
  if ((site && site !== "same-origin" && site !== "none") || crossOrigin) {
    return Response.json({ error: "Cross-site request refused." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  if (request.headers.has("authorization") || !await isAuthorizedRequest(request, env)) {
    return Response.json({ error: "Authentication required." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const userId = await resolveUserId(request, env);
  if (!userId) return Response.json({ error: "Authentication required." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const org = await resolveOrgForApiRequest(request, env);
  if (org instanceof Response) return org;

  const [approvalsResponse, automationsResponse] = await Promise.all([
    handleApprovals(scopedRequest(request, "/api/approvals"), env),
    handleAutomations(scopedRequest(request, "/api/automations"), env),
  ]);
  const [approvalsBody, automationsBody, names, delegations] = await Promise.all([
    jsonOrEmpty(approvalsResponse),
    jsonOrEmpty(automationsResponse),
    orchestratorNames(env, userId, org.orgId),
    collectDelegations(request, env, userId),
  ]);
  const state = await collectOrchestratorState(env, names);
  const built = buildOperationalInbox({
    now: Date.now(),
    approvals: (approvalsBody.approvals as never[] | undefined) ?? [],
    automations: (automationsBody.automations as InboxAutomationRecord[] | undefined) ?? [],
    delegations,
    runs: state.runs,
    processes: state.processes,
  });
  const body: OperationalInboxResponse = {
    generatedAt: Date.now(),
    truncated: built.truncated,
    items: built.items,
    counts: built.counts,
  };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}

import { getAgentByName } from "agents/routing";
import { isTeamWorkspaceId, type DelegatedRun, type OperationalInboxResponse, type OperationalInboxSource } from "@shiba/shared";
import type { Env } from "./env.js";
import { handleApprovals } from "./approvals-routes.js";
import { handleAutomations } from "./automations-routes.js";
import { isAuthorizedRequest, resolveUserId } from "./request-auth.js";
import { DASHBOARD_ORG_ID, resolveOrgForApiRequest } from "./org-request-auth.js";
import { isRestrictedTeamMember } from "./team-member-auth.js";
import { orchestratorNameFor } from "./platform/do-resolver.js";
import { ORCHESTRATOR_NAME } from "./slack-routes.js";
import { buildSessionAgentName, DEFAULT_SESSION_ID, isValidSessionId, parseSessionAgentName } from "./web-sessions.js";

import {
  COLLAB_TENANT_ID,
  COLLAB_WORKSPACE_ID,
  listCollaborationHandoffs,
  listCollaborationMemberships,
  listCollaborationRooms,
  slackAudienceRoomIds,
} from "./collaboration-store.js";
import {
  buildOperationalInbox,
  type InboxApprovalRecord,
  type InboxAutomationRecord,
  type InboxDelegationRecord,
  type InboxProcessRecord,
  type InboxRunRecord,
  type OperationalInboxBuildResult,
} from "./operational-inbox.js";

const INBOX_PATH = "/api/operational-inbox";
const MAX_ORCHESTRATORS = 8;
const MAX_ROOMS = 20;
const INBOX_SOURCE_ORDER: OperationalInboxSource[] = ["approvals", "automations", "delegations", "orchestrators"];

function scopedRequest(request: Request, path: string): Request {
  const url = new URL(request.url);
  url.pathname = path;
  url.search = "";
  return new Request(url, { method: "GET", headers: request.headers });
}

async function jsonSource(response: Response | null): Promise<{ body: Record<string, unknown>; failed: boolean }> {
  if (!response?.ok) return { body: {}, failed: true };
  try {
    return { body: await response.json() as Record<string, unknown>, failed: false };
  } catch {
    return { body: {}, failed: true };
  }
}

export async function orchestratorNames(env: Env, userId: string, orgId: string): Promise<{ names: string[]; truncated: boolean; failed: boolean }> {
  // `scope.orgId` is the orchestrator workspace key used by the approvals
  // fan-out (`team:<workspace>` in a team); do not strip the prefix here.
  const sharedName = orchestratorNameFor(env, { workspaceId: orgId });
  if (orgId !== DASHBOARD_ORG_ID) return { names: [sharedName], truncated: false, failed: false };
  const owner = userId.trim() || ORCHESTRATOR_NAME;
  const names = new Set([owner, sharedName, ORCHESTRATOR_NAME]);
  let failed = false;
  if (owner !== ORCHESTRATOR_NAME) {
    try {
      const ownerStub = await getAgentByName(env.WorkOrchestrator, owner);
      const response = await ownerStub.fetch(new Request("https://internal/internal/web-sessions"));
      if (!response.ok) {
        failed = true;
      } else {
        const body = await response.json() as { sessions?: Array<{ id?: string; userId?: string }> };
        for (const session of body.sessions ?? []) {
          if (session.userId === owner && session.id && session.id !== DEFAULT_SESSION_ID && isValidSessionId(session.id)) {
            names.add(buildSessionAgentName(owner, session.id));
          }
        }
      }
    } catch {
      failed = true;
    }
  }
  const all = [...names].filter(Boolean);
  return { names: all.slice(0, MAX_ORCHESTRATORS), truncated: all.length > MAX_ORCHESTRATORS, failed };
}

function sessionIdForOrchestrator(name: string, owner: string, sharedName: string, teamScope: boolean): string | undefined {
  if (teamScope) return undefined;
  const session = parseSessionAgentName(name);
  if (session) return session.sessionId;
  // Personal run reads merge the shared/default registries into the base
  // dashboard session, so those rows open through `default`.
  if (name === owner || name === sharedName || name === ORCHESTRATOR_NAME) return DEFAULT_SESSION_ID;
  return undefined;
}

async function collectOrchestratorState(
  env: Env,
  names: string[],
  owner: string,
  sharedName: string,
  teamScope: boolean,
): Promise<{ runs: InboxRunRecord[]; processes: InboxProcessRecord[]; failed: boolean }> {
  const states = await Promise.all(names.map(async (name): Promise<{ runs: InboxRunRecord[]; processes: InboxProcessRecord[]; failed: boolean }> => {
    const empty = { runs: [], processes: [], failed: true };
    try {
      const stub = await getAgentByName(env.WorkOrchestrator, name);
      const response = await stub.fetch(new Request("https://internal/internal/operational-state"));
      if (!response.ok) return empty;
      let body: { runs?: DelegatedRun[]; processes?: InboxProcessRecord[] };
      try {
        body = await response.json() as { runs?: DelegatedRun[]; processes?: InboxProcessRecord[] };
      } catch {
        return empty;
      }
      const sessionId = sessionIdForOrchestrator(name, owner, sharedName, teamScope);
      return {
        failed: false,
        runs: (body.runs ?? []).map((run) => ({
          runId: run.runId,
          task: run.task,
          status: run.status,
          createdAt: run.createdAt,
          updatedAt: run.updatedAt,
          ...(run.archivedAt !== undefined ? { archivedAt: run.archivedAt } : {}),
          ...(run.checkpoint !== undefined ? { checkpoint: run.checkpoint } : {}),
          sandboxId: run.sandboxId,
          ...(sessionId ? { sessionId } : {}),
        })),
        processes: (body.processes ?? []).map((process) => ({
          sandboxId: process.sandboxId,
          leakedAt: process.leakedAt,
          ...(process.error ? { error: process.error } : {}),
        })),
      };
    } catch {
      return empty;
    }
  }));
  const runs = new Map<string, InboxRunRecord>();
  const processes = new Map<string, InboxProcessRecord>();
  let failed = false;
  for (const state of states) {
    failed ||= state.failed;
    for (const run of state.runs) runs.set(run.runId, run);
    for (const process of state.processes) processes.set(process.sandboxId, process);
  }
  const bySandbox = new Map([...runs.values()].map((run) => [run.sandboxId, run]));
  for (const process of processes.values()) {
    const run = bySandbox.get(process.sandboxId);
    if (run) {
      process.runId = run.runId;
      process.task = run.task;
      if (run.sessionId) process.sessionId = run.sessionId;
    }
  }
  return { runs: [...runs.values()], processes: [...processes.values()], failed };
}

async function collectDelegations(
  request: Request,
  env: Env,
  userId: string,
): Promise<{ delegations: InboxDelegationRecord[]; truncated: boolean; failed: boolean }> {
  if (!env.AGENT_AUDIT) return { delegations: [], truncated: false, failed: true };
  const workspaceHeader = request.headers.get("X-Shiba-Workspace");
  const workspaceId = workspaceHeader || COLLAB_WORKSPACE_ID;
  try {
    const scope = { tenantId: COLLAB_TENANT_ID, workspaceId, userId };
    const joined = await listCollaborationRooms(env, scope);
    // Same rule as the room list: a Slack-linked room shows only while the channel allows this audience.
    const readable = isTeamWorkspaceId(workspaceId) ? await slackAudienceRoomIds(env, scope, joined.map((room) => room.roomId)) : null;
    const rooms = readable ? joined.filter((room) => readable.has(room.roomId)) : joined;
    const truncated = rooms.length > MAX_ROOMS;
    let failed = false;
    const rows = await Promise.all(rooms.slice(0, MAX_ROOMS).map(async (room) => {
      const [memberships, handoffs] = await Promise.all([
        listCollaborationMemberships(env, scope, room.roomId).catch(() => null),
        listCollaborationHandoffs(env, scope, room.roomId).catch(() => null),
      ]);
      if (handoffs === null) {
        failed = true;
        return [];
      }
      const labels = new Map((memberships ?? []).map((member) => [member.actorId, member.displayName]));
      return handoffs.map((handoff) => ({
        handoffId: handoff.handoffId,
        roomId: handoff.roomId,
        roomTitle: room.title,
        // Without a name the row says "An employee"; an id means nothing to a reader.
        recipientLabel: labels.get(handoff.recipientActorId),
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
    return { delegations: rows.flat(), truncated, failed };
  } catch {
    return { delegations: [], truncated: false, failed: true };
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

  // Approvals, automations, runs and processes can sit in one object for the whole deployment
  // (`SHIBA_SCOPED_DO` off), next to the owner's personal ones. An invited account cannot start or
  // decide any of them, so it reads only the work given in rooms that it belongs to.
  if (env.BETTER_AUTH_SECRET && await isRestrictedTeamMember(request, env)) {
    const { delegations, truncated, failed } = await collectDelegations(request, env, userId);
    const built = buildOperationalInbox({ now: Date.now(), approvals: [], automations: [], delegations, runs: [], processes: [] });
    return inboxResponse(built, truncated, failed ? ["delegations"] : []);
  }

  const [approvalsResponse, automationsResponse] = await Promise.all([
    handleApprovals(scopedRequest(request, "/api/approvals"), env),
    handleAutomations(scopedRequest(request, "/api/automations"), env),
  ]);
  const [approvalsSource, automationsSource, orchestratorDiscovery, delegationState] = await Promise.all([
    jsonSource(approvalsResponse),
    jsonSource(automationsResponse),
    orchestratorNames(env, userId, org.orgId),
    collectDelegations(request, env, userId),
  ]);
  const sharedName = orchestratorNameFor(env, { workspaceId: org.orgId });
  const state = await collectOrchestratorState(
    env,
    orchestratorDiscovery.names,
    userId.trim() || ORCHESTRATOR_NAME,
    sharedName,
    org.orgId !== DASHBOARD_ORG_ID,
  );
  const built = buildOperationalInbox({
    now: Date.now(),
    approvals: (approvalsSource.body.approvals as InboxApprovalRecord[] | undefined) ?? [],
    automations: (automationsSource.body.automations as InboxAutomationRecord[] | undefined) ?? [],
    delegations: delegationState.delegations,
    runs: state.runs,
    processes: state.processes,
  });
  const incomplete = new Set<OperationalInboxSource>();
  if (approvalsSource.failed) incomplete.add("approvals");
  if (automationsSource.failed) incomplete.add("automations");
  if (delegationState.failed) incomplete.add("delegations");
  if (orchestratorDiscovery.failed || state.failed) incomplete.add("orchestrators");
  const incompleteSources = INBOX_SOURCE_ORDER.filter((source) => incomplete.has(source));
  return inboxResponse(built, orchestratorDiscovery.truncated || delegationState.truncated, incompleteSources);
}

function inboxResponse(built: OperationalInboxBuildResult, truncated: boolean, incompleteSources: OperationalInboxSource[]): Response {
  const body: OperationalInboxResponse = {
    generatedAt: Date.now(),
    truncated: built.truncated || truncated,
    incomplete: incompleteSources.length > 0,
    ...(incompleteSources.length > 0 ? { incompleteSources } : {}),
    items: built.items,
    counts: built.counts,
  };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}

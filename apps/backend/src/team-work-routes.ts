import { authorizeCollaborationAction, isTeamWorkspaceId, runApprovalInput, runInputHash, sanitizeCustomAgentSlug, type DelegatedRun, type OnboardingStatus, type PendingApproval, type WorkspaceTaskPatch } from "@shiba/shared";
import { getAgentByName } from "agents/routing";
import { z } from "zod";
import { isCollaborationContextCurrent } from "./collaboration-context.js";
import { handleCollaborationApproval } from "./collaboration-approval-routes.js";
import { collaborationExecutorIdentity, type CollaborationExecutorIdentity } from "./collaboration-executor.js";
import { isCollaborationRunBound, isSameCollaborationHandoff } from "./collaboration-live-routes.js";
import {
  COLLAB_TENANT_ID, getCollaborationHandoff, humanActorId, listCollaborationHandoffs,
  listCollaborationMemberships, listCollaborationRooms, listRoomIdsWithHandoffs, readCollaborationRoomAccess,
  type CollaborationHandoffRow, type CollaborationMembershipRow, type CollaborationRoomRow, type CollaborationScope,
} from "./collaboration-store.js";
import { readTogether } from "./d1-read-together.js";
import { signInternalRequest } from "./edge-identity.js";
import type { Env } from "./env.js";
import { isAuthorizedRequest, requireJsonContentType, requireSameOriginBrowserMutation, resolveUserId } from "./request-auth.js";
import {
  archiveTeamWorkTask, assertTeamWorkCreateMove, assertTeamWorkDependencies, commentTeamWorkTask, createTeamWorkTask, decideTeamWorkTaskReview, getTeamWorkTask, listTeamWorkTasks, TeamWorkTaskError, teamWorkReviewAuthorityError, updateTeamWorkTask,
  type TeamWorkActivityEntry, type TeamWorkTask, type TeamWorkTaskPriority, type TeamWorkTaskStatus,
} from "./team-work-tasks-store.js";
import { filterEmployeesByAccess, resolveChatEmployeeId } from "./governance/employee-access.js";
import { getTeamWorkspace, getTeamWorkspaceMembership, normalizeTeamWorkspaceEmail } from "./team-workspaces-store.js";
import { upsertWorkspaceSearchDoc } from "./workspace-search-store.js";
import { publishWorkspaceEvent } from "./platform/workspace-events-do.js";
import { buildSuggestions, type SuggestionRun } from "./needs-you-suggestions.js";
import { createNeedsYouDismissalStore } from "./needs-you-dismissals-store.js";
import { handleOnboardingProgress } from "./onboarding-progress.js";
import { latestStatusText } from "./run-milestones.js";
import { d1LearningPort } from "./ports/learning/d1-adapter.js";
import { DASHBOARD_ORG_ID } from "./org-request-auth.js";
import { resolveRunStoreTarget } from "./runs-routes.js";

/** Structural counterpart to the frontend DTO; never imports another app's source. */
export interface TeamWorkItemDto {
  id: string; workspaceId: string; roomId: string; roomTitle: string; title: string;
  assigneeUserId?: string; assigneeActorId?: string; assigneeKind: "human" | "agent"; assigneeName?: string;
  status: "queued" | "needs-approval" | "running" | "completed" | "blocked" | "cancelled" | "unknown" | TeamWorkTaskStatus;
  updatedAt: number; createdAt?: number; runId?: string; approvalRequired?: boolean; viewerCanApprove: boolean; resultAvailable?: boolean;
  priority?: TeamWorkTaskPriority; ownerId?: string; reviewerId?: string; startDate?: string; endDate?: string; parentId?: string;
  blocked?: boolean; rank?: number; objective?: string; waitingOn?: string[]; context?: string[]; doneWhen?: string[];
  activity?: TeamWorkActivityEntry[]; archived?: boolean; viewerIsAdmin?: boolean; version?: number; createdBy?: string;
  proposalReason?: string; proposalConversationId?: string;
  /** Set only when the owner is an employee this viewer may chat with; the client never infers chat access. */
  ownerConversation?: { ownerId: string; employeeId: string };
}

export const TEAM_WORK_LIMITS = { rooms: 20, tasks: 100, concurrentReads: 4 } as const;
const ROUTE = /^\/api\/workspaces\/([^/]+)\/work(?:\/(task_[a-f0-9]{24})(?:\/(archive|comments|decision))?)?$/;
const BODY_LIMIT = 32_768;
const line = (max: number) => z.string().trim().min(1).max(max);
const lines = z.array(line(500)).max(50);
const actorRef = z.string().regex(/^(human|agent):\S{1,320}$/)
  .transform((actor) => actor.startsWith("human:") ? actor.toLowerCase() : actor);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "Invalid date.");
const PATCH_FIELDS = z.object({
  title: line(200), status: z.enum(["proposed", "backlog", "todo", "in-progress", "in-review", "done", "cancelled"]),
  priority: z.enum(["none", "low", "medium", "high", "urgent"]), blocked: z.boolean(),
  ownerId: actorRef.nullable(), reviewerId: actorRef.nullable(), startDate: day.nullable(), endDate: day.nullable(),
  parentId: z.string().regex(/^task_[a-f0-9]{24}$/).nullable(), objective: z.string().trim().max(4000).nullable(),
  waitingOn: lines, context: lines, doneWhen: lines,
  afterId: z.string().regex(/^task_[a-f0-9]{24}$/).nullable(), beforeId: z.string().regex(/^task_[a-f0-9]{24}$/).nullable(),
}).partial();
const CREATE_BODY = PATCH_FIELDS.extend({ title: line(200) }).strict();
const COMMENT_BODY = z.object({ text: line(4000) }).strict();
const expectedVersion = z.number().int().positive().optional();
const DECISION_BODY = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("approve"), expectedVersion }).strict(),
  z.object({
    decision: z.literal("send-back"), expectedVersion,
    reason: z.string().refine((value) => !/\p{Cc}/u.test(value), "Reason must not contain control characters.").pipe(line(2000)),
  }).strict(),
]);
const PATCH_BODY = z.object({
  patch: PATCH_FIELDS.strict().refine((patch) => Object.keys(patch).length > 0, "Patch must change at least one field."),
  expectedVersion,
}).strict();
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: {
  "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
} });
const missing = () => json({ error: "Workspace work is unavailable." }, 404);

async function roomAccess(env: Env, scope: CollaborationScope, roomId: string): Promise<boolean> {
  const actor = { ...scope, kind: "human" as const, actorId: humanActorId(scope.userId) };
  const { room, membership, audienceAuthorized } = await readCollaborationRoomAccess(env, scope, roomId, actor.actorId);
  if (!room || room.tenantId !== scope.tenantId || room.workspaceId !== scope.workspaceId) return false;
  return authorizeCollaborationAction({ ...scope, actor }, room, membership ?? undefined, "room.read").allowed && audienceAuthorized;
}

/** Checks each room once, however many tasks it holds. */
async function readableRooms(env: Env, scope: CollaborationScope, roomIds: readonly string[]): Promise<Set<string>> {
  const unique = [...new Set(roomIds)];
  const allowed = await Promise.all(unique.map((roomId) => roomAccess(env, scope, roomId)));
  return new Set(unique.filter((_, index) => allowed[index]));
}

function pinnedExecutor(handoff: CollaborationHandoffRow): CollaborationExecutorIdentity | null {
  const executor = collaborationExecutorIdentity(handoff);
  return executor &&
    handoff.recipientActorId.startsWith("agent:") && Number.isSafeInteger(handoff.profileVersion) && Number(handoff.profileVersion) > 0 &&
    handoff.runId && handoff.approvalId ? executor : null;
}

function runStatus(status: DelegatedRun["status"]): TeamWorkItemDto["status"] {
  if (status === "running" || status === "completed" || status === "cancelled") return status;
  if (status === "pending") return "queued";
  if (status === "error" || status === "aborted") return "blocked";
  return "unknown";
}

interface Candidate { handoff: CollaborationHandoffRow; room: CollaborationRoomRow; recipient: CollaborationMembershipRow }

/** Reuse the exact requester-only card admission; do not infer permission from a stored pointer. */
async function pendingApprovalForViewer(request: Request, env: Env, scope: CollaborationScope, handoff: CollaborationHandoffRow): Promise<boolean> {
  if (handoff.senderUserId !== scope.userId || handoff.senderActorId !== humanActorId(scope.userId)) return false;
  const url = new URL(`/api/collaboration/rooms/${encodeURIComponent(handoff.roomId)}/handoffs/${encodeURIComponent(handoff.handoffId)}/approval`, request.url);
  const headers = new Headers(request.headers);
  headers.set("X-Shiba-Workspace", scope.workspaceId);
  const response = await handleCollaborationApproval(new Request(url, { method: "GET", headers, signal: request.signal }), env);
  if (!response?.ok) return false;
  const proof = await response.json() as { handoffId?: string; requesterUserId?: string; inputHash?: string; approval?: PendingApproval };
  const approval = proof.approval;
  return Boolean(approval && proof.handoffId === handoff.handoffId && proof.requesterUserId?.trim().toLowerCase() === scope.userId &&
    approval.approvalId === handoff.approvalId && approval.status === "pending" && typeof proof.inputHash === "string" &&
    /^[a-f0-9]{64}$/.test(proof.inputHash) && proof.inputHash === runInputHash(runApprovalInput(approval)));
}

/** `reads` is the same database as `env`; reads that start together on it share one call. */
async function project(request: Request, env: Env, reads: Env, scope: CollaborationScope, candidate: Candidate, contextCurrent: boolean): Promise<TeamWorkItemDto | null> {
  const { handoff, room, recipient } = candidate;
  const item: TeamWorkItemDto = {
    id: handoff.handoffId, workspaceId: scope.workspaceId, roomId: room.roomId, roomTitle: room.title, title: handoff.taskId,
    assigneeUserId: recipient.userId, assigneeActorId: recipient.actorId, assigneeKind: recipient.actorKind,
    assigneeName: recipient.displayName, status: handoff.status === "cancelled" ? "cancelled" : recipient.actorKind === "human" ? "queued" : "unknown",
    updatedAt: handoff.cancelledAt ?? handoff.createdAt, createdAt: handoff.createdAt, viewerCanApprove: false,
  };
  if (handoff.status === "cancelled") return item;
  if (!contextCurrent) return { ...item, status: "blocked", resultAvailable: false };
  if (recipient.actorKind === "agent" && await pendingApprovalForViewer(request, env, scope, handoff)) {
    return { ...item, status: "needs-approval", approvalRequired: true, viewerCanApprove: true };
  }
  const executor = pinnedExecutor(handoff);
  if (!executor || !env.WorkOrchestrator) return item;
  try {
    const owner = await getAgentByName(env.WorkOrchestrator, executor.agentName);
    const request = new Request(`https://internal/api/runs/${encodeURIComponent(handoff.runId!)}`, { signal: AbortSignal.timeout(5_000) });
    await signInternalRequest(request, env);
    const response = await owner.fetch(request);
    const run = response.ok ? (await response.json() as { run?: DelegatedRun }).run : undefined;
    if (!isCollaborationRunBound(run, handoff)) return { ...item, resultAvailable: false };
    const [fresh, readable, current] = await Promise.all([
      getCollaborationHandoff(reads, scope, handoff.handoffId), roomAccess(reads, scope, room.roomId),
      isCollaborationContextCurrent(reads, handoff.handoffId, run.task, handoff.approvalId!),
    ]);
    if (!isSameCollaborationHandoff(handoff, fresh) || !readable) return null;
    if (!current) {
      return { ...item, status: "blocked", resultAvailable: false };
    }
    return { ...item, status: runStatus(run.status), runId: run.runId,
      updatedAt: Number.isFinite(run.updatedAt) && run.updatedAt > 0 ? run.updatedAt : item.updatedAt,
      ...(run.status === "completed" && (Boolean(run.summary?.trim()) || Boolean(run.pullUrl) || Boolean(run.deliverables?.length))
        ? { resultAvailable: true } : {}),
    };
  } catch {
    // A transport failure or unverified body never changes a task into success.
    return { ...item, resultAvailable: false };
  }
}

const withheld = (task: TeamWorkItemDto, status: "blocked" | "unknown"): TeamWorkItemDto =>
  ({ ...task, status, runId: undefined, resultAvailable: false, approvalRequired: false, viewerCanApprove: false });

async function boundedMap<T, U>(items: readonly T[], limit: number, mapper: (item: T) => Promise<U>): Promise<U[]> {
  const results: U[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index]!);
    }
  }));
  return results;
}

function storedItem(task: TeamWorkTask, viewerIsAdmin: boolean, employeeId: string | null = null): TeamWorkItemDto {
  const owner = task.ownerId ?? undefined;
  return {
    id: task.taskId, workspaceId: task.workspaceId, roomId: "", roomTitle: "", title: task.title,
    assigneeKind: owner?.startsWith("agent:") ? "agent" : "human", assigneeActorId: owner,
    assigneeUserId: owner?.startsWith("human:") ? owner.slice("human:".length) : undefined,
    status: task.status, updatedAt: task.updatedAt, createdAt: task.createdAt, version: task.version, viewerCanApprove: false, priority: task.priority, ownerId: owner, rank: task.rank,
    reviewerId: task.reviewerId ?? undefined, startDate: task.startDate ?? undefined, endDate: task.endDate ?? undefined,
    parentId: task.parentId ?? undefined, blocked: task.blocked, viewerIsAdmin, objective: task.objective ?? undefined,
    waitingOn: task.waitingOn, context: task.context, doneWhen: task.doneWhen, activity: task.activity, archived: task.archived,
    createdBy: task.createdBy, proposalReason: task.proposalReason ?? undefined, proposalConversationId: task.proposalConversationId ?? undefined,
    ownerConversation: owner && employeeId ? { ownerId: owner, employeeId } : undefined,
  };
}

async function storedItems(env: Env, workspaceId: string, userId: string, tasks: readonly TeamWorkTask[], viewerIsAdmin: boolean): Promise<TeamWorkItemDto[]> {
  const owners = [...new Set(tasks.flatMap((task) => task.ownerId?.startsWith("agent:") ? [task.ownerId] : []))];
  const reads = { ...env, AGENT_AUDIT: readTogether(env.AGENT_AUDIT) };
  const resolved = new Map(await Promise.all(owners.map(async (owner) => [owner, await resolveChatEmployeeId(reads, workspaceId, userId, owner).catch(() => null)] as const)));
  return tasks.map((task) => storedItem(task, viewerIsAdmin, task.ownerId ? resolved.get(task.ownerId) ?? null : null));
}

interface EmployeeName { id: string; slug: string }

/** An unreadable list hides only the chat links; the tasks still show. */
async function activeEmployees(env: Env, workspaceId: string): Promise<EmployeeName[]> {
  try {
    return (await env.AGENT_AUDIT.prepare(
      "SELECT id, slug FROM org_custom_agents WHERE org_id=? AND deleted_at IS NULL AND archived_at IS NULL AND json_valid(config_json)",
    ).bind(`team:${workspaceId}`).all<EmployeeName>()).results;
  } catch { return []; }
}

/** `resolveChatEmployeeId` for every owner on the board, in one call once the employees are known. A failed check hides only its own link. */
async function chatOwners(env: Env, workspaceId: string, userId: string, tasks: readonly TeamWorkTask[], employees: readonly EmployeeName[]): Promise<Map<string, string>> {
  const owners = [...new Set(tasks.flatMap((task) => task.ownerId?.startsWith("agent:") ? [task.ownerId] : []))];
  const checked = await Promise.all(owners.map(async (owner) => {
    const key = owner.slice("agent:".length), slug = sanitizeCustomAgentSlug(key);
    const employee = employees.find(({ id }) => id === key) ?? employees.find((item) => item.slug === slug);
    const allowed = employee ? await filterEmployeesByAccess(env, { workspaceId, userId }, [employee.id], "chat", (id) => id).catch(() => []) : [];
    return allowed.map((id) => [owner, id] as const);
  }));
  return new Map(checked.flat());
}

/** Publish board metadata only after storage commits; HTTP remains authoritative. */
async function publishTask(env: Env, workspaceId: string, task: TeamWorkTask, kind: "task.created" | "task.updated", userId: string): Promise<void> {
  if (!env.WorkspaceEvents) return;
  const patch: WorkspaceTaskPatch = {
    id: task.taskId, workspaceId, title: task.title, status: task.status, priority: task.priority,
    ownerId: task.ownerId, reviewerId: task.reviewerId, startDate: task.startDate, endDate: task.endDate,
    parentId: task.parentId, blocked: task.blocked, archived: task.archived, updatedAt: task.updatedAt, version: task.version, rank: task.rank,
    createdBy: task.createdBy, proposalReason: task.proposalReason, proposalConversationId: task.proposalConversationId,
  };
  try {
    const members = await getTeamWorkspace(env, workspaceId, userId);
    const userIds = members?.members.map((member) => member.userId) ?? [];
    if (userIds.length) await publishWorkspaceEvent(env, workspaceId, {
      audience: { userIds }, kind, entityId: task.taskId, payload: { task: patch },
    });
  } catch {
    // Delivery failure cannot undo a persisted task. Polling and reconnect repair it.
  }
}

async function readJson(request: Request): Promise<unknown> {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > BODY_LIMIT)) throw new TeamWorkTaskError("Request body is too large.", 413);
  const text = await request.text();
  if (text.length > BODY_LIMIT) throw new TeamWorkTaskError("Request body is too large.", 413);
  try { return JSON.parse(text); } catch { throw new TeamWorkTaskError("Request body must be a JSON object."); }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new TeamWorkTaskError(result.error.issues[0]?.message ?? "Invalid request body.");
  return result.data;
}

/** Workspace-owned tasks: any active member may create and edit; a reviewed task closes only by its reviewer or an admin. The actor comes from the session. */
async function mutateTeamWork(request: Request, env: Env, workspaceId: string, taskId: string | undefined, action: string | undefined): Promise<Response> {
  const allowed = taskId === undefined || action !== undefined ? "POST" : "PATCH";
  if (request.method !== allowed) return json({ error: "Method not allowed." }, 405);
  const originError = requireSameOriginBrowserMutation(request) ?? requireJsonContentType(request);
  if (originError) return originError;
  if (!isTeamWorkspaceId(workspaceId)) return missing();
  const selected = request.headers.get("X-Shiba-Workspace");
  if (selected !== null && selected !== workspaceId) return missing();
  if (!env.AGENT_AUDIT) return json({ error: "Workspace storage is unavailable." }, 503);
  try {
    const identity = await resolveUserId(request, env);
    if (!identity) return json({ error: "Authenticated human session required." }, 401);
    let userId: string;
    try { userId = normalizeTeamWorkspaceEmail(identity); }
    catch { return json({ error: "Authenticated email identity required." }, 403); }
    const membership = await getTeamWorkspaceMembership(env, workspaceId, userId);
    if (!membership) return action === "decision" ? missing() : json({ error: "Workspace membership required." }, 403);
    const authority = { admin: membership.role === "owner" || membership.role === "admin", userId, memberVersion: membership.version };
    const actorId = humanActorId(userId), body = await readJson(request);
    if (action === "decision") {
      const task = await decideTeamWorkTaskReview(env, workspaceId, taskId ?? "", actorId, parse(DECISION_BODY, body), authority);
      await publishTask(env, workspaceId, task, "task.updated", userId);
      return json({ task: (await storedItems(env, workspaceId, userId, [task], authority.admin))[0] });
    }
    if (action === "archive") {
      const task = await archiveTeamWorkTask(env, workspaceId, taskId ?? "", actorId);
      await publishTask(env, workspaceId, task, "task.updated", userId);
      return json({ task: (await storedItems(env, workspaceId, userId, [task], authority.admin))[0] });
    }
    if (action === "comments") {
      const { text } = parse(COMMENT_BODY, body);
      const task = await commentTeamWorkTask(env, workspaceId, taskId ?? "", actorId, text);
      await publishTask(env, workspaceId, task, "task.updated", userId);
      return json({ task: (await storedItems(env, workspaceId, userId, [task], authority.admin))[0] });
    }
    const patchEnvelope = taskId === undefined ? null : parse(PATCH_BODY, body);
    const { title, ...fields } = taskId === undefined ? parse(CREATE_BODY, body) : { title: undefined, ...patchEnvelope!.patch };
    for (const person of [fields.ownerId, fields.reviewerId]) {
      if (person?.startsWith("human:") && !await getTeamWorkspaceMembership(env, workspaceId, person.slice("human:".length))) {
        return json({ error: "Owner and reviewer must be workspace members." }, 400);
      }
    }
    if (taskId !== undefined) {
      const updated = await updateTeamWorkTask(env, workspaceId, taskId, actorId, { title, ...fields }, authority, patchEnvelope?.expectedVersion);
      void upsertWorkspaceSearchDoc(env, workspaceId, updated.taskId, "task", updated.title, updated.objective ?? "", updated.updatedAt);
      await publishTask(env, workspaceId, updated, "task.updated", userId);
      return json({ task: (await storedItems(env, workspaceId, userId, [updated], authority.admin))[0] });
    }
    // Pre-check what the follow-up update would reject so a failed create leaves no half-made task.
    if (fields.status === "proposed") return json({ error: "Only an agent can propose a task." }, 400);
    const denied = teamWorkReviewAuthorityError({ status: "todo", reviewerId: null }, actorId, fields, authority);
    if (denied) throw denied;
    if (fields.startDate && fields.endDate && fields.startDate > fields.endDate) return json({ error: "Start date must be on or before the end date." }, 400);
    const parent = fields.parentId ? await getTeamWorkTask(env, workspaceId, fields.parentId) : null;
    if (fields.parentId && (!parent || parent.archived)) return json({ error: "Parent task not found." }, 400);
    if (fields.waitingOn) await assertTeamWorkDependencies(env, workspaceId, "", fields.waitingOn);
    await assertTeamWorkCreateMove(env, workspaceId, "todo", fields);
    const created = await createTeamWorkTask(env, workspaceId, actorId, title ?? "");
    const task = Object.keys(fields).length ? await updateTeamWorkTask(env, workspaceId, created.taskId, actorId, fields, authority) : created;
    void upsertWorkspaceSearchDoc(env, workspaceId, task.taskId, "task", task.title, task.objective ?? "", task.updatedAt);
    await publishTask(env, workspaceId, task, "task.created", userId);
    return json({ task: (await storedItems(env, workspaceId, userId, [task], authority.admin))[0] }, 201);
  } catch (error) {
    if (error instanceof TeamWorkTaskError) return json({ error: error.message }, error.status);
    return json({ error: "Workspace work is temporarily unavailable." }, 503);
  }
}

/** Current explicit room grants are the sole source; personal histories are never enumerated. */
export async function handleTeamWork(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname === "/api/needs-you") return handleNeedsYou(request, env);
  if (url.pathname === "/api/needs-you/dismiss") return handleNeedsYouDismiss(request, env);
  const match = ROUTE.exec(url.pathname);
  if (!match) return null;
  if (request.headers.has("Authorization") || !await isAuthorizedRequest(request, env)) return json({ error: "Authenticated human session required." }, 401);
  const [, routeWorkspaceId = "", taskId, action] = match;
  if (taskId !== undefined || request.method === "POST") return mutateTeamWork(request, env, routeWorkspaceId, taskId, action);
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
  const origin = request.headers.get("Origin");
  if ((origin !== null && origin !== url.origin) || request.headers.get("Sec-Fetch-Site") === "cross-site") return json({ error: "Same-origin request required." }, 403);
  if (!isTeamWorkspaceId(match[1]) || url.searchParams.size > 0) return missing();
  const workspaceId = match[1];
  const selected = request.headers.get("X-Shiba-Workspace");
  if (selected !== null && selected !== workspaceId) return missing();
  if (!env.AGENT_AUDIT) return json({ error: "Workspace storage is unavailable." }, 503);
  try {
    const identity = await resolveUserId(request, env);
    if (!identity) return json({ error: "Authenticated human session required." }, 401);
    let userId: string;
    try { userId = normalizeTeamWorkspaceEmail(identity); }
    catch { return json({ error: "Authenticated email identity required." }, 403); }
    const scope = { tenantId: COLLAB_TENANT_ID, workspaceId, userId };
    const reads = { ...env, AGENT_AUDIT: readTogether(env.AGENT_AUDIT) };
    const readBoard = () => Promise.all([listTeamWorkTasks(reads, workspaceId), getTeamWorkspace(reads, workspaceId, userId), activeEmployees(reads, workspaceId)]);
    const firstReads = Promise.all([listRoomIdsWithHandoffs(reads, scope), readBoard()]);
    // Awaited after the membership check. Until then a failed read must not count as unhandled.
    firstReads.catch(() => undefined);
    const [membership, rooms] = await Promise.all([getTeamWorkspaceMembership(reads, workspaceId, userId), listCollaborationRooms(reads, scope)]);
    if (!membership) return missing();
    const [withHandoffs, firstBoard] = await firstReads;
    const considered = rooms.slice(0, TEAM_WORK_LIMITS.rooms);
    let truncated = rooms.length > TEAM_WORK_LIMITS.rooms;
    const contentReads = considered.map((room) => {
      if (!withHandoffs.has(room.roomId)) return null;
      const read = Promise.all([listCollaborationMemberships(reads, scope, room.roomId), listCollaborationHandoffs(reads, scope, room.roomId)]);
      read.catch(() => undefined);
      return read;
    });
    const readable = await readableRooms(reads, scope, considered.flatMap((room) => withHandoffs.has(room.roomId) ? [room.roomId] : []));
    const contents = await Promise.all(considered.map((room, index) => readable.has(room.roomId) ? contentReads[index] : null));
    const candidates: Candidate[] = [];
    for (const [roomIndex, room] of considered.entries()) {
      const content = contents[roomIndex];
      if (!content) continue;
      const [members, handoffs] = content;
      if (handoffs.length >= TEAM_WORK_LIMITS.tasks) truncated = true;
      for (const handoff of handoffs) {
        if (candidates.length >= TEAM_WORK_LIMITS.tasks) { truncated = true; break; }
        const recipient = members.find((member) => member.actorId === handoff.recipientActorId && member.userId === handoff.recipientUserId && member.status === "active");
        if (handoff.tenantId === scope.tenantId && handoff.workspaceId === workspaceId && handoff.roomId === room.roomId && recipient) candidates.push({ handoff, room, recipient });
      }
      if (candidates.length >= TEAM_WORK_LIMITS.tasks) {
        if (roomIndex + 1 < rooms.length) truncated = true;
        break;
      }
    }
    const contexts = await Promise.all(candidates.map(async ({ handoff }) => handoff.status === "active" && await isCollaborationContextCurrent(reads, handoff.handoffId)));
    const projected = await boundedMap([...candidates.entries()], TEAM_WORK_LIMITS.concurrentReads,
      ([index, candidate]) => project(request, env, reads, scope, candidate, contexts[index]!));
    // Executor answers take time, so every handoff, source and approval is read again before anything leaves.
    const recheck = async (): Promise<TeamWorkItemDto[]> => {
      const current = await Promise.all(candidates.map(async ({ handoff }, index) => {
        const task = projected[index];
        if (!task) return null;
        const [fresh, contextCurrent] = await Promise.all([
          getCollaborationHandoff(reads, scope, task.id), handoff.status !== "active" || isCollaborationContextCurrent(reads, task.id),
        ]);
        if (!fresh || fresh.status !== handoff.status || (handoff.status === "active" && !isSameCollaborationHandoff(handoff, fresh))) return null;
        return contextCurrent ? task : withheld(task, "blocked");
      }));
      const approved = await boundedMap([...current.entries()], TEAM_WORK_LIMITS.concurrentReads, async ([index, task]) =>
        !task?.viewerCanApprove || await pendingApprovalForViewer(request, env, scope, candidates[index]!.handoff) ? task : withheld(task, "unknown"));
      return approved.filter((task) => task !== null);
    };
    const viewerIsAdmin = membership.role === "owner" || membership.role === "admin";
    // Room work can wait for executors, so the board is read again beside its recheck.
    const [shared, [stored, workspace, employees]] = await Promise.all([recheck(), candidates.length ? readBoard() : firstBoard]);
    truncated ||= stored.truncated;
    // Last of all, so a person who left the workspace or a room during the reads above gets nothing from it.
    const [finalMembership, stillReadable, owners] = await Promise.all([
      getTeamWorkspaceMembership(reads, workspaceId, userId), readableRooms(reads, scope, shared.map((task) => task.roomId)),
      chatOwners(reads, workspaceId, userId, stored.tasks, employees),
    ]);
    const tasks = [...shared.filter((task) => stillReadable.has(task.roomId)), ...stored.tasks.map((task) => storedItem(task, viewerIsAdmin, task.ownerId ? owners.get(task.ownerId) : null))];
    if (!workspace || !finalMembership || finalMembership.version !== membership.version) return missing();
    const reviewerCandidates = workspace.members.map((member) => ({ id: humanActorId(member.userId), name: member.userId }));
    return json({ workspaceId, currentActorId: humanActorId(userId), reviewerCandidates, viewerIsAdmin, tasks: tasks.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)), truncated });
  } catch {
    return json({ error: "Workspace work is temporarily unavailable." }, 503);
  }
}

const OWNED_RUN_CAP = 100;

/** Runs on the caller's orchestrator, limited to the workspace they asked about. */
async function ownedWorkspaceRuns(env: Env, agentName: string, workspaceId: string | null): Promise<SuggestionRun[]> {
  if (!env.WorkOrchestrator) return [];
  try {
    const stub = await getAgentByName(env.WorkOrchestrator, agentName);
    const response = await stub.fetch(new Request("https://internal/api/runs"));
    if (!response.ok) return [];
    const body = await response.json() as { runs?: Array<{ runId?: string; orgId?: string; createdAt?: number; task?: string; status?: string; archivedAt?: number; queuedBy?: string; parentRunId?: string; reviewOf?: string; slackCommandOrigin?: string }> };
    const teamOrg = workspaceId && isTeamWorkspaceId(workspaceId) ? `team:${workspaceId}` : null;
    return (body.runs ?? [])
      .filter((run): run is typeof run & { runId: string } => typeof run.runId === "string" && run.runId.length > 0)
      .filter((run) => teamOrg ? run.orgId === teamOrg : !String(run.orgId ?? "").startsWith("team:"))
      .sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0))
      .slice(0, OWNED_RUN_CAP)
      .map((run) => ({ runId: run.runId, task: String(run.task ?? ""), status: String(run.status ?? ""), createdAt: run.createdAt ?? 0, archivedAt: run.archivedAt, queuedBy: run.queuedBy, parentRunId: run.parentRunId, reviewOf: run.reviewOf, slackCommandOrigin: run.slackCommandOrigin }));
  } catch {
    return [];
  }
}

async function milestoneRows<T extends { run_id: string }>(
  env: Env,
  kind: string,
  runIds: string[],
  limit: number,
): Promise<T[]> {
  if (!env.AGENT_AUDIT || runIds.length === 0) return [];
  const marks = runIds.map(() => "?").join(",");
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT run_id, text, created_at FROM run_milestones
     WHERE kind = ? AND run_id IN (${marks})
     ORDER BY created_at DESC LIMIT ${limit}`,
  ).bind(kind, ...runIds).all<T>();
  return rows.results;
}

function learningWorkspace(header: string | null): string {
  const workspaceId = header?.trim();
  return workspaceId && isTeamWorkspaceId(workspaceId) ? `team:${workspaceId}` : DASHBOARD_ORG_ID;
}

async function handleNeedsYouDismiss(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (request.headers.has("Authorization") || !(await isAuthorizedRequest(request, env))) {
    return json({ error: "Authenticated human session required." }, 401);
  }
  const originError = requireSameOriginBrowserMutation(request) ?? requireJsonContentType(request);
  if (originError) return originError;
  const identity = await resolveUserId(request, env);
  if (!identity || !env.AGENT_AUDIT) return json({ error: "Authenticated human session required." }, 401);
  const body = await request.json().catch(() => null) as { id?: unknown } | null;
  if (typeof body?.id !== "string" || !/^[a-z]+:[\w:.-]{1,128}$/.test(body.id)) return json({ error: "Invalid suggestion id." }, 400);
  await createNeedsYouDismissalStore(env.AGENT_AUDIT).dismissSuggestion(identity, body.id, Date.now());
  return json({ ok: true });
}

async function readOnboardingStatus(request: Request, env: Env): Promise<OnboardingStatus | null> {
  try {
    const response = await handleOnboardingProgress(new Request(new URL("/api/onboarding/progress", request.url), { headers: request.headers }), env);
    if (!response?.ok) return null;
    return ((await response.json()) as { status?: OnboardingStatus }).status ?? null;
  } catch {
    return null;
  }
}

const ENDED_RUN: ReadonlySet<string> = new Set(["completed", "error", "aborted", "cancelled"]);

async function handleNeedsYou(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
  if (request.headers.has("Authorization") || !(await isAuthorizedRequest(request, env))) {
    return json({ error: "Authenticated human session required." }, 401);
  }
  const identity = await resolveUserId(request, env);
  if (!identity) return json({ error: "Authenticated human session required." }, 401);
  const storeTarget = await resolveRunStoreTarget(request, env, new URL(request.url));
  const ownerId = "error" in storeTarget ? identity : storeTarget.userId;
  const runs = "error" in storeTarget
    ? []
    : await ownedWorkspaceRuns(env, storeTarget.agentName, request.headers.get("X-Shiba-Workspace"));
  const runIds = runs.map((run) => run.runId);
  const endedRunIds = new Set(runs.filter((run) => ENDED_RUN.has(run.status)).map((run) => run.runId));
  const questions = env.AGENT_AUDIT
    ? (await env.AGENT_AUDIT.prepare(
      `SELECT run_id, ask_id, request_json, created_at FROM ask_user_pending
       WHERE owner_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 50`,
    ).bind(ownerId).all<{ run_id: string; ask_id: string; request_json: string; created_at: number }>()).results
    : [];
  // Questions an employee asked through a question card on one of this scope's runs.
  const cardQuestions = env.AGENT_AUDIT
    ? (await env.AGENT_AUDIT.prepare(
      `SELECT run_id, block_id, fallback_text, created_at, json_extract(block_json, '$.type') AS block_type FROM ui_block_questions
       WHERE tenant_id = ? AND owner_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 50`,
    ).bind(COLLAB_TENANT_ID, ownerId).all<{ run_id: string; block_id: string; fallback_text: string; created_at: number; block_type: string | null }>()).results
      .map((row) => ({ ...row, run_id: row.run_id.split(":ui-task:")[0]! }))
      // A run that ended does not read an answer any more. A connect card still resumes its own paused call.
      .filter((row) => runIds.includes(row.run_id) && (row.block_type === "connect_app" || !endedRunIds.has(row.run_id)))
    : [];
  let approvals: unknown[] = [];
  try {
    const listed = await fetch(new Request(new URL("/api/approvals", request.url), { headers: request.headers }));
    if (listed.ok) {
      const body = await listed.json() as { approvals?: unknown[] };
      approvals = body.approvals ?? [];
    }
  } catch {
    approvals = [];
  }
  let mentions: unknown[] = [];
  let handoffs: unknown[] = [];
  try {
    const noteUrl = new URL("/api/notifications?unread=1&kind=mention,handoff", request.url);
    const notes = await fetch(new Request(noteUrl, { headers: request.headers }));
    if (notes.ok) {
      const body = await notes.json() as { notifications?: Array<{ kind?: string }> };
      const rows = body.notifications ?? [];
      mentions = rows.filter((row) => row.kind === "mention");
      handoffs = rows.filter((row) => row.kind === "handoff");
    }
  } catch {
    mentions = [];
    handoffs = [];
  }
  const blocked = await milestoneRows<{ run_id: string; text: string; created_at: number }>(env, "blocked", runIds, 20);
  const progress: Record<string, string> = {};
  for (const row of await milestoneRows<{ run_id: string; text: string }>(env, "status", runIds, 80)) {
    if (!progress[row.run_id]) progress[row.run_id] = row.text;
  }
  for (const row of [...blocked, ...questions, ...cardQuestions]) {
    if (!runIds.includes(row.run_id) || progress[row.run_id]) continue;
    const status = await latestStatusText(env, row.run_id);
    if (status) progress[row.run_id] = status;
  }
  const learningSuggestions = env.AGENT_AUDIT
    ? await d1LearningPort(env.AGENT_AUDIT)
      .listSuggestions(learningWorkspace(request.headers.get("X-Shiba-Workspace")), ownerId)
      .catch(() => [])
    : [];
  const now = Date.now();
  const suggestions = buildSuggestions({
    runs,
    approvals: approvals as Array<{ createdAt?: number }>,
    onboarding: await readOnboardingStatus(request, env),
    dismissedIds: env.AGENT_AUDIT ? await createNeedsYouDismissalStore(env.AGENT_AUDIT).readDismissedIds(identity, now) : new Set(),
    now,
  });
  return json({
    suggestions,
    approvals,
    learningSuggestions: learningSuggestions.map((row) => ({
      id: row.id,
      skillId: row.skillId,
      skillName: row.name,
      droppedShare: row.droppedShare,
      employeeId: row.employeeId,
      createdAt: row.createdAt,
    })),
    questions: questions.map((row) => ({
      runId: row.run_id,
      askId: row.ask_id,
      prompt: (() => { try { return String((JSON.parse(row.request_json) as { prompt?: string }).prompt ?? "Question"); } catch { return "Question"; } })(),
      updatedAt: row.created_at,
      progressText: progress[row.run_id] ?? null,
    })).concat(cardQuestions.map((row) => ({
      runId: row.run_id,
      askId: row.block_id,
      prompt: row.fallback_text.split("\n").find((line) => line.trim())?.trim().slice(0, 240) || "Question",
      updatedAt: row.created_at,
      progressText: progress[row.run_id] ?? null,
    }))),
    mentions,
    handoffs,
    progress,
    blocked: blocked.map((row) => ({
      runId: row.run_id,
      title: row.text,
      updatedAt: row.created_at,
      progressText: progress[row.run_id] ?? row.text,
    })),
  });
}

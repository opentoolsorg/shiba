import { COLLAB_TENANT_ID } from "./collaboration-store.js";
import type { Env } from "./env.js";
import { randomHex } from "./mailbox-store.js";

type StoreEnv = Pick<Env, "AGENT_AUDIT">;
export type TeamWorkTaskStatus = "backlog" | "todo" | "in-progress" | "in-review" | "done" | "cancelled";
export type TeamWorkTaskPriority = "none" | "low" | "medium" | "high" | "urgent";
export interface TeamWorkActivityEntry { id: string; kind: "created" | "change" | "comment"; actorId: string; text: string; at: number }
export interface TeamWorkTaskPatch {
  title?: string; status?: TeamWorkTaskStatus; priority?: TeamWorkTaskPriority; blocked?: boolean;
  ownerId?: string | null; reviewerId?: string | null; startDate?: string | null; endDate?: string | null;
  parentId?: string | null; objective?: string | null; waitingOn?: string[]; context?: string[]; doneWhen?: string[];
}
export interface TeamWorkTask {
  taskId: string; workspaceId: string; title: string; status: TeamWorkTaskStatus; priority: TeamWorkTaskPriority;
  ownerId: string | null; reviewerId: string | null; startDate: string | null; endDate: string | null; parentId: string | null;
  blocked: boolean; objective: string | null; waitingOn: string[]; context: string[]; doneWhen: string[];
  activity: TeamWorkActivityEntry[]; archived: boolean; createdBy: string; version: number; createdAt: number; updatedAt: number;
  roomId: string | null; threadRootMessageId: string | null;
}
interface Row {
  task_id: string; workspace_id: string; title: string; status: TeamWorkTaskStatus; priority: TeamWorkTaskPriority;
  owner_id: string | null; reviewer_id: string | null; start_date: string | null; end_date: string | null; parent_id: string | null;
  blocked: number; objective: string | null; waiting_on_json: string; context_json: string; done_when_json: string;
  activity_json: string; archived: number; created_by: string; version: number; created_at: number; updated_at: number;
  room_id?: string | null; thread_root_message_id?: string | null;
}

export type TeamWorkReviewDecision = ({ decision: "approve" } | { decision: "send-back"; reason: string }) & { expectedVersion?: number };
export interface TeamWorkReviewAuthority { admin: boolean; userId: string; memberVersion: number }

export class TeamWorkTaskError extends Error {
  constructor(message: string, readonly status = 400) { super(message); this.name = "TeamWorkTaskError"; }
}

export const TEAM_WORK_TASK_LIMITS = { tasks: 500, activity: 200, parentDepth: 50 } as const;
// Runtime mirror of migrations/0036_team_work_tasks.sql for databases not yet migrated.
async function ensureSchema(env: StoreEnv): Promise<D1Database> {
  if (!env.AGENT_AUDIT) throw new TeamWorkTaskError("Workspace storage is unavailable.", 503);
  return env.AGENT_AUDIT;
}

function toTask(row: Row): TeamWorkTask {
  return {
    taskId: row.task_id, workspaceId: row.workspace_id, title: row.title, status: row.status, priority: row.priority,
    ownerId: row.owner_id, reviewerId: row.reviewer_id, startDate: row.start_date, endDate: row.end_date, parentId: row.parent_id,
    blocked: row.blocked === 1, objective: row.objective, waitingOn: JSON.parse(row.waiting_on_json), context: JSON.parse(row.context_json),
    doneWhen: JSON.parse(row.done_when_json), activity: JSON.parse(row.activity_json), archived: row.archived === 1,
    createdBy: row.created_by, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at,
    roomId: row.room_id ?? null, threadRootMessageId: row.thread_root_message_id ?? null,
  };
}

const activity = (kind: TeamWorkActivityEntry["kind"], actorId: string, text: string, at: number): TeamWorkActivityEntry =>
  ({ id: `act_${randomHex(12)}`, kind, actorId, text, at });

export async function getTeamWorkTask(env: StoreEnv, workspaceId: string, taskId: string): Promise<TeamWorkTask | null> {
  const db = await ensureSchema(env);
  const row = await db.prepare("SELECT * FROM team_work_tasks WHERE tenant_id=? AND workspace_id=? AND task_id=?")
    .bind(COLLAB_TENANT_ID, workspaceId, taskId).first<Row>();
  return row ? toTask(row) : null;
}

export async function listTeamWorkTasks(env: StoreEnv, workspaceId: string): Promise<{ tasks: TeamWorkTask[]; truncated: boolean }> {
  const db = await ensureSchema(env);
  const { results } = await db.prepare(
    "SELECT * FROM team_work_tasks WHERE tenant_id=? AND workspace_id=? AND archived=0 ORDER BY updated_at DESC, task_id LIMIT ?",
  ).bind(COLLAB_TENANT_ID, workspaceId, TEAM_WORK_TASK_LIMITS.tasks + 1).all<Row>();
  return { tasks: results.slice(0, TEAM_WORK_TASK_LIMITS.tasks).map(toTask), truncated: results.length > TEAM_WORK_TASK_LIMITS.tasks };
}

export async function createTeamWorkTask(env: StoreEnv, workspaceId: string, actorId: string, title: string, now = Date.now()): Promise<TeamWorkTask> {
  const db = await ensureSchema(env);
  const taskId = `task_${randomHex(12)}`;
  const log = JSON.stringify([activity("created", actorId, "Created the task", now)]);
  await db.prepare(`INSERT INTO team_work_tasks
    (tenant_id,workspace_id,task_id,title,status,priority,activity_json,created_by,version,created_at,updated_at)
    VALUES (?,?,?,?,'todo','medium',?,?,1,?,?)`)
    .bind(COLLAB_TENANT_ID, workspaceId, taskId, title, log, actorId, now, now).run();
  const task = await getTeamWorkTask(env, workspaceId, taskId);
  if (!task) throw new TeamWorkTaskError("Task could not be created.", 503);
  return task;
}

async function assertParent(env: StoreEnv, workspaceId: string, taskId: string, parentId: string): Promise<void> {
  let cursor: string | null = parentId;
  for (let depth = 0; cursor; depth++) {
    if (cursor === taskId) throw new TeamWorkTaskError("A task cannot be inside itself.");
    if (depth >= TEAM_WORK_TASK_LIMITS.parentDepth) throw new TeamWorkTaskError("Task nesting is too deep.");
    const parent = await getTeamWorkTask(env, workspaceId, cursor);
    if (!parent || (depth === 0 && parent.archived)) throw new TeamWorkTaskError("Parent task not found.");
    cursor = parent.parentId;
  }
}

const describeChange = (key: keyof TeamWorkTaskPatch, value: TeamWorkTaskPatch[keyof TeamWorkTaskPatch]): string =>
  value === null || (Array.isArray(value) && value.length === 0) ? `Cleared ${key}`
    : Array.isArray(value) ? `Updated ${key}` : `Changed ${key} to ${String(value)}`;

const COLUMNS: Record<keyof TeamWorkTaskPatch, string> = {
  title: "title", status: "status", priority: "priority", blocked: "blocked", ownerId: "owner_id", reviewerId: "reviewer_id",
  startDate: "start_date", endDate: "end_date", parentId: "parent_id", objective: "objective",
  waitingOn: "waiting_on_json", context: "context_json", doneWhen: "done_when_json",
};

async function write(env: StoreEnv, task: TeamWorkTask, sets: Record<string, unknown>, entries: TeamWorkActivityEntry[], now: number, authority?: TeamWorkReviewAuthority): Promise<TeamWorkTask> {
  const db = await ensureSchema(env);
  const log = [...task.activity, ...entries].slice(-TEAM_WORK_TASK_LIMITS.activity);
  const columns = Object.keys(sets);
  const result = await db.prepare(`UPDATE team_work_tasks SET ${columns.map((column) => `${column}=?`).join(",")}${columns.length ? "," : ""}
    activity_json=?,version=version+1,updated_at=? WHERE tenant_id=? AND workspace_id=? AND task_id=? AND version=?${authority ?
      ` AND EXISTS(SELECT 1 FROM team_workspace_memberships m WHERE m.tenant_id=team_work_tasks.tenant_id
        AND m.workspace_id=team_work_tasks.workspace_id AND m.user_id=? AND m.status='active' AND m.version=?)` : ""}`)
    .bind(...Object.values(sets), JSON.stringify(log), now, COLLAB_TENANT_ID, task.workspaceId, task.taskId, task.version,
      ...(authority ? [authority.userId, authority.memberVersion] : [])).run();
  if (!result.meta.changes) throw new TeamWorkTaskError("Task or workspace membership changed; reload and retry.", 409);
  const fresh = await getTeamWorkTask(env, task.workspaceId, task.taskId);
  if (!fresh) throw new TeamWorkTaskError("Task not found.", 404);
  return fresh;
}

async function current(env: StoreEnv, workspaceId: string, taskId: string): Promise<TeamWorkTask> {
  const task = await getTeamWorkTask(env, workspaceId, taskId);
  if (!task || task.archived) throw new TeamWorkTaskError("Task not found.", 404);
  return task;
}

const isReviewer = (task: Pick<TeamWorkTask, "reviewerId">, actorId: string, authority: TeamWorkReviewAuthority) =>
  authority.admin || task.reviewerId === actorId;

/**
 * Once a task has a reviewer, closing it, skipping its review and changing the reviewer belong to that reviewer
 * or a workspace admin. A task that is given a reviewer in the same edit is held to that reviewer.
 */
export function teamWorkReviewAuthorityError(
  task: Pick<TeamWorkTask, "status" | "reviewerId">, actorId: string, patch: TeamWorkTaskPatch, authority: TeamWorkReviewAuthority,
): TeamWorkTaskError | null {
  if (task.reviewerId && !isReviewer(task, actorId, authority)) {
    if (task.status === "in-review" && patch.status === "cancelled") return new TeamWorkTaskError("Only the reviewer or a workspace admin can close a task from review.", 403);
    if (patch.reviewerId !== undefined && patch.reviewerId !== task.reviewerId) return new TeamWorkTaskError("Only the reviewer or a workspace admin can change the reviewer.", 403);
  }
  if (patch.status !== "done" || task.status === "done") return null;
  if (patch.reviewerId === actorId && task.reviewerId !== actorId) {
    return new TeamWorkTaskError("Assign a reviewer first, then mark the task done.", 409);
  }
  const reviewer = patch.reviewerId === undefined ? task.reviewerId : patch.reviewerId;
  if (reviewer && !authority.admin && reviewer !== actorId) {
    return new TeamWorkTaskError("Only the reviewer or a workspace admin can mark a reviewed task done.", 403);
  }
  return null;
}

export async function updateTeamWorkTask(env: StoreEnv, workspaceId: string, taskId: string, actorId: string, patch: TeamWorkTaskPatch, authority: TeamWorkReviewAuthority, now = Date.now()): Promise<TeamWorkTask> {
  const task = await current(env, workspaceId, taskId);
  const denied = teamWorkReviewAuthorityError(task, actorId, patch, authority);
  if (denied) throw denied;
  if (patch.parentId) await assertParent(env, workspaceId, taskId, patch.parentId);
  const start = patch.startDate === undefined ? task.startDate : patch.startDate;
  const end = patch.endDate === undefined ? task.endDate : patch.endDate;
  if (start && end && start > end) throw new TeamWorkTaskError("Start date must be on or before the end date.");
  const sets: Record<string, unknown> = {};
  const entries: TeamWorkActivityEntry[] = [];
  for (const [key, value] of Object.entries(patch) as [keyof TeamWorkTaskPatch, TeamWorkTaskPatch[keyof TeamWorkTaskPatch]][]) {
    if (value === undefined) continue;
    sets[COLUMNS[key]] = Array.isArray(value) ? JSON.stringify(value) : typeof value === "boolean" ? Number(value) : value;
    entries.push(activity("change", actorId, describeChange(key, value), now));
  }
  return write(env, task, sets, entries, now, authority);
}

export async function archiveTeamWorkTask(env: StoreEnv, workspaceId: string, taskId: string, actorId: string, now = Date.now()): Promise<TeamWorkTask> {
  const task = await current(env, workspaceId, taskId);
  return write(env, task, { archived: 1 }, [activity("change", actorId, "Archived the task", now)], now);
}

export async function commentTeamWorkTask(env: StoreEnv, workspaceId: string, taskId: string, actorId: string, text: string, now = Date.now()): Promise<TeamWorkTask> {
  const task = await current(env, workspaceId, taskId);
  return write(env, task, {}, [activity("comment", actorId, text, now)], now);
}

/** A decision only moves the task and logs it; it never creates a run, publication or sandbox. */
export async function decideTeamWorkTaskReview(env: StoreEnv, workspaceId: string, taskId: string, actorId: string, input: TeamWorkReviewDecision, authority: TeamWorkReviewAuthority, now = Date.now()): Promise<TeamWorkTask> {
  const task = await current(env, workspaceId, taskId);
  if (task.status !== "in-review") throw new TeamWorkTaskError("Task is not in review.", 409);
  if (!task.reviewerId) throw new TeamWorkTaskError("Task has no reviewer.", 409);
  if (!isReviewer(task, actorId, authority)) throw new TeamWorkTaskError("Only the reviewer or a workspace admin can decide this review.", 403);
  if (input.expectedVersion !== undefined && task.version !== input.expectedVersion) {
    throw new TeamWorkTaskError("Task changed since you opened it; review the latest version and retry.", 409);
  }
  return input.decision === "approve"
    ? write(env, task, { status: "done" }, [activity("change", actorId, "Approved the task", now)], now, authority)
    : write(env, task, { status: "in-progress" }, [activity("change", actorId, `Sent the task back: ${input.reason}`, now)], now, authority);
}

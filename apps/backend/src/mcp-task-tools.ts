/**
 * Workspace task MCP tools: list, create, update and comment on the team
 * workspace's task board.
 *
 * Authorization reuses the workspace-membership rule the Work routes apply: the
 * acting member must hold an active membership for the target team workspace,
 * and the store's conditional write re-checks that membership version. The
 * tools never start a run, sandbox, approval-to-run or notification: assigning a
 * task to an employee only stores the owner string, and nothing in this module
 * dispatches work.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { isTeamWorkspaceId } from "@shiba/shared";
import { z } from "zod";
import type { Env } from "./env.js";
import type { ToolRegistry } from "./mcp-gateway.js";
import { employeeDispatchRefusal } from "./mcp-notes-tools.js";
import { normalizeTeamWorkspaceEmail, getTeamWorkspaceMembership } from "./team-workspaces-store.js";
import {
  assertTeamWorkCreateMove, assertTeamWorkDependencies, commentTeamWorkTask, createTeamWorkTask, getTeamWorkTask, listArchivedTeamWorkProposals, listTeamWorkTasks, teamWorkReviewAuthorityError,
  updateTeamWorkTask, TeamWorkTaskError,
  type TeamWorkReviewAuthority, type TeamWorkTask, type TeamWorkTaskPatch,
} from "./team-work-tasks-store.js";
import { workspaceIdForOrg } from "./mcp-notes-tools.js";

export const TASKS_LIST_TOOL = "tasks_list" as const;
export const TASKS_CREATE_TOOL = "tasks_create" as const;
export const TASKS_UPDATE_TOOL = "tasks_update" as const;
export const TASKS_COMMENT_TOOL = "tasks_comment" as const;
export const TASKS_READ_SCOPE = "tasks:read" as const;
export const TASKS_WRITE_SCOPE = "tasks:write" as const;

const TASK_ID = z.string().regex(/^task_[a-f0-9]{24}$/);
const line = z.string().trim().min(1).max(200);
const lines = z.array(z.string().trim().min(1).max(500)).max(50);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "Invalid date.");
const actorRef = z.string().regex(/^(human|agent):\S{1,320}$/)
  .transform((actor) => actor.startsWith("human:") ? actor.toLowerCase() : actor);
const PATCH_FIELDS = z.object({
  title: line, status: z.enum(["proposed", "backlog", "todo", "in-progress", "in-review", "done", "cancelled"]),
  priority: z.enum(["none", "low", "medium", "high", "urgent"]), blocked: z.boolean(),
  ownerId: actorRef.nullable(), reviewerId: actorRef.nullable(), startDate: day.nullable(), endDate: day.nullable(),
  parentId: TASK_ID.nullable(), objective: z.string().trim().max(4000).nullable(),
  waitingOn: lines, context: lines, doneWhen: lines,
  afterId: TASK_ID.nullable(), beforeId: TASK_ID.nullable(),
}).partial();

export const tasksListArgsSchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
}).strict();

export const tasksCreateArgsSchema = PATCH_FIELDS.extend({
  title: line,
  /** Required with status "proposed": why the agent thinks this is worth doing. */
  proposalReason: z.string().trim().min(1).max(500).optional(),
  proposalConversationId: z.string().trim().min(1).max(500).optional(),
}).strict();

export const tasksUpdateArgsSchema = z.object({
  taskId: TASK_ID,
  patch: PATCH_FIELDS.strict().refine((patch) => Object.keys(patch).length > 0, "Patch must change at least one field."),
}).strict();

export const tasksCommentArgsSchema = z.object({
  taskId: TASK_ID,
  text: z.string().trim().min(1).max(4000),
}).strict();

export const TASK_TOOL_INPUTS = {
  [TASKS_LIST_TOOL]: tasksListArgsSchema,
  [TASKS_CREATE_TOOL]: tasksCreateArgsSchema,
  [TASKS_UPDATE_TOOL]: tasksUpdateArgsSchema,
  [TASKS_COMMENT_TOOL]: tasksCommentArgsSchema,
} as const;

function textResult(payload: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload };
}

function errorResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

function taskSummary(task: TeamWorkTask) {
  return {
    taskId: task.taskId, title: task.title, status: task.status, priority: task.priority,
    ownerId: task.ownerId, reviewerId: task.reviewerId, startDate: task.startDate, endDate: task.endDate,
    parentId: task.parentId, blocked: task.blocked, objective: task.objective,
    waitingOn: task.waitingOn, context: task.context, doneWhen: task.doneWhen,
    proposalReason: task.proposalReason, proposalConversationId: task.proposalConversationId,
    version: task.version, createdBy: task.createdBy, createdAt: task.createdAt, updatedAt: task.updatedAt,
    archived: task.archived, activity: task.activity,
  };
}

interface TaskAuthority {
  workspaceId: string;
  actorId: string;
  authority: TeamWorkReviewAuthority;
}

/**
 * Resolve the team workspace and the acting member's current membership from
 * the verified principal. Every tool below starts here, so a cross-workspace
 * call is refused before any store write.
 */
async function resolveTaskAuthority(
  env: Env,
  principal: string,
  orgId: string | undefined,
  employeeId: string | undefined,
): Promise<TaskAuthority | CallToolResult> {
  const workspaceId = workspaceIdForOrg(orgId);
  if (!isTeamWorkspaceId(workspaceId)) return errorResult("Workspace tasks are available only in a team workspace.");
  let userId: string;
  try { userId = normalizeTeamWorkspaceEmail(principal); }
  catch { return errorResult("An authenticated member email is required for workspace tasks."); }
  if (!env.AGENT_AUDIT) return errorResult("Workspace storage is unavailable.");
  const membership = await getTeamWorkspaceMembership(env, workspaceId, userId);
  if (!membership) return errorResult("Workspace membership is required for this task.");
  return {
    workspaceId,
    actorId: employeeId ? `agent:${employeeId}` : `human:${userId}`,
    authority: { admin: membership.role === "owner" || membership.role === "admin", userId, memberVersion: membership.version },
  };
}

function isAuthority(value: TaskAuthority | CallToolResult): value is TaskAuthority {
  return "authority" in value;
}

/** Reuse the route's rule: a human owner or reviewer must be a current member. */
async function humanAssigneesAreMembers(env: Env, workspaceId: string, patch: TeamWorkTaskPatch): Promise<boolean> {
  for (const person of [patch.ownerId, patch.reviewerId]) {
    if (person?.startsWith("human:") && !await getTeamWorkspaceMembership(env, workspaceId, person.slice("human:".length))) return false;
  }
  return true;
}

function storeFailure(error: unknown): CallToolResult {
  if (error instanceof TeamWorkTaskError) return { ...errorResult(error.message), structuredContent: { status: error.status } };
  return errorResult("Workspace task storage is temporarily unavailable.");
}

export function registerTaskTools(registry: ToolRegistry, env: Env): void {
  registry.registerTool(
    TASKS_LIST_TOOL,
    TASKS_READ_SCOPE,
    async (args, ctx): Promise<CallToolResult> => {
      const parsed = tasksListArgsSchema.safeParse(args);
      if (!parsed.success) return errorResult(parsed.error.issues[0]?.message ?? "Invalid tasks_list input.");
      const scope = await resolveTaskAuthority(env, ctx.principal.principal, ctx.principal.orgId, ctx.employeeContext?.employeeId);
      if (!isAuthority(scope)) return scope;
      const { tasks, truncated } = await listTeamWorkTasks(env, scope.workspaceId);
      const dismissedProposals = scope.actorId.startsWith("agent:")
        ? (await listArchivedTeamWorkProposals(env, scope.workspaceId, scope.actorId)).map(taskSummary)
        : [];
      const limit = parsed.data.limit ?? 50;
      return textResult({
        workspaceId: scope.workspaceId, tasks: tasks.slice(0, limit).map(taskSummary),
        returned: Math.min(tasks.length, limit), truncated: truncated || tasks.length > limit,
        dismissedProposals,
      });
    },
    {
      description: "List the shared task board of this team workspace. Requires active workspace membership. Agent callers also receive dismissedProposals so they can read feedback left on their archived proposals.",
      inputSchema: tasksListArgsSchema.shape,
      annotations: { readOnlyHint: true },
    },
  );

  registry.registerTool(
    TASKS_CREATE_TOOL,
    TASKS_WRITE_SCOPE,
    async (args, ctx): Promise<CallToolResult> => {
      const parsed = tasksCreateArgsSchema.safeParse(args);
      if (!parsed.success) return errorResult(parsed.error.issues[0]?.message ?? "Invalid tasks_create input.");
      const refused = employeeDispatchRefusal(ctx);
      if (refused) return refused;
      const scope = await resolveTaskAuthority(env, ctx.principal.principal, ctx.principal.orgId, ctx.employeeContext?.employeeId);
      if (!isAuthority(scope)) return scope;
      const { title, proposalReason, proposalConversationId, ...input } = parsed.data;
      const proposed = input.status === "proposed";
      if (proposed && !proposalReason) return errorResult("Give a proposalReason: one or two sentences on why this task is worth doing.");
      if (!proposed && (proposalReason || proposalConversationId)) return errorResult("Proposal metadata requires status proposed.");
      const fields = proposed
        ? { ...input, ownerId: input.ownerId ?? scope.actorId, reviewerId: input.reviewerId ?? `human:${scope.authority.userId}` }
        : input;
      try {
        if (!await humanAssigneesAreMembers(env, scope.workspaceId, fields)) return errorResult("Owner and reviewer must be workspace members.");
        const denied = teamWorkReviewAuthorityError({ status: "todo", reviewerId: null }, scope.actorId, fields, scope.authority);
        if (denied) return storeFailure(denied);
        if (fields.startDate && fields.endDate && fields.startDate > fields.endDate) return errorResult("Start date must be on or before the end date.");
        const parent = fields.parentId ? await getTeamWorkTask(env, scope.workspaceId, fields.parentId) : null;
        if (fields.parentId && (!parent || parent.archived)) return errorResult("Parent task not found.");
        if (fields.waitingOn) await assertTeamWorkDependencies(env, scope.workspaceId, "", fields.waitingOn);
        const initialStatus = fields.status ?? "todo";
        await assertTeamWorkCreateMove(env, scope.workspaceId, initialStatus, fields);
        const created = await createTeamWorkTask(
          env, scope.workspaceId, scope.actorId, title, Date.now(), initialStatus,
          proposed && proposalReason ? { reason: proposalReason, conversationId: proposalConversationId ?? null } : undefined,
        );
        const { status: _status, ...followup } = fields;
        const task = Object.keys(followup).length
          ? await updateTeamWorkTask(env, scope.workspaceId, created.taskId, scope.actorId, followup, scope.authority)
          : created;
        return textResult({ task: taskSummary(task) });
      } catch (error) {
        return storeFailure(error);
      }
    },
    {
      description: "Create a task on this team workspace's shared board. Available only to an employee through approved tool dispatch; assigning an owner never starts work and only records who owns the task.",
      inputSchema: tasksCreateArgsSchema.shape,
      annotations: { readOnlyHint: false },
    },
  );

  registry.registerTool(
    TASKS_UPDATE_TOOL,
    TASKS_WRITE_SCOPE,
    async (args, ctx): Promise<CallToolResult> => {
      const parsed = tasksUpdateArgsSchema.safeParse(args);
      if (!parsed.success) return errorResult(parsed.error.issues[0]?.message ?? "Invalid tasks_update input.");
      const refused = employeeDispatchRefusal(ctx);
      if (refused) return refused;
      const scope = await resolveTaskAuthority(env, ctx.principal.principal, ctx.principal.orgId, ctx.employeeContext?.employeeId);
      if (!isAuthority(scope)) return scope;
      try {
        if (!await humanAssigneesAreMembers(env, scope.workspaceId, parsed.data.patch)) return errorResult("Owner and reviewer must be workspace members.");
        const task = await updateTeamWorkTask(env, scope.workspaceId, parsed.data.taskId, scope.actorId, parsed.data.patch, scope.authority);
        return textResult({ task: taskSummary(task) });
      } catch (error) {
        return storeFailure(error);
      }
    },
    {
      description: "Update one task on this team workspace's shared board. Available only to an employee through approved tool dispatch; a reviewed task's reviewer and closure stay with its reviewer or an admin.",
      inputSchema: tasksUpdateArgsSchema.shape,
      annotations: { readOnlyHint: false },
    },
  );

  registry.registerTool(
    TASKS_COMMENT_TOOL,
    TASKS_WRITE_SCOPE,
    async (args, ctx): Promise<CallToolResult> => {
      const parsed = tasksCommentArgsSchema.safeParse(args);
      if (!parsed.success) return errorResult(parsed.error.issues[0]?.message ?? "Invalid tasks_comment input.");
      const refused = employeeDispatchRefusal(ctx);
      if (refused) return refused;
      const scope = await resolveTaskAuthority(env, ctx.principal.principal, ctx.principal.orgId, ctx.employeeContext?.employeeId);
      if (!isAuthority(scope)) return scope;
      try {
        const task = await commentTeamWorkTask(env, scope.workspaceId, parsed.data.taskId, scope.actorId, parsed.data.text);
        return textResult({ task: taskSummary(task) });
      } catch (error) {
        return storeFailure(error);
      }
    },
    {
      description: "Add a comment to one task on this team workspace's shared board. Available only to an employee through approved tool dispatch; a comment notifies nobody into a run.",
      inputSchema: tasksCommentArgsSchema.shape,
      annotations: { readOnlyHint: false },
    },
  );
}

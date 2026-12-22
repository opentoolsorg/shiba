/** Which AI employees answer a message in a team's group chat, and the way to them. */
import { parseCollaborationMentions } from "./collaboration-mentions.js";
import { type CollaborationScope, collaborationEmployeeOrgId } from "./collaboration-store.js";
import { ensureCoordinationSchema } from "./coordination-schema.js";
import type { EmployeeRoomMessage } from "./employee-room-reply.js";
import { employeeRuntimeStub } from "./employee-runtime-do.js";
import type { Env } from "./env.js";
import { filterEmployeesByAccess } from "./governance/employee-access.js";
import { log } from "./obs/log.js";
import { redactSecrets } from "./security.js";

/** One message can start only a few paid answers. */
const MAX_ANSWERS = 3;

export interface RoomMessageInput { roomId: string; messageId: string; body: string; threadRootId?: string | null }

async function memberEmployees(env: Env, scope: CollaborationScope, roomId: string) {
  await ensureCoordinationSchema(env);
  const rows = await env.AGENT_AUDIT!.prepare(
    `SELECT m.actor_id,m.actor_kind,
       EXISTS(SELECT 1 FROM collaboration_agent_listen_mode l WHERE l.tenant_id=m.tenant_id AND l.workspace_id=m.workspace_id
         AND l.room_id=m.room_id AND l.actor_id=m.actor_id AND l.mode='all') AS listens
     FROM collaboration_memberships m
     WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.status='active' ORDER BY m.actor_id`,
  ).bind(scope.tenantId, scope.workspaceId, roomId).all<{ actor_id: string; actor_kind: string; listens: number }>();
  const all = rows.results ?? [];
  return { employees: all.filter((row) => row.actor_kind === "agent"), people: all.filter((row) => row.actor_kind === "human").length };
}

/**
 * The mentioned employees. Without a mention: the employee that answered last
 * in this thread, one that listens to all messages, or the only employee in a
 * chat with one person. People who talk to each other get no answer.
 */
export async function employeesToAnswer(env: Env, scope: CollaborationScope, input: RoomMessageInput): Promise<string[]> {
  const mentions = parseCollaborationMentions(input.body);
  const { employees, people } = await memberEmployees(env, scope, input.roomId);
  if (employees.length === 0) return [];
  let chosen: string[] = [];
  if (mentions.agents.length > 0) {
    chosen = mentions.agents.map((id) => `agent:${id}`).filter((id) => employees.some((row) => row.actor_id === id));
  } else if (mentions.users.length === 0) {
    const last = input.threadRootId
      ? await env.AGENT_AUDIT!.prepare(
          `SELECT sender_actor_id FROM collaboration_messages WHERE tenant_id=? AND workspace_id=? AND room_id=? AND thread_root_id=?
             AND sender_kind='agent' AND message_kind='text' AND deleted_at IS NULL ORDER BY created_at DESC,message_id DESC LIMIT 1`,
        ).bind(scope.tenantId, scope.workspaceId, input.roomId, input.threadRootId).first<{ sender_actor_id: string }>()
      : null;
    const next = employees.find((row) => row.actor_id === last?.sender_actor_id)
      ?? employees.find((row) => row.listens)
      ?? (employees.length === 1 && people === 1 ? employees[0] : undefined);
    if (next) chosen = [next.actor_id];
  }
  return (await filterEmployeesByAccess(env, scope, chosen, "chat", (id) => id)).slice(0, MAX_ANSWERS).map((id) => id.slice("agent:".length));
}

/** Gives the message to each employee. It answers later, so the person never waits for it. */
export async function askRoomEmployees(env: Env, scope: CollaborationScope, input: RoomMessageInput): Promise<string[]> {
  if (!env.EmployeeRuntime || !env.AGENT_AUDIT) return [];
  const asked = await employeesToAnswer(env, scope, input);
  const results = await Promise.all(asked.map(async (employeeId) => {
    const message: EmployeeRoomMessage = {
      workspaceId: scope.workspaceId, roomId: input.roomId, messageId: input.messageId,
      threadRootId: input.threadRootId ?? input.messageId, userId: scope.userId, employeeId,
    };
    try {
      const response = await employeeRuntimeStub(env, collaborationEmployeeOrgId(scope), employeeId).fetch(
        "https://internal/internal/employee-runtime/surfaces/room",
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(message) },
      );
      if (!response.ok) throw new Error(`Employee runtime refused a group message (${response.status}).`);
      return employeeId;
    } catch (error) {
      // The person's own message is saved. They can mention the employee again.
      log.error("Group message did not reach the employee", redactSecrets(String(error)));
      return null;
    }
  }));
  return results.filter((id): id is string => id !== null);
}

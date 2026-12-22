/** Which AI employees answer a message in a team's group chat, and the way to them. */
import { parseCollaborationMentions } from "./collaboration-mentions.js";
import { type CollaborationScope, collaborationEmployeeOrgId, teamMemberSql } from "./collaboration-store.js";
import { ensureCoordinationSchema } from "./coordination-schema.js";
import { type EmployeeRoomMessage, explainNoAnswer } from "./employee-room-reply.js";
import { employeeRuntimeStub } from "./employee-runtime-do.js";
import type { Env } from "./env.js";
import { filterEmployeesByAccess } from "./governance/employee-access.js";
import { log } from "./obs/log.js";
import { redactSecrets } from "./security.js";

/** One message can start only a few paid answers. */
const MAX_ANSWERS = 3;

export interface RoomMessageInput { roomId: string; messageId: string; body: string; threadRootId?: string | null }

/** A short fault, such as a restart of the other side, is over at the second try. */
const twice = <T>(run: () => Promise<T>): Promise<T> => run().catch(run);

/** Only employees that can answer now. An archived one, or a bot that a Slack or Teams link mirrors in, must not take a turn. */
async function memberEmployees(env: Env, scope: CollaborationScope, roomId: string) {
  await ensureCoordinationSchema(env);
  const rows = await env.AGENT_AUDIT!.prepare(
    `SELECT m.actor_id,a.id,a.slug,
       EXISTS(SELECT 1 FROM collaboration_agent_listen_mode l WHERE l.tenant_id=m.tenant_id AND l.workspace_id=m.workspace_id
         AND l.room_id=m.room_id AND l.actor_id=m.actor_id AND l.mode='all') AS listens,
       (SELECT COUNT(*) FROM collaboration_memberships p WHERE p.tenant_id=m.tenant_id AND p.workspace_id=m.workspace_id
         AND p.room_id=m.room_id AND p.actor_kind='human' AND p.status='active') AS people
     FROM collaboration_memberships m
     JOIN org_custom_agents a ON a.org_id=? AND m.actor_id='agent:'||a.id AND a.deleted_at IS NULL AND a.archived_at IS NULL
     WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.actor_kind='agent' AND m.status='active' AND ${teamMemberSql(scope, "m")}
     ORDER BY m.actor_id`,
  ).bind(collaborationEmployeeOrgId(scope), scope.tenantId, scope.workspaceId, roomId)
    .all<{ actor_id: string; id: string; slug: string; listens: number; people: number }>();
  return rows.results ?? [];
}

/**
 * The mentioned employees. Without a mention: the employee that answered last
 * in this thread, one that listens to all messages, or the only employee in a
 * chat with one person. People who talk to each other get no answer.
 */
export async function employeesToAnswer(env: Env, scope: CollaborationScope, input: RoomMessageInput): Promise<string[]> {
  const mentions = parseCollaborationMentions(input.body);
  const employees = await memberEmployees(env, scope, input.roomId);
  if (employees.length === 0) return [];
  let chosen: string[] = [];
  if (mentions.agents.length > 0) {
    // The picker writes the ID. A person who types the mention knows only the short name.
    const named = mentions.agents.map((name) => name.toLowerCase())
      .map((name) => employees.find((row) => row.id === name) ?? employees.find((row) => row.slug === name));
    chosen = [...new Set(named.flatMap((row) => row ? [row.actor_id] : []))];
  } else if (mentions.users.length === 0) {
    const last = input.threadRootId
      ? await env.AGENT_AUDIT!.prepare(
          `SELECT sender_actor_id FROM collaboration_messages WHERE tenant_id=? AND workspace_id=? AND room_id=? AND thread_root_id=?
             AND sender_kind='agent' AND sender_actor_id LIKE 'agent:%' AND message_kind='text' AND deleted_at IS NULL ORDER BY created_at DESC,message_id DESC LIMIT 1`,
        ).bind(scope.tenantId, scope.workspaceId, input.roomId, input.threadRootId).first<{ sender_actor_id: string }>()
      : null;
    const next = employees.find((row) => row.actor_id === last?.sender_actor_id)
      ?? employees.find((row) => row.listens)
      ?? (employees.length === 1 && employees[0]?.people === 1 ? employees[0] : undefined);
    if (next) chosen = [next.actor_id];
  }
  return (await filterEmployeesByAccess(env, scope, chosen, "chat", (id) => id)).slice(0, MAX_ANSWERS).map((id) => id.slice("agent:".length));
}

/**
 * Gives the message to each employee. It answers later, so the person never
 * waits for it. The person's own message is saved by now, so a failure here
 * must not look like a failed send. The employee says in the thread that it
 * cannot answer.
 */
export async function askRoomEmployees(env: Env, scope: CollaborationScope, input: RoomMessageInput): Promise<string[]> {
  if (!env.EmployeeRuntime || !env.AGENT_AUDIT) return [];
  const messageFor = (employeeId: string): EmployeeRoomMessage => ({
    workspaceId: scope.workspaceId, roomId: input.roomId, messageId: input.messageId,
    threadRootId: input.threadRootId ?? input.messageId, userId: scope.userId, employeeId,
  });
  const asked = await twice(() => employeesToAnswer(env, scope, input)).catch(async (error: unknown) => {
    log.error("Group message has no employee to answer it", redactSecrets(String(error)));
    // Without a mention nobody knows that an answer was due, and a reply to talk between people would be wrong.
    const mentioned = [...new Set(parseCollaborationMentions(input.body).agents.map((name) => name.toLowerCase()))].slice(0, MAX_ANSWERS);
    await Promise.all(mentioned.map((employeeId) => explainNoAnswer(env, messageFor(employeeId))));
    return [];
  });
  const results = await Promise.all(asked.map(async (employeeId) => {
    const message = messageFor(employeeId);
    try {
      // The employee drops a copy of a message that it has, so a second try is safe.
      await twice(async () => {
        const response = await employeeRuntimeStub(env, collaborationEmployeeOrgId(scope), employeeId).fetch(
          "https://internal/internal/employee-runtime/surfaces/room",
          { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(message) },
        );
        if (!response.ok) throw new Error(`Employee runtime refused a group message (${response.status}).`);
      });
      return employeeId;
    } catch (error) {
      log.error("Group message did not reach the employee", redactSecrets(String(error)));
      await explainNoAnswer(env, message);
      return null;
    }
  }));
  return results.filter((id): id is string => id !== null);
}

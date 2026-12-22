import { isTeamWorkspaceId } from "@shiba/shared";
import type { CollaborationScope } from "./collaboration-store.js";
import {
  createRootCollaborationHandoff,
  getActiveCollaborationMembership,
  humanActorId,
  isCollaborationSlackRoomAudienceAuthorized,
  type CollaborationHandoffRow,
} from "./collaboration-store.js";
import { agentMayReply } from "./collaboration-addressing.js";
import { claimReply } from "./collaboration-reply-claims.js";
import { openTaskThread, postTaskReply } from "./collaboration-task-threads.js";
import { postRoomEvent } from "./collaboration-thread-post.js";
import { createWorkspaceNotification, getWorkspaceNotificationPrefs } from "./notifications/notifications-store.js";
import type { Env } from "./env.js";
import { randomHex } from "./mailbox-store.js";
import { filterEmployeesByAccess } from "./governance/employee-access.js";

export interface ParsedMentions {
  users: string[];
  agents: string[];
}

/** The address ends at its last letter or digit, so "@user:asha@x.test, look" still finds Asha. */
const USER_MENTION = /@user:([^\s@]+@[^\s@]*[\p{L}\p{N}])/giu;
const AGENT_MENTION = /@agent:([A-Za-z0-9_-]{1,80})/gi;

/** The same text with each mention token replaced, such as an ID by a name. `actor` is `user:<email>` or `agent:<id>`. */
export function replaceCollaborationMentions(body: string, replace: (actor: string, token: string) => string): string {
  return body
    .replace(AGENT_MENTION, (token, id: string) => replace(`agent:${id}`, token))
    .replace(USER_MENTION, (token, id: string) => replace(`user:${id.toLowerCase()}`, token));
}

/** Agents are not invoked unless the body names them with @agent:<profileId>. */
export function parseCollaborationMentions(body: string): ParsedMentions {
  const users = new Set<string>();
  const agents = new Set<string>();
  for (const match of body.matchAll(USER_MENTION)) {
    if (match[1]) users.add(match[1].trim().toLowerCase());
  }
  for (const match of body.matchAll(AGENT_MENTION)) {
    if (match[1]) agents.add(match[1].trim());
  }
  return { users: [...users], agents: [...agents] };
}

export async function attachMessageV2Metadata(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  input: {
    roomId: string;
    messageId: string;
    replyToMessageId?: string | null;
    threadRootMessageId?: string | null;
  },
): Promise<number> {
  const { finalizeMessageV2 } = await import("./collaboration-v2-store.js");
  return finalizeMessageV2(env, scope, input.messageId, {
    roomId: input.roomId,
    threadRootMessageId: input.threadRootMessageId ?? input.replyToMessageId ?? null,
    messageKind: input.threadRootMessageId || input.replyToMessageId ? "text" : "text",
  });
}

/**
 * @agent mentions open a task thread and an approval handoff.
 * Nothing is queued to run until a human approves that handoff.
 */
export async function handleCollaborationMentions(
  env: Env,
  scope: CollaborationScope,
  input: {
    roomId: string;
    messageId: string;
    body: string;
    channelKind?: "room" | "channel" | "dm";
    sourceSlackEventId?: string | null;
    now: number;
  },
): Promise<{ handoffs: CollaborationHandoffRow[]; taskId?: string }> {
  const parsed = parseCollaborationMentions(input.body);
  const prefs = await getWorkspaceNotificationPrefs(env, scope);
  if (prefs.mentions) {
    for (const userId of parsed.users) {
      if (userId === scope.userId) continue;
      const recipient = await getActiveCollaborationMembership(env, scope, input.roomId, humanActorId(userId));
      if (!recipient || recipient.actorKind !== "human" || recipient.userId !== userId ||
        !await isCollaborationSlackRoomAudienceAuthorized(env, { ...scope, userId }, input.roomId)) continue;
      await createWorkspaceNotification(env, {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        userId,
        kind: "mention",
        title: "You were mentioned",
        body: input.body.slice(0, 500),
        roomId: input.roomId,
        messageId: input.messageId,
        createdAt: input.now,
      });
    }
  }
  // In a team, a mentioned employee answers in the chat (`askRoomEmployees`). Work with an approval has its own button.
  if (parsed.agents.length === 0 || isTeamWorkspaceId(scope.workspaceId)) return { handoffs: [] };
  const handoffs: CollaborationHandoffRow[] = [];
  let taskId: string | undefined;
  for (const profileId of await filterEmployeesByAccess(env, scope, parsed.agents, "chat", (id) => id)) {
    const actorId = `agent:${profileId}`;
    const recipient = await getActiveCollaborationMembership(env, scope, input.roomId, actorId);
    if (!recipient) continue;
    if (!agentMayReply({
      mentioned: true,
      ownsThread: false,
      soleAgentInDm: input.channelKind === "dm",
      receivedHandoff: false,
      listenMode: "mentions",
    })) continue;
    const claimed = await claimReply(env, scope, {
      roomId: input.roomId,
      triggerMessageId: input.messageId,
      slot: actorId,
      actorId,
      sourceSlackEventId: input.sourceSlackEventId,
      claimedAt: input.now,
    });
    if (!claimed) continue;
    await postRoomEvent(env, { ...scope, userId: recipient.userId }, {
      roomId: input.roomId,
      threadRootId: input.messageId,
      kind: "ack",
      body: `${recipient.displayName} acknowledged.`,
      actorId,
      userId: recipient.userId,
      now: input.now,
    });
    const task = await openTaskThread(env, scope, {
      roomId: input.roomId,
      title: input.body.slice(0, 240),
      ownerActorId: actorId,
      createdAt: input.now,
    });
    taskId = task.taskId;
    await postTaskReply(env, scope, {
      roomId: input.roomId,
      taskId: task.taskId,
      body: `Waiting for approval before ${actorId} starts.`,
      role: "approval",
      createdAt: input.now,
    });
    const handoffId = `mention_${randomHex(10)}`;
    const row: CollaborationHandoffRow = {
      handoffId,
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      roomId: input.roomId,
      taskId: task.taskId,
      senderUserId: scope.userId,
      senderActorId: humanActorId(scope.userId),
      recipientUserId: recipient.userId,
      recipientActorId: recipient.actorId,
      parentHandoffId: null,
      rootHandoffId: handoffId,
      depth: 0,
      ancestorHandoffIds: [],
      remainingBudget: 0,
      grantedCapabilities: ["room.read", "message.send"],
      profileVersion: recipient.profileVersion,
      status: "active",
      createdAt: input.now,
      cancelledAt: null,
    };
    const saved = await createRootCollaborationHandoff(env, scope, row, undefined);
    if (saved) {
      handoffs.push(saved);
      await createWorkspaceNotification(env, {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        userId: scope.userId,
        kind: "needs_you",
        title: "Approve agent",
        body: `Approve ${actorId} before any run starts.`,
        roomId: input.roomId,
        messageId: input.messageId,
        metadata: { handoffId: saved.handoffId, taskId: task.taskId },
        createdAt: input.now,
      });
    }
  }
  return { handoffs, taskId };
}

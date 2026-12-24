import type { Member, Message, Room } from "../../collaboration-client";
import { memberIdentityLabel } from "../../team-workspaces-client";

export function isDirectMessage(room: Pick<Room, "roomId" | "kind">): boolean {
  return room.kind === "dm" || room.roomId.startsWith("dm_");
}

/** The other person of a direct message. The stored title, "DM: a, b", is the same for both people. */
export function directMessagePeer(room: Room, selfUserId: string, members: readonly Member[] = []): string | undefined {
  if (!selfUserId || !isDirectMessage(room)) return undefined;
  const people = [...members.filter((member) => member.actorKind === "human").map((member) => member.userId), ...(/^DM: (\S+), (\S+)$/.exec(room.title)?.slice(1) ?? [])];
  return people.find((userId) => userId.toLowerCase() !== selfUserId.toLowerCase());
}

export function memberLabel(member: Member | undefined, fallback: string): string {
  if (!member) return fallback;
  return member.actorKind === "human" ? memberIdentityLabel(member.displayName, member.userId) : member.displayName;
}

export function messageSender(message: Message, members: readonly Member[]): Member | undefined {
  return message.senderKind === "agent"
    ? members.find((member) => member.actorId === message.senderActorId)
    : members.find((member) => member.userId === message.senderUserId && member.actorKind === "human");
}

export function messageSenderLabel(message: Message, sender: Member | undefined): string {
  if (message.sourceSlackUserId) return `Slack user ${message.sourceSlackUserId}`;
  if (message.senderKind === "agent") return sender?.displayName ?? "Employee";
  return memberLabel(sender, message.senderName ?? message.senderUserId);
}

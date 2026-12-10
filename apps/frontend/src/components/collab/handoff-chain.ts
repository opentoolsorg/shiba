import { MAX_HANDOFF_DEPTH } from "@shiba/shared";

export interface ChainHandoff {
  handoffId: string;
  parentHandoffId: string | null;
  senderActorId: string;
  recipientActorId: string;
  status: "active" | "cancelled";
  depth: number;
  currentRootBudget?: number;
}

export interface ChainMember {
  actorId: string;
  displayName: string;
  userId: string;
  actorKind: "human" | "agent";
}

export interface ChainHop {
  handoffId: string;
  from: { name: string; kind: "person" | "employee" | "former" };
  to: { name: string; kind: "person" | "employee" | "former" };
  status: ChainHandoff["status"];
}

export interface HandoffChain {
  hops: ChainHop[];
  left: number;
  earlierHopsHidden: boolean;
}

function participant(members: readonly ChainMember[], actorId: string): ChainHop["from"] {
  const member = members.find((item) => item.actorId === actorId);
  if (!member) return { name: "Former member", kind: "former" };
  return member.actorKind === "agent"
    ? { name: member.displayName || "Employee", kind: "employee" }
    : { name: member.displayName || member.userId, kind: "person" };
}

/** The handoffs from the chain's root down to one handoff, in the order they were sent. */
export function describeHandoffChain(handoffs: readonly ChainHandoff[], handoffId: string, members: readonly ChainMember[]): HandoffChain {
  const byId = new Map(handoffs.map((handoff) => [handoff.handoffId, handoff]));
  const path: ChainHandoff[] = [];
  const seen = new Set<string>();
  for (let current = byId.get(handoffId); current && !seen.has(current.handoffId); current = current.parentHandoffId ? byId.get(current.parentHandoffId) : undefined) {
    seen.add(current.handoffId);
    path.unshift(current);
  }
  const first = path[0];
  const last = path.at(-1);
  return {
    hops: path.map((handoff) => ({
      handoffId: handoff.handoffId,
      from: participant(members, handoff.senderActorId),
      to: participant(members, handoff.recipientActorId),
      status: handoff.status,
    })),
    left: last ? Math.max(0, Math.min(last.currentRootBudget ?? 0, MAX_HANDOFF_DEPTH - last.depth)) : 0,
    earlierHopsHidden: !!first?.parentHandoffId,
  };
}

export function chainSummary(chain: HandoffChain): string {
  const hops = chain.hops.map((hop) => `${hop.from.name} → ${hop.to.name}`).join(", ");
  return chain.earlierHopsHidden ? `… ${hops}` : hops;
}

export function handoffsLeftLabel(left: number): string {
  return `${left} ${left === 1 ? "handoff" : "handoffs"} left in this room task`;
}

export function hopParticipantLabel(participant: ChainHop["from"]): string {
  return participant.kind === "former" ? participant.name : `${participant.name} (${participant.kind})`;
}

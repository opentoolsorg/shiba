export interface ChainHandoff {
  handoffId: string;
  parentHandoffId: string | null;
  senderActorId: string;
  recipientActorId: string;
  status: "active" | "cancelled";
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
  from: { name: string; kind: "person" | "employee" };
  to: { name: string; kind: "person" | "employee" };
  status: ChainHandoff["status"];
}

export interface HandoffChain {
  hops: ChainHop[];
  left: number;
}

function participant(members: readonly ChainMember[], actorId: string): ChainHop["from"] {
  const member = members.find((item) => item.actorId === actorId);
  if (!member) return { name: "Former member", kind: "person" };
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
  const last = path.at(-1);
  return {
    hops: path.map((handoff) => ({
      handoffId: handoff.handoffId,
      from: participant(members, handoff.senderActorId),
      to: participant(members, handoff.recipientActorId),
      status: handoff.status,
    })),
    left: Math.max(0, last?.currentRootBudget ?? 0),
  };
}

export function chainSummary(chain: HandoffChain): string {
  const names = chain.hops.flatMap((hop, index) => index === 0 ? [hop.from.name, hop.to.name] : [hop.to.name]);
  return names.join(" → ");
}

export function handoffsLeftLabel(left: number): string {
  return `${left} ${left === 1 ? "handoff" : "handoffs"} left`;
}

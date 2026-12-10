import { describe, expect, it } from "vitest";
import { chainSummary, describeHandoffChain, handoffsLeftLabel, type ChainHandoff, type ChainMember } from "./handoff-chain";

const members: ChainMember[] = [
  { actorId: "human-ana", displayName: "Ana", userId: "ana@example.test", actorKind: "human" },
  { actorId: "human-maya", displayName: "", userId: "maya@example.test", actorKind: "human" },
  { actorId: "agent-scout", displayName: "Scout", userId: "agent-scout", actorKind: "agent" },
  { actorId: "agent-writer", displayName: "Writer", userId: "agent-writer", actorKind: "agent" },
];
const handoffs: ChainHandoff[] = [
  { handoffId: "h-1111111111", parentHandoffId: null, senderActorId: "human-ana", recipientActorId: "agent-scout", status: "active", currentRootBudget: 3 },
  { handoffId: "h-2222222222", parentHandoffId: "h-1111111111", senderActorId: "human-maya", recipientActorId: "agent-writer", status: "cancelled", currentRootBudget: 3 },
  { handoffId: "h-3333333333", parentHandoffId: null, senderActorId: "human-ana", recipientActorId: "agent-writer", status: "active", currentRootBudget: 1 },
];

describe("handoff chain", () => {
  it("lists the hops from the root to one handoff in order, as people and employees", () => {
    const chain = describeHandoffChain(handoffs, "h-2222222222", members);
    expect(chain.hops).toEqual([
      { handoffId: "h-1111111111", from: { name: "Ana", kind: "person" }, to: { name: "Scout", kind: "employee" }, status: "active" },
      { handoffId: "h-2222222222", from: { name: "maya@example.test", kind: "person" }, to: { name: "Writer", kind: "employee" }, status: "cancelled" },
    ]);
    expect(chain.left).toBe(3);
    expect(chainSummary(chain)).toBe("Ana → Scout → Writer");
  });

  it("does not include sibling or descendant handoffs", () => {
    const chain = describeHandoffChain(handoffs, "h-1111111111", members);
    expect(chain.hops.map((hop) => hop.handoffId)).toEqual(["h-1111111111"]);
    expect(describeHandoffChain(handoffs, "h-3333333333", members).left).toBe(1);
  });

  it("names a missing parent's gap safely and never exposes an id", () => {
    const orphan: ChainHandoff = { handoffId: "h-4444444444", parentHandoffId: "h-gone", senderActorId: "human-gone", recipientActorId: "agent-scout", status: "active", currentRootBudget: 0 };
    const chain = describeHandoffChain([orphan], "h-4444444444", members);
    expect(chain.hops).toHaveLength(1);
    expect(JSON.stringify(chain.hops[0]?.from)).not.toContain("human-gone");
    expect(chain.hops[0]?.from).toEqual({ name: "Former member", kind: "person" });
    expect(chain.left).toBe(0);
  });

  it("stops on a parent cycle", () => {
    const loop: ChainHandoff[] = [
      { handoffId: "a", parentHandoffId: "b", senderActorId: "human-ana", recipientActorId: "agent-scout", status: "active" },
      { handoffId: "b", parentHandoffId: "a", senderActorId: "human-ana", recipientActorId: "agent-scout", status: "active" },
    ];
    expect(describeHandoffChain(loop, "a", members).hops).toHaveLength(2);
  });

  it("reads the remaining budget as a count", () => {
    expect(handoffsLeftLabel(1)).toBe("1 handoff left");
    expect(handoffsLeftLabel(0)).toBe("0 handoffs left");
    expect(handoffsLeftLabel(12)).toBe("12 handoffs left");
  });
});

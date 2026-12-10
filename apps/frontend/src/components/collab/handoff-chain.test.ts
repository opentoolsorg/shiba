import { describe, expect, it } from "vitest";
import { chainSummary, describeHandoffChain, handoffsLeftLabel, hopParticipantLabel, type ChainHandoff, type ChainMember } from "./handoff-chain";

const members: ChainMember[] = [
  { actorId: "human-ana", displayName: "Ana", userId: "ana@example.test", actorKind: "human" },
  { actorId: "human-maya", displayName: "", userId: "maya@example.test", actorKind: "human" },
  { actorId: "agent-scout", displayName: "Scout", userId: "agent-scout", actorKind: "agent" },
  { actorId: "agent-writer", displayName: "Writer", userId: "agent-writer", actorKind: "agent" },
];
const handoffs: ChainHandoff[] = [
  { handoffId: "h-1111111111", parentHandoffId: null, senderActorId: "human-ana", recipientActorId: "agent-scout", status: "active", depth: 1, currentRootBudget: 3 },
  { handoffId: "h-2222222222", parentHandoffId: "h-1111111111", senderActorId: "human-maya", recipientActorId: "agent-writer", status: "cancelled", depth: 2, currentRootBudget: 3 },
  { handoffId: "h-3333333333", parentHandoffId: null, senderActorId: "human-ana", recipientActorId: "agent-writer", status: "active", depth: 1, currentRootBudget: 1 },
];

describe("handoff chain", () => {
  it("lists the hops from the root to one handoff in order, as people and employees", () => {
    const chain = describeHandoffChain(handoffs, "h-2222222222", members);
    expect(chain.hops).toEqual([
      { handoffId: "h-1111111111", from: { name: "Ana", kind: "person" }, to: { name: "Scout", kind: "employee" }, status: "active" },
      { handoffId: "h-2222222222", from: { name: "maya@example.test", kind: "person" }, to: { name: "Writer", kind: "employee" }, status: "cancelled" },
    ]);
    expect(chain.left).toBe(2);
    expect(chain.earlierHopsHidden).toBe(false);
    expect(chainSummary(chain)).toBe("Ana → Scout, maya@example.test → Writer");
  });

  it("does not include sibling or descendant handoffs", () => {
    const chain = describeHandoffChain(handoffs, "h-1111111111", members);
    expect(chain.hops.map((hop) => hop.handoffId)).toEqual(["h-1111111111"]);
    expect(describeHandoffChain(handoffs, "h-3333333333", members).left).toBe(1);
  });

  it("names a missing parent's gap safely and never exposes an id", () => {
    const orphan: ChainHandoff = { handoffId: "h-4444444444", parentHandoffId: "h-gone", senderActorId: "human-gone", recipientActorId: "agent-scout", status: "active", depth: 2, currentRootBudget: 0 };
    const chain = describeHandoffChain([orphan], "h-4444444444", members);
    expect(chain.hops).toHaveLength(1);
    expect(JSON.stringify(chain.hops[0]?.from)).not.toContain("human-gone");
    expect(chain.hops[0]?.from).toEqual({ name: "Former member", kind: "former" });
    expect(hopParticipantLabel(chain.hops[0]?.from ?? { name: "", kind: "former" })).toBe("Former member");
    expect(hopParticipantLabel({ name: "Scout", kind: "employee" })).toBe("Scout (employee)");
    expect(chain.left).toBe(0);
  });

  it("stops on a parent cycle", () => {
    const loop: ChainHandoff[] = [
      { handoffId: "a", parentHandoffId: "b", senderActorId: "human-ana", recipientActorId: "agent-scout", status: "active", depth: 1 },
      { handoffId: "b", parentHandoffId: "a", senderActorId: "human-ana", recipientActorId: "agent-scout", status: "active", depth: 2 },
    ];
    expect(describeHandoffChain(loop, "a", members).hops.map((hop) => hop.handoffId)).toEqual(["b", "a"]);
  });

  it("reads the remaining budget as a count for the room task", () => {
    expect(handoffsLeftLabel(1)).toBe("1 handoff left in this room task");
    expect(handoffsLeftLabel(0)).toBe("0 handoffs left in this room task");
    expect(handoffsLeftLabel(12)).toBe("12 handoffs left in this room task");
  });

  it("counts the smaller of the shared root budget and the depth still allowed", () => {
    const deep: ChainHandoff[] = [{ handoffId: "d-3", parentHandoffId: null, senderActorId: "human-ana", recipientActorId: "agent-scout", status: "active", depth: 3, currentRootBudget: 5 }];
    expect(describeHandoffChain(deep, "d-3", members).left).toBe(1);
    const atCap: ChainHandoff[] = [{ ...deep[0] as ChainHandoff, handoffId: "d-4", depth: 4 }];
    expect(describeHandoffChain(atCap, "d-4", members).left).toBe(0);
    const shallow: ChainHandoff[] = [{ ...deep[0] as ChainHandoff, handoffId: "d-1", depth: 1, currentRootBudget: 2 }];
    expect(describeHandoffChain(shallow, "d-1", members).left).toBe(2);
  });

  it("marks a chain whose earlier handoffs are outside the list, and says so in the summary", () => {
    const orphan: ChainHandoff = { handoffId: "h-5555555555", parentHandoffId: "h-older", senderActorId: "human-ana", recipientActorId: "agent-scout", status: "active", depth: 2, currentRootBudget: 2 };
    const chain = describeHandoffChain([orphan], "h-5555555555", members);
    expect(chain.earlierHopsHidden).toBe(true);
    expect(chainSummary(chain)).toBe("… Ana → Scout");
  });

  it("names a former member in the summary, never their id", () => {
    const gone: ChainHandoff = { handoffId: "h-6666666666", parentHandoffId: null, senderActorId: "human-gone", recipientActorId: "agent-scout", status: "active", depth: 1, currentRootBudget: 2 };
    const summary = chainSummary(describeHandoffChain([gone], "h-6666666666", members));
    expect(summary).toBe("Former member → Scout");
    expect(summary).not.toContain("human-gone");
  });
});

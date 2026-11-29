import type { ScreenControlSnapshot, ScreenTakeoverReason } from "@shiba/shared";

export const SCREEN_CONTROL_IDLE_MS = 60_000;

export type ScreenControlActor = { kind: "human"; id: string } | { kind: "agent" };

/**
 * The only control states for one screen: the agent owns it, or one human
 * lease owns it until an explicit handoff or the idle deadline. `confirmed`
 * records whether the sandbox accepted the lease; an unconfirmed lease still
 * refuses bot work because its outcome is uncertain.
 */
export type ScreenControlState =
  | { kind: "agent" }
  | { kind: "human"; lease: ScreenControlLease };

export interface ScreenControlLease {
  actorId: string;
  reason: ScreenTakeoverReason;
  expiresAt: number;
  confirmed: boolean;
}

export function screenControlState(lease: ScreenControlLease | undefined, now: number): ScreenControlState {
  return lease && lease.expiresAt > now ? { kind: "human", lease } : { kind: "agent" };
}

export function controlFor(
  lease: ScreenControlLease | undefined,
  actor: ScreenControlActor,
  now: number,
): ScreenControlSnapshot["control"] {
  const state = screenControlState(lease, now);
  if (state.kind === "agent") return "agent";
  return actor.kind === "human" && actor.id === state.lease.actorId && state.lease.confirmed ? "you" : "other";
}

export function controlSnapshot(
  lease: ScreenControlLease | undefined,
  actor: ScreenControlActor,
  now: number,
): ScreenControlSnapshot {
  const state = screenControlState(lease, now);
  return state.kind === "agent"
    ? { control: "agent" }
    : { control: controlFor(lease, actor, now), leaseExpiresAt: state.lease.expiresAt, takeoverReason: state.lease.reason };
}

export function takeControlLease(actorId: string, reason: ScreenTakeoverReason, now: number): ScreenControlLease {
  return { actorId, reason, expiresAt: now + SCREEN_CONTROL_IDLE_MS, confirmed: false };
}

/** View frames are not input activity; every accepted input action extends idle control. */
export function shouldRenewForInput(lease: ScreenControlLease, actorId: string, now: number): boolean {
  return lease.confirmed && lease.actorId === actorId && lease.expiresAt > now;
}

export function renewControlLease(lease: ScreenControlLease, now: number): ScreenControlLease {
  return { ...lease, expiresAt: now + SCREEN_CONTROL_IDLE_MS };
}

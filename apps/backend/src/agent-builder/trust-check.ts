/**
 * Trusted mode checks at the two execution points: a routine run and one
 * outbound action. Enforcement is shadow only: a check that passes records a
 * `would_skip` event, and the caller still mints the human approval. The
 * approval boundary in AGENTS.md stays unchanged until a developer decides
 * to turn real skipping on.
 */
import { isAlwaysApprovalAction, TRUST_ENFORCEMENT, type TrustGrant } from "@shiba/shared";
import { actionInScope, type ActionRequest, expiredOrSpiking, type FallbackSignal, grantsToStop } from "./trust-score.js";
import { TrustStore } from "./trust-store.js";

const DAY_MS = 24 * 60 * 60_000;
const SYSTEM_ACTOR = "trust:system";

export interface TrustDecision {
  /** Always "ask" while enforcement is shadow. */
  decision: "ask";
  wouldSkip: boolean;
  grantId: string | null;
  reason: string;
}

interface CheckBase {
  workspaceId: string;
  employeeId: string;
  automationId: string;
  configSha256: string;
  runRef?: string;
  inputSha256?: string;
  now: number;
}

const ASK = (reason: string): TrustDecision => ({ decision: "ask", wouldSkip: false, grantId: null, reason });

/** Stop grants whose agent changed, went idle or spiked. Returns the grants still usable. */
async function liveGrants(store: TrustStore, grants: readonly TrustGrant[], input: CheckBase): Promise<TrustGrant[]> {
  const live: TrustGrant[] = [];
  for (const grant of grants) {
    if (grant.configSha256 !== input.configSha256) {
      await store.stopGrant(grant, "config_changed", SYSTEM_ACTOR, input.now);
      continue;
    }
    const today = input.now - (input.now % DAY_MS);
    const ended = expiredOrSpiking(grant, await store.usesSince(grant.id, today), await store.usualPerDay(grant.id, input.now), input.now);
    if (ended) {
      await store.stopGrant(grant, ended, SYSTEM_ACTOR, input.now);
      continue;
    }
    live.push(grant);
  }
  return live;
}

async function recordWouldSkip(store: TrustStore, grant: TrustGrant, input: CheckBase, action?: ActionRequest): Promise<TrustDecision> {
  await store.event({
    grantId: grant.id,
    workspaceId: input.workspaceId,
    employeeId: input.employeeId,
    kind: "would_skip",
    ...(input.runRef ? { runId: input.runRef } : {}),
    ...(action ? { actionKind: action.actionKind, target: action.target.slice(0, 320) } : {}),
    ...(input.inputSha256 ? { inputSha256: input.inputSha256 } : {}),
    actor: `trust:${grant.id}`,
    reason: `enforcement=${TRUST_ENFORCEMENT}`,
    at: input.now,
  });
  await store.markUsed(grant.id, input.now);
  return { decision: "ask", wouldSkip: true, grantId: grant.id, reason: "A trust grant covers this run. Shadow mode still asks." };
}

export async function checkRunTrust(db: D1Database, input: CheckBase): Promise<TrustDecision> {
  const store = new TrustStore(db);
  if (!(await store.trustedModeOn(input.workspaceId))) return ASK("Trusted mode is off for this workspace.");
  const grants = await liveGrants(store, await store.activeGrantsForAutomation(input.automationId), input);
  // Either level covers the run approval; action grants also cover their actions.
  const grant = grants.find((item) => item.employeeId === input.employeeId);
  if (!grant) return ASK("No active trust grant for this routine.");
  return recordWouldSkip(store, grant, input);
}

export async function checkActionTrust(db: D1Database, input: CheckBase & { action: ActionRequest }): Promise<TrustDecision> {
  const store = new TrustStore(db);
  if (isAlwaysApprovalAction(input.action.actionKind)) {
    await store.event({
      grantId: null,
      workspaceId: input.workspaceId,
      employeeId: input.employeeId,
      kind: "refused",
      actionKind: input.action.actionKind,
      actor: SYSTEM_ACTOR,
      reason: "This action always needs approval.",
      at: input.now,
    });
    return ASK("This action always needs a human approval.");
  }
  if (!(await store.trustedModeOn(input.workspaceId))) return ASK("Trusted mode is off for this workspace.");
  const grants = await liveGrants(store, await store.activeGrantsForAutomation(input.automationId), input);
  const grant = grants.find((item) => item.level === "trusted_actions" && item.employeeId === input.employeeId && actionInScope(item.scope, input.action));
  if (!grant) return ASK("No trust grant covers this action and target.");
  return recordWouldSkip(store, grant, input, input.action);
}

/** Stop the grants a problem signal names. Returns how many stopped. */
export async function applyTrustFallback(
  db: D1Database,
  scope: { workspaceId: string; employeeId: string },
  signal: FallbackSignal,
  actor: string,
  now: number,
): Promise<number> {
  const store = new TrustStore(db);
  const grants = await store.listGrants(scope.workspaceId, scope.employeeId);
  let stopped = 0;
  for (const target of grantsToStop(grants, signal)) {
    const grant = grants.find((item) => item.id === target.id);
    if (grant && (await store.stopGrant(grant, target.reason, actor, now))) stopped += 1;
  }
  return stopped;
}

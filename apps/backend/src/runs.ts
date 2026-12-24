/**
 * Durable run registry helpers. The orchestrator keeps these records in
 * Durable Object state; the Worker gates drill-in routes on them.
 *
 * A run is an append-only receipt log. completed/error/
 * cancelled/aborted are terminal. A restart re-dispatches only while the
 * checkpoint is still `queued` or `dispatching` and no sandbox signal has
 * landed; later checkpoints become `unknown` instead of a second publish.
 *
 * Transition legality lives in the pure decider (`decideRunTransition` in
 * @shiba/shared); these functions are thin wrappers over it. The decider
 * refuses `running` without approval evidence on the run, `completed` from
 * `pending`, and any rewrite of a terminal record.
 */

import type {
  ApprovalEvidence,
  DelegatedRun,
  QueuedRunInput,
  Receipt,
  RunPatch,
  RunStatus,
} from "@shiba/shared";
import {
  applyRunEvents,
  decideRunTransition,
  isActiveStatus,
  normalizeRun,
  onboardingRunFields,
  RUN_DEADLINE_MS,
  type RunCommand,
  type RunDecision,
} from "@shiba/shared";
import { appendReceipt, makeReceipt } from "./receipts.js";

export type { DelegatedRun, RunPatch, RunStatus } from "@shiba/shared";
// Wire types and pure predicates live in @shiba/shared so the dashboard
// consumes the same record shape; re-exported here for existing imports.
export {
  AGENT_PRINCIPAL_HEADER,
  canStartRun,
  countActiveRuns,
  isActiveStatus,
  isTerminalStatus,
  MAX_CONCURRENT_RUNS,
  RUN_DEADLINE_MS,
} from "@shiba/shared";

export function createRun(args: QueuedRunInput & {
  runId: string;
  /** Approval evidence stamped at queue time (the resolve path). */
  approval?: ApprovalEvidence;
  now?: number;
  /** Observes the decided command+events so the caller can log them. */
  decisionTap?: DecisionTap;
}): DelegatedRun {
  const { runId, approval, now = Date.now(), decisionTap, ...input } = args;
  const command: RunCommand = { type: "queue", commandId: `queue:${runId}`, runId, input, approval, at: now };
  const decision = decideRunTransition({ run: null }, command);
  decisionTap?.(command, decision);
  // Queue on an empty machine can only fail on a mismatched evidence hash —
  // a wiring bug, so it throws rather than silently returning a half-record.
  if ("error" in decision) throw new Error(decision.error.message);
  const run = applyRunEvents(null, decision.events, makeReceipt);
  if (run === null) throw new Error(`decider produced no record for ${runId}`);
  return run;
}

/**
 * Map the legacy (run, status, patch) call shape onto the command the
 * decider understands.
 */
function commandForStatus(
  run: DelegatedRun,
  status: RunStatus,
  patch: RunPatch | undefined,
  at: number,
  evidence?: ApprovalEvidence,
): RunCommand {
  const commandId = `transition:${run.runId}:${run.generation}:${status}`;
  switch (status) {
    case "pending":
      // Re-queue with the run's own input: on a live run the decider
      // replays it as a no-op; it refuses (input_conflict) only if the
      // stored fields were corrupted out from under the record.
      return {
        type: "queue",
        commandId,
        runId: run.runId,
        // continuesKey is consumed at first queue; continuationKey retains its identity.
        input: {
          ...onboardingRunFields(run),
          sandboxId: run.sandboxId,
          repoUrl: run.repoUrl,
          ...(run.executionTarget !== undefined ? { executionTarget: structuredClone(run.executionTarget) } : {}),
          ...(run.outputArchive !== undefined ? { outputArchive: { ...run.outputArchive } } : {}),
          ...(run.routineRun ? { routineRun: { ...run.routineRun } } : {}),
          task: run.task,
          baseBranch: run.baseBranch,
          publishPullRequest: run.publishPullRequest,
          ...(run.reviewAfterPublish !== undefined ? { reviewAfterPublish: run.reviewAfterPublish } : {}),
          ...(run.reviewOf !== undefined ? { reviewOf: run.reviewOf } : {}),
          ...(run.reviewRoundId !== undefined ? { reviewRoundId: run.reviewRoundId } : {}),
          ...(run.queuedBy !== undefined ? { queuedBy: run.queuedBy } : {}),
          ...(run.orgId !== undefined ? { orgId: run.orgId } : {}),
          ...(run.sandboxProvider !== undefined ? { sandboxProvider: run.sandboxProvider } : {}),
          ...(run.customAgentId !== undefined ? { customAgentId: run.customAgentId } : {}),
          ...(run.collaborationHandoffId !== undefined ? { collaborationHandoffId: run.collaborationHandoffId } : {}),
          ...(run.customAgentVersion !== undefined ? { customAgentVersion: run.customAgentVersion } : {}),
          ...(run.employeeToolPolicyVersion !== undefined ? { employeeToolPolicyVersion: run.employeeToolPolicyVersion } : {}),
          ...(run.skillPins !== undefined ? { skillPins: run.skillPins.map((pin) => ({ ...pin })) } : {}),
          ...(run.route !== undefined ? { route: { ...run.route } } : {}),
          ...(run.continuationKey !== undefined ? { continuationKey: run.continuationKey } : {}),
          ...(run.authAccount !== undefined ? { authAccount: run.authAccount } : {}),
          ...(run.runtime !== undefined ? { runtime: run.runtime } : {}),
          ...(run.targetMachineId !== undefined ? { targetMachineId: run.targetMachineId } : {}),
      ...(run.personalExecution !== undefined ? { personalExecution: structuredClone(run.personalExecution) } : {}),
          ...(run.testCommand !== undefined ? { testCommand: [...run.testCommand] } : {}),
          ...(run.expectedDeliverables !== undefined ? { expectedDeliverables: [...run.expectedDeliverables] } : {}),
          ...(run.verifierKind !== undefined ? { verifierKind: run.verifierKind } : {}),
          ...(run.forkedFrom !== undefined ? { forkedFrom: { ...run.forkedFrom } } : {}),
          ...(run.parentRunId !== undefined ? { parentRunId: run.parentRunId } : {}),
          ...(run.subagentPath !== undefined ? { subagentPath: run.subagentPath } : {}),
          ...(run.subagentSandbox !== undefined ? { subagentSandbox: run.subagentSandbox } : {}),
          ...(run.subagentBudget !== undefined ? { subagentBudget: run.subagentBudget } : {}),
          ...(run.denId !== undefined ? { denId: run.denId } : {}),
          ...(run.captainId !== undefined ? { captainId: run.captainId } : {}),
          ...(run.role !== undefined ? { role: run.role } : {}),
          ...(run.envNames !== undefined ? { envNames: [...run.envNames] } : {}),
          ...(run.envDigest !== undefined ? { envDigest: run.envDigest } : {}),
          ...(run.envSealed !== undefined ? { envSealed: run.envSealed } : {}),
          ...(run.runSetup === true ? { runSetup: true } : {}),
          ...(run.computer === true ? { computer: true } : {}),
        },
        at,
      };
    case "running":
      return {
        type: "start",
        commandId,
        runId: run.runId,
        // An unevidenced start is rejected inside the decider; stored
        // evidence on the run itself satisfies it when the caller has none.
        approvalEvidence: evidence,
        at,
      };
    case "completed":
      return { type: "finish", commandId, runId: run.runId, patch: patch ?? {}, at };
    case "cancelled":
      return {
        type: "cancel",
        commandId,
        runId: run.runId,
        patch,
        at,
      };
    case "aborted":
      return {
        type: "abort",
        commandId,
        runId: run.runId,
        reason: patch?.error ?? "aborted",
        patch,
        at,
      };
    case "unknown":
      return {
        type: "fail",
        commandId,
        runId: run.runId,
        patch: { ...patch, errorCode: patch?.errorCode ?? "outcome_unknown" },
        at,
      };
    case "error":
    default:
      return {
        type: "fail",
        commandId,
        runId: run.runId,
        patch: { ...patch, errorCode: patch?.errorCode ?? "executor_failed" },
        at,
      };
  }
}

export function transitionRun(
  run: DelegatedRun,
  status: RunStatus,
  patch?: RunPatch,
  now?: number,
  evidence?: ApprovalEvidence,
  decisionTap?: DecisionTap,
): DelegatedRun {
  const stamped = now ?? Date.now();
  const command = commandForStatus(run, status, patch, stamped, evidence);
  const decision = decideRunTransition({ run }, command);
  decisionTap?.(command, decision);
  // Preserve the pre-decider contract: an illegal or terminal transition
  // returns the record unchanged — callers fence on generation for drops.
  if ("error" in decision) return run;
  return applyRunEvents(run, decision.events, makeReceipt) ?? run;
}

export function recordReceipt(run: DelegatedRun, receipt: Receipt): DelegatedRun {
  return { ...run, receipts: appendReceipt(run.receipts, receipt), updatedAt: receipt.at };
}

// Terminal records stay immutable even when a child finishes after reclamation.
export function reclaimStaleRuns(
  runs: DelegatedRun[],
  now: number,
  deadlineMs: number = RUN_DEADLINE_MS,
  decisionTap?: DecisionTap,
): { runs: DelegatedRun[]; reclaimed: string[] } {
  const reclaimed: string[] = [];
  const next = runs.map((run) => {
    if (!isActiveStatus(run.status) || now - run.updatedAt <= deadlineMs) {
      return run;
    }
    const command: RunCommand = {
      type: "reclaim",
      commandId: `reclaim:${run.runId}:${run.generation}`,
      runId: run.runId,
      deadlineMs,
      at: now,
    };
    const decision = decideRunTransition({ run }, command);
    decisionTap?.(command, decision);
    if ("error" in decision) return run;
    reclaimed.push(run.runId);
    return applyRunEvents(run, decision.events, makeReceipt) ?? run;
  });
  return { runs: next, reclaimed };
}

/** Observes each decided command+events batch — the event log's intake. */
export type DecisionTap = (command: RunCommand, decision: RunDecision) => void;

/**
 * Owns the find/map/replace pattern against the retained run list so callers
 * (orchestrator transitions, the run-detail route) don't each re-derive it.
 * State storage itself stays injected — the store doesn't know it's a
 * Durable Object.
 */
export class RunStore {
  constructor(
    private readonly read: () => DelegatedRun[],
    private readonly write: (runs: DelegatedRun[]) => void,
    private readonly decisionTap?: DecisionTap,
  ) {}

  list(): DelegatedRun[] {
    return this.read().map(normalizeRun);
  }

  get(runId: string): DelegatedRun | null {
    const run = this.read().find((run) => run.runId === runId);
    return run ? normalizeRun(run) : null;
  }

  add(run: DelegatedRun): void {
    this.write([...this.read(), run]);
  }

  /**
   * A provided expectedGeneration fences the write: a mismatch means the
   * writer's snapshot is stale (cancel/reclaim landed in between) and the
   * transition is dropped silently — nothing is written, null is returned.
   */
  transition(
    runId: string,
    status: RunStatus,
    patch?: RunPatch,
    expectedGeneration?: number,
    evidence?: ApprovalEvidence,
  ): DelegatedRun | null {
    const runs = this.read().map(normalizeRun);
    const current = runs.find((run) => run.runId === runId);
    if (!current) return null;
    if (expectedGeneration !== undefined && current.generation !== expectedGeneration) {
      return null;
    }
    let updated: DelegatedRun | null = null;
    this.write(
      runs.map((run) => {
        if (run.runId !== runId) return run;
        updated = transitionRun(run, status, patch, undefined, evidence, this.decisionTap);
        return updated;
      }),
    );
    return updated;
  }

  replace(runId: string, next: DelegatedRun): void {
    this.write(this.read().map((run) => (run.runId === runId ? next : normalizeRun(run))));
  }

  archiveRun(runId: string): DelegatedRun | null {
    const current = this.get(runId);
    if (!current) return null;
    const command: RunCommand = {
      type: "archive", commandId: `archive:${runId}:${current.generation}`, runId, at: Date.now(),
    };
    const decision = decideRunTransition({ run: current }, command);
    this.decisionTap?.(command, decision);
    if ("error" in decision) throw new Error(decision.error.message);
    const next = applyRunEvents(current, decision.events, makeReceipt);
    if (next && !decision.events.every((event) => event.replayed)) this.replace(runId, next);
    return next;
  }

  clear(): void {
    this.write([]);
  }
}

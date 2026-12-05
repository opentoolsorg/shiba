/**
 * Pure run-lifecycle decider (PLAN.md §18.1, T40). Transition legality is a
 * pure function of the run record, the approval pointer, and the command —
 * no Worker, Durable Object, container, clock, or RNG. `runs.ts` wraps it so
 * existing call sites stay thin; the orchestrator DO remains the only writer.
 *
 * The machine it owns: pending → running → completed | error | aborted |
 * cancelled | unknown. Terminal records are immutable. Every transition emits
 * a typed event; a replayed intent command (queue/start/approve/cancel)
 * returns the already-recorded outcome flagged `replayed` instead of a second
 * mutation. Terminal commands (finish/fail/abort/reclaim) on a terminal run
 * are errors — the store's generation fencing is what drops late writes, so a
 * terminal refusal surfaces as an error, not a silent accept.
 *
 * Approval-gate legality: a run may not enter `running` without
 * `ApprovalEvidence` that matches the stored pointer's approver and the
 * input hash of the run's frozen fields. Evidence attaches at queue (the
 * approval-resolve path) or via `approve`; `start` re-asserts it.
 */
import type {
  ApprovalEvidence,
  PendingApproval,
  RunInputFields,
  SkillExecutionPin,
} from "./approvals.js";
import { runInputHash } from "./approvals.js";
import { projectRunFailurePatch } from "./run-errors.js";
import type { ComputerDisplay } from "./computer.js";
import type { ExecutionTarget } from "./execution-target.js";
import type { RuntimeSelection } from "./local-runtime.js";
import type { ApprovedRoute } from "./model.js";
import { type OnboardingRunFields, onboardingRunFields } from "./onboarding.js";
import type { PersonalExecutionSnapshot } from "./personal-execution.js";
import type { Receipt, ReceiptKind } from "./receipts.js";
import { MAX_RECEIPTS } from "./receipts.js";
import type { RunAttachment } from "./run-attachments.js";
import type { RunErrorCode } from "./run-errors.js";
import { terminalStatusForError } from "./run-errors.js";
import type { DelegatedRun, ForkLineage, RunPatch } from "./runs.js";
import { isActiveStatus, isTerminalStatus, normalizeRun } from "./runs.js";

/** The creation payload a `queue` command carries — createRun's args. */
export interface QueuedRunInput extends OnboardingRunFields {
  routineRun?: { automationId: string; test: boolean; dryRun?: boolean };
  outputArchive?: import("./run-output-archive.js").RunOutputArchivePolicy;
  sandboxId: string;
  repoUrl: string;
  executionTarget?: ExecutionTarget;
  task: string;
  baseBranch: string;
  publishPullRequest: boolean;
  reviewAfterPublish?: boolean;
  reviewOf?: string;
  reviewRoundId?: string;
  queuedBy?: string;
  orgId?: string;
  sandboxProvider?: string;
  customAgentId?: string;
  collaborationHandoffId?: string;
  customAgentVersion?: number;
  employeeToolPolicyVersion?: number;
  skillPins?: SkillExecutionPin[];
  route?: ApprovedRoute;
  /**
   * T48: this run's harness continuation identity (e.g. `claude:home:<dir>`).
   * Persisted on the record so a later run continuing the same conversation
   * can be checked against it.
   */
  continuationKey?: string;
  /**
   * T48: when this run claims to continue an existing conversation, the key
   * that conversation was started under. The decider refuses the queue when
   * the keys differ — resume may not cross accounts.
   */
  continuesKey?: string;
  /** T48: subscription account selector — part of the approval-hashed input. */
  authAccount?: string;
  /** T51: the approved runtime — part of the approval-hashed input. */
  runtime?: RuntimeSelection;
  /** T51: the machine a local run is pinned to — part of the approval-hashed input. */
  targetMachineId?: string;
  personalExecution?: PersonalExecutionSnapshot;
  /** The test command — part of the approval-hashed input. */
  testCommand?: string[];
  /** Exact workspace outputs required by this approval. */
  expectedDeliverables?: string[];
  /** Server-resolved role-keyed deliverable verifier — part of the approval-hashed input. */
  verifierKind?: import("./runs.js").VerifierKind;
  /** Run-fork lineage — part of the approval-hashed input. */
  forkedFrom?: ForkLineage;
  /** Phase 2b subagent lineage — part of the approval-hashed input. */
  parentRunId?: string;
  subagentPath?: string;
  subagentSandbox?: import("./subagent.js").SubagentSandboxMode;
  captainId?: string;
  role?: import("./roles.js").AgentRole;
  /** T68: names + digest are approval-hashed; `envSealed` carries the values. */
  envNames?: string[];
  envDigest?: string;
  envSealed?: string;
  /** T72: approval-hashed opt-in to the repo's setup script. */
  runSetup?: boolean;
  computer?: boolean;
  computerDisplay?: ComputerDisplay;
  attachments?: RunAttachment[];
}

export type RunCommand =
  | { type: "archive"; commandId: string; runId: string; at: number }
  | {
      type: "queue";
      commandId: string;
      runId: string;
      input: QueuedRunInput;
      approval?: ApprovalEvidence;
      at: number;
    }
  | { type: "approve"; commandId: string; runId: string; approval: ApprovalEvidence; at: number }
  | {
      type: "start";
      commandId: string;
      runId: string;
      approvalEvidence?: ApprovalEvidence;
      at: number;
    }
  | { type: "finish"; commandId: string; runId: string; patch: RunPatch; at: number }
  | {
      type: "fail";
      commandId: string;
      runId: string;
      patch: RunPatch & { errorCode: RunErrorCode };
      at: number;
    }
  | {
      type: "abort";
      commandId: string;
      runId: string;
      reason: string;
      patch?: RunPatch;
      at: number;
    }
  | { type: "cancel"; commandId: string; runId: string; patch?: RunPatch; at: number }
  | { type: "reclaim"; commandId: string; runId: string; deadlineMs: number; at: number };

export type RunEvent =
  | { type: "run.archived"; commandId: string; at: number; replayed?: boolean }
  | { type: "run.queued"; commandId: string; at: number; run: DelegatedRun; replayed?: boolean }
  | {
      type: "run.approved";
      commandId: string;
      at: number;
      approval: ApprovalEvidence;
      replayed?: boolean;
    }
  | {
      type: "run.started";
      commandId: string;
      at: number;
      approval?: ApprovalEvidence;
      replayed?: boolean;
    }
  | { type: "run.completed"; commandId: string; at: number; patch: RunPatch; replayed?: boolean }
  | {
      type: "run.failed";
      commandId: string;
      at: number;
      status: "error" | "unknown";
      patch: RunPatch;
      replayed?: boolean;
    }
  | { type: "run.aborted"; commandId: string; at: number; patch: RunPatch; replayed?: boolean }
  | { type: "run.cancelled"; commandId: string; at: number; patch?: RunPatch; replayed?: boolean }
  | { type: "run.reclaimed"; commandId: string; at: number; patch: RunPatch; replayed?: boolean };

export type RunTransitionErrorCode =
  | "run_exists"
  | "run_not_found"
  | "input_conflict"
  | "terminal"
  | "illegal_transition"
  | "approval_required"
  | "approval_mismatch"
  | "not_stale";

export interface RunTransitionError {
  code: RunTransitionErrorCode;
  message: string;
}

export type RunDecision = { events: RunEvent[] } | { error: RunTransitionError };

/**
 * What the decider sees: the run row plus the approval pointer that
 * authorizes it, when the caller can supply one. A `start` can stand on
 * stored evidence alone (the pointer is only needed to *attach* evidence),
 * but a supplied pointer that no longer reads `approved` refuses the start.
 */
export interface RunMachineState {
  run: DelegatedRun | null;
  approval?: Pick<PendingApproval, "approvalId" | "status" | "decidedBy"> | null;
}

function rejected(code: RunTransitionErrorCode, message: string): RunDecision {
  return { error: { code, message } };
}

function evidenceMatches(a: ApprovalEvidence, b: ApprovalEvidence): boolean {
  return (
    a.approvalId === b.approvalId &&
    a.decidedBy === b.decidedBy &&
    a.decidedAt === b.decidedAt &&
    a.inputHash === b.inputHash
  );
}

/** Evidence may stamp a run iff its hash covers the run's frozen input. */
function hashMatchesRun(evidence: ApprovalEvidence, run: RunInputFields): boolean {
  return (
    evidence.inputHash ===
    runInputHash({
      ...onboardingRunFields(run),
      repoUrl: run.repoUrl,
      ...(run.executionTarget !== undefined ? { executionTarget: run.executionTarget } : {}),
      ...(run.outputArchive !== undefined ? { outputArchive: { ...run.outputArchive } } : {}),
      ...(run.routineRun ? { routineRun: { ...run.routineRun } } : {}),
      task: run.task,
      baseBranch: run.baseBranch,
      publishPullRequest: run.publishPullRequest,
      ...(run.reviewAfterPublish !== undefined
        ? { reviewAfterPublish: run.reviewAfterPublish }
        : {}),
      ...(run.reviewOf !== undefined ? { reviewOf: run.reviewOf } : {}),
      ...(run.route !== undefined ? { route: run.route } : {}),
      ...(run.authAccount !== undefined ? { authAccount: run.authAccount } : {}),
      ...(run.runtime !== undefined ? { runtime: run.runtime } : {}),
      ...(run.targetMachineId !== undefined ? { targetMachineId: run.targetMachineId } : {}),
      ...(run.personalExecution !== undefined
        ? { personalExecution: structuredClone(run.personalExecution) }
        : {}),
      ...(run.testCommand !== undefined ? { testCommand: run.testCommand } : {}),
      ...(run.expectedDeliverables !== undefined
        ? { expectedDeliverables: [...run.expectedDeliverables] }
        : {}),
      ...(run.verifierKind !== undefined ? { verifierKind: run.verifierKind } : {}),
      ...(run.forkedFrom !== undefined ? { forkedFrom: run.forkedFrom } : {}),
      ...(run.parentRunId !== undefined ? { parentRunId: run.parentRunId } : {}),
      ...(run.subagentPath !== undefined ? { subagentPath: run.subagentPath } : {}),
      ...(run.subagentSandbox !== undefined ? { subagentSandbox: run.subagentSandbox } : {}),
      ...(run.captainId !== undefined ? { captainId: run.captainId } : {}),
      ...(run.role !== undefined ? { role: run.role } : {}),
      ...(run.envNames !== undefined ? { envNames: run.envNames } : {}),
      ...(run.envDigest !== undefined ? { envDigest: run.envDigest } : {}),
      ...(run.runSetup === true ? { runSetup: true } : {}),
      ...(run.computer === true ? { computer: true } : {}),
      ...(run.computerDisplay !== undefined ? { computerDisplay: run.computerDisplay } : {}),
      ...(run.sandboxProvider !== undefined ? { sandboxProvider: run.sandboxProvider } : {}),
      ...(run.customAgentId !== undefined ? { customAgentId: run.customAgentId } : {}),
      ...(run.collaborationHandoffId !== undefined
        ? { collaborationHandoffId: run.collaborationHandoffId }
        : {}),
      ...(run.customAgentVersion !== undefined
        ? { customAgentVersion: run.customAgentVersion }
        : {}),
      ...(run.employeeToolPolicyVersion !== undefined
        ? { employeeToolPolicyVersion: run.employeeToolPolicyVersion }
        : {}),
      ...(run.skillPins !== undefined ? { skillPins: run.skillPins } : {}),
      ...(run.attachments?.length ? { attachments: run.attachments } : {}),
    })
  );
}

/** The pointer, when supplied, must still read approved for the same approval id. */
function pointerApproves(state: RunMachineState, approvalId: string): boolean {
  return (
    state.approval === undefined ||
    state.approval === null ||
    (state.approval.approvalId === approvalId && state.approval.status === "approved")
  );
}

export function decideRunTransition(state: RunMachineState, command: RunCommand): RunDecision {
  const run = state.run === null ? null : normalizeRun(state.run);
  const at = command.at;

  switch (command.type) {
    case "archive": {
      if (run === null)
        return rejected("run_not_found", `Cannot archive missing run ${command.runId}.`);
      return {
        events: [
          {
            type: "run.archived",
            commandId: command.commandId,
            at,
            ...(run.archivedAt !== undefined ? { replayed: true } : {}),
          },
        ],
      };
    }
    case "queue": {
      if (run === null) {
        const approval = command.approval;
        if (approval !== undefined && !hashMatchesRun(approval, command.input)) {
          return rejected(
            "approval_mismatch",
            `Approval evidence for ${command.runId} does not cover the queued input.`,
          );
        }
        // T48: a run may only resume against the account-scoped home the
        // conversation started on — the decider owns the check, not the UI.
        if (
          command.input.continuesKey !== undefined &&
          command.input.continuationKey !== command.input.continuesKey
        ) {
          return rejected(
            "input_conflict",
            `Run ${command.runId} cannot resume: continuation key ${JSON.stringify(command.input.continuationKey)} does not match the conversation's ${JSON.stringify(command.input.continuesKey)}.`,
          );
        }
        const queued: DelegatedRun = {
          runId: command.runId,
          sandboxId: command.input.sandboxId,
          ...onboardingRunFields(command.input),
          repoUrl: command.input.repoUrl,
          ...(command.input.executionTarget !== undefined
            ? { executionTarget: command.input.executionTarget }
            : {}),
          ...(command.input.outputArchive !== undefined
            ? { outputArchive: { ...command.input.outputArchive } }
            : {}),
          ...(command.input.routineRun ? { routineRun: { ...command.input.routineRun } } : {}),
          task: command.input.task,
          baseBranch: command.input.baseBranch,
          publishPullRequest: command.input.publishPullRequest,
          ...(command.input.reviewAfterPublish !== undefined
            ? { reviewAfterPublish: command.input.reviewAfterPublish }
            : {}),
          ...(command.input.reviewOf !== undefined ? { reviewOf: command.input.reviewOf } : {}),
          ...(command.input.reviewRoundId !== undefined
            ? { reviewRoundId: command.input.reviewRoundId }
            : {}),
          ...(command.input.queuedBy !== undefined ? { queuedBy: command.input.queuedBy } : {}),
          ...(command.input.orgId !== undefined ? { orgId: command.input.orgId } : {}),
          ...(command.input.sandboxProvider !== undefined
            ? { sandboxProvider: command.input.sandboxProvider }
            : {}),
          ...(command.input.customAgentId !== undefined
            ? { customAgentId: command.input.customAgentId }
            : {}),
          ...(command.input.collaborationHandoffId !== undefined
            ? { collaborationHandoffId: command.input.collaborationHandoffId }
            : {}),
          ...(command.input.customAgentVersion !== undefined
            ? { customAgentVersion: command.input.customAgentVersion }
            : {}),
          ...(command.input.employeeToolPolicyVersion !== undefined
            ? { employeeToolPolicyVersion: command.input.employeeToolPolicyVersion }
            : {}),
          ...(command.input.skillPins !== undefined
            ? { skillPins: command.input.skillPins.map((pin) => ({ ...pin })) }
            : {}),
          ...(command.input.route !== undefined ? { route: command.input.route } : {}),
          ...(command.input.continuationKey !== undefined
            ? { continuationKey: command.input.continuationKey }
            : {}),
          ...(command.input.authAccount !== undefined
            ? { authAccount: command.input.authAccount }
            : {}),
          ...(command.input.runtime !== undefined ? { runtime: command.input.runtime } : {}),
          ...(command.input.targetMachineId !== undefined
            ? { targetMachineId: command.input.targetMachineId }
            : {}),
          ...(command.input.personalExecution !== undefined
            ? { personalExecution: structuredClone(command.input.personalExecution) }
            : {}),
          ...(command.input.testCommand !== undefined
            ? { testCommand: command.input.testCommand }
            : {}),
          ...(command.input.expectedDeliverables !== undefined
            ? { expectedDeliverables: [...command.input.expectedDeliverables] }
            : {}),
          ...(command.input.verifierKind !== undefined
            ? { verifierKind: command.input.verifierKind }
            : {}),
          ...(command.input.forkedFrom !== undefined
            ? { forkedFrom: command.input.forkedFrom }
            : {}),
          ...(command.input.parentRunId !== undefined
            ? { parentRunId: command.input.parentRunId }
            : {}),
          ...(command.input.subagentPath !== undefined
            ? { subagentPath: command.input.subagentPath }
            : {}),
          ...(command.input.subagentSandbox !== undefined
            ? { subagentSandbox: command.input.subagentSandbox }
            : {}),
          ...(command.input.captainId !== undefined ? { captainId: command.input.captainId } : {}),
          ...(command.input.role !== undefined ? { role: command.input.role } : {}),
          ...(command.input.envNames !== undefined ? { envNames: command.input.envNames } : {}),
          ...(command.input.envDigest !== undefined ? { envDigest: command.input.envDigest } : {}),
          ...(command.input.envSealed !== undefined ? { envSealed: command.input.envSealed } : {}),
          ...(command.input.runSetup === true ? { runSetup: true } : {}),
          ...(command.input.computer === true ? { computer: true } : {}),
          ...(command.input.computerDisplay !== undefined
            ? { computerDisplay: command.input.computerDisplay }
            : {}),
          ...(command.input.attachments?.length ? { attachments: command.input.attachments } : {}),
          ...(approval !== undefined ? { approval } : {}),
          status: "pending",
          generation: 0,
          createdAt: at,
          updatedAt: at,
        };
        return { events: [{ type: "run.queued", commandId: command.commandId, at, run: queued }] };
      }
      if (run.runId === command.runId) {
        const storedRoute = run.route;
        const inputRoute = command.input.route;
        const sameCustomEndpoint =
          storedRoute?.customEndpoint === inputRoute?.customEndpoint ||
          (storedRoute?.customEndpoint !== undefined &&
            inputRoute?.customEndpoint !== undefined &&
            storedRoute.customEndpoint.connectionId === inputRoute.customEndpoint.connectionId &&
            storedRoute.customEndpoint.baseURL === inputRoute.customEndpoint.baseURL &&
            storedRoute.customEndpoint.host === inputRoute.customEndpoint.host &&
            storedRoute.customEndpoint.label === inputRoute.customEndpoint.label &&
            storedRoute.customEndpoint.pathPrefix === inputRoute.customEndpoint.pathPrefix);
        const sameRoute =
          storedRoute === inputRoute ||
          (storedRoute !== undefined &&
            inputRoute !== undefined &&
            storedRoute.purpose === inputRoute.purpose &&
            storedRoute.connectionId === inputRoute.connectionId &&
            storedRoute.modelId === inputRoute.modelId &&
            storedRoute.harness === inputRoute.harness &&
            storedRoute.policyVersion === inputRoute.policyVersion &&
            storedRoute.reasoningEffort === inputRoute.reasoningEffort &&
            sameCustomEndpoint);
        // A replay is the same intent only when every field the queue froze
        // onto the record matches — identity (queuedBy), the approved route,
        // account-scoped auth/continuation keys, and the sandbox it named.
        // continuesKey never lands on the record: the queue-time guard folds
        // it into continuationKey, so a replayed resume may only name the
        // stored key. Divergence is a conflict, not a silent keep.
        const sameInput =
          run.sandboxId === command.input.sandboxId &&
          run.repoUrl === command.input.repoUrl &&
          JSON.stringify(run.executionTarget) === JSON.stringify(command.input.executionTarget) &&
          JSON.stringify(run.outputArchive) === JSON.stringify(command.input.outputArchive) &&
          JSON.stringify(run.routineRun) === JSON.stringify(command.input.routineRun) &&
          run.task === command.input.task &&
          run.baseBranch === command.input.baseBranch &&
          run.publishPullRequest === command.input.publishPullRequest &&
          run.reviewAfterPublish === command.input.reviewAfterPublish &&
          run.reviewOf === command.input.reviewOf &&
          run.reviewRoundId === command.input.reviewRoundId &&
          run.queuedBy === command.input.queuedBy &&
          run.orgId === command.input.orgId &&
          run.sandboxProvider === command.input.sandboxProvider &&
          run.customAgentId === command.input.customAgentId &&
          run.collaborationHandoffId === command.input.collaborationHandoffId &&
          run.customAgentVersion === command.input.customAgentVersion &&
          run.employeeToolPolicyVersion === command.input.employeeToolPolicyVersion &&
          JSON.stringify(onboardingRunFields(run)) ===
            JSON.stringify(onboardingRunFields(command.input)) &&
          JSON.stringify(run.skillPins ?? []) === JSON.stringify(command.input.skillPins ?? []) &&
          sameRoute &&
          run.continuationKey === command.input.continuationKey &&
          (command.input.continuesKey === undefined ||
            command.input.continuesKey === run.continuationKey) &&
          run.authAccount === command.input.authAccount &&
          run.runtime === command.input.runtime &&
          run.targetMachineId === command.input.targetMachineId &&
          JSON.stringify(run.personalExecution) ===
            JSON.stringify(command.input.personalExecution) &&
          JSON.stringify(run.testCommand ?? []) ===
            JSON.stringify(command.input.testCommand ?? []) &&
          JSON.stringify(run.expectedDeliverables) ===
            JSON.stringify(command.input.expectedDeliverables) &&
          run.verifierKind === command.input.verifierKind &&
          JSON.stringify(run.forkedFrom ?? null) ===
            JSON.stringify(command.input.forkedFrom ?? null) &&
          run.parentRunId === command.input.parentRunId &&
          run.subagentPath === command.input.subagentPath &&
          run.subagentSandbox === command.input.subagentSandbox &&
          run.captainId === command.input.captainId &&
          run.role === command.input.role &&
          run.envDigest === command.input.envDigest &&
          (run.runSetup === true) === (command.input.runSetup === true) &&
          (run.computer === true) === (command.input.computer === true) &&
          JSON.stringify(run.attachments ?? []) === JSON.stringify(command.input.attachments ?? []);
        if (sameInput) {
          return {
            events: [{ type: "run.queued", commandId: command.commandId, at, run, replayed: true }],
          };
        }
        return rejected(
          "input_conflict",
          `Run ${command.runId} already exists with a different input.`,
        );
      }
      return rejected(
        "run_exists",
        `Cannot queue ${command.runId}: run ${run.runId} occupies this machine.`,
      );
    }

    case "approve": {
      if (run === null)
        return rejected("run_not_found", `Cannot approve missing run ${command.runId}.`);
      if (isTerminalStatus(run.status))
        return rejected("terminal", `Run ${run.runId} is ${run.status}.`);
      if (run.status !== "pending")
        return rejected("illegal_transition", `Run ${run.runId} is ${run.status}, not pending.`);
      if (state.approval !== undefined && state.approval !== null) {
        const pointer = state.approval;
        if (pointer.approvalId !== command.approval.approvalId) {
          return rejected(
            "approval_mismatch",
            `Evidence names ${command.approval.approvalId}; pointer is ${pointer.approvalId}.`,
          );
        }
        if (pointer.status !== "approved") {
          return rejected(
            "approval_required",
            `Approval ${pointer.approvalId} is ${pointer.status}, not approved.`,
          );
        }
        if (pointer.decidedBy !== undefined && pointer.decidedBy !== command.approval.decidedBy) {
          return rejected(
            "approval_mismatch",
            `Evidence names approver ${command.approval.decidedBy}; pointer says ${pointer.decidedBy}.`,
          );
        }
      }
      if (!hashMatchesRun(command.approval, run)) {
        return rejected(
          "approval_mismatch",
          `Approval evidence for ${run.runId} does not cover the run's frozen input.`,
        );
      }
      if (run.approval !== undefined) {
        if (evidenceMatches(run.approval, command.approval)) {
          return {
            events: [
              {
                type: "run.approved",
                commandId: command.commandId,
                at,
                approval: run.approval,
                replayed: true,
              },
            ],
          };
        }
        return rejected(
          "approval_mismatch",
          `Run ${run.runId} already carries different approval evidence.`,
        );
      }
      return {
        events: [
          { type: "run.approved", commandId: command.commandId, at, approval: command.approval },
        ],
      };
    }

    case "start": {
      if (run === null)
        return rejected("run_not_found", `Cannot start missing run ${command.runId}.`);
      // Evidence comes from the command's assertion, falling back to what
      // the run already carries — either way one must exist to start.
      const evidence = command.approvalEvidence ?? run.approval;
      const stored = run.approval;
      if (evidence === undefined) {
        return rejected("approval_required", `Run ${run.runId} carries no approval evidence.`);
      }
      if (run.status === "running") {
        if (
          stored !== undefined &&
          evidenceMatches(stored, evidence) &&
          pointerApproves(state, evidence.approvalId)
        ) {
          return {
            events: [{ type: "run.started", commandId: command.commandId, at, replayed: true }],
          };
        }
        return rejected(
          "illegal_transition",
          `Run ${run.runId} is already running under different evidence.`,
        );
      }
      if (isTerminalStatus(run.status))
        return rejected("terminal", `Run ${run.runId} is ${run.status}.`);
      if (run.status !== "pending")
        return rejected("illegal_transition", `Run ${run.runId} is ${run.status}, not pending.`);
      // The gate: evidence must cover the run's frozen input and, when the
      // pointer is supplied, still read approved for the same approvalId.
      if (!hashMatchesRun(evidence, run)) {
        return rejected(
          "approval_mismatch",
          `Start evidence for ${run.runId} does not cover the run's frozen input.`,
        );
      }
      if (stored !== undefined && !evidenceMatches(stored, evidence)) {
        return rejected(
          "approval_mismatch",
          `Start evidence disagrees with the evidence stored on run ${run.runId}.`,
        );
      }
      if (stored === undefined) {
        if (state.approval === undefined || state.approval === null) {
          return rejected(
            "approval_required",
            `Run ${run.runId} carries no approval evidence and no pointer was supplied.`,
          );
        }
        if (
          state.approval.approvalId !== evidence.approvalId ||
          state.approval.status !== "approved"
        ) {
          return rejected(
            "approval_required",
            `No approved pointer ${evidence.approvalId} authorizes run ${run.runId}.`,
          );
        }
      }
      if (!pointerApproves(state, evidence.approvalId)) {
        return rejected(
          "approval_required",
          `Approval ${evidence.approvalId} no longer reads approved.`,
        );
      }
      return {
        events: [
          {
            type: "run.started",
            commandId: command.commandId,
            at,
            // A pointer-only authorization stamps the evidence onto the run so
            // later checks (reclaim, replayed starts) don't re-need it.
            ...(run.approval === undefined ? { approval: evidence } : {}),
          },
        ],
      };
    }

    case "finish": {
      if (run === null)
        return rejected("run_not_found", `Cannot finish missing run ${command.runId}.`);
      if (isTerminalStatus(run.status))
        return rejected("terminal", `Run ${run.runId} is already ${run.status}.`);
      if (run.status !== "running")
        return rejected(
          "illegal_transition",
          `Run ${run.runId} is ${run.status}; only a running run can complete.`,
        );
      return {
        events: [{ type: "run.completed", commandId: command.commandId, at, patch: command.patch }],
      };
    }

    case "fail": {
      if (run === null)
        return rejected("run_not_found", `Cannot fail missing run ${command.runId}.`);
      if (isTerminalStatus(run.status))
        return rejected("terminal", `Run ${run.runId} is already ${run.status}.`);
      const status = terminalStatusForError(command.patch.errorCode);
      if (status === "cancelled") {
        return {
          events: [
            { type: "run.cancelled", commandId: command.commandId, at, patch: command.patch },
          ],
        };
      }
      return {
        events: [
          { type: "run.failed", commandId: command.commandId, at, status, patch: command.patch },
        ],
      };
    }

    case "abort": {
      if (run === null)
        return rejected("run_not_found", `Cannot abort missing run ${command.runId}.`);
      if (isTerminalStatus(run.status))
        return rejected("terminal", `Run ${run.runId} is already ${run.status}.`);
      return {
        events: [
          {
            type: "run.aborted",
            commandId: command.commandId,
            at,
            patch: { ...command.patch, error: command.reason },
          },
        ],
      };
    }

    case "cancel": {
      if (run === null)
        return rejected("run_not_found", `Cannot cancel missing run ${command.runId}.`);
      if (!isActiveStatus(run.status)) {
        // Cancellation wins races but cannot rewrite history: a settled run
        // answers the replayed intent unchanged.
        return {
          events: [{ type: "run.cancelled", commandId: command.commandId, at, replayed: true }],
        };
      }
      return {
        events: [
          {
            type: "run.cancelled",
            commandId: command.commandId,
            at,
            ...(command.patch !== undefined ? { patch: command.patch } : {}),
          },
        ],
      };
    }

    case "reclaim": {
      if (run === null)
        return rejected("run_not_found", `Cannot reclaim missing run ${command.runId}.`);
      if (isTerminalStatus(run.status))
        return rejected("terminal", `Run ${run.runId} is already ${run.status}.`);
      if (!isActiveStatus(run.status) || at - run.updatedAt <= command.deadlineMs) {
        return rejected("not_stale", `Run ${run.runId} has not exceeded its deadline.`);
      }
      return {
        events: [
          {
            type: "run.reclaimed",
            commandId: command.commandId,
            at,
            patch: {
              error: `Run exceeded its ${Math.round(command.deadlineMs / 60000)}-minute deadline and was reclaimed; side effects are unverified — it may have pushed or opened a PR.`,
              errorCode: "outcome_unknown",
            },
          },
        ],
      };
    }
  }
}

/** Receipt-materializer seam: backend supplies the secret-redacting one. */
export type MakeReceipt = (kind: ReceiptKind, message: string, at: number) => Receipt;

function pushReceipt(
  run: DelegatedRun,
  kind: ReceiptKind,
  message: string,
  at: number,
  make: MakeReceipt,
): void {
  const next = [...(run.receipts ?? []), make(kind, message, at)];
  run.receipts = next.length <= MAX_RECEIPTS ? next : next.slice(next.length - MAX_RECEIPTS);
}

function applyPatch(run: DelegatedRun, patch: RunPatch | undefined): void {
  if (!patch) return;
  if (patch.routineOutcome !== undefined) run.routineOutcome = { ...patch.routineOutcome };
  if (patch.summary !== undefined) run.summary = patch.summary;
  if (patch.error !== undefined) run.error = patch.error;
  if (patch.errorCode !== undefined) run.errorCode = patch.errorCode;
  if (patch.errorDetail !== undefined) run.errorDetail = patch.errorDetail;
  if (patch.diff !== undefined) run.diff = patch.diff;
  if (patch.changedFiles !== undefined) run.changedFiles = [...patch.changedFiles];
  if (patch.testEvidence !== undefined) run.testEvidence = { ...patch.testEvidence };
  if (patch.artifactBundle !== undefined) run.artifactBundle = { ...patch.artifactBundle };
  if (patch.deliverables !== undefined) {
    run.deliverables = patch.deliverables.map((item) => ({
      path: item.path,
      mediaType: item.mediaType,
      bytes: item.bytes,
      sha256: item.sha256,
      ...(item.artifactId ? { artifactId: item.artifactId } : {}),
      ...(item.version ? { version: item.version } : {}),
      ...(item.sourceRunId ? { sourceRunId: item.sourceRunId } : {}),
      ...(item.provenance ? { provenance: structuredClone(item.provenance) } : {}),
      ...(item.review ? { review: structuredClone(item.review) } : {}),
    }));
  }
  if (patch.pullUrl !== undefined) run.pullUrl = patch.pullUrl;
  if (patch.screenshotUrl !== undefined) run.screenshotUrl = patch.screenshotUrl;
  if (patch.browserE2eManifestUrl !== undefined)
    run.browserE2eManifestUrl = patch.browserE2eManifestUrl;
  if (patch.receipts !== undefined) run.receipts = patch.receipts;
  if (patch.sandboxId !== undefined) run.sandboxId = patch.sandboxId;
  if (patch.signals !== undefined) run.signals = patch.signals;
  if (patch.usage !== undefined) run.usage = patch.usage;
}

/**
 * The projector half: fold decided events into the next run record.
 * Receipt synthesis preserves the pre-decider wire exactly — init on queue,
 * submit on completed, error on failed/aborted/reclaimed, none on
 * started/approved/cancelled. `generation` bumps once per non-replayed event.
 * `make` is injected so the backend's redacting `makeReceipt` stays the only
 * receipt constructor and shared stays dependency-free.
 */
export function applyRunEvents(
  current: DelegatedRun | null,
  events: RunEvent[],
  make: MakeReceipt,
): DelegatedRun | null {
  let run = current === null ? null : normalizeRun({ ...current });
  for (const event of events) {
    if (event.replayed) continue;
    switch (event.type) {
      case "run.archived": {
        if (run === null) break;
        run.archivedAt = event.at;
        run.updatedAt = event.at;
        run.generation += 1;
        break;
      }
      case "run.queued": {
        run = { ...event.run, receipts: event.run.receipts ?? [] };
        pushReceipt(run, "init", `Queued ${run.repoUrl} (${run.baseBranch}).`, event.at, make);
        break;
      }
      case "run.approved": {
        if (run === null) break;
        run.approval = event.approval;
        run.updatedAt = event.at;
        run.generation += 1;
        break;
      }
      case "run.started": {
        if (run === null) break;
        if (event.approval !== undefined) run.approval = event.approval;
        run.status = "running";
        run.updatedAt = event.at;
        run.generation += 1;
        break;
      }
      case "run.completed": {
        if (run === null) break;
        applyPatch(run, event.patch);
        run.status = "completed";
        run.updatedAt = event.at;
        run.generation += 1;
        pushReceipt(
          run,
          "submit",
          event.patch.error ?? event.patch.summary ?? "completed",
          event.at,
          make,
        );
        break;
      }
      case "run.failed": {
        if (run === null) break;
        // Write-time failure projection at the reducer seam: every terminal
        // error/unknown write passes through here, so no lane can bypass it.
        applyPatch(run, projectRunFailurePatch(event.patch));
        run.status = event.status;
        run.updatedAt = event.at;
        run.generation += 1;
        pushReceipt(
          run,
          "error",
          event.patch.error ?? event.patch.summary ?? event.status,
          event.at,
          make,
        );
        break;
      }
      case "run.aborted": {
        if (run === null) break;
        applyPatch(run, event.patch);
        run.status = "aborted";
        run.updatedAt = event.at;
        run.generation += 1;
        pushReceipt(
          run,
          "error",
          event.patch.error ?? event.patch.summary ?? "aborted",
          event.at,
          make,
        );
        break;
      }
      case "run.cancelled": {
        if (run === null) break;
        applyPatch(run, event.patch);
        run.status = "cancelled";
        run.updatedAt = event.at;
        run.generation += 1;
        break;
      }
      case "run.reclaimed": {
        if (run === null) break;
        applyPatch(run, projectRunFailurePatch(event.patch));
        run.status = "unknown";
        run.updatedAt = event.at;
        run.generation += 1;
        pushReceipt(run, "error", event.patch.error ?? "reclaimed", event.at, make);
        break;
      }
    }
  }
  // T68: a finished run never dispatches again, so its sealed env is not retained.
  if (run !== null && isTerminalStatus(run.status) && run.envSealed !== undefined)
    delete run.envSealed;
  return run;
}

/** Convenience: decide + apply in one call. Returns the next record or null on error. */
export function transitionRunViaDecider(
  state: RunMachineState,
  command: RunCommand,
  make: MakeReceipt,
): { run: DelegatedRun | null; decision: RunDecision } {
  const decision = decideRunTransition(state, command);
  if ("error" in decision) return { run: null, decision };
  return { run: applyRunEvents(state.run, decision.events, make), decision };
}

import {
  addWorkspaceOutputPrefix,
  type CustomAgentRecord,
  type ExecutionTarget,
  executionTargetIssue,
  executionTargetSchema,
  expectedDeliverablesSchema,
  type VerifierKind,
} from "@shiba/shared";
import { connectedDefaultForUser } from "../acp-providers.js";
import { hasEmployeeRunToolGrants, resolveEmployeeRunToolContext } from "../employee-run-tools.js";
import type { Env } from "../env.js";
import { roleJourneyContractFor } from "../role-journey-contracts.js";
import { initiatorUserIdFromOrchestratorName } from "../subscription-routing.js";

/**
 * User-default precedence for employee-profile routing. The shipped providers-page
 * contract: the user's connected default applies to tasks unless a task choice or
 * operator role pin takes precedence. An employee profile carrying only a bare
 * harness — no model or connection pin — is a template-carried default, not a task
 * choice, so it must not block the user default; the bare harness is left unmerged
 * and the user default engages at route resolution. A profile pinning a model or
 * connection is a deliberate standing choice and still wins, as does any per-call
 * harness/model/connection.
 */
async function employeeHarnessYieldsToUserDefault(
  env: Env,
  orchestratorName: string,
  perCall: { harness?: unknown; codingModel?: unknown; connectionId?: unknown },
  config: { harness?: string; codingModel?: string; connectionId?: string },
): Promise<boolean> {
  if (!config.harness || config.codingModel !== undefined || config.connectionId !== undefined) return false;
  if (perCall.harness || perCall.codingModel || perCall.connectionId) return false;
  const userId = initiatorUserIdFromOrchestratorName(orchestratorName);
  if (!userId) return false;
  return (await connectedDefaultForUser(env, userId)) !== null;
}

export interface EmployeeProfileRoute {
  harness?: string;
  codingModel?: string;
  connectionId?: string;
}

/** What an intake lane already holds when it applies a resolved employee profile. */
export interface EmployeeProfileIntakeRequest {
  env: Env;
  orchestratorName: string;
  orgId: string;
  /** Resolved by the lane: version pinning differs between HTTP and chat intake. */
  agent: CustomAgentRecord;
  /** Raw per-call route fields, used only to decide whether the profile yields to the user default. */
  perCall: { harness?: unknown; codingModel?: unknown; connectionId?: unknown };
  route: EmployeeProfileRoute;
  task: string;
  repoUrl: string;
  executionTarget: ExecutionTarget | undefined;
  expectedDeliverables: readonly string[] | undefined;
}

export interface EmployeeProfileIntake {
  customAgentId: string;
  customAgentVersion: number;
  employeeToolPolicyVersion?: number;
  /** Server-resolved from the role template; client input never sets it. */
  verifierKind?: VerifierKind;
  /** Undefined when neither profile, request nor role contract names a deliverable. */
  expectedDeliverables?: string[];
  /** Rewritten to carry the merged deliverables for artifact-workspace targets. */
  executionTarget: ExecutionTarget | undefined;
  repoUrl: string;
  route: EmployeeProfileRoute;
  sandboxProvider?: string;
  task: string;
}

export type EmployeeProfileIntakeFailure =
  | { reason: "tool-policy"; message: string }
  | { reason: "deliverables"; message: string }
  | { reason: "workspace-target"; message: string };

export type EmployeeProfileIntakeResult =
  | { ok: true; profile: EmployeeProfileIntake }
  | ({ ok: false } & EmployeeProfileIntakeFailure);

/**
 * The ordered employee-profile step shared by HTTP (`queueSlackRun`) and chat
 * (`mintChatGateApproval`) intake. Everything it returns is frozen into the
 * hashed approval input, so both lanes must produce identical values for the
 * same logical request.
 */
export async function applyEmployeeProfileAtIntake(
  request: EmployeeProfileIntakeRequest,
): Promise<EmployeeProfileIntakeResult> {
  const { env, agent, executionTarget } = request;
  let employeeToolPolicyVersion: number | undefined;
  if (agent.config.toolScopes?.length) {
    const policy = await resolveEmployeeRunToolContext(env, agent.id, request.orgId);
    if (!hasEmployeeRunToolGrants(policy, agent.version, agent.config.toolScopes)) {
      return {
        ok: false,
        reason: "tool-policy",
        message:
          "Bot tool policy is unavailable or contains unsupported actions. Review the employee tool grants before starting this bot.",
      };
    }
    employeeToolPolicyVersion = agent.version;
  }
  const { overridesFromCustomAgent, composeCustomAgentTask } = await import("../custom-agents-resolve.js");
  const overrides = overridesFromCustomAgent(agent);
  const roleContract = roleJourneyContractFor(agent.config.roleTemplateId);
  const ephemeralWorkspace =
    executionTarget?.kind === "artifact-workspace" && executionTarget.workspaceId !== undefined;
  const profileDeliverables = ephemeralWorkspace
    ? overrides.expectedDeliverables?.map(addWorkspaceOutputPrefix)
    : overrides.expectedDeliverables;
  // The role contract is server-owned: employees saved before a ledger
  // contract existed still owe its deliverables, so the frozen approval
  // always carries the full enforced set for the role.
  const contractDeliverables = roleContract
    ? ephemeralWorkspace
      ? roleContract.requiredDeliverables.map(addWorkspaceOutputPrefix)
      : [...roleContract.requiredDeliverables]
    : [];
  let expectedDeliverables = request.expectedDeliverables ? [...request.expectedDeliverables] : undefined;
  // "No deliverables" stays undefined rather than []: the approval hash covers
  // an empty array, so both lanes must agree on the absent shape.
  if (overrides.expectedDeliverables !== undefined || expectedDeliverables !== undefined || contractDeliverables.length > 0) {
    const merged = expectedDeliverablesSchema.safeParse([
      ...new Set([...(profileDeliverables ?? []), ...(expectedDeliverables ?? []), ...contractDeliverables]),
    ]);
    if (!merged.success) return { ok: false, reason: "deliverables", message: "Invalid expected deliverable paths." };
    expectedDeliverables = merged.data;
  }
  // A stored profile is configuration, never approval of this task's
  // frozen input. Legacy auto_approve policies remain human-gated.
  const repoUrl =
    executionTarget?.kind !== "artifact-workspace" && overrides.repoUrl && !request.repoUrl
      ? overrides.repoUrl
      : request.repoUrl;
  const route = (await employeeHarnessYieldsToUserDefault(env, request.orchestratorName, request.perCall, agent.config))
    ? { ...request.route }
    : {
        harness: overrides.harness ?? request.route.harness,
        codingModel: overrides.codingModel ?? request.route.codingModel,
        connectionId: overrides.connectionId ?? request.route.connectionId,
      };
  let task = overrides.instructions ? composeCustomAgentTask(request.task, overrides.instructions) : request.task;
  if (ephemeralWorkspace && profileDeliverables?.length) {
    task += `\n\nEphemeral workspace required outputs. Use these paths for the profile outputs:\n${profileDeliverables.map((path) => `- ${path}`).join("\n")}`;
  }
  let frozenTarget = executionTarget;
  if (executionTarget?.kind === "artifact-workspace" && expectedDeliverables !== undefined) {
    const parsed = executionTargetSchema.safeParse({ ...executionTarget, expectedDeliverables: [...expectedDeliverables] });
    if (!parsed.success)
      return { ok: false, reason: "workspace-target", message: executionTargetIssue(parsed.error) ?? "Profile outputs do not fit the selected workspace." };
    frozenTarget = parsed.data;
  }
  return {
    ok: true,
    profile: {
      customAgentId: agent.id,
      customAgentVersion: overrides.customAgentVersion,
      ...(employeeToolPolicyVersion !== undefined ? { employeeToolPolicyVersion } : {}),
      ...(roleContract ? { verifierKind: roleContract.verifierKind } : {}),
      ...(expectedDeliverables !== undefined ? { expectedDeliverables } : {}),
      executionTarget: frozenTarget,
      repoUrl,
      route,
      ...(overrides.sandboxProvider ? { sandboxProvider: overrides.sandboxProvider } : {}),
      task,
    },
  };
}

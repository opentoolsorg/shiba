import type {
  CustomAgentRoleTemplateId,
  EmployeeGoal,
  EmployeeGoalDeliverableContract,
  EmployeeGoalExecutionLimits,
  EmployeeGoalExecutionLaneKind,
  EmployeeGoalPlan,
  EmployeeGoalReadiness,
  EmployeeGoalReadinessReason,
  EmployeeGoalSuccessCriterion,
  VerifierKind,
} from "@shiba/shared";
import type { Env } from "./env.js";
import { readModelRoute } from "./model-route-status.js";
import { resolveEmployeeConnectionGrant } from "./employee-tool-store.js";
import { readEmployeeProfileVersionEvidence, type EmployeeProfileVersionEvidence } from "./employee-goals-store.js";
import { parseGitHubRepoUrl } from "./security.js";

/**
 * Server-owned role journey metadata. This registry selects review contracts and
 * supported lane kinds only. It contains no grant logic and must never widen a
 * profile, tool, model, resource, connected app, or publication scope.
 */
export interface RoleJourneyContract {
  roleTemplateId: CustomAgentRoleTemplateId;
  requiredDeliverables: readonly string[];
  allowedLaneKinds: readonly EmployeeGoalExecutionLaneKind[];
  /** Infrastructure lanes that exist today. This is not a completed role-journey claim. */
  implementedLaneKinds: readonly EmployeeGoalExecutionLaneKind[];
  verifierKind: VerifierKind;
}

export const EMPLOYEE_ROLE_JOURNEY_CONTRACTS = {
  engineering: {
    roleTemplateId: "engineering",
    requiredDeliverables: [],
    allowedLaneKinds: ["repository"],
    implementedLaneKinds: ["repository"],
    verifierKind: "repository_evidence",
  },
  marketing: {
    roleTemplateId: "marketing",
    requiredDeliverables: ["marketing/brief.md", "marketing/campaign.md", "marketing/claims.json"],
    allowedLaneKinds: ["artifact-workspace"],
    implementedLaneKinds: ["artifact-workspace"],
    verifierKind: "marketing_claim_ledger",
  },
  research: {
    roleTemplateId: "research",
    requiredDeliverables: ["research/report.md", "research/sources.json"],
    allowedLaneKinds: ["artifact-workspace"],
    implementedLaneKinds: ["artifact-workspace"],
    verifierKind: "research_source_ledger",
  },
  operations: {
    roleTemplateId: "operations",
    requiredDeliverables: ["operations/runbook.md"],
    allowedLaneKinds: ["supplied-events"],
    implementedLaneKinds: [],
    verifierKind: "operations_receipt_review",
  },
} as const satisfies Readonly<Partial<Record<CustomAgentRoleTemplateId, RoleJourneyContract>>>;

export function roleJourneyContractFor(roleTemplateId: string | undefined): RoleJourneyContract | null {
  if (!roleTemplateId || !Object.hasOwn(EMPLOYEE_ROLE_JOURNEY_CONTRACTS, roleTemplateId)) return null;
  return EMPLOYEE_ROLE_JOURNEY_CONTRACTS[roleTemplateId as keyof typeof EMPLOYEE_ROLE_JOURNEY_CONTRACTS];
}

type ModelEvidence = "ready" | "missing" | "unknown";
type ResourceEvidence = "granted" | "missing" | "unknown";

export interface EmployeeGoalReadinessEvidence {
  profile: EmployeeProfileVersionEvidence;
  plan: EmployeeGoalPlan;
  deliverableContract: EmployeeGoalDeliverableContract;
  successCriteria: readonly EmployeeGoalSuccessCriterion[];
  executionLimits: EmployeeGoalExecutionLimits;
  modelRoute: ModelEvidence;
  resources: readonly { capabilityId: string; resourceId: string; status: ResourceEvidence }[];
  teamWorkspace?: boolean;
  teamExecutionSigning?: "ready" | "missing";
}

function reason(input: EmployeeGoalReadinessReason): EmployeeGoalReadinessReason {
  return input;
}

/** Pure readiness projection: it explains evidence; it never authorizes or starts work. */
export function evaluateEmployeeGoalReadiness(evidence: EmployeeGoalReadinessEvidence): EmployeeGoalReadiness {
  const reasons: EmployeeGoalReadinessReason[] = [];
  const profileConfig = evidence.profile.config;
  if (!evidence.profile.exists) {
    reasons.push(reason({ code: "profile_missing", severity: "blocked", message: "The pinned lead employee profile does not exist in this workspace." }));
  } else {
    if (!evidence.profile.versionMatches) {
      reasons.push(reason({ code: "profile_version_stale", severity: "blocked", message: "The pinned employee profile version is not a saved immutable version." }));
    }
    if (evidence.profile.archived) {
      reasons.push(reason({ code: "profile_archived", severity: "blocked", message: "The lead employee profile is archived." }));
    }
  }

  if (evidence.plan.executionLaneKind === "repository") {
    if (!evidence.plan.repository) {
      reasons.push(reason({ code: "repository_target_missing", severity: "blocked", message: "The repository lane requires an exact repository URL and base branch in the plan." }));
    } else {
      try {
        parseGitHubRepoUrl(evidence.plan.repository.repoUrl);
      } catch {
        reasons.push(reason({ code: "repository_target_invalid", severity: "blocked", message: "The repository target must be a credential-free https://github.com/owner/repo URL." }));
      }
    }
  } else if (evidence.plan.repository !== undefined) {
    reasons.push(reason({ code: "unsupported_requirement", severity: "blocked", message: "Repository inputs require the repository execution lane." }));
  }

  const contract = roleJourneyContractFor(profileConfig?.roleTemplateId);
  if (!contract) {
    reasons.push(reason({ code: "role_contract_unverified", severity: "unverified", message: "This employee has no server-owned engineering, marketing, research, or operations journey contract." }));
  } else {
    if (!contract.allowedLaneKinds.includes(evidence.plan.executionLaneKind)) {
      reasons.push(reason({ code: "lane_not_allowed", severity: "blocked", message: "The selected execution lane is outside the role contract." }));
    } else if (!contract.implementedLaneKinds.includes(evidence.plan.executionLaneKind)) {
      reasons.push(reason({ code: "lane_unimplemented", severity: "blocked", message: "The selected execution lane is not implemented for this role." }));
    }
    const requiredPaths = new Set(evidence.deliverableContract.requiredPaths.map((path) => path.toLowerCase()));
    for (const required of contract.requiredDeliverables) {
      if (!requiredPaths.has(required.toLowerCase())) {
        reasons.push(reason({ code: "required_deliverable_missing", severity: "blocked", message: `The deliverable contract is missing ${required}.` }));
      }
    }
  }

  if (evidence.deliverableContract.requiredPaths.length === 0) {
    reasons.push(reason({ code: "deliverable_contract_empty", severity: "blocked", message: "The goal does not declare any durable deliverable." }));
  }
  if (evidence.executionLimits.allowedLaneKinds && !evidence.executionLimits.allowedLaneKinds.includes(evidence.plan.executionLaneKind)) {
    reasons.push(reason({ code: "unsupported_requirement", severity: "blocked", message: "The plan selects a lane excluded by the goal execution limits." }));
  }

  if (evidence.modelRoute === "missing") {
    reasons.push(reason({ code: "model_route_unconfigured", severity: "blocked", message: "No configured runtime/model route is available." }));
  } else if (evidence.modelRoute === "unknown") {
    reasons.push(reason({ code: "model_route_unverified", severity: "unverified", message: "Runtime/model route configuration could not be evaluated." }));
  }
  if (evidence.teamWorkspace && evidence.plan.executionLaneKind === "artifact-workspace" && evidence.teamExecutionSigning === "missing") {
    reasons.push(reason({ code: "unsupported_requirement", severity: "blocked", message: "Team workspace-file execution requires the Worker internal signing key to be configured." }));
  }

  const granted = new Map(evidence.resources.map((resource) => [`${resource.capabilityId}\u0000${resource.resourceId}`, resource.status]));
  for (const required of evidence.plan.requiredResources) {
    const status = granted.get(`${required.capabilityId}\u0000${required.resourceId}`) ?? "missing";
    if (status === "missing") {
      reasons.push(reason({
        code: "required_resource_missing",
        severity: "blocked",
        message: "A required explicit resource grant is missing.",
        capabilityId: required.capabilityId,
        resourceId: required.resourceId,
      }));
    } else if (status === "unknown") {
      reasons.push(reason({
        code: "required_resource_unverified",
        severity: "unverified",
        message: "A required explicit resource grant could not be evaluated.",
        capabilityId: required.capabilityId,
        resourceId: required.resourceId,
      }));
    }
  }

  if (evidence.plan.proposedDelegation) {
    reasons.push(reason({ code: "unsupported_requirement", severity: "blocked", message: "Executable employee delegation is not activated; link an existing human-approved room handoff instead." }));
  }
  if (evidence.successCriteria.some((criterion) => criterion.verification === "external_receipt")) {
    reasons.push(reason({ code: "unsupported_requirement", severity: "blocked", message: "An external receipt requirement is outside this planning surface and needs a separate authorized lane." }));
  } else if (evidence.successCriteria.some((criterion) => criterion.verification === "unverified")) {
    reasons.push(reason({ code: "success_criterion_unverified", severity: "unverified", message: "At least one success criterion has no verification method yet." }));
  }

  return {
    state: reasons.some((item) => item.severity === "blocked") ? "blocked" : reasons.length ? "unverified" : "ready",
    reasons,
  };
}

async function modelRouteEvidence(env: Env, actorUserId: string): Promise<ModelEvidence> {
  try {
    return (await readModelRoute(env, actorUserId)).ready ? "ready" : "missing";
  } catch {
    return "unknown";
  }
}

/** Collect current evidence and compute readiness. No live provider inference is claimed. */
export async function computeEmployeeGoalReadiness(
  env: Env,
  input: { orgId: string; goal: EmployeeGoal; plan: EmployeeGoalPlan },
): Promise<EmployeeGoalReadiness> {
  const [profile, modelRoute, resources] = await Promise.all([
    readEmployeeProfileVersionEvidence(env, input.orgId, input.goal.leadEmployeeId, input.goal.leadEmployeeVersion),
    modelRouteEvidence(env, input.goal.ownerUserId),
    Promise.all(input.plan.requiredResources.map(async (required) => {
      try {
        const grant = await resolveEmployeeConnectionGrant(env, {
          orgId: input.orgId,
          employeeId: input.goal.leadEmployeeId,
          employeeVersion: input.goal.leadEmployeeVersion,
          actorId: input.goal.ownerUserId,
          capabilityId: required.capabilityId,
          resourceId: required.resourceId,
        });
        return { ...required, status: grant ? "granted" as const : "missing" as const };
      } catch {
        return { ...required, status: "unknown" as const };
      }
    })),
  ]);
  return evaluateEmployeeGoalReadiness({
    profile,
    plan: input.plan,
    deliverableContract: input.goal.deliverableContract,
    successCriteria: input.goal.successCriteria,
    executionLimits: input.goal.executionLimits,
    modelRoute,
    resources,
    teamWorkspace: input.goal.workspaceId !== null,
    teamExecutionSigning: (env.INTERNAL_SIGNING_KEY?.trim().length ?? 0) >= 32 ? "ready" : "missing",
  });
}

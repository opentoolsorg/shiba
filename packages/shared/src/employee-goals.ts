import { z } from "zod";
import { isSafeDeliverablePath, MAX_EXPECTED_DELIVERABLES, type ArtifactReviewStatus, type RunDeliverable } from "./deliverables.js";
import type { RunStatus, RunTestEvidence } from "./runs.js";

/**
 * Workspace goal/planning ledger wire contracts.
 *
 * A goal is a planning, lineage, and visibility object. These shapes carry
 * scope and evidence references only: they are not approvals, execution does
 * not start when they are written, and a role/template/connection label inside
 * them is never permission.
 */

export const EMPLOYEE_GOAL_STATES = [
  "planning",
  "awaiting_approval",
  "running",
  "blocked",
  "verifying",
  "awaiting_review",
  "failed",
  "cancelled",
  "completed",
] as const;
export type EmployeeGoalState = (typeof EMPLOYEE_GOAL_STATES)[number];

export const EMPLOYEE_GOAL_VERIFICATION_STATES = ["PASS", "FAIL", "PARTIAL", "BLOCKED", "NOT VERIFIED"] as const;
export type EmployeeGoalVerificationState = (typeof EMPLOYEE_GOAL_VERIFICATION_STATES)[number];

export const EMPLOYEE_GOAL_READINESS_STATES = ["ready", "blocked", "unverified"] as const;
export type EmployeeGoalReadinessState = (typeof EMPLOYEE_GOAL_READINESS_STATES)[number];

export const EMPLOYEE_GOAL_EXECUTION_LANE_KINDS = ["repository", "artifact-workspace", "supplied-events"] as const;
export type EmployeeGoalExecutionLaneKind = (typeof EMPLOYEE_GOAL_EXECUTION_LANE_KINDS)[number];

export const EMPLOYEE_GOAL_SOURCE_KINDS = [
  "file",
  "note",
  "room_message",
  "room_memory",
  "manual_fact",
  "url",
  "knowledge",
  "onboarding_snapshot",
] as const;
export type EmployeeGoalSourceKind = (typeof EMPLOYEE_GOAL_SOURCE_KINDS)[number];

export const EMPLOYEE_GOAL_LINK_KINDS = [
  "approval",
  "run",
  "durable_task",
  "room_handoff",
  "parent_goal",
  "child_goal",
] as const;
export type EmployeeGoalLinkKind = (typeof EMPLOYEE_GOAL_LINK_KINDS)[number];

export const EMPLOYEE_GOAL_READINESS_REASON_CODES = [
  "profile_missing",
  "profile_archived",
  "profile_version_stale",
  "role_contract_unverified",
  "lane_not_allowed",
  "lane_unimplemented",
  "deliverable_contract_empty",
  "required_deliverable_missing",
  "model_route_unconfigured",
  "model_route_unverified",
  "required_resource_missing",
  "required_resource_unverified",
  "repository_target_missing",
  "repository_target_invalid",
  "success_criterion_unverified",
  "unsupported_requirement",
] as const;
export type EmployeeGoalReadinessReasonCode = (typeof EMPLOYEE_GOAL_READINESS_REASON_CODES)[number];

export const EMPLOYEE_GOAL_LIMITS = {
  goalsPerWorkspace: 500,
  sourceRefs: 20,
  sourceReferenceChars: 1024,
  sourceLabelChars: 160,
  outcomeChars: 2000,
  successCriteria: 20,
  successCriterionChars: 500,
  planSummaryChars: 4000,
  planTasks: 50,
  planTaskTitleChars: 240,
  planTaskOutputPaths: 8,
  requiredResources: 20,
  questions: 10,
  linksPerGoal: 200,
  cancelReasonChars: 500,
} as const;

const text = (max: number) => z.string().trim().min(1).max(max).refine(
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Rejects control bytes in untrusted identity or portable text input.
  (value) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value),
  "Unsupported control characters.",
);
const optionalText = (max: number) => text(max).optional();
const idText = (max = 128) => z.string().trim().min(1).max(max).regex(
  /^[A-Za-z0-9][A-Za-z0-9._:-]*$/,
  "Use letters, numbers, dot, underscore, colon, or dash.",
);

export const employeeGoalSourceRefSchema = z.object({
  /** Client-chosen stable label inside this goal only; it is not a storage capability. */
  id: idText(80),
  kind: z.enum(EMPLOYEE_GOAL_SOURCE_KINDS),
  reference: text(EMPLOYEE_GOAL_LIMITS.sourceReferenceChars),
  label: optionalText(EMPLOYEE_GOAL_LIMITS.sourceLabelChars),
  version: optionalText(120),
  digest: optionalText(128),
  accessedAt: z.number().int().positive().optional(),
}).strict();
export type EmployeeGoalSourceRef = z.infer<typeof employeeGoalSourceRefSchema>;

const uniqueById = <T extends { id: string }>(items: T[]): boolean => new Set(items.map((item) => item.id)).size === items.length;

export const employeeGoalMaterialsSchema = z.array(employeeGoalSourceRefSchema)
  .max(EMPLOYEE_GOAL_LIMITS.sourceRefs)
  .refine(uniqueById, "Source reference ids must be unique within a goal.");

export const employeeGoalDeliverableContractSchema = z.object({
  /** Lane 1 records intended workspace files only. It does not ingest or publish bytes. */
  kind: z.literal("workspace-files"),
  requiredPaths: z.array(
    z.string().max(240).refine(isSafeDeliverablePath, "Deliverable must be a safe relative non-hidden path with a supported file extension."),
  ).max(MAX_EXPECTED_DELIVERABLES).refine(
    (paths) => new Set(paths.map((path) => path.toLowerCase())).size === paths.length,
    "Deliverable paths must be unique, including on case-insensitive filesystems.",
  ),
  notes: optionalText(1000),
}).strict();
export type EmployeeGoalDeliverableContract = z.infer<typeof employeeGoalDeliverableContractSchema>;

export const employeeGoalSuccessCriterionSchema = z.object({
  id: idText(80),
  description: text(EMPLOYEE_GOAL_LIMITS.successCriterionChars),
  verification: z.enum(["deterministic", "human_review", "external_receipt", "unverified"]),
}).strict();
export type EmployeeGoalSuccessCriterion = z.infer<typeof employeeGoalSuccessCriterionSchema>;

export const employeeGoalSuccessCriteriaSchema = z.array(employeeGoalSuccessCriterionSchema)
  .max(EMPLOYEE_GOAL_LIMITS.successCriteria)
  .refine(uniqueById, "Success criterion ids must be unique within a goal.");

export const employeeGoalResourceRequirementSchema = z.object({
  capabilityId: idText(200),
  resourceId: text(200),
  reason: optionalText(300),
}).strict();
export type EmployeeGoalResourceRequirement = z.infer<typeof employeeGoalResourceRequirementSchema>;

export const employeeGoalExecutionLimitsSchema = z.object({
  maxRuntimeMinutes: z.number().int().positive().max(480).optional(),
  maxCostUnits: z.number().positive().max(10_000).optional(),
  allowedLaneKinds: z.array(z.enum(EMPLOYEE_GOAL_EXECUTION_LANE_KINDS)).min(1).max(EMPLOYEE_GOAL_EXECUTION_LANE_KINDS.length).optional(),
  forbiddenActions: z.array(text(160)).max(20).optional(),
}).strict().superRefine((limits, ctx) => {
  if (limits.allowedLaneKinds && new Set(limits.allowedLaneKinds).size !== limits.allowedLaneKinds.length) {
    ctx.addIssue({ code: "custom", path: ["allowedLaneKinds"], message: "Allowed lane kinds must be unique." });
  }
});
export type EmployeeGoalExecutionLimits = z.infer<typeof employeeGoalExecutionLimitsSchema>;

export const employeeGoalPlanTaskSchema = z.object({
  id: idText(80),
  title: text(EMPLOYEE_GOAL_LIMITS.planTaskTitleChars),
  dependsOn: z.array(idText(80)).max(20).default([]),
  expectedOutputs: z.array(
    z.string().max(240).refine(isSafeDeliverablePath, "Expected output must be a safe relative non-hidden path with a supported file extension."),
  ).max(EMPLOYEE_GOAL_LIMITS.planTaskOutputPaths).default([]),
  verification: optionalText(500),
}).strict();
export type EmployeeGoalPlanTask = z.infer<typeof employeeGoalPlanTaskSchema>;

export const employeeGoalRepositoryTargetSchema = z.object({
  repoUrl: z.string().trim().min(1).max(2048),
  baseBranch: z.string().trim().min(1).max(256),
}).strict();
export type EmployeeGoalRepositoryTarget = z.infer<typeof employeeGoalRepositoryTargetSchema>;

export const employeeGoalPlanSchema = z.object({
  summary: text(EMPLOYEE_GOAL_LIMITS.planSummaryChars),
  executionLaneKind: z.enum(EMPLOYEE_GOAL_EXECUTION_LANE_KINDS),
  repository: employeeGoalRepositoryTargetSchema.optional(),
  tasks: z.array(employeeGoalPlanTaskSchema).max(EMPLOYEE_GOAL_LIMITS.planTasks).default([]),
  requiredResources: z.array(employeeGoalResourceRequirementSchema).max(EMPLOYEE_GOAL_LIMITS.requiredResources).default([]),
  proposedDelegation: optionalText(1000),
  questions: z.array(text(500)).max(EMPLOYEE_GOAL_LIMITS.questions).default([]),
}).strict().superRefine((plan, ctx) => {
  if (plan.executionLaneKind !== "repository" && plan.repository !== undefined) {
    ctx.addIssue({ code: "custom", path: ["repository"], message: "Repository inputs require the repository execution lane." });
  }
  const ids = new Set(plan.tasks.map((task) => task.id));
  if (ids.size !== plan.tasks.length) ctx.addIssue({ code: "custom", path: ["tasks"], message: "Plan task ids must be unique." });
  plan.tasks.forEach((task, index) => {
    for (const dependency of task.dependsOn) {
      if (!ids.has(dependency)) ctx.addIssue({ code: "custom", path: ["tasks", index, "dependsOn"], message: "Plan task dependency must reference another task in this plan." });
      if (dependency === task.id) ctx.addIssue({ code: "custom", path: ["tasks", index, "dependsOn"], message: "A plan task cannot depend on itself." });
    }
  });
  const resources = plan.requiredResources.map((resource) => `${resource.capabilityId}\u0000${resource.resourceId}`);
  if (new Set(resources).size !== resources.length) {
    ctx.addIssue({ code: "custom", path: ["requiredResources"], message: "Required resources must be unique." });
  }
});
export type EmployeeGoalPlan = z.infer<typeof employeeGoalPlanSchema>;

export const employeeGoalCreateInputSchema = z.object({
  leadEmployeeId: idText(),
  leadEmployeeVersion: z.number().int().positive(),
  outcome: text(EMPLOYEE_GOAL_LIMITS.outcomeChars),
  materials: employeeGoalMaterialsSchema.default([]),
  deliverableContract: employeeGoalDeliverableContractSchema,
  successCriteria: employeeGoalSuccessCriteriaSchema.default([]),
  executionLimits: employeeGoalExecutionLimitsSchema.default({}),
  parentGoalId: idText().optional(),
  plan: employeeGoalPlanSchema,
}).strict();
export type EmployeeGoalCreateInput = z.infer<typeof employeeGoalCreateInputSchema>;

export const employeeGoalPlanUpdateInputSchema = z.object({
  expectedRevision: z.number().int().positive(),
  plan: employeeGoalPlanSchema,
}).strict();
export type EmployeeGoalPlanUpdateInput = z.infer<typeof employeeGoalPlanUpdateInputSchema>;

export const employeeGoalCancelInputSchema = z.object({
  expectedRevision: z.number().int().positive(),
  reason: optionalText(EMPLOYEE_GOAL_LIMITS.cancelReasonChars),
}).strict();
export type EmployeeGoalCancelInput = z.infer<typeof employeeGoalCancelInputSchema>;

export const employeeGoalHandoffLinkInputSchema = z.object({
  expectedRevision: z.number().int().positive(),
  handoffId: idText(),
}).strict();
export type EmployeeGoalHandoffLinkInput = z.infer<typeof employeeGoalHandoffLinkInputSchema>;

export const employeeGoalExecutionRequestSchema = z.object({
  expectedRevision: z.number().int().positive(),
}).strict();
export type EmployeeGoalExecutionRequest = z.infer<typeof employeeGoalExecutionRequestSchema>;

export interface EmployeeGoal {
  goalId: string;
  orgId: string;
  /** Null is the personal dashboard scope; team workspaces use their `ws_` id. */
  workspaceId: string | null;
  ownerUserId: string;
  leadEmployeeId: string;
  leadEmployeeVersion: number;
  outcome: string;
  materials: EmployeeGoalSourceRef[];
  deliverableContract: EmployeeGoalDeliverableContract;
  successCriteria: EmployeeGoalSuccessCriterion[];
  executionLimits: EmployeeGoalExecutionLimits;
  state: EmployeeGoalState;
  currentPlanVersion: number;
  /** Compare-and-swap revision for goal metadata/plan linkage. It is not execution authority. */
  revision: number;
  createdAt: number;
  updatedAt: number;
  cancelledAt?: number;
  cancelReason?: string;
}

export interface EmployeeGoalPlanVersion {
  goalId: string;
  version: number;
  plan: EmployeeGoalPlan;
  createdByUserId: string;
  createdAt: number;
}

/** Lineage/work references retained beside a goal. A link is evidence of relationship only. */
export interface EmployeeGoalTaskLink {
  linkId: string;
  goalId: string;
  kind: EmployeeGoalLinkKind;
  approvalId?: string;
  runId?: string;
  durableTaskId?: string;
  roomHandoffId?: string;
  parentGoalId?: string;
  childGoalId?: string;
  createdByUserId: string;
  createdAt: number;
}

export interface EmployeeGoalReadinessReason {
  code: EmployeeGoalReadinessReasonCode;
  severity: Exclude<EmployeeGoalReadinessState, "ready">;
  message: string;
  capabilityId?: string;
  resourceId?: string;
}

export interface EmployeeGoalReadiness {
  state: EmployeeGoalReadinessState;
  reasons: EmployeeGoalReadinessReason[];
}

export interface EmployeeGoalExecution {
  approvalId: string;
  runId: string;
  /** Team executions link back to the explicit shared room that owns the handoff. */
  roomId?: string;
  roomHandoffId?: string;
  state: "approval_pending" | "approval_rejected" | "running" | "awaiting_review" | "completed" | "failed" | "cancelled" | "unavailable";
  runStatus?: RunStatus;
  summary?: string;
  error?: string;
  /** Preserved raw technical failure text (secret-redacted) from the linked run; the friendly sentence stays in `error`. */
  errorDetail?: string;
  diff?: string;
  changedFiles?: string[];
  testEvidence?: RunTestEvidence;
  deliverables?: RunDeliverable[];
}

export interface EmployeeGoalDetail {
  goal: EmployeeGoal;
  currentPlan: EmployeeGoalPlanVersion;
  planVersions: EmployeeGoalPlanVersion[];
  links: EmployeeGoalTaskLink[];
  readiness: EmployeeGoalReadiness;
  execution?: EmployeeGoalExecution;
}

/**
 * One captured version of a goal deliverable path. `version` is the derived
 * goal-lineage ordinal; `artifactId`/`artifactVersion` are the unchanged
 * run-store identity. Bodies stay behind the authenticated run download route.
 */
export interface EmployeeGoalDeliverableVersion {
  version: number;
  goalId: string;
  runId: string;
  index: number;
  createdAt: number;
  bytes: number;
  sha256: string;
  mediaType: string;
  reviewStatus: ArtifactReviewStatus;
  artifactId?: string;
  artifactVersion?: number;
  downloadPath: string;
}

export interface EmployeeGoalDeliverableHistory {
  path: string;
  /** True for md/txt/json/csv, which the dashboard can diff as text. */
  textDiffable: boolean;
  versions: EmployeeGoalDeliverableVersion[];
}

export interface EmployeeGoalDeliverableVersionsResponse {
  goalId: string;
  /** Owned goals whose runs feed the lineage, oldest ancestor first. */
  lineageGoalIds: string[];
  deliverables: EmployeeGoalDeliverableHistory[];
}

export interface EmployeeGoalListItem {
  goal: EmployeeGoal;
  readiness: EmployeeGoalReadiness;
}

export function parseEmployeeGoalCreateInput(value: unknown): EmployeeGoalCreateInput | null {
  const parsed = employeeGoalCreateInputSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseEmployeeGoalPlan(value: unknown): EmployeeGoalPlan | null {
  const parsed = employeeGoalPlanSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

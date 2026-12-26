/**
 * Frozen work destination for a task. Runtime selection (`sandbox`/`local`)
 * remains a separate concern: a target describes what is being worked on,
 * not where the model process runs.
 *
 * `executionTarget` is optional on legacy requests and records. An absent
 * target means the historical repository destination from repoUrl/baseBranch.
 */
import { z } from "zod";
import { expectedDeliverablesSchema } from "./deliverables.js";
import { EMPLOYEE_FILES_DIR } from "./employee-files.js";

const boundedId = z.string().min(1).max(128);

/**
 * Capture prefix for artifact-workspace outputs. Ephemeral workspaces only
 * capture files under it, while role contracts and verifiers name the same
 * files workspace-relative ("research/sources.json").
 */
export const WORKSPACE_OUTPUT_PREFIX = "out/";

export function hasWorkspaceOutputPrefix(path: string): boolean {
  return path.startsWith(WORKSPACE_OUTPUT_PREFIX);
}

export function addWorkspaceOutputPrefix(path: string): string {
  return hasWorkspaceOutputPrefix(path) ? path : `${WORKSPACE_OUTPUT_PREFIX}${path}`;
}

/** Strips exactly one leading prefix; any other shape is returned unchanged. */
export function stripWorkspaceOutputPrefix(path: string): string {
  return hasWorkspaceOutputPrefix(path) ? path.slice(WORKSPACE_OUTPUT_PREFIX.length) : path;
}

export const repositoryExecutionTargetSchema = z.object({
  kind: z.literal("repository"),
  repoUrl: z.string().min(1).max(2048),
  baseBranch: z.string().min(1).max(256),
}).strict();

export const artifactWorkspaceExecutionTargetSchema = z.object({
  kind: z.literal("artifact-workspace"),
  workspaceName: z.string().trim().min(1).max(100).optional(),
  workspaceId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/).optional(),
  template: z.string().trim().min(1).max(100).optional(),
  expectedDeliverables: expectedDeliverablesSchema,
}).strict().superRefine((target, ctx) => {
  if (target.workspaceId === undefined && target.expectedDeliverables.length === 0) {
    ctx.addIssue({ code: "custom", message: "Artifact workspaces require expected deliverables or an ephemeral workspace identity." });
  }
  if (target.template !== undefined && target.workspaceId === undefined) {
    ctx.addIssue({ code: "custom", message: "Workspace templates require an ephemeral workspace identity." });
  }
  if (target.workspaceId !== undefined && target.expectedDeliverables.some((path) => !hasWorkspaceOutputPrefix(path))) {
    ctx.addIssue({ code: "custom", message: "Ephemeral workspace deliverables must be inside out/." });
  }
  // That folder is never part of a run's result, so such a run can only fail at its end.
  if (target.expectedDeliverables.some((path) => path.startsWith(`${EMPLOYEE_FILES_DIR}/`))) {
    ctx.addIssue({ code: "custom", message: `Required outputs cannot be in ${EMPLOYEE_FILES_DIR}/. That folder is for the files that an employee keeps. Use another folder.` });
  }
});

/**
 * Schema for future connected-app work. This describes a requested action;
 * it does not grant permission or make the action executable. Intake must
 * reject it until a permissioned adapter and action-specific approval exist.
 */
export const connectedAppExecutionTargetSchema = z.object({
  kind: z.literal("connected-app"),
  connectionId: boundedId,
  action: z.string().trim().min(1).max(128),
}).strict();

export const executionTargetSchema = z.discriminatedUnion("kind", [
  repositoryExecutionTargetSchema,
  artifactWorkspaceExecutionTargetSchema,
  connectedAppExecutionTargetSchema,
]);

/** The first rule above that a target breaks, in plain words. Shape errors give nothing. */
export function executionTargetIssue(error: z.ZodError): string | undefined {
  return error.issues.find((issue) => issue.code === "custom")?.message;
}

export type RepositoryExecutionTarget = z.infer<typeof repositoryExecutionTargetSchema>;
export type ArtifactWorkspaceExecutionTarget = z.infer<typeof artifactWorkspaceExecutionTargetSchema>;
export type ConnectedAppExecutionTarget = z.infer<typeof connectedAppExecutionTargetSchema>;
export type ExecutionTarget = z.infer<typeof executionTargetSchema>;

/** Resolve old callers without mutating or reinterpreting explicit targets. */
export function legacyRepositoryExecutionTarget(input: {
  repoUrl?: unknown;
  baseBranch?: unknown;
}): RepositoryExecutionTarget | null {
  if (typeof input.repoUrl !== "string" || typeof input.baseBranch !== "string") return null;
  const parsed = repositoryExecutionTargetSchema.safeParse({
    kind: "repository",
    repoUrl: input.repoUrl,
    baseBranch: input.baseBranch,
  });
  return parsed.success ? parsed.data : null;
}

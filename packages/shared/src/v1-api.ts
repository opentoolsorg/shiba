import { z } from "zod";

/** Public /api/v1 mobile-ready contracts. Schemas bound input at the Worker and generate OpenAPI. */

export const v1ApprovalDecisionRequestSchema = z
  .object({
    threadKey: z.string().trim().min(1).max(600),
    approved: z.boolean(),
    claimAction: z.enum(["queue", "new_branch", "cancel"]).optional(),
    expectedInputHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  })
  .strict();
export type V1ApprovalDecisionRequest = z.infer<typeof v1ApprovalDecisionRequestSchema>;

export const v1ArtifactSchema = z
  .object({
    index: z.number().int().min(0).max(7),
    path: z.string().min(1).max(240),
    mediaType: z.string().min(1).max(200),
    bytes: z.number().int().positive(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    artifactId: z.string().max(128).optional(),
    version: z.number().int().positive().optional(),
    sourceRunId: z.string().max(200).optional(),
  })
  .strict();
export const v1ArtifactListResponseSchema = z
  .object({
    ok: z.literal(true),
    threadId: z.string(),
    artifacts: z.array(v1ArtifactSchema).max(8),
  })
  .strict();

const jsonValue: z.ZodType<unknown> = z.unknown();
export const v1OkResponseSchema = z.object({ ok: z.literal(true) }).catchall(jsonValue);
export const v1ErrorResponseSchema = z
  .object({
    ok: z.literal(false).optional(),
    error: z.string(),
    detail: z.string().optional(),
    code: z.string().optional(),
  })
  .strict();

export const v1EmployeeSchema = z
  .object({
    id: z.string(),
    orgId: z.string(),
    slug: z.string(),
    version: z.number().int().positive(),
    config: z.record(z.string(), z.unknown()),
    createdAt: z.number(),
    updatedAt: z.number(),
    archivedAt: z.number().optional(),
  })
  .strict();
export const v1EmployeeListResponseSchema = z
  .object({
    ok: z.literal(true),
    agents: z.array(v1EmployeeSchema),
  })
  .strict();

export const v1RoomSchema = z
  .object({
    roomId: z.string(),
    tenantId: z.string().optional(),
    workspaceId: z.string().optional(),
    title: z.string(),
    visibility: z.enum(["private", "shared"]).optional(),
    createdAt: z.number().optional(),
  })
  .catchall(z.unknown());
export const v1RoomListResponseSchema = z.object({ rooms: z.array(v1RoomSchema) }).strict();

export const v1ConnectionSchema = z
  .object({
    id: z.string(),
    scope: z.string().optional(),
    workspaceId: z.string().optional(),
    providerKey: z.string(),
    version: z.number().int().positive().optional(),
    generation: z.number().int().positive().optional(),
    state: z.string(),
    identityLabel: z.string().nullable().optional(),
    readiness: z.string().optional(),
    grantCount: z.number().int().nonnegative().optional(),
    uncertainExecution: z.boolean().optional(),
  })
  .catchall(z.unknown());
export const v1ConnectionListResponseSchema = z
  .object({
    ok: z.literal(true).optional(),
    connections: z.array(v1ConnectionSchema),
  })
  .strict();

export const v1ComputerSchema = z
  .object({
    machineId: z.string(),
    hostname: z.string(),
    platform: z.string(),
    daemonVersion: z.string(),
    harnesses: z.array(z.string()),
    status: z.enum(["idle", "busy", "offline"]),
    lastHeartbeat: z.number(),
    pairedAt: z.number().optional(),
    activeRunId: z.string().optional(),
  })
  .catchall(z.unknown());
export const v1ComputerListResponseSchema = z
  .object({ computers: z.array(v1ComputerSchema) })
  .strict();

export const v1ApprovalSchema = z
  .object({
    approvalId: z.string(),
    threadKey: z.string().optional(),
    status: z.string().optional(),
    kind: z.string().optional(),
    createdAt: z.number().optional(),
    decidedAt: z.number().optional(),
  })
  .catchall(z.unknown());
export const v1ApprovalListResponseSchema = z
  .object({
    approvals: z.array(v1ApprovalSchema),
    decided: z.array(v1ApprovalSchema),
  })
  .strict();

export const v1OpenAIModelSchema = z
  .object({
    id: z.string(),
    object: z.literal("model"),
    created: z.number().int().nonnegative(),
    owned_by: z.string(),
  })
  .strict();
export const v1OpenAIModelListResponseSchema = z
  .object({
    object: z.literal("list"),
    data: z.array(v1OpenAIModelSchema),
  })
  .strict();

export const v1OpenAIChatMessageSchema = z
  .object({
    role: z.enum(["system", "user", "assistant"]),
    content: z.string().min(1).max(12000),
  })
  .strict();
export const v1OpenAIChatCompletionRequestSchema = z
  .object({
    model: z.string().trim().min(1).max(200),
    messages: z.array(v1OpenAIChatMessageSchema).min(1).max(100),
    stream: z.boolean().optional(),
    user: z.string().trim().min(1).max(200).optional(),
    conversationId: z.string().trim().min(1).max(128).optional(),
  })
  .catchall(z.unknown());
export const v1OpenAIChatCompletionResponseSchema = z
  .object({
    id: z.string(),
    object: z.literal("chat.completion"),
    created: z.number().int().nonnegative(),
    model: z.string(),
    choices: z
      .array(
        z
          .object({
            index: z.number().int().nonnegative(),
            message: z.object({ role: z.literal("assistant"), content: z.string() }).strict(),
            finish_reason: z.enum(["stop", "length", "content_filter"]).nullable(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

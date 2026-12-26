import { z } from "zod";
import { connectionTestResultSchema } from "./integrations-provider.js";

export const workspaceIntegrationConnectionSchema = z.object({
  id: z.string(), scope: z.literal("workspace"), workspaceId: z.string(), providerKey: z.string(),
  version: z.number().int().positive(), generation: z.number().int().positive(),
  state: z.enum(["pending", "active", "revoking", "revoked", "unknown", "error"]),
  identityLabel: z.string().nullable(), authorizationFingerprint: z.string().nullable(),
  upstreamReady: z.boolean(), health: z.enum(["unknown", "healthy", "error"]), grantCount: z.number().int().nonnegative(),
  healthCheckedAt: z.number().int().nonnegative().nullable().optional(), healthDetail: z.string().nullable().optional(),
});
export const workspaceIntegrationTestResponseSchema = connectionTestResultSchema.extend({ workspaceId: z.string(), connection: workspaceIntegrationConnectionSchema });
export type WorkspaceIntegrationTestResponse = z.infer<typeof workspaceIntegrationTestResponseSchema>;
export type WorkspaceIntegrationConnection = z.infer<typeof workspaceIntegrationConnectionSchema>;
export const workspaceIntegrationConnectionsResponseSchema = z.object({
  ok: z.literal(true), workspaceId: z.string(), canManage: z.boolean(), connections: z.array(workspaceIntegrationConnectionSchema),
  configured: z.boolean().optional(),
});
export type WorkspaceIntegrationConnectionsResponse = z.infer<typeof workspaceIntegrationConnectionsResponseSchema>;
export const workspaceIntegrationConnectionResponseSchema = z.object({ ok: z.literal(true), workspaceId: z.string(), connection: workspaceIntegrationConnectionSchema });
export type WorkspaceIntegrationConnectionResponse = z.infer<typeof workspaceIntegrationConnectionResponseSchema>;
export const workspaceIntegrationConnectResponseSchema = z.object({
  ok: z.literal(true), workspaceId: z.string(), connection: workspaceIntegrationConnectionSchema,
  pendingId: z.string(), authorizationFingerprint: z.string(), redirectUrl: z.string(),
});
export type WorkspaceIntegrationConnectResponse = z.infer<typeof workspaceIntegrationConnectResponseSchema>;
export const workspaceIntegrationGrantSchema = z.object({
  id: z.string(), version: z.number().int().positive(), employeeId: z.string(), employeeVersion: z.number().int().positive(),
  actorId: z.string(), actorMembershipVersion: z.number().int().positive(),
  permissions: z.array(z.enum(["discover", "execute"])).max(2), state: z.enum(["active", "revoked"]),
});
export type WorkspaceIntegrationGrant = z.infer<typeof workspaceIntegrationGrantSchema>;
export const workspaceIntegrationGrantsResponseSchema = z.object({
  ok: z.literal(true), workspaceId: z.string(), connectionId: z.string(), connectionVersion: z.number().int().positive(),
  employees: z.array(z.object({ id: z.string(), name: z.string(), version: z.number().int().positive() })),
  actors: z.array(z.object({ userId: z.string(), role: z.enum(["owner", "admin", "member"]), version: z.number().int().positive() })),
  grants: z.array(workspaceIntegrationGrantSchema),
});
export type WorkspaceIntegrationGrantsResponse = z.infer<typeof workspaceIntegrationGrantsResponseSchema>;
/** Why a stored shared-account grant can or cannot run now. Never a permission: a grant that reads `ready` still needs the usual approval for each action. */
export const workspaceEmployeeAppGrantStatusSchema = z.enum(["ready", "connection_unavailable", "connection_replaced", "employee_changed", "authority_changed"]);
export type WorkspaceEmployeeAppGrantStatus = z.infer<typeof workspaceEmployeeAppGrantStatusSchema>;
/** One viewing actor's grant for one employee. `id` and `version` are the identity a later single-grant write must present. No connection identifier or provider label is exposed. */
export const workspaceEmployeeAppGrantSchema = z.object({
  id: z.string(), version: z.number().int().positive(),
  providerKey: z.string(),
  employeeId: z.string(), employeeVersion: z.number().int().positive(), actorId: z.string(), actorMembershipVersion: z.number().int().positive(),
  permissions: z.array(z.enum(["discover", "execute"])).max(2), status: workspaceEmployeeAppGrantStatusSchema,
});
export type WorkspaceEmployeeAppGrant = z.infer<typeof workspaceEmployeeAppGrantSchema>;
export const workspaceEmployeeAppGrantsResponseSchema = z.object({
  ok: z.literal(true), workspaceId: z.string(), employeeId: z.string(), employeeVersion: z.number().int().positive(), actorId: z.string(),
  canRevoke: z.boolean().default(false), truncated: z.boolean(), grants: z.array(workspaceEmployeeAppGrantSchema),
});
export type WorkspaceEmployeeAppGrantsResponse = z.infer<typeof workspaceEmployeeAppGrantsResponseSchema>;
/** Provider-declared metadata, never a read-only guarantee or approval grant. */
export const integrationActionOperationTypeSchema = z.enum(["read", "write", "destructive", "unclassified"]);
export type IntegrationActionOperationType = z.infer<typeof integrationActionOperationTypeSchema>;
export const workspaceIntegrationActionSchema = z.object({ id: z.string(), service: z.string(), name: z.string(), description: z.string().optional(), inputSchema: z.record(z.string(), z.unknown()).optional(),
  // Optional preserves older wire responses; absent means unclassified.
  operationType: integrationActionOperationTypeSchema.catch("unclassified").optional() });
export const workspaceIntegrationActionsResponseSchema = z.object({ ok: z.literal(true), workspaceId: z.string(), connectionId: z.string(), actions: z.array(workspaceIntegrationActionSchema) });
export type WorkspaceIntegrationActionsResponse = z.infer<typeof workspaceIntegrationActionsResponseSchema>;
/** The kinds of app action that can wait for a person, also when the employee is on Auto. */
export const importantActionReasonSchema = z.enum(["money", "delete", "bulk", "access", "free_form", "message"]);
export type ImportantActionReason = z.infer<typeof importantActionReasonSchema>;
/** One switch of an employee: does this kind of app action wait for a person on Auto? */
export interface AppActionRule {
  kind: ImportantActionReason;
  level: "ask" | "auto";
  /** This viewer cannot let this kind run without a person. */
  locked: boolean;
}
export const workspaceIntegrationApprovalSchema = z.object({
  id: z.string(), requesterId: z.string(), employeeId: z.string(), employeeVersion: z.number().int().positive(), employeeName: z.string(),
  connectionId: z.string(), connectionVersion: z.number().int().positive(), actionId: z.string(), arguments: z.record(z.string(), z.unknown()), inputHash: z.string(),
  status: z.enum(["pending", "approved", "denied", "executing", "completed", "failed", "unknown", "expired"]),
  expiresAt: z.number(), canDecide: z.boolean(), canExecute: z.boolean(), result: z.unknown().nullable(), error: z.string().nullable(),
  /** The AI employee made this request in chat on its Auto level. No person approved it. */
  autoLevel: z.literal(true).optional(),
  importantReason: importantActionReasonSchema.optional(),
});
export type WorkspaceIntegrationApproval = z.infer<typeof workspaceIntegrationApprovalSchema>;
export const workspaceIntegrationApprovalsResponseSchema = z.object({ ok: z.literal(true), workspaceId: z.string(), approvals: z.array(workspaceIntegrationApprovalSchema), approvalId: z.string().optional() });
export type WorkspaceIntegrationApprovalsResponse = z.infer<typeof workspaceIntegrationApprovalsResponseSchema>;
export const workspaceGrantRevokeResponseSchema = z.object({ ok: z.literal(true), workspaceId: z.string(), grantId: z.string(), version: z.number().int().positive() });
export type WorkspaceGrantRevokeResponse = z.infer<typeof workspaceGrantRevokeResponseSchema>;

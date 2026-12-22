import { z } from "zod";

/** A person asks their team to connect an app. A request never connects an account or grants access. */
export const WORKSPACE_APP_REQUEST_NAME_MAX = 80;
export const WORKSPACE_APP_REQUEST_REASON_MAX = 500;
export const WORKSPACE_APP_REQUEST_NOTE_MAX = 300;
/** Open requests one member can hold in one workspace. */
export const WORKSPACE_APP_REQUEST_OPEN_LIMIT = 20;

export const workspaceAppRequestStatusSchema = z.enum(["open", "added", "declined", "withdrawn"]);
export type WorkspaceAppRequestStatus = z.infer<typeof workspaceAppRequestStatusSchema>;

export const workspaceAppRequestSchema = z.object({
  id: z.string().regex(/^war_[a-f0-9]{32}$/),
  version: z.number().int().positive(),
  /** Connector catalog key. Null means the app was not found in the catalog. */
  providerKey: z.string().nullable(),
  name: z.string(),
  /** The first person's reason. Workspace text, shown as text only. */
  reason: z.string(),
  status: workspaceAppRequestStatusSchema,
  voteCount: z.number().int().nonnegative(),
  requestedByMe: z.boolean(),
  /** People who asked. Managers get it; other members get null. */
  requesters: z.array(z.string()).nullable(),
  /** A manager's short answer to the people who asked. */
  note: z.string().nullable(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type WorkspaceAppRequest = z.infer<typeof workspaceAppRequestSchema>;

export const workspaceAppRequestsResponseSchema = z.object({
  ok: z.literal(true),
  workspaceId: z.string(),
  canManage: z.boolean(),
  requests: z.array(workspaceAppRequestSchema),
});
export type WorkspaceAppRequestsResponse = z.infer<typeof workspaceAppRequestsResponseSchema>;

export const workspaceAppRequestResponseSchema = z.object({
  ok: z.literal(true),
  workspaceId: z.string(),
  request: workspaceAppRequestSchema,
});
export type WorkspaceAppRequestResponse = z.infer<typeof workspaceAppRequestResponseSchema>;

/** Asking for an app that already has an open request adds a vote to it. */
export const workspaceAppRequestCreateSchema = z.object({
  providerKey: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).nullable(),
  name: z.string().trim().min(1).max(WORKSPACE_APP_REQUEST_NAME_MAX),
  reason: z.string().trim().max(WORKSPACE_APP_REQUEST_REASON_MAX).default(""),
}).strict();
export type WorkspaceAppRequestCreate = z.input<typeof workspaceAppRequestCreateSchema>;

/** Managers only. `added` closes a request for an app that was set up another way, such as MCP. */
export const workspaceAppRequestDecisionSchema = z.object({
  expectedVersion: z.number().int().positive(),
  status: z.enum(["added", "declined"]),
  note: z.string().trim().max(WORKSPACE_APP_REQUEST_NOTE_MAX).default(""),
}).strict();
export type WorkspaceAppRequestDecision = z.input<typeof workspaceAppRequestDecisionSchema>;

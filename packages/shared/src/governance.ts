import { z } from "zod";

export const employeeAccessLevelSchema = z.enum(["none", "view", "chat", "manage"]);
export type EmployeeAccessLevel = z.infer<typeof employeeAccessLevelSchema>;
export interface EmployeeAccessGrant {
  principalKind: "everyone" | "user" | "group";
  principalId: string;
  name: string;
  level: EmployeeAccessLevel;
}
export interface EmployeeAccessSettings {
  level: EmployeeAccessLevel;
  grants: EmployeeAccessGrant[];
}

/** Resource kinds WS05–WS08 integrate against. */
export const governanceResourceKindSchema = z.enum(["room", "file", "note", "task", "chat"]);
export type GovernanceResourceKind = z.infer<typeof governanceResourceKindSchema>;

export const governanceAccessLevelSchema = z.enum(["view", "comment", "edit", "manage"]);
export type GovernanceAccessLevel = z.infer<typeof governanceAccessLevelSchema>;

const ACCESS_RANK: Record<GovernanceAccessLevel, number> = {
  view: 1,
  comment: 2,
  edit: 3,
  manage: 4,
};

export function governanceAccessSatisfies(
  granted: GovernanceAccessLevel,
  required: GovernanceAccessLevel,
): boolean {
  return ACCESS_RANK[granted] >= ACCESS_RANK[required];
}

export const governanceActorSchema = z.object({
  workspaceId: z.string(),
  userId: z.string().email().or(z.string().min(1)),
  membershipRole: z.enum(["owner", "admin", "member"]).optional(),
  membershipVersion: z.number().int().positive().optional(),
});

export type GovernanceActor = z.infer<typeof governanceActorSchema>;

export interface CanAccessInput {
  actor: GovernanceActor;
  resourceKind: GovernanceResourceKind;
  resourceId: string;
  access: GovernanceAccessLevel;
}

export type CanAccessReason =
  | "workspace_role"
  | "member_default"
  | "group_grant"
  | "direct_grant"
  | "denied";

export interface CanAccessResult {
  allowed: boolean;
  reason: CanAccessReason;
  /** Membership version observed during the check (for CAS callers). */
  membershipVersion?: number;
}

export const workspaceGroupSchema = z.object({
  groupId: z.string(),
  workspaceId: z.string(),
  name: z.string(),
  version: z.number().int().positive(),
  createdAt: z.number().int(),
});

export type WorkspaceGroup = z.infer<typeof workspaceGroupSchema>;

export const workspaceSharingPolicySchema = z.object({
  workspaceId: z.string(),
  publicLinksAllowed: z.boolean(),
  guestInvitesAllowed: z.boolean(),
  membersCanShare: z.boolean(),
  defaultResourceAccess: governanceAccessLevelSchema.nullable(),
  version: z.number().int().positive(),
});

export type WorkspaceSharingPolicy = z.infer<typeof workspaceSharingPolicySchema>;

export const shareLinkSummarySchema = z.object({
  linkId: z.string(),
  resourceKind: governanceResourceKindSchema,
  resourceId: z.string(),
  createdAt: z.number().int(),
  expiresAt: z.number().int().nullable(),
  revokedAt: z.number().int().nullable(),
});

export type ShareLinkSummary = z.infer<typeof shareLinkSummarySchema>;

export type GuestItemKind = "file" | "note";

/** A guest in the list of an owner or admin. */
export interface GuestInvitation {
  guestId: string;
  email: string;
  /** Null when the file or note is archived or no longer shared in the workspace. */
  itemName: string | null;
  /** The inviter, when that person is no longer an owner or admin. The link does not open then. */
  formerInviter: string | null;
  expiresAt: number;
  openedAt: number | null;
}

/** What a guest sees after opening the link. */
export type GuestLinkContent = { name: string; invitedBy: string; workspaceName: string; expiresAt: number } & (
  | { kind: "file"; size: number }
  | { kind: "note"; markdown: string }
);

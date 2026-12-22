import type { WorkspaceBusiness } from "./business-setup.js";
/** Explicit human workspace grants. Occupational employee roles confer no authority. */
export const TEAM_WORKSPACE_ROLES = ["owner", "admin", "member"] as const;
export type TeamWorkspaceRole = (typeof TEAM_WORKSPACE_ROLES)[number];
export const TEAM_WORKSPACE_LIMITS = { workspacesPerMember: 50, members: 100, invitations: 100 } as const;
export const TEAM_WORKSPACE_INVITATION_TTL_MS = 24 * 60 * 60 * 1000;
export const isTeamWorkspaceId = (value: unknown): value is string => typeof value === "string" && /^ws_[a-f0-9]{24}$/.test(value);
export const isTeamWorkspaceRole = (value: unknown): value is TeamWorkspaceRole => typeof value === "string" && (TEAM_WORKSPACE_ROLES as readonly string[]).includes(value);

export interface TeamWorkspaceMembership {
  workspaceId: string;
  userId: string;
  role: TeamWorkspaceRole;
  version: number;
  joinedAt: number;
}
export interface TeamWorkspaceMember extends TeamWorkspaceMembership {
  displayName?: string;
}
export interface TeamWorkspaceSummary {
  workspaceId: string;
  name: string;
  version: number;
  createdAt: number;
  membership: TeamWorkspaceMembership;
}
export interface TeamWorkspaceInvitation {
  invitationId: string;
  workspaceId: string;
  email: string;
  role: TeamWorkspaceRole;
  issuerUserId: string;
  createdAt: number;
  expiresAt: number;
  status: "pending" | "accepted" | "revoked" | "expired" | "invalidated";
}
export interface TeamWorkspaceDetail extends TeamWorkspaceSummary {
  members: TeamWorkspaceMember[];
  /** Present only for current owners and admins. Tokens are never returned here. */
  invitations?: TeamWorkspaceInvitation[];
}
export interface CreatedTeamWorkspaceInvitation {
  invitation: TeamWorkspaceInvitation;
  /** Returned once. Clients must use a URL fragment, never a query string. */
  token: string;
}
/** How far a workspace is with its first setup, read from what exists. */
export interface TeamStartStatus {
  /** The company's AI key is saved and a provider is chosen. */
  aiReady: boolean;
  /** The viewer has a finished job. Jobs are private, so this never speaks of another person. */
  firstResult: boolean;
  appConnected: boolean;
  hasEmployee: boolean;
  /** An AI employee answered somebody in this workspace. */
  employeeAnswered: boolean;
  /** The viewer invited somebody, or three people are here. Two can be an owner and the person who set the workspace up for them. */
  invited: boolean;
  /** Owners and admins to ask, at most three. */
  managers: string[];
  /** Null until an owner or admin tells Shiba about the business. Absent while the deployment cannot store it. */
  business?: WorkspaceBusiness | null;
  /** The workspace already has its own instructions or brand voice, so the setup does not write them. */
  guidance: { instructions: boolean; voice: boolean };
  /** Starter employees that this workspace has, or had and removed. The setup never adds one again. */
  starterEmployees: Record<string, "active" | "removed">;
}
/** The invitation reply of the server. */
export interface SentTeamWorkspaceInvitation extends CreatedTeamWorkspaceInvitation {
  /** False when no mail went out, so the inviter has to share the link. */
  emailed: boolean;
}

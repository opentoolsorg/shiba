/**
 * Trusted mode wire contracts.
 *
 * Trusted mode lets an owner mark one narrow kind of work by one agent as
 * trusted, after the agent earns it. In this version trust runs in shadow
 * enforcement only: Shiba records each approval a grant would skip, and
 * every run and every write still waits for a human. Real skipping changes
 * the approval boundary in AGENTS.md and needs an explicit developer decision.
 *
 * Some actions always need a human at every trust level. The grant route
 * refuses them, and the execution check refuses them again.
 */
import { z } from "zod";

export const TRUST_LEVELS = ["draft", "trusted_runs", "trusted_actions"] as const;
export type TrustLevel = (typeof TRUST_LEVELS)[number];

/** Only shadow enforcement exists. A grant never skips a real approval. */
export const TRUST_ENFORCEMENT = "shadow" as const;

/**
 * Action kinds that always wait for a human approval, whatever the grant.
 * Prefix entries end with `*`.
 */
export const ALWAYS_APPROVE_ACTIONS = [
  "payment", "refund", "invoice", "transfer", "budget_override",
  "email_delete", "delete", "file_delete", "record_delete", "message_delete",
  "new_recipient", "new_channel", "new_domain",
  "public_post", "share", "permission_change", "sign", "accept_terms",
  "account_security", "pr_merge", "pr_publish",
  "computer_*", "browser_*", "screen_*",
  "delegate_agent", "queue_run_other",
] as const;

export function isAlwaysApprovalAction(kind: string): boolean {
  const value = kind.trim().toLowerCase();
  if (!value) return true;
  return ALWAYS_APPROVE_ACTIONS.some((entry) =>
    entry.endsWith("*") ? value.startsWith(entry.slice(0, -1)) : value === entry);
}

/** The only action kinds a grant may name. Each has a fixed scope shape. */
export const TRUSTABLE_ACTIONS = ["slack_post", "email_send_known", "doc_create", "crm_note"] as const;
export type TrustableAction = (typeof TRUSTABLE_ACTIONS)[number];

export const trustScopeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("slack_post"), channelId: z.string().regex(/^[CG][A-Z0-9]{2,30}$/) }).strict(),
  z.object({
    action: z.literal("email_send_known"),
    /** Addresses this agent already sent to with approval. Never a domain wildcard. */
    recipients: z.array(z.string().email().max(320)).min(1).max(50),
  }).strict(),
  z.object({ action: z.literal("doc_create"), folderId: z.string().min(1).max(256) }).strict(),
  z.object({ action: z.literal("crm_note"), provider: z.enum(["hubspot"]) }).strict(),
]);
export type TrustScope = z.infer<typeof trustScopeSchema>;

export const TRUST_GRANT_STATUSES = ["offered", "active", "revoked", "expired"] as const;
export type TrustGrantStatus = (typeof TRUST_GRANT_STATUSES)[number];

export interface TrustGrant {
  id: string;
  workspaceId: string;
  employeeId: string;
  automationId: string;
  /** The reviewed agent config this grant covers. A new config ends it. */
  configSha256: string;
  level: Exclude<TrustLevel, "draft">;
  scope: TrustScope | null;
  status: TrustGrantStatus;
  dailyCap: number;
  offeredAt: number;
  grantedBy?: string;
  grantedAt?: number;
  lastUsedAt?: number;
  revokedAt?: number;
  revokeReason?: string;
}

export const TRUST_EVENT_KINDS = [
  "offered", "granted", "would_skip", "used", "fallback", "revoked", "expired", "refused",
] as const;
export type TrustEventKind = (typeof TRUST_EVENT_KINDS)[number];

export interface TrustEvent {
  id: string;
  grantId: string | null;
  workspaceId: string;
  employeeId: string;
  kind: TrustEventKind;
  runId?: string;
  actionKind?: string;
  target?: string;
  inputSha256?: string;
  actor: string;
  reason?: string;
  at: number;
}

/** Starting rules for earning trust. Tune them with real use. */
export const TRUST_RULES = {
  windowMs: 30 * 24 * 60 * 60_000,
  minApprovedRuns: 10,
  recentRuns: 10,
  maxLargeEdits: 1,
  largeEditShare: 0.1,
  idleExpireMs: 30 * 24 * 60 * 60_000,
  volumeMultiplier: 2,
  defaultDailyCap: 20,
} as const;

export const TRUST_FALLBACK_REASONS = [
  "run_failed", "write_refused", "approval_rejected", "owner_flagged",
  "config_changed", "volume_spike", "idle", "owner_revoked", "workspace_off",
] as const;
export type TrustFallbackReason = (typeof TRUST_FALLBACK_REASONS)[number];

export const trustGrantInputSchema = z.object({
  level: z.enum(["trusted_runs", "trusted_actions"]),
  scope: trustScopeSchema.optional(),
  dailyCap: z.number().int().min(1).max(200).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.level === "trusted_actions" && !value.scope) {
    ctx.addIssue({ code: "custom", message: "Trusted actions need a scope." });
  }
  if (value.level === "trusted_runs" && value.scope) {
    ctx.addIssue({ code: "custom", message: "Trusted runs take no action scope." });
  }
});
export type TrustGrantInput = z.infer<typeof trustGrantInputSchema>;

export const trustSettingsInputSchema = z.object({ trustedMode: z.boolean() }).strict();

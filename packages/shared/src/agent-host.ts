/**
 * Outbound Agent Host wire contracts. The host is a user-controlled Mac/VPS
 * process: it proves possession of an Ed25519 device key, receives only a
 * short-lived control-plane credential, and long-polls the Worker. It never
 * opens an inbound listener.
 */
import { z } from "zod";
import { localRunEnvelopeSchema, localRunResultSchema } from "./local-runtime.js";

export const AGENT_HOST_CREDENTIAL_TTL_MS = 15 * 60 * 1000;
export const AGENT_HOST_PAIRING_CODE_TTL_MS = 10 * 60 * 1000;
export const AGENT_HOST_PROOF_TTL_MS = 24 * 60 * 60 * 1000;
export const AGENT_HOST_POLL_MAX_WAIT_MS = 25_000;
export const AGENT_HOST_CREDENTIAL_HEADER = "X-Shiba-Agent-Host-Credential";
export const AGENT_HOST_ID_HEADER = "X-Shiba-Agent-Host-Id";
export const AGENT_HOST_TIMESTAMP_HEADER = "X-Shiba-Agent-Host-Timestamp";
export const AGENT_HOST_NONCE_HEADER = "X-Shiba-Agent-Host-Nonce";
export const AGENT_HOST_SIGNATURE_HEADER = "X-Shiba-Agent-Host-Signature";

export const agentHostFolderGrantSchema = z.object({
  version: z.literal(1),
  mode: z.literal("selected_roots"),
  /** Host-local absolute roots approved by the dashboard operator. */
  roots: z.array(z.string().min(1).max(512)).min(1).max(16),
  approvedAt: z.number().int().positive(),
  approvedBy: z.string().min(1).max(200),
}).strict();
export type AgentHostFolderGrant = z.infer<typeof agentHostFolderGrantSchema>;

export const agentHostCapabilitiesSchema = z.object({
  harnesses: z.array(z.string().min(1).max(32)).max(8),
  maxConcurrentRuns: z.literal(1).optional(),
}).strict();
export type AgentHostCapabilities = z.infer<typeof agentHostCapabilitiesSchema>;

const publicKeySchema = z.string().min(32).max(128);
const hostText = z.string().min(1).max(160);

export const agentHostEnrollRequestSchema = z.object({
  version: z.literal(1),
  pairingCode: z.string().min(16).max(512),
  hostname: hostText,
  platform: hostText,
  hostVersion: hostText,
  publicKey: publicKeySchema,
  capabilities: agentHostCapabilitiesSchema,
}).strict();
export type AgentHostEnrollRequest = z.infer<typeof agentHostEnrollRequestSchema>;

export const agentHostEnrollResponseSchema = z.object({
  hostId: z.string().regex(/^ah_[a-f0-9]{32}$/),
  status: z.literal("pending"),
  keyFingerprint: z.string().regex(/^[a-f0-9]{32}$/),
  verificationPhrase: z.string().min(5).max(120),
  proofChallenge: z.string().min(16).max(160),
  proofChallengeExpiresAt: z.number().int().positive(),
}).strict();
export type AgentHostEnrollResponse = z.infer<typeof agentHostEnrollResponseSchema>;

export const agentHostCredentialRequestSchema = z.object({
  version: z.literal(1),
  hostId: z.string().regex(/^ah_[a-f0-9]{32}$/),
  proofChallenge: z.string().min(16).max(160),
  timestamp: z.string().regex(/^\d{10,16}$/),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{16,96}$/),
  signature: z.string().min(32).max(180),
}).strict();
export type AgentHostCredentialRequest = z.infer<typeof agentHostCredentialRequestSchema>;

export const agentHostCredentialResponseSchema = z.object({
  credential: z.string().min(32).max(2048),
  credentialId: z.string().min(8).max(80),
  issuedAt: z.number().int().positive(),
  expiresAt: z.number().int().positive(),
  folderGrant: agentHostFolderGrantSchema,
}).strict();
export type AgentHostCredentialResponse = z.infer<typeof agentHostCredentialResponseSchema>;

export const agentHostSummarySchema = z.object({
  hostId: z.string().regex(/^ah_[a-f0-9]{32}$/),
  hostname: hostText,
  platform: hostText,
  hostVersion: hostText,
  keyFingerprint: z.string().regex(/^[a-f0-9]{32}$/),
  status: z.enum(["pending", "approved", "revoked"]),
  verificationPhrase: z.string().min(5).max(120),
  capabilities: agentHostCapabilitiesSchema,
  pairedAt: z.number().int().positive(),
  approvedAt: z.number().int().positive().optional(),
  lastHeartbeatAt: z.number().int().positive().optional(),
  folderGrant: agentHostFolderGrantSchema.optional(),
  activeCredentialId: z.string().min(8).max(80).optional(),
}).strict();
export type AgentHostSummary = z.infer<typeof agentHostSummarySchema>;

export const agentHostApproveRequestSchema = z.object({
  verificationPhrase: z.string().min(5).max(120),
  roots: z.array(z.string().min(1).max(512)).min(1).max(16),
}).strict();
export type AgentHostApproveRequest = z.infer<typeof agentHostApproveRequestSchema>;

export const agentHostRunToolCallSchema = z.object({
  commandId: z.string().regex(/^ahc_[a-f0-9]{32}$/),
  type: z.literal("tool.call"),
  tool: z.literal("shiba.local.run"),
  hostId: z.string().regex(/^ah_[a-f0-9]{32}$/),
  executionId: z.string().min(1).max(128),
  leaseId: z.string().min(16).max(128),
  leaseExpiresAt: z.number().int().positive(),
  folderGrant: agentHostFolderGrantSchema,
  input: z.object({ envelope: localRunEnvelopeSchema }).strict(),
}).strict();
export type AgentHostRunToolCall = z.infer<typeof agentHostRunToolCallSchema>;

export const agentHostPollResponseSchema = z.object({
  command: agentHostRunToolCallSchema.nullable(),
  credentialExpiresAt: z.number().int().positive(),
}).strict();
export type AgentHostPollResponse = z.infer<typeof agentHostPollResponseSchema>;

export const agentHostAckRequestSchema = z.object({
  leaseId: z.string().min(16).max(128),
  result: z.object({
    status: z.enum(["completed", "failed"]),
    error: z.string().max(2000).optional(),
    runResult: localRunResultSchema.optional(),
  }).strict(),
}).strict();
export type AgentHostAckRequest = z.infer<typeof agentHostAckRequestSchema>;

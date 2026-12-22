import { z } from "zod";
import { integrationDomainSchema, integrationKindSchema, integrationPrioritySchema } from "./integration-catalog.js";

export const integrationsProviderIdSchema = z.enum(["openconnector", "composio", "none"]);
export type IntegrationsProviderId = z.infer<typeof integrationsProviderIdSchema>;

export const integrationProviderHealthStatusSchema = z.enum([
  "healthy",
  "degraded",
  "unavailable",
  "unconfigured",
]);
export type IntegrationProviderHealthStatus = z.infer<typeof integrationProviderHealthStatusSchema>;

export const integrationProviderHealthSchema = z.object({
  provider: integrationsProviderIdSchema,
  status: integrationProviderHealthStatusSchema,
  checkedAt: z.number().int().nonnegative(),
  message: z.string().optional(),
});
export type IntegrationProviderHealth = z.infer<typeof integrationProviderHealthSchema>;

export const integrationProviderSetupStateSchema = z.enum(["ready", "needs_configuration", "unverified", "unsupported"]);
export type IntegrationProviderSetupState = z.infer<typeof integrationProviderSetupStateSchema>;

export const integrationProviderCatalogItemSchema = z.object({
  id: z.string().min(1),
  providerKey: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  logoUrl: z.string().url().nullable().optional(),
  domain: integrationDomainSchema.optional(),
  kind: integrationKindSchema.optional(),
  priority: integrationPrioritySchema.optional(),
  docsUrl: z.string().url().optional(),
  isConnected: z.boolean(),
  connectionId: z.string().nullable().optional(),
  source: z.enum(["static", "native", "openconnector", "composio", "none"]),
  connectable: z.boolean(),
  /** Verified provider OAuth application setup, independently of account consent. */
  setupState: integrationProviderSetupStateSchema.optional(),
  /** Upstream-declared auth modes; declaration alone does not prove a configured client. */
  authTypes: z.array(z.string()).optional(),
  /** How a person connects this app now. `api_key` is entered on the connector's hosted page, never in Shiba. */
  connectMethod: z.enum(["oauth", "api_key"]).optional(),
  /** Provider-declared catalog categories, for browsing only. */
  categories: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
});
export type IntegrationProviderCatalogItem = z.infer<typeof integrationProviderCatalogItemSchema>;

export const integrationProviderCatalogPageSchema = z.object({
  ok: z.literal(true),
  provider: integrationsProviderIdSchema,
  items: z.array(integrationProviderCatalogItemSchema),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
  fallbackCatalog: z.boolean().optional(),
  /** Services matching the search before any readiness filter. */
  total: z.number().int().nonnegative().optional(),
  /** Matching services that declare OAuth sign-in; their client setup is probed per page. */
  oauthCapable: z.number().int().nonnegative().optional(),
});
export type IntegrationProviderCatalogPage = z.infer<typeof integrationProviderCatalogPageSchema>;

export const integrationProviderConnectionSchema = z.object({
  id: z.string().min(1),
  providerKey: z.string().min(1),
  provider: integrationsProviderIdSchema,
  identityLabel: z.string().nullable().optional(),
  /** Opaque consent-generation proof; never contains the upstream authorization state. */
  authorizationFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  executionReady: z.boolean().optional(),
  connectionState: z.enum(["active", "reauth_required", "unavailable"]).optional(),
  unavailableReason: z.string().optional(),
  reconnectSupported: z.boolean().optional(),
});
export type IntegrationProviderConnection = z.infer<typeof integrationProviderConnectionSchema>;

export const integrationProviderConnectionsResponseSchema = z.object({
  ok: z.literal(true),
  provider: integrationsProviderIdSchema,
  connections: z.array(integrationProviderConnectionSchema),
  configured: z.boolean().optional(),
});
export type IntegrationProviderConnectionsResponse = z.infer<
  typeof integrationProviderConnectionsResponseSchema
>;

export const integrationProviderMetaSchema = z.object({
  ok: z.literal(true),
  provider: integrationsProviderIdSchema,
  health: integrationProviderHealthSchema,
});
export type IntegrationProviderMeta = z.infer<typeof integrationProviderMetaSchema>;

export const integrationProviderBeginConnectResponseSchema = z.object({
  ok: z.boolean(),
  provider: integrationsProviderIdSchema,
  redirectUrl: z.string().url().nullable().optional(),
  connectionId: z.string().nullable().optional(),
  authorizationFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  error: z.string().optional(),
});
export type IntegrationProviderBeginConnectResponse = z.infer<
  typeof integrationProviderBeginConnectResponseSchema
>;

export const INTEGRATIONS_PROVIDER_PAGE_SIZE_DEFAULT = 8;

/** BroadcastChannel + postMessage type for integration OAuth popup completion. */
export const SHIBA_INTEGRATIONS_OAUTH_CHANNEL = "shiba-integrations-oauth";

export const integrationProviderExecuteRequestSchema = z.object({
  toolSlug: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()).optional(),
  toolkitSlug: z.string().min(1).optional(),
  sessionId: z.string().min(1).optional(),
  connectedAccountId: z.string().min(1).optional(),
});
export type IntegrationProviderExecuteRequest = z.infer<typeof integrationProviderExecuteRequestSchema>;

/** `code` of an action that was sent but has no proof of success or refusal. Never send it again automatically. */
export const INTEGRATION_OUTCOME_UNKNOWN_CODE = "outcome_unknown";

export const integrationProviderExecuteResponseSchema = z.object({
  ok: z.boolean(),
  status: z.enum(["completed", "failed", "cancelled"]),
  output: z.unknown().optional(),
  error: z.string().optional(),
  code: z.string().optional(),
  /** True only when cancellation happened before provider dispatch, so no external effect was possible. */
  cancelledBeforeDispatch: z.boolean().optional(),
  sessionId: z.string().optional(),
});
export type IntegrationProviderExecuteResponse = z.infer<typeof integrationProviderExecuteResponseSchema>;

export const integrationProviderSessionResponseSchema = z.object({
  ok: z.boolean(),
  sessionId: z.string().nullable().optional(),
  error: z.string().optional(),
});
export type IntegrationProviderSessionResponse = z.infer<typeof integrationProviderSessionResponseSchema>;

export function parseIntegrationsProviderId(raw: string | undefined): IntegrationsProviderId {
  const normalized = raw?.trim().toLowerCase();
  return normalized === "openconnector" || normalized === "none" ? normalized : "composio";
}

/** Plain-language failure classes for a live, read-only connection test. */
export const connectionTestCodeSchema = z.enum([
  "not_connected",
  "not_configured",
  "expired_or_revoked",
  "missing_scope",
  "account_changed",
  "unreachable",
  "rate_limited",
  "unsupported",
]);
export type ConnectionTestCode = z.infer<typeof connectionTestCodeSchema>;

export const connectorAccountTestInputSchema = z.object({
  providerKey: z.string().trim().min(1).max(100),
  connectionId: z.string().min(1).max(256),
});
export type ConnectorAccountTestInput = z.infer<typeof connectorAccountTestInputSchema>;

/**
 * Result of one user-requested "Test connection". `passed` means one read-only
 * live call succeeded at `checkedAt`; it does not prove any write action or
 * employee grant. `unsupported` means no safe read-only probe exists.
 */
export const connectionTestResultSchema = z.object({
  ok: z.boolean(),
  status: z.enum(["passed", "failed", "unsupported"]),
  checkedAt: z.number().int().nonnegative(),
  detail: z.string(),
  code: connectionTestCodeSchema.optional(),
});
export type ConnectionTestResult = z.infer<typeof connectionTestResultSchema>;

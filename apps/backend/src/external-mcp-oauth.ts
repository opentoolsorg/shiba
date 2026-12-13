/**
 * OAuth 2.1 pairing for owner-configured upstream MCP servers (RFC 9728 + 8414).
 * Bearer-header fallback stays on external-mcp credentialRef / encrypted bearer store.
 */
import { curatedMcpVendorByCatalogId } from "@shiba/shared";
import { audit } from "./audit.js";
import { fetchNoRedirect } from "./no-redirect-fetch.js";
import type { Env } from "./env.js";
import { sha256Hex } from "./agent-tokens.js";
import { generatePkce } from "./provider-oauth/pkce.js";
import {
  decryptAuthJson,
  encryptAuthJson,
  ensureSubscriptionCredentialSchema,
  modelCredentialKeyConfigured,
} from "./subscription-credentials.js";
import { randomHex } from "./mailbox-store.js";

export interface OAuthProtectedResourceMetadata {
  resource: string;
  authorization_servers: string[];
  scopes_supported?: string[];
  bearer_methods_supported?: string[];
}

export interface OAuthAuthorizationServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  revocation_endpoint?: string;
  code_challenge_methods_supported?: string[];
  scopes_supported?: string[];
  token_endpoint_auth_methods_supported?: string[];
  authorization_response_iss_parameter_supported?: boolean;
}

export interface ExternalMcpOAuthDiscovery {
  resource: OAuthProtectedResourceMetadata;
  authorizationServer: OAuthAuthorizationServerMetadata;
  scopes?: string;
  /** Present only for the operator-trusted, owner-pinned custom public-client lane. */
  customIssuer?: string;
}

export interface ExternalMcpOAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope?: string;
  tokenType: string;
  tokenEndpoint?: string;
  clientId?: string;
  revocationEndpoint?: string;
  resource?: string;
  customIssuer?: string;
}

export interface ExternalMcpOAuthPending {
  serverId: string;
  orgId: string;
  ownerId: string;
  catalogId: string;
  redirectUri: string;
  codeVerifierCipher: string;
  revocationEndpoint?: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  clientId: string;
  scopes: string;
  expiresAt: number;
  resource?: string;
  serverGeneration?: number;
  customIssuer?: string;
  issuerParameterRequired?: boolean;
}

const TOKEN_KIND = (serverId: string) => `external-mcp-oauth:${serverId}`;

function oauthReady(env: Env): boolean {
  return modelCredentialKeyConfigured(env);
}

function parseOAuthTokenResponse(value: unknown): { access_token: string; refresh_token?: string; expires_in?: number; scope?: string; token_type?: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("oauth_token_exchange_failed");
  const token = value as Record<string, unknown>;
  const validSecret = (secret: unknown) => typeof secret === "string" && secret.length > 0 && secret.length <= 8192 && !/\s/.test(secret);
  if (!validSecret(token.access_token) || (token.refresh_token !== undefined && !validSecret(token.refresh_token)) ||
    (token.expires_in !== undefined && (!Number.isSafeInteger(token.expires_in) || Number(token.expires_in) <= 0 || Number(token.expires_in) > 31_536_000)) ||
    (token.token_type !== undefined && (typeof token.token_type !== "string" || token.token_type.toLowerCase() !== "bearer")) ||
    (token.scope !== undefined && (typeof token.scope !== "string" || token.scope.length > 8192))) throw new Error("oauth_token_exchange_failed");
  return token as ReturnType<typeof parseOAuthTokenResponse>;
}

function resourceOrigin(vendor: { endpoint: string; resourceOrigin?: string }): URL {
  return new URL(vendor.resourceOrigin ?? vendor.endpoint);
}

/** Metadata is untrusted input, including URLs delegated by a trusted MCP host. */
function oauthUrl(value: unknown): URL {
  if (typeof value !== "string" || value.length > 2048) throw new Error("oauth_discovery_failed");
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("oauth_discovery_failed"); }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (url.protocol !== "https:" || url.username || url.password || url.hash || (url.port && url.port !== "443") ||
    !host.includes(".") || host.includes(":") || /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) ||
    /(?:^|\.)(?:localhost|local|internal|test|invalid|example)$/.test(host)) throw new Error("oauth_discovery_failed");
  return url;
}

/** Custom hosts are an explicit operator trust boundary, never metadata-derived. */
function customOAuthUrl(env: Env, value: unknown): URL {
  const url = oauthUrl(value);
  const hosts = new Set((env.MCP_TRUSTED_HOSTS ?? "").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean));
  if (!hosts.has(url.hostname) || url.hostname.endsWith(".") || url.search || url.pathname.startsWith("//")) throw new Error("destination_not_trusted");
  return url;
}

function validateCustomOAuthBinding(env: Env, binding: { customIssuer?: string; resource?: string; tokenEndpoint?: string; revocationEndpoint?: string }) {
  if (!binding.customIssuer) return;
  const issuer = customOAuthUrl(env, binding.customIssuer);
  customOAuthUrl(env, binding.resource);
  for (const endpoint of [binding.tokenEndpoint, binding.revocationEndpoint]) {
    if (endpoint !== undefined && customOAuthUrl(env, endpoint).origin !== issuer.origin) throw new Error("oauth_discovery_failed");
  }
}

async function metadata(url: URL, fetchImpl: typeof fetch): Promise<Record<string, unknown> | null> {
  const response = await fetchNoRedirect(fetchImpl, url, { signal: AbortSignal.timeout(8_000) });
  if (!response.ok) { await response.body?.cancel().catch(() => {}); return null; }
  if (response.url && response.url !== url.href) throw new Error("oauth_discovery_failed");
  return readBoundedObject(response);
}

async function readBoundedObject(response: Response, failure = "oauth_discovery_failed"): Promise<Record<string, unknown> | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(32_768); let used = 0;
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      if (used + part.value.length > bytes.length) throw new Error(failure);
      bytes.set(part.value, used); used += part.value.length;
    }
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(0, used)));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { throw new Error(failure); }
  finally { await reader.cancel().catch(() => {}); }
}

export async function discoverExternalMcpOAuth(
  vendor: { endpoint: string; resourceOrigin?: string },
  fetchImpl: typeof fetch = fetch,
  custom?: { env: Env; issuer: string },
): Promise<ExternalMcpOAuthDiscovery> {
  const endpoint = oauthUrl(vendor.endpoint), origin = oauthUrl(resourceOrigin(vendor).href);
  if (custom) { customOAuthUrl(custom.env, endpoint.href); customOAuthUrl(custom.env, custom.issuer); }
  let advertised: string | undefined, scopes: string | undefined;
  try {
    const probe = await fetchNoRedirect(fetchImpl, endpoint, { method: "GET", headers: { Accept: "application/json, text/event-stream" }, signal: AbortSignal.timeout(8_000) });
    if (probe.status === 401) {
      const challenge = probe.headers.get("WWW-Authenticate") ?? "";
      advertised = challenge.match(/\bresource_metadata="([^"\\]{1,2048})"/i)?.[1];
      scopes = challenge.match(/\bscope="([\x21\x23-\x5b\x5d-\x7e ]{1,512})"/i)?.[1];
    }
    await probe.body?.cancel().catch(() => {});
  } catch { /* Public well-known discovery also works when the MCP endpoint rejects GET. */ }
  const resourceUrls = advertised ? [oauthUrl(advertised)] : [...new Set([
    new URL(`/.well-known/oauth-protected-resource${origin.pathname === "/" ? "" : origin.pathname.replace(/\/$/, "")}`, origin).href,
    new URL("/.well-known/oauth-protected-resource", origin).href,
  ])].map((url) => new URL(url));
  let resource: OAuthProtectedResourceMetadata | undefined;
  for (const url of resourceUrls) {
    // An untrusted challenge cannot make even a credential-free request off-origin.
    if (custom && (customOAuthUrl(custom.env, url.href).origin !== endpoint.origin)) throw new Error("oauth_discovery_failed");
    const value = await metadata(url, fetchImpl);
    if (!value) continue;
    const resourceUrl = oauthUrl(value.resource);
    if (resourceUrl.origin !== endpoint.origin || (resourceUrl.pathname !== endpoint.pathname && !endpoint.pathname.startsWith(`${resourceUrl.pathname.replace(/\/$/, "")}/`)) ||
      !Array.isArray(value.authorization_servers) || value.authorization_servers.length < 1 || value.authorization_servers.length > 8 ||
      value.authorization_servers.some((server) => typeof server !== "string")) throw new Error("oauth_discovery_failed");
    resource = value as unknown as OAuthProtectedResourceMetadata;
    if (custom && (resourceUrl.href !== endpoint.href || !resource.authorization_servers.includes(custom.issuer))) throw new Error("oauth_discovery_failed");
    break;
  }
  if (!resource) throw new Error("oauth_discovery_failed");
  const issuer = oauthUrl(custom?.issuer ?? resource.authorization_servers[0]);
  if (issuer.search || issuer.pathname.startsWith("//")) throw new Error("oauth_discovery_failed");
  const path = issuer.pathname === "/" ? "" : issuer.pathname.replace(/\/$/, "");
  const candidates = [...new Set([
    new URL(`/.well-known/oauth-authorization-server${path}`, issuer).href,
    new URL(`/.well-known/openid-configuration${path}`, issuer).href,
    ...(path ? [new URL(`${path}/.well-known/openid-configuration`, issuer).href] : []),
  ])];
  for (const candidate of candidates) {
    const metadataUrl = oauthUrl(candidate);
    if (metadataUrl.origin !== issuer.origin) throw new Error("oauth_discovery_failed");
    if (custom) customOAuthUrl(custom.env, metadataUrl.href);
    const value = await metadata(metadataUrl, fetchImpl);
    if (!value) continue;
    if (oauthUrl(value.issuer).href.replace(/\/$/, "") !== issuer.href.replace(/\/$/, "")) throw new Error("oauth_discovery_failed");
    oauthUrl(value.authorization_endpoint); oauthUrl(value.token_endpoint);
    if (value.revocation_endpoint !== undefined) oauthUrl(value.revocation_endpoint);
    if (!Array.isArray(value.code_challenge_methods_supported) || !value.code_challenge_methods_supported.includes("S256")) throw new Error("oauth_discovery_failed");
    if (custom) {
      if (value.issuer !== custom.issuer || !Array.isArray(value.token_endpoint_auth_methods_supported) ||
        !value.token_endpoint_auth_methods_supported.includes("none") ||
        !Array.isArray(value.response_types_supported) || !value.response_types_supported.includes("code") ||
        (value.grant_types_supported !== undefined && (!Array.isArray(value.grant_types_supported) || !value.grant_types_supported.includes("authorization_code")))) throw new Error("oauth_discovery_failed");
      for (const target of [value.authorization_endpoint, value.token_endpoint, value.revocation_endpoint].filter((url) => url !== undefined)) {
        if (customOAuthUrl(custom.env, target).origin !== issuer.origin) throw new Error("oauth_discovery_failed");
      }
    }
    return { resource, authorizationServer: value as unknown as OAuthAuthorizationServerMetadata, ...(scopes ? { scopes } : {}), ...(custom ? { customIssuer: custom.issuer } : {}) };
  }
  throw new Error("oauth_discovery_failed");
}

async function loadPendingByState(env: Env, state: string): Promise<(ExternalMcpOAuthPending & { codeVerifier: string }) | null> {
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM external_mcp_oauth_pending WHERE state_hash = ? AND expires_at > ?`,
  )
    .bind(await sha256Hex(state), Date.now())
    .first<Record<string, unknown>>();
  if (!row || typeof row.server_id !== "string" || typeof row.code_verifier_cipher !== "string") return null;
  if (!oauthReady(env)) return null;
  const pendingSecret = await decryptAuthJson(
    row.code_verifier_cipher as string,
    env,
    String(row.org_id),
    String(row.owner_id),
    `external-mcp-pending:${row.server_id}`,
  );
  // Older pending rows encrypted only the verifier; new rows also retain vendor metadata.
  const secret = pendingSecret.startsWith("{")
    ? JSON.parse(pendingSecret) as { verifier: string; revocationEndpoint?: string; resource?: string; serverGeneration?: number; customIssuer?: string; issuerParameterRequired?: boolean }
    : { verifier: pendingSecret };
  return {
    revocationEndpoint: secret.revocationEndpoint,
    resource: secret.resource,
    serverGeneration: secret.serverGeneration,
    customIssuer: secret.customIssuer,
    issuerParameterRequired: secret.issuerParameterRequired,
    serverId: row.server_id as string,
    orgId: row.org_id as string,
    ownerId: row.owner_id as string,
    catalogId: row.catalog_id as string,
    redirectUri: row.redirect_uri as string,
    codeVerifierCipher: row.code_verifier_cipher as string,
    authorizationEndpoint: row.authorization_endpoint as string,
    tokenEndpoint: row.token_endpoint as string,
    clientId: row.client_id as string,
    scopes: row.scopes as string,
    expiresAt: row.expires_at as number,
    codeVerifier: secret.verifier,
  };
}

const oauthSchemaReady = new WeakSet<D1Database>();

export async function ensureExternalMcpOAuthSchema(env: Env): Promise<void> {
  if (oauthSchemaReady.has(env.AGENT_AUDIT)) return;
  const tables = await env.AGENT_AUDIT.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('external_mcp_oauth_pending','external_mcp_oauth_refresh_locks')`,
  ).all<{ name: string }>();
  const names = new Set((tables.results ?? []).map((row) => row.name));
  if (!names.has("external_mcp_oauth_pending") || !names.has("external_mcp_oauth_refresh_locks")) {
    throw new Error("external_mcp_oauth_schema_missing");
  }
  oauthSchemaReady.add(env.AGENT_AUDIT);
  await ensureSubscriptionCredentialSchema(env);
}

async function markExternalMcpOAuthConnected(env: Env, serverId: string, orgId: string, ownerId: string): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `UPDATE external_mcp_servers SET oauth_status = 'connected', tool_catalog_error = NULL, updated_at = ? WHERE id = ? AND org_id = ? AND owner_id = ?`,
  ).bind(Date.now(), serverId, orgId, ownerId).run();
}

async function markExternalMcpOAuthNeedsReauth(env: Env, serverId: string, orgId: string, ownerId: string, error = "oauth_refresh_failed"): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `UPDATE external_mcp_servers SET oauth_status = 'needs_reauth', tool_catalog_error = ?, updated_at = ? WHERE id = ? AND org_id = ? AND owner_id = ?`,
  ).bind(error, Date.now(), serverId, orgId, ownerId).run();
}

export async function beginExternalMcpOAuthConnect(
  env: Env,
  input: {
    serverId: string;
    orgId: string;
    ownerId: string;
    catalogId: string;
    redirectUri: string;
    clientId: string;
    scopes: string;
    discovery: ExternalMcpOAuthDiscovery;
  },
): Promise<{ authorizationUrl: string; state: string }> {
  if (!oauthReady(env)) throw new Error("oauth_storage_unavailable");
  await ensureExternalMcpOAuthSchema(env);
  const server = await env.AGENT_AUDIT.prepare("SELECT generation,status,endpoint,schema_version,catalog_id,auth_mode FROM external_mcp_servers WHERE id=? AND org_id=? AND owner_id=?")
    .bind(input.serverId, input.orgId, input.ownerId).first<{ generation: number; status: string; endpoint: string; schema_version: string | null; catalog_id: string | null; auth_mode: string }>();
  if (!server || server.status !== "draft" || server.schema_version !== null || await loadStoredTokens(env, input.orgId, input.ownerId, input.serverId)) throw new Error("oauth_state_invalid");
  if (server.catalog_id && !curatedMcpVendorByCatalogId(server.catalog_id)?.connectionMethods.includes("oauth")) throw new Error("unsupported_auth_method");
  oauthUrl(input.discovery.authorizationServer.authorization_endpoint);
  oauthUrl(input.discovery.authorizationServer.token_endpoint);
  if (input.discovery.authorizationServer.revocation_endpoint) oauthUrl(input.discovery.authorizationServer.revocation_endpoint);
  const resource = oauthUrl(input.discovery.resource.resource);
  if (resource.origin !== new URL(server.endpoint).origin) throw new Error("oauth_discovery_failed");
  if (!server.catalog_id) {
    if (server.auth_mode !== "oauth" || !input.discovery.customIssuer || resource.href !== new URL(server.endpoint).href) throw new Error("oauth_discovery_failed");
    validateCustomOAuthBinding(env, { customIssuer: input.discovery.customIssuer, resource: resource.href,
      tokenEndpoint: input.discovery.authorizationServer.token_endpoint, revocationEndpoint: input.discovery.authorizationServer.revocation_endpoint });
    if (customOAuthUrl(env, input.discovery.authorizationServer.authorization_endpoint).origin !== new URL(input.discovery.customIssuer).origin) throw new Error("oauth_discovery_failed");
  }
  const { verifier, challenge } = await generatePkce();
  const state = randomHex(24);
  const cipher = await encryptAuthJson(
    JSON.stringify({ verifier, revocationEndpoint: input.discovery.authorizationServer.revocation_endpoint,
      resource: input.discovery.resource.resource, serverGeneration: server.generation, customIssuer: input.discovery.customIssuer,
      issuerParameterRequired: input.discovery.authorizationServer.authorization_response_iss_parameter_supported === true }),
    env,
    input.orgId,
    input.ownerId,
    `external-mcp-pending:${input.serverId}`,
  );
  await env.AGENT_AUDIT.prepare("DELETE FROM external_mcp_oauth_pending WHERE server_id = ?").bind(input.serverId).run();
  const saved = await env.AGENT_AUDIT.prepare(
    `INSERT INTO external_mcp_oauth_pending
      (state_hash, server_id, org_id, owner_id, catalog_id, redirect_uri, code_verifier_cipher,
       authorization_endpoint, token_endpoint, client_id, scopes, expires_at, created_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     WHERE EXISTS(SELECT 1 FROM external_mcp_servers WHERE id=? AND org_id=? AND owner_id=? AND generation=? AND status='draft' AND schema_version IS NULL)
       AND NOT EXISTS(SELECT 1 FROM user_subscription_credentials WHERE workspace_id=? AND user_id=? AND kind=?)`,
  )
    .bind(
      await sha256Hex(state),
      input.serverId,
      input.orgId,
      input.ownerId,
      input.catalogId,
      input.redirectUri,
      cipher,
      input.discovery.authorizationServer.authorization_endpoint,
      input.discovery.authorizationServer.token_endpoint,
      input.clientId,
      input.scopes,
      Date.now() + 15 * 60_000,
      Date.now(),
      input.serverId, input.orgId, input.ownerId, server.generation,
      input.orgId, input.ownerId, TOKEN_KIND(input.serverId),
    )
    .run();
  if (saved.meta.changes !== 1) throw new Error("oauth_state_invalid");
  const url = new URL(input.discovery.authorizationServer.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  if (input.scopes.trim()) url.searchParams.set("scope", input.scopes);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("resource", input.discovery.resource.resource);
  return { authorizationUrl: url.toString(), state };
}

export async function exchangeExternalMcpOAuthCode(
  env: Env,
  input: { state: string; code: string; issuer?: string; principal: { orgId: string; principal: string; apiKey?: object } },
  fetchImpl: typeof fetch = fetch,
): Promise<{ serverId: string; orgId: string; ownerId: string }> {
  if (!oauthReady(env)) throw new Error("oauth_storage_unavailable");
  if (!/^[a-f0-9]{48}$/.test(input.state) || !input.code || input.code.length > 8192) throw new Error("oauth_state_invalid");
  const pending = await loadPendingByState(env, input.state);
  if (!pending || pending.ownerId !== input.principal.principal) {
    throw new Error("oauth_state_invalid");
  }
  if (pending.orgId !== input.principal.orgId) {
    // OAuth callbacks are top-level redirects and cannot carry the dashboard's
    // X-Shiba-Workspace selector. The pending state is already owner-bound; for a
    // team org, revalidate that the same owner is still an owner/admin member.
    // A cross-org API key is never a verified human workspace member.
    if (input.principal.apiKey || !/^team:ws_[a-f0-9]{24}$/.test(pending.orgId)) throw new Error("oauth_state_invalid");
    const { getTeamWorkspaceMembership } = await import("./team-workspaces-store.js");
    const membership = await getTeamWorkspaceMembership(env, pending.orgId.slice("team:".length), pending.ownerId);
    if (!membership || membership.role === "member") throw new Error("oauth_state_invalid");
  }
  if (pending.customIssuer && ((input.issuer !== undefined && input.issuer !== pending.customIssuer) ||
    (pending.issuerParameterRequired && input.issuer === undefined))) throw new Error("oauth_state_invalid");
  validateCustomOAuthBinding(env, pending);
  // A state is consumed exactly once before exchanging its code; a failed exchange needs a new consent flow.
  const consumed = await env.AGENT_AUDIT.prepare("DELETE FROM external_mcp_oauth_pending WHERE state_hash=? AND org_id=? AND owner_id=? AND expires_at>?")
    .bind(await sha256Hex(input.state), pending.orgId, pending.ownerId, Date.now()).run();
  if (consumed.meta.changes !== 1 || !Number.isSafeInteger(pending.serverGeneration)) throw new Error("oauth_state_invalid");
  oauthUrl(pending.tokenEndpoint);
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: pending.redirectUri,
    client_id: pending.clientId,
    code_verifier: pending.codeVerifier,
    ...(pending.resource ? { resource: pending.resource } : {}),
  });
  const tokenResponse = await fetchNoRedirect(fetchImpl, pending.tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(8_000),
  });
  if (!tokenResponse.ok) { await tokenResponse.body?.cancel().catch(() => {}); throw new Error("oauth_token_exchange_failed"); }
  const tokenJson = parseOAuthTokenResponse(await readBoundedObject(tokenResponse, "oauth_token_exchange_failed"));
  const expiresAt = Date.now() + (tokenJson.expires_in ?? 3600) * 1000;
  const tokens: ExternalMcpOAuthTokens = {
    tokenEndpoint: pending.tokenEndpoint,
    clientId: pending.clientId,
    revocationEndpoint: pending.revocationEndpoint,
    accessToken: tokenJson.access_token,
    refreshToken: tokenJson.refresh_token,
    expiresAt,
    scope: tokenJson.scope,
    tokenType: tokenJson.token_type ?? "Bearer",
    resource: pending.resource,
    customIssuer: pending.customIssuer,
  };
  if (!await persistExternalMcpOAuthTokens(env, pending.orgId, pending.ownerId, pending.serverId, tokens,
    { serverGeneration: pending.serverGeneration })) throw new Error("oauth_state_invalid");
  await markExternalMcpOAuthConnected(env, pending.serverId, pending.orgId, pending.ownerId);
  await audit(env, {
    principal: pending.ownerId,
    tool: "external_mcp.connect",
    argsHash: await sha256Hex(`${pending.catalogId}:${pending.serverId}`),
    outcome: "ok",
  });
  return { serverId: pending.serverId, orgId: pending.orgId, ownerId: pending.ownerId };
}

export async function saveExternalMcpOAuthTokens(
  env: Env,
  orgId: string,
  ownerId: string,
  serverId: string,
  tokens: ExternalMcpOAuthTokens,
): Promise<void> {
  await persistExternalMcpOAuthTokens(env, orgId, ownerId, serverId, tokens);
}

async function persistExternalMcpOAuthTokens(
  env: Env, orgId: string, ownerId: string, serverId: string, tokens: ExternalMcpOAuthTokens,
  guard?: { previousCipher?: string; serverGeneration?: number; expectedTokenVersion?: number },
): Promise<boolean> {
  if (!oauthReady(env)) throw new Error("oauth_storage_unavailable");
  await ensureSubscriptionCredentialSchema(env);
  await ensureExternalMcpOAuthSchema(env);
  const cipher = await encryptAuthJson(
    JSON.stringify(tokens),
    env,
    orgId,
    ownerId,
    TOKEN_KIND(serverId),
  );
  if (guard?.previousCipher !== undefined) {
    const credentialUpdate = env.AGENT_AUDIT.prepare(`UPDATE user_subscription_credentials SET auth_cipher=?,expires_at=?,saved_at=?
      WHERE workspace_id=? AND user_id=? AND kind=? AND auth_cipher=?`)
      .bind(cipher, tokens.expiresAt, Date.now(), orgId, ownerId, TOKEN_KIND(serverId), guard.previousCipher);
    const serverRow = await env.AGENT_AUDIT.prepare(
      "SELECT 1 AS ok FROM external_mcp_servers WHERE id = ? AND org_id = ? AND owner_id = ? LIMIT 1",
    ).bind(serverId, orgId, ownerId).first<{ ok: number }>();
    if (serverRow?.ok !== 1) {
      return (await credentialUpdate.run()).meta.changes === 1;
    }
    const tokenVersion = guard.expectedTokenVersion ?? 0;
    const changed = await env.AGENT_AUDIT.batch([
      credentialUpdate,
      env.AGENT_AUDIT.prepare(`UPDATE external_mcp_servers SET oauth_token_version = oauth_token_version + 1, oauth_status = 'connected', updated_at = ?
        WHERE id = ? AND org_id = ? AND owner_id = ? AND oauth_token_version = ?`)
        .bind(Date.now(), serverId, orgId, ownerId, tokenVersion),
    ]);
    return changed[0]?.meta?.changes === 1 && changed[1]?.meta?.changes === 1;
  }
  const written = await env.AGENT_AUDIT.prepare(
    `INSERT INTO user_subscription_credentials
      (workspace_id, user_id, kind, auth_cipher, account_email_hash, expires_at, saved_at)
     SELECT ?, ?, ?, ?, NULL, ?, ?
     ${guard?.serverGeneration !== undefined ? "WHERE EXISTS(SELECT 1 FROM external_mcp_servers WHERE id=? AND org_id=? AND owner_id=? AND generation=? AND status IN('draft','error') AND schema_version IS NULL) AND NOT EXISTS(SELECT 1 FROM user_subscription_credentials WHERE workspace_id=? AND user_id=? AND kind=?)" : "WHERE 1=1"}
     ON CONFLICT(workspace_id, user_id, kind) DO UPDATE SET
      auth_cipher = excluded.auth_cipher,
      expires_at = excluded.expires_at,
      saved_at = excluded.saved_at`,
  )
    .bind(orgId, ownerId, TOKEN_KIND(serverId), cipher, tokens.expiresAt, Date.now(),
      ...(guard?.serverGeneration !== undefined ? [serverId, orgId, ownerId, guard.serverGeneration, orgId, ownerId, TOKEN_KIND(serverId)] : []))
    .run();
  return written.meta.changes === 1;
}

export async function loadExternalMcpOAuthTokens(
  env: Env,
  orgId: string,
  ownerId: string,
  serverId: string,
): Promise<ExternalMcpOAuthTokens | null> {
  return (await loadStoredTokens(env, orgId, ownerId, serverId))?.tokens ?? null;
}

async function loadStoredTokens(env: Env, orgId: string, ownerId: string, serverId: string): Promise<{ tokens: ExternalMcpOAuthTokens; cipher: string } | null> {
  if (!oauthReady(env)) return null;
  await ensureSubscriptionCredentialSchema(env);
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT auth_cipher FROM user_subscription_credentials WHERE workspace_id = ? AND user_id = ? AND kind = ?`,
  )
    .bind(orgId, ownerId, TOKEN_KIND(serverId))
    .first<{ auth_cipher: string }>();
  if (!row) return null;
  const plain = await decryptAuthJson(row.auth_cipher, env, orgId, ownerId, TOKEN_KIND(serverId));
  return { tokens: JSON.parse(plain) as ExternalMcpOAuthTokens, cipher: row.auth_cipher };
}

export async function deleteExternalMcpOAuthTokens(
  env: Env,
  orgId: string,
  ownerId: string,
  serverId: string,
): Promise<void> {
  await ensureExternalMcpOAuthSchema(env);
  await ensureSubscriptionCredentialSchema(env);
  await env.AGENT_AUDIT.prepare(
    `DELETE FROM user_subscription_credentials WHERE workspace_id = ? AND user_id = ? AND kind = ?`,
  )
    .bind(orgId, ownerId, TOKEN_KIND(serverId))
    .run();
  await env.AGENT_AUDIT.prepare("DELETE FROM external_mcp_oauth_pending WHERE server_id = ?").bind(serverId).run();
}

export async function revokeExternalMcpOAuth(
  env: Env,
  input: { orgId: string; ownerId: string; serverId: string; revocationEndpoint?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  let vendorRevocationFailed = false;
  try {
    const tokens = await loadExternalMcpOAuthTokens(env, input.orgId, input.ownerId, input.serverId);
    const endpoint = input.revocationEndpoint ?? tokens?.revocationEndpoint;
    if (tokens && endpoint) {
      validateCustomOAuthBinding(env, { ...tokens, revocationEndpoint: endpoint });
      oauthUrl(endpoint);
      const body = new URLSearchParams({
        token: tokens.refreshToken ?? tokens.accessToken,
        token_type_hint: tokens.refreshToken ? "refresh_token" : "access_token",
        ...(tokens.clientId ? { client_id: tokens.clientId } : {}),
      });
      const response = await fetchNoRedirect(fetchImpl, endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(8_000),
      });
      vendorRevocationFailed = !response.ok;
      await response.body?.cancel().catch(() => {});
    }
  } catch {
    vendorRevocationFailed = true;
  } finally {
    await deleteExternalMcpOAuthTokens(env, input.orgId, input.ownerId, input.serverId);
  }
  await audit(env, {
    principal: input.ownerId,
    tool: "external_mcp.revoke",
    argsHash: await sha256Hex(input.serverId),
    outcome: vendorRevocationFailed ? "error" : "ok",
    ...(vendorRevocationFailed ? { detail: "vendor_revocation_failed_local_credentials_deleted" } : {}),
  });
}

/** Encrypted bearer pasted by the owner when OAuth is unavailable. */
export async function saveExternalMcpBearerToken(
  env: Env,
  orgId: string,
  ownerId: string,
  serverId: string,
  bearer: string,
  expectedGeneration?: number,
): Promise<void> {
  if (!bearer.trim() || bearer.length > 8_192) throw new Error("invalid_bearer");
  const server = await env.AGENT_AUDIT.prepare("SELECT generation,status,schema_version,catalog_id FROM external_mcp_servers WHERE id=? AND org_id=? AND owner_id=?")
    .bind(serverId, orgId, ownerId).first<{ generation: number; status: string; schema_version: string | null; catalog_id: string | null }>();
  if (!server || server.status !== "draft" || server.schema_version !== null || (expectedGeneration !== undefined && server.generation !== expectedGeneration)) throw new Error("oauth_state_invalid");
  if (server.catalog_id && !curatedMcpVendorByCatalogId(server.catalog_id)?.connectionMethods.includes("bearer")) throw new Error("unsupported_auth_method");
  if (!await persistExternalMcpOAuthTokens(env, orgId, ownerId, serverId, {
    accessToken: bearer.trim(),
    expiresAt: Date.now() + 365 * 24 * 60 * 60_000,
    tokenType: "Bearer",
  }, { serverGeneration: server.generation })) throw new Error("oauth_state_invalid");
}

// Single flight within a Worker isolate, scoped to the credential database and owner.
const refreshes = new WeakMap<Env["AGENT_AUDIT"], Map<string, Promise<string | undefined>>>();

export async function resolveExternalMcpBearer(
  env: Env,
  orgId: string,
  ownerId: string,
  serverId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | undefined> {
  let inFlight = refreshes.get(env.AGENT_AUDIT);
  if (!inFlight) { inFlight = new Map(); refreshes.set(env.AGENT_AUDIT, inFlight); }
  const key = JSON.stringify([orgId, ownerId, serverId]);
  const existing = inFlight.get(key);
  if (existing) return existing;
  const resolve = async () => {
    const oauth = await loadExternalMcpOAuthTokens(env, orgId, ownerId, serverId);
    if (!oauth) return undefined;
    validateCustomOAuthBinding(env, oauth);
    if (oauth.expiresAt > Date.now()) return oauth.accessToken;
    if (!oauth.refreshToken || !oauth.tokenEndpoint || !oauth.clientId) return undefined;
    await ensureExternalMcpOAuthSchema(env);
    const leaseId = crypto.randomUUID();
    const deadline = Date.now() + 10_000;
    for (;;) {
      const now = Date.now();
      const lease = await env.AGENT_AUDIT.prepare(
        `INSERT INTO external_mcp_oauth_refresh_locks (server_id, lease_id, expires_at) VALUES (?, ?, ?)
         ON CONFLICT(server_id) DO UPDATE SET lease_id = excluded.lease_id, expires_at = excluded.expires_at
         WHERE external_mcp_oauth_refresh_locks.expires_at <= ?`,
      ).bind(serverId, leaseId, now + 30_000, now).run();
      if (lease.meta.changes > 0) break;
      const refreshed = await loadExternalMcpOAuthTokens(env, orgId, ownerId, serverId);
      if (!refreshed) return undefined;
      if (refreshed.expiresAt > Date.now()) return refreshed.accessToken;
      if (Date.now() >= deadline) throw new Error("oauth_refresh_in_progress");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    try {
      // Another isolate may have rotated the credentials while this caller waited.
      const stored = await loadStoredTokens(env, orgId, ownerId, serverId);
      if (!stored) return undefined;
      const current = stored.tokens;
      validateCustomOAuthBinding(env, current);
      if (current.expiresAt > Date.now()) return current.accessToken;
      if (!current.refreshToken || !current.tokenEndpoint || !current.clientId) return undefined;
      oauthUrl(current.tokenEndpoint);
      const response = await fetchNoRedirect(fetchImpl, current.tokenEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: current.refreshToken, client_id: current.clientId,
          ...(current.resource ? { resource: current.resource } : {}) }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        await markExternalMcpOAuthNeedsReauth(env, serverId, orgId, ownerId);
        throw new Error("oauth_token_exchange_failed");
      }
      const token = parseOAuthTokenResponse(await readBoundedObject(response, "oauth_token_exchange_failed"));
      const updated: ExternalMcpOAuthTokens = {
        ...current,
        accessToken: token.access_token,
        refreshToken: token.refresh_token ?? current.refreshToken,
        expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000,
        scope: token.scope ?? current.scope,
        tokenType: token.token_type ?? current.tokenType,
      };
      const versionRow = await env.AGENT_AUDIT.prepare(
        "SELECT oauth_token_version FROM external_mcp_servers WHERE id = ? AND org_id = ? AND owner_id = ?",
      ).bind(serverId, orgId, ownerId).first<{ oauth_token_version: number }>();
      const expectedVersion = versionRow?.oauth_token_version ?? 0;
      const persisted = await persistExternalMcpOAuthTokens(env, orgId, ownerId, serverId, updated, {
        previousCipher: stored.cipher,
        expectedTokenVersion: expectedVersion,
      });
      if (!persisted) {
        const after = await loadStoredTokens(env, orgId, ownerId, serverId);
        if (!after || after.cipher !== stored.cipher) return undefined;
        await markExternalMcpOAuthNeedsReauth(env, serverId, orgId, ownerId, "oauth_token_version_conflict");
        throw new Error("oauth_token_exchange_failed");
      }
      return updated.accessToken;
    } finally {
      await env.AGENT_AUDIT.prepare("DELETE FROM external_mcp_oauth_refresh_locks WHERE server_id = ? AND lease_id = ?")
        .bind(serverId, leaseId).run();
    }
  };
  const promise = resolve();
  inFlight.set(key, promise);
  try { return await promise; } finally { inFlight.delete(key); }
}

export function deploymentOAuthClientEnvKey(catalogId: string): string {
  return `MCP_OAUTH_CLIENT_${catalogId.replace(/-/g, "_").toUpperCase()}`;
}

export function readDeploymentOAuthClientId(env: Env, catalogId: string): string | null {
  const key = deploymentOAuthClientEnvKey(catalogId);
  const value = (env as unknown as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function defaultOAuthScopes(_catalogId: string): string {
  return "";
}

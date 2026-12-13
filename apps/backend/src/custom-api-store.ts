/**
 * Custom API integration records in D1 (custom_api_integrations and
 * custom_api_operations). The credential lives in org_secrets, encrypted with
 * the same vault lane as other workspace secrets; nothing here returns it to a
 * route except readCustomApiSecret, which only the Worker's call path uses.
 */
import {
  CUSTOM_API_AUTH_SCHEMES,
  CUSTOM_API_LIMITS,
  customApiEffect,
  isCustomApiAuthScheme,
  isCustomApiMethod,
  type CustomApiAuthConfig,
  type CustomApiAuthScheme,
  type CustomApiIntegration,
  type CustomApiOperation,
  type CustomApiOperationInput,
} from "@shiba/shared";
import { sha256Hex } from "./agent-tokens.js";
import type { Env } from "./env.js";
import { isAllowedAuthHeader, validateCustomApiBaseUrl } from "./custom-api-http.js";
import { normalizeOperationList } from "./custom-api-schema.js";
import { deleteOrgSecret, getDecryptedOrgSecret, getOrgSecretMeta, putOrgSecret } from "./org-secrets-store.js";
import { InputError } from "./security.js";

export const CUSTOM_API_SECRET_KIND = "custom-api";
const CAPABILITY_PREFIX = "api:custom:";

type StoreEnv = Pick<Env, "AGENT_AUDIT" | "MODEL_CREDENTIAL_KEY" | "VAULT_KEYRING" | "VAULT_WRITE_V2">;

function randomHex(bytes: number): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return [...buffer].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function customApiCapabilityId(apiId: string, operationId: string): string {
  return `${CAPABILITY_PREFIX}${apiId}:${operationId}`;
}

export function isCustomApiCapabilityId(value: string): boolean {
  return /^api:custom:capi_[a-f0-9]{24}:op_[a-f0-9]{16}$/.test(value);
}

export function customApiToolName(apiId: string, key: string): string {
  return `capi_${apiId.slice(5, 17)}_${key}`;
}

export function isCustomApiToolName(value: string): boolean {
  return /^capi_[a-f0-9]{12}_[a-z][a-z0-9_]{0,39}$/.test(value);
}

function parseAuthConfig(raw: unknown): CustomApiAuthConfig {
  let value: unknown = raw;
  if (typeof raw === "string") { try { value = JSON.parse(raw); } catch { value = {}; } }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const config: CustomApiAuthConfig = {};
  if (typeof record.headerName === "string") config.headerName = record.headerName;
  if (typeof record.queryName === "string") config.queryName = record.queryName;
  if (typeof record.username === "string") config.username = record.username;
  if (typeof record.signatureHeader === "string") config.signatureHeader = record.signatureHeader;
  return config;
}

/** Keep only the settings the scheme uses and check each one. */
export function normalizeAuthConfig(scheme: CustomApiAuthScheme, raw: unknown): CustomApiAuthConfig {
  const given = parseAuthConfig(raw);
  switch (scheme) {
    case "api_key_header": {
      const headerName = (given.headerName ?? "X-API-Key").trim();
      if (!isAllowedAuthHeader(headerName)) throw new InputError("Choose a custom header name for the API key, such as X-API-Key.");
      return { headerName };
    }
    case "api_key_query": {
      const queryName = (given.queryName ?? "api_key").trim();
      if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(queryName)) throw new InputError("The API key query parameter name is not valid.");
      return { queryName };
    }
    case "basic": {
      const username = (given.username ?? "").trim();
      if (!username || username.length > 200 || username.includes(":") || /[\r\n]/.test(username)) {
        throw new InputError("Basic auth needs a user name without a colon.");
      }
      return { username };
    }
    case "hmac_body": {
      const signatureHeader = (given.signatureHeader ?? "X-Signature").trim();
      if (!isAllowedAuthHeader(signatureHeader)) throw new InputError("Choose a custom header name for the signature, such as X-Signature.");
      return { signatureHeader };
    }
    default:
      return {};
  }
}

function normalizeName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name || name.length > 80 || /\p{Cc}/u.test(name)) throw new InputError("Name the API in 1 to 80 characters.");
  return name;
}

function normalizeCredential(raw: unknown): string {
  if (typeof raw !== "string") throw new InputError("The credential must be text.");
  const value = raw.trim();
  if (value.length < 4 || value.length > 8_192 || /\p{Cc}/u.test(value)) {
    throw new InputError("Paste the credential as one line, at least 4 characters.");
  }
  return value;
}

async function operationVersion(input: CustomApiOperationInput): Promise<string> {
  return sha256Hex(JSON.stringify({ method: input.method, pathTemplate: input.pathTemplate, paramsSchema: input.paramsSchema }));
}

function operationRow(row: Record<string, unknown>, apiId: string): CustomApiOperation | null {
  if (typeof row.id !== "string" || typeof row.op_key !== "string" || !isCustomApiMethod(row.method) ||
      typeof row.path_template !== "string" || typeof row.params_schema_json !== "string" || typeof row.version !== "string") return null;
  let paramsSchema: unknown;
  try { paramsSchema = JSON.parse(row.params_schema_json); } catch { return null; }
  if (typeof paramsSchema !== "object" || paramsSchema === null || Array.isArray(paramsSchema)) return null;
  return {
    id: row.id, key: row.op_key, method: row.method, pathTemplate: row.path_template,
    description: typeof row.description === "string" ? row.description : "",
    paramsSchema: paramsSchema as Record<string, unknown>, effect: customApiEffect(row.method),
    toolName: customApiToolName(apiId, row.op_key), capabilityId: customApiCapabilityId(apiId, row.id), version: row.version,
  };
}

async function hydrate(env: StoreEnv, row: Record<string, unknown>): Promise<CustomApiIntegration | null> {
  if (typeof row.id !== "string" || typeof row.org_id !== "string" || typeof row.name !== "string" ||
      typeof row.base_url !== "string" || !isCustomApiAuthScheme(row.auth_scheme) || !Number.isSafeInteger(row.generation)) return null;
  const operations = await env.AGENT_AUDIT.prepare(`SELECT * FROM custom_api_operations WHERE api_id = ? AND org_id = ? ORDER BY op_key LIMIT ?`)
    .bind(row.id, row.org_id, CUSTOM_API_LIMITS.maxOperations).all<Record<string, unknown>>();
  const meta = await getOrgSecretMeta(env, row.org_id, CUSTOM_API_SECRET_KIND, row.id);
  return {
    id: row.id, name: row.name, baseUrl: row.base_url, authScheme: row.auth_scheme,
    authConfig: parseAuthConfig(row.auth_config_json), generation: row.generation as number,
    credential: meta.configured ? { configured: true, ...(meta.last4 ? { last4: meta.last4 } : {}) } : { configured: false },
    operations: (operations.results ?? []).map((item) => operationRow(item, row.id as string)).filter((item): item is CustomApiOperation => item !== null),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  };
}

export async function listCustomApis(env: StoreEnv, orgId: string): Promise<CustomApiIntegration[]> {
  const rows = await env.AGENT_AUDIT.prepare(`SELECT * FROM custom_api_integrations WHERE org_id = ? ORDER BY name LIMIT ?`)
    .bind(orgId, CUSTOM_API_LIMITS.maxApis).all<Record<string, unknown>>();
  const apis = await Promise.all((rows.results ?? []).map((row) => hydrate(env, row)));
  return apis.filter((api): api is CustomApiIntegration => api !== null);
}

export async function getCustomApi(env: StoreEnv, orgId: string, id: string): Promise<CustomApiIntegration | null> {
  const row = await env.AGENT_AUDIT.prepare(`SELECT * FROM custom_api_integrations WHERE id = ? AND org_id = ?`)
    .bind(id, orgId).first<Record<string, unknown>>();
  return row ? hydrate(env, row) : null;
}

/** The Worker-only read of the credential. Never return this from a route. */
export async function readCustomApiSecret(env: StoreEnv, orgId: string, id: string): Promise<string | null> {
  return getDecryptedOrgSecret(env, orgId, CUSTOM_API_SECRET_KIND, id);
}

async function writeOperations(env: StoreEnv, orgId: string, apiId: string, operations: CustomApiOperationInput[], now: number) {
  const existing = await env.AGENT_AUDIT.prepare(`SELECT id, op_key FROM custom_api_operations WHERE api_id = ? AND org_id = ?`)
    .bind(apiId, orgId).all<{ id: string; op_key: string }>();
  const idByKey = new Map((existing.results ?? []).map((row) => [row.op_key, row.id]));
  const keep = new Set(operations.map((operation) => operation.key));
  const statements = [];
  for (const [key, id] of idByKey) {
    if (keep.has(key)) continue;
    statements.push(env.AGENT_AUDIT.prepare(`DELETE FROM custom_api_operations WHERE id = ? AND api_id = ?`).bind(id, apiId));
    statements.push(env.AGENT_AUDIT.prepare(`DELETE FROM employee_tool_levels WHERE org_id = ? AND capability_id = ?`).bind(orgId, customApiCapabilityId(apiId, id)));
  }
  for (const operation of operations) {
    statements.push(env.AGENT_AUDIT.prepare(`INSERT INTO custom_api_operations
      (id, api_id, org_id, op_key, method, path_template, description, params_schema_json, version, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(api_id, op_key) DO UPDATE SET method = excluded.method, path_template = excluded.path_template,
        description = excluded.description, params_schema_json = excluded.params_schema_json, version = excluded.version,
        updated_at = excluded.updated_at`)
      .bind(idByKey.get(operation.key) ?? `op_${randomHex(8)}`, apiId, orgId, operation.key, operation.method, operation.pathTemplate,
        operation.description, JSON.stringify(operation.paramsSchema), await operationVersion(operation), now, now));
  }
  if (statements.length) await env.AGENT_AUDIT.batch(statements);
}

export interface CustomApiWriteInput {
  name?: unknown;
  baseUrl?: unknown;
  authScheme?: unknown;
  authConfig?: unknown;
  /** A new credential; null removes the saved one; undefined keeps it. */
  credential?: unknown;
  operations?: unknown;
}

function translateBaseUrl(raw: unknown): string {
  if (typeof raw !== "string") throw new InputError("Enter the API's base URL, e.g. https://api.example.com/v1.");
  try { return validateCustomApiBaseUrl(raw); } catch (error) {
    throw new InputError(error instanceof Error ? error.message.replace(/endpoint's base URL/g, "API's base URL") : "The base URL is not valid.");
  }
}

export async function createCustomApi(env: StoreEnv, input: { orgId: string; actorId: string } & CustomApiWriteInput): Promise<CustomApiIntegration> {
  const name = normalizeName(input.name);
  const baseUrl = translateBaseUrl(input.baseUrl);
  if (!isCustomApiAuthScheme(input.authScheme)) throw new InputError(`authScheme must be one of ${CUSTOM_API_AUTH_SCHEMES.join(", ")}.`);
  const authScheme = input.authScheme;
  const authConfig = normalizeAuthConfig(authScheme, input.authConfig);
  const operations = input.operations === undefined ? [] : normalizeOperationList(input.operations);
  const credential = input.credential === undefined || input.credential === null || input.credential === "" ? null : normalizeCredential(input.credential);
  if (authScheme !== "none" && !credential) throw new InputError("This auth scheme needs a credential.");
  const count = await env.AGENT_AUDIT.prepare(`SELECT COUNT(*) AS count FROM custom_api_integrations WHERE org_id = ?`).bind(input.orgId).first<{ count: number }>();
  if ((count?.count ?? 0) >= CUSTOM_API_LIMITS.maxApis) throw new InputError(`A workspace can register at most ${CUSTOM_API_LIMITS.maxApis} APIs.`);
  const id = `capi_${randomHex(12)}`;
  const now = Date.now();
  if (credential) await putOrgSecret(env, input.orgId, CUSTOM_API_SECRET_KIND, id, credential);
  try {
    await env.AGENT_AUDIT.prepare(`INSERT INTO custom_api_integrations
      (id, org_id, name, base_url, auth_scheme, auth_config_json, generation, created_by, updated_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`)
      .bind(id, input.orgId, name, baseUrl, authScheme, JSON.stringify(authConfig), input.actorId, input.actorId, now, now).run();
  } catch (error) {
    if (credential) await deleteOrgSecret(env, input.orgId, CUSTOM_API_SECRET_KIND, id);
    if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) throw new InputError("An API with this name already exists.");
    throw error;
  }
  await writeOperations(env, input.orgId, id, operations, now);
  const created = await getCustomApi(env, input.orgId, id);
  if (!created) throw new Error("custom_api_not_saved");
  return created;
}

/**
 * Update an integration. A new base URL, auth setting or credential bumps the
 * generation, which strands every approval frozen against the old one.
 */
export async function updateCustomApi(env: StoreEnv, input: { orgId: string; actorId: string; id: string } & CustomApiWriteInput): Promise<CustomApiIntegration | null> {
  const current = await getCustomApi(env, input.orgId, input.id);
  if (!current) return null;
  const name = input.name === undefined ? current.name : normalizeName(input.name);
  const baseUrl = input.baseUrl === undefined ? current.baseUrl : translateBaseUrl(input.baseUrl);
  if (input.authScheme !== undefined && !isCustomApiAuthScheme(input.authScheme)) {
    throw new InputError(`authScheme must be one of ${CUSTOM_API_AUTH_SCHEMES.join(", ")}.`);
  }
  const authScheme = (input.authScheme ?? current.authScheme) as CustomApiAuthScheme;
  const authConfig = input.authConfig === undefined && authScheme === current.authScheme
    ? current.authConfig : normalizeAuthConfig(authScheme, input.authConfig ?? current.authConfig);
  const operations = input.operations === undefined ? undefined : normalizeOperationList(input.operations);
  const clearCredential = input.credential === null;
  const credential = input.credential === undefined || input.credential === null ? null : normalizeCredential(input.credential);
  const willHaveCredential = credential !== null || (!clearCredential && current.credential.configured);
  if (authScheme !== "none" && !willHaveCredential) throw new InputError("This auth scheme needs a credential.");
  const changed = baseUrl !== current.baseUrl || authScheme !== current.authScheme ||
    JSON.stringify(authConfig) !== JSON.stringify(current.authConfig) || credential !== null || (clearCredential && current.credential.configured);
  const now = Date.now();
  if (credential) await putOrgSecret(env, input.orgId, CUSTOM_API_SECRET_KIND, input.id, credential);
  else if (clearCredential || authScheme === "none") await deleteOrgSecret(env, input.orgId, CUSTOM_API_SECRET_KIND, input.id);
  try {
    await env.AGENT_AUDIT.prepare(`UPDATE custom_api_integrations SET name = ?, base_url = ?, auth_scheme = ?, auth_config_json = ?,
      generation = generation + ?, updated_by = ?, updated_at = ? WHERE id = ? AND org_id = ?`)
      .bind(name, baseUrl, authScheme, JSON.stringify(authConfig), changed ? 1 : 0, input.actorId, now, input.id, input.orgId).run();
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) throw new InputError("An API with this name already exists.");
    throw error;
  }
  if (operations) await writeOperations(env, input.orgId, input.id, operations, now);
  return getCustomApi(env, input.orgId, input.id);
}

/** Delete the integration, its operations, its credential and every per-employee level for it. */
export async function deleteCustomApi(env: StoreEnv, orgId: string, id: string): Promise<boolean> {
  const current = await getCustomApi(env, orgId, id);
  if (!current) return false;
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(`DELETE FROM custom_api_operations WHERE api_id = ? AND org_id = ?`).bind(id, orgId),
    env.AGENT_AUDIT.prepare(`DELETE FROM custom_api_integrations WHERE id = ? AND org_id = ?`).bind(id, orgId),
    env.AGENT_AUDIT.prepare(`DELETE FROM employee_tool_levels WHERE org_id = ? AND capability_id LIKE ?`).bind(orgId, `${CAPABILITY_PREFIX}${id}:%`),
  ]);
  await deleteOrgSecret(env, orgId, CUSTOM_API_SECRET_KIND, id);
  return true;
}

/** Resolve a tool name to its integration and operation, reading current rows. */
export async function findCustomApiOperation(env: StoreEnv, orgId: string, toolName: string): Promise<{ api: CustomApiIntegration; operation: CustomApiOperation } | null> {
  if (!isCustomApiToolName(toolName)) return null;
  for (const api of await listCustomApis(env, orgId)) {
    const operation = api.operations.find((item) => item.toolName === toolName);
    if (operation) return { api, operation };
  }
  return null;
}

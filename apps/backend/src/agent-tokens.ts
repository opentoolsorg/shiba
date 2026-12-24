/**
 * Agent token store (megaplan task 4): per-agent bearer tokens for the
 * `/mcp` gateway (T5), backed by the `AGENT_TOKENS` KV namespace.
 *
 * Storage: the raw token is hashed with SHA-256 and the record lives under
 * `tok_<sha256hex>` — the token itself is never stored, so a KV read (an
 * admin listing, a dumped backup) cannot mint a working bearer. The raw
 * token is returned exactly once by {@link createToken}.
 *
 * Deny-by-default: {@link verifyToken} answers null for malformed, unknown,
 * or revoked tokens — and for a KV outage, which must deny like an unknown
 * token rather than throw a 500 into the `/mcp` handler; {@link requireScope}
 * throws {@link ScopeError} on a missing scope so the gateway can map it to
 * a 403-class JSON-RPC error.
 */
import { randomHex } from "./mailbox-store.js";
import { InputError, redactSecrets } from "./security.js";
import { log } from "./obs/log.js";

export const SCOPES = [
  "gmail:read",
  "email:read",
  "email:draft",
  "email:send",
  "email:delete",
  "memory:read",
  "memory:write",
  "knowledge:read",
  "knowledge:write",
  "tasks:read",
  "tasks:write",
  "runs:read",
  "rooms:read",
  "sandbox:exec",
  "mcp:external",
  "integrations:read",
  "integrations:execute",
  "admin:tokens",
  "api:read",
  "api:write",
  "api:keys:admin",
] as const;
export type Scope = (typeof SCOPES)[number];

/** Public `/api/v1` bearer keys (`shk_…`) — org-scoped, distinct from MCP agent tokens (`shb_…`). */
export const API_KEY_SCOPES: readonly Scope[] = ["api:read", "api:write", "api:keys:admin"];

/** Missing-scope failure — the gateway maps this to a 403-class response. */
export class ScopeError extends Error {
  readonly code = "missing_scope";
  constructor(
    readonly scope: string,
    principal: string,
  ) {
    super(`principal "${principal}" is missing scope "${scope}".`);
    this.name = "ScopeError";
  }
}

/**
 * What KV holds per token. The raw token is deliberately absent — only its
 * SHA-256 (in the key) is needed to find this record again.
 */
export type TokenKind = "agent" | "api_key";

export interface TokenRecord {
  principal: string;
  scopes: Scope[];
  /** Epoch milliseconds. */
  created: number;
  revoked: boolean;
  /** Single-tenant org id; defaults to self-hosted when absent. */
  orgId?: string;
  kind?: TokenKind;
  /** UI label for api_key rows — never a secret. */
  label?: string;
  /** Stable id for list/revoke without the raw bearer (api keys only). */
  keyId?: string;
  /** Epoch ms; absent means no expiry. */
  expiresAt?: number;
  /** Epoch ms of the last use. Only `listApiKeys` fills it, from its own KV key. */
  lastUsedAt?: number;
}

/** Narrow env surface — the KV binding wired in wrangler.jsonc. */
export interface AgentTokensEnv {
  AGENT_TOKENS: KVNamespace;
}

/** Storage key prefix so token records can be listed without a registry. */
export const TOKEN_PREFIX = "tok_";

const TOKEN_ID_BYTES = 8;
const TOKEN_SECRET_BYTES = 24;
// shb_<16-hex id>_<48-hex secret> — verified shape-checked before any KV read.
const TOKEN_RE = /^shb_[0-9a-f]{16}_[0-9a-f]{48}$/;
const API_KEY_RE = /^shk_[0-9a-f]{16}_[0-9a-f]{48}$/;
const DEFAULT_ORG_ID = "self-hosted";
const MAX_PRINCIPAL_LENGTH = 128;

/** SHA-256 hex of a string — WebCrypto, runs in Workers and Node. */
export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** SHA-256 hex of a raw bearer token — the value that keys its record. */
export async function hashToken(rawToken: string): Promise<string> {
  return sha256Hex(rawToken);
}

/** KV key for a raw bearer token: `tok_<sha256(token)>`. */
async function tokenKey(rawToken: string): Promise<string> {
  return `${TOKEN_PREFIX}${await hashToken(rawToken)}`;
}

/** Outside {@link TOKEN_PREFIX}, so a token listing never reads a time stamp as a record. */
function lastUsedKey(keyId: string): string {
  return `api_key_last_used:${keyId}`;
}

/**
 * Shape-check a KV payload. Anything that is not a well-formed record is
 * treated as a miss — a corrupted entry must not mint a working token.
 * Parsing happens here (not KV `type: "json"`, which throws on malformed
 * payloads) so corruption denies cleanly instead of erroring the caller.
 */
function parseRecord(value: unknown): TokenRecord | null {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.principal !== "string" ||
    !Array.isArray(record.scopes) ||
    !record.scopes.every((s) => typeof s === "string") ||
    typeof record.created !== "number" ||
    typeof record.revoked !== "boolean"
  ) {
    return null;
  }
  const out: TokenRecord = {
    principal: record.principal,
    scopes: record.scopes as Scope[],
    created: record.created,
    revoked: record.revoked,
  };
  if (typeof record.orgId === "string" && record.orgId.trim()) out.orgId = record.orgId.trim();
  if (record.kind === "agent" || record.kind === "api_key") out.kind = record.kind;
  if (typeof record.label === "string" && record.label.trim()) out.label = record.label.trim().slice(0, 120);
  if (typeof record.keyId === "string" && record.keyId.trim()) out.keyId = record.keyId.trim().slice(0, 64);
  if (typeof record.expiresAt === "number" && Number.isFinite(record.expiresAt)) out.expiresAt = record.expiresAt;
  return out;
}

export function isApiKeyBearer(bearer: string): boolean {
  return API_KEY_RE.test(bearer);
}

export function orgIdForRecord(record: TokenRecord): string {
  return record.orgId?.trim() || DEFAULT_ORG_ID;
}

/**
 * Listing-safe projection stored as KV key metadata. It intentionally contains
 * only the same non-secret fields as the value record; callers must still read
 * the value for verification and revocation decisions.
 */
function tokenMetadata(record: TokenRecord): TokenRecord {
  return {
    principal: record.principal,
    scopes: [...record.scopes],
    created: record.created,
    revoked: record.revoked,
    ...(record.orgId !== undefined ? { orgId: record.orgId } : {}),
    ...(record.kind !== undefined ? { kind: record.kind } : {}),
    ...(record.label !== undefined ? { label: record.label } : {}),
    ...(record.keyId !== undefined ? { keyId: record.keyId } : {}),
    ...(record.expiresAt !== undefined ? { expiresAt: record.expiresAt } : {}),
  };
}

/**
 * KV read that fails closed: a store outage resolves to `null` (a miss),
 * never a thrown error — auth callers deny instead of surfacing a 500.
 * The warning keeps the outage visible in logs.
 */
async function kvGet(env: AgentTokensEnv, key: string): Promise<string | null> {
  try {
    return await env.AGENT_TOKENS.get(key, { type: "text" });
  } catch (error: unknown) {
    log.warn(
      `agent-tokens: KV get failed: ${redactSecrets(error instanceof Error ? error.message : String(error))}`,
    );
    return null;
  }
}

async function readRecord(env: AgentTokensEnv, rawToken: string): Promise<TokenRecord | null> {
  return parseRecord(await kvGet(env, await tokenKey(rawToken)));
}

/**
 * Mint a new token for `principal`. The full `shb_…` string is returned
 * once and never written anywhere — store it at the caller, lose it, and
 * the only recovery is a fresh token.
 */
export async function createToken(
  env: AgentTokensEnv,
  principal: string,
  scopes: readonly string[],
  nowMs?: number,
  options: { orgId?: string } = {},
): Promise<{ token: string; record: TokenRecord }> {
  const name = principal.trim();
  if (name === "" || name.length > MAX_PRINCIPAL_LENGTH || /\s/.test(name)) {
    throw new InputError("principal must be a non-empty name without whitespace.");
  }
  const unique = [...new Set(scopes)];
  if (unique.length === 0) {
    throw new InputError("a token must grant at least one scope.");
  }
  for (const scope of unique) {
    if (!(SCOPES as readonly string[]).includes(scope)) {
      throw new InputError(`unknown scope "${scope}".`);
    }
  }
  const orgId = options.orgId?.trim();
  if (orgId !== undefined && orgId !== DEFAULT_ORG_ID && !/^team:ws_[a-f0-9]{24}$/.test(orgId)) {
    throw new InputError("orgId must be self-hosted or team:ws_<24 lowercase hex>.");
  }
  const token = `shb_${randomHex(TOKEN_ID_BYTES)}_${randomHex(TOKEN_SECRET_BYTES)}`;
  const record: TokenRecord = {
    principal: name,
    scopes: unique as Scope[],
    created: nowMs ?? Date.now(),
    revoked: false,
    ...(orgId && orgId !== DEFAULT_ORG_ID ? { orgId } : {}),
  };
  await env.AGENT_TOKENS.put(await tokenKey(token), JSON.stringify(record), {
    metadata: tokenMetadata(record),
  });
  return { token, record };
}

/**
 * Resolve a bearer token to its record, or null for a malformed token,
 * an unknown token, a revoked one, or an unreachable store — callers
 * never learn which.
 */
export async function verifyToken(
  env: AgentTokensEnv,
  bearer: string,
): Promise<TokenRecord | null> {
  if (!TOKEN_RE.test(bearer) && !API_KEY_RE.test(bearer)) {
    return null;
  }
  const record = await readRecord(env, bearer);
  if (!record || record.revoked) {
    return null;
  }
  if (record.expiresAt !== undefined && Date.now() >= record.expiresAt) {
    return null;
  }
  if (record.kind === "api_key" && record.keyId) {
    // Never write the record here: KV reads can be old, and the write would undo a revoke.
    try {
      await env.AGENT_TOKENS.put(lastUsedKey(record.keyId), String(Date.now()));
    } catch {
      // Best-effort last-used stamp; auth still succeeds.
    }
  }
  return record;
}

/**
 * Mint an org-scoped public API key (`shk_…`). The plaintext is returned once.
 */
export async function createApiKey(
  env: AgentTokensEnv,
  input: {
    orgId?: string;
    label: string;
    principal: string;
    scopes: readonly string[];
    expiresAt?: number;
    nowMs?: number;
  },
): Promise<{ token: string; record: TokenRecord; keyId: string }> {
  const orgId = (input.orgId?.trim() || DEFAULT_ORG_ID).slice(0, 128);
  const label = input.label.trim().slice(0, 120);
  if (!label) throw new InputError("label is required.");
  const principal = input.principal.trim().slice(0, MAX_PRINCIPAL_LENGTH);
  if (!principal || /\s/.test(principal)) {
    throw new InputError("principal must be a non-empty name without whitespace.");
  }
  const unique = [...new Set(input.scopes)];
  if (unique.length === 0) throw new InputError("an API key must grant at least one scope.");
  for (const scope of unique) {
    if (!(API_KEY_SCOPES as readonly string[]).includes(scope)) {
      throw new InputError(`API keys only support scopes: ${API_KEY_SCOPES.join(", ")}.`);
    }
  }
  const keyId = `key_${randomHex(TOKEN_ID_BYTES)}`;
  const token = `shk_${randomHex(TOKEN_ID_BYTES)}_${randomHex(TOKEN_SECRET_BYTES)}`;
  const record: TokenRecord = {
    principal,
    scopes: unique as Scope[],
    created: input.nowMs ?? Date.now(),
    revoked: false,
    orgId,
    kind: "api_key",
    label,
    keyId,
    ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
  };
  await env.AGENT_TOKENS.put(await tokenKey(token), JSON.stringify(record), {
    metadata: tokenMetadata(record),
  });
  return { token, record, keyId };
}

/** Revoke every live api_key row matching `keyId` in the org (idempotent). */
export async function revokeApiKeyById(
  env: AgentTokensEnv,
  orgId: string,
  keyId: string,
): Promise<boolean> {
  const wantOrg = orgId.trim() || DEFAULT_ORG_ID;
  const wantKey = keyId.trim();
  if (!wantKey) return false;
  let revoked = false;
  let cursor: string | undefined;
  try {
    do {
      const page = await env.AGENT_TOKENS.list({ prefix: TOKEN_PREFIX, cursor });
      for (const key of page.keys) {
        const row = parseRecord(key.metadata) ?? parseRecord(await kvGet(env, key.name));
        if (
          row?.kind === "api_key" &&
          row.keyId === wantKey &&
          orgIdForRecord(row) === wantOrg &&
          !row.revoked
        ) {
          row.revoked = true;
          await env.AGENT_TOKENS.put(key.name, JSON.stringify(row), { metadata: tokenMetadata(row) });
          revoked = true;
        }
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor !== undefined);
  } catch (error: unknown) {
    log.warn(
      `agent-tokens: KV list failed during api key revoke: ${redactSecrets(error instanceof Error ? error.message : String(error))}`,
    );
    return false;
  }
  return revoked;
}

/** The org's API keys, each with the time of its last use. */
export async function listApiKeys(env: AgentTokensEnv, orgId?: string): Promise<TokenRecord[]> {
  const want = (orgId?.trim() || DEFAULT_ORG_ID);
  const keys = (await listTokens(env)).filter(
    (row) => row.kind === "api_key" && orgIdForRecord(row) === want,
  );
  return Promise.all(
    keys.map(async (row) => {
      const lastUsedAt = row.keyId ? Number(await kvGet(env, lastUsedKey(row.keyId))) : 0;
      return lastUsedAt ? { ...row, lastUsedAt } : row;
    }),
  );
}

/**
 * Revoke by raw token: flips `revoked` on the stored record and returns it,
 * or null when the token is malformed/unknown or the store cannot be
 * reached — a failed revoke reports failure, never claims a dead token.
 * Idempotent — revoking an already-revoked token returns the same record
 * without a KV write.
 */
export async function revokeToken(
  env: AgentTokensEnv,
  bearer: string,
): Promise<TokenRecord | null> {
  if (!TOKEN_RE.test(bearer) && !API_KEY_RE.test(bearer)) {
    return null;
  }
  const key = await tokenKey(bearer);
  const record = parseRecord(await kvGet(env, key));
  if (!record) {
    return null;
  }
  if (!record.revoked) {
    record.revoked = true;
    try {
      await env.AGENT_TOKENS.put(key, JSON.stringify(record), {
        metadata: tokenMetadata(record),
      });
    } catch (error: unknown) {
      log.warn(
        `agent-tokens: KV put failed during revoke: ${redactSecrets(error instanceof Error ? error.message : String(error))}`,
      );
      return null;
    }
  }
  return record;
}

/**
 * Every stored record (revoked included), oldest first — admin surface.
 * A store failure mid-pagination warns and returns the records collected
 * so far rather than throwing into the admin route.
 */
export async function listTokens(env: AgentTokensEnv): Promise<TokenRecord[]> {
  const records: TokenRecord[] = [];
  let cursor: string | undefined;
  try {
    do {
      const page = await env.AGENT_TOKENS.list({ prefix: TOKEN_PREFIX, cursor });
      for (const key of page.keys) {
        // Prefer the listing projection written atomically with the value.
        // Legacy rows and malformed metadata retain the older value-read path.
        const record =
          parseRecord(key.metadata) ?? parseRecord(await kvGet(env, key.name));
        if (record) {
          records.push(record);
        }
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor !== undefined);
  } catch (error: unknown) {
    log.warn(
      `agent-tokens: KV list failed: ${redactSecrets(error instanceof Error ? error.message : String(error))}`,
    );
  }
  return records.sort((a, b) => a.created - b.created);
}

export function hasScope(record: TokenRecord | null | undefined, scope: Scope): boolean {
  return record?.scopes.includes(scope) ?? false;
}

/**
 * Throw {@link ScopeError} unless `record` holds `scope` — a null record
 * fails the same way, so an unauthenticated caller cannot widen into a
 * granted principal by accident.
 */
export function requireScope(record: TokenRecord | null, scope: Scope): void {
  if (!hasScope(record, scope)) {
    throw new ScopeError(scope, record?.principal ?? "<unknown>");
  }
}

import { COLLABORATION_CAPABILITIES } from "@shiba/shared";
import { teamsSettings } from "./channels/teams/connection.js";
import { attachMessageV2Metadata } from "./collaboration-mentions.js";
import { humanActorId } from "./collaboration-store.js";
import { ensureCollabV2Migrated } from "./collaboration-v2-store.js";
import type { Env } from "./env.js";
import { randomHex } from "./mailbox-store.js";
import { openSlackSecret, sealSlackSecret } from "./slack-installations-crypto.js";
import { teamsHtmlToCollaboration } from "./teams-sync.js";

type Db = Pick<Env, "AGENT_AUDIT">;
type Fetch = typeof fetch;
type Row = Record<string, unknown>;

const GRAPH_ORIGIN = "https://graph.microsoft.com";
const GRAPH_V1 = `${GRAPH_ORIGIN}/v1.0`;
const LOGIN_HOST = "https://login.microsoftonline.com";
const DEFAULT_REFRESH_SKEW_MS = 5 * 60_000;
const DEFAULT_MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_CHATS_PER_POLL = 25;
const DEFAULT_MAX_CHAT_PAGES_PER_POLL = 2;
const DEFAULT_MAX_LINKS_PER_POLL = 5;
const DEFAULT_MAX_MESSAGE_PAGES_PER_LINK = 2;
const DEFAULT_MAX_MESSAGES_PER_LINK = 100;
const DEFAULT_MAX_MEMBERS_PER_CHAT = 200;
const DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE = 4;
const LIVE_CURSOR_OVERLAP_MS = 2_000;
const EMPTY_CURSOR_LOOKBACK_MS = 15_000;

/** Honest Microsoft Graph v1.0 capability map for the delegated Teams DM lane. */
export const TEAMS_ADVANCED_CAPABILITIES = {
  listChats: {
    status: "supported",
    api: "GET /me/chats",
    scopes: ["Chat.ReadBasic", "Chat.Read", "Chat.ReadWrite"],
    limitations: [
      "Delegated access is available only for work or school accounts, not personal Microsoft accounts.",
      "Paging is bounded at 50 chats per response; chat discovery is repeated because no delegated chat-list delta exists.",
    ],
  },
  listChatMembers: {
    status: "supported",
    api: "GET /chats/{chat-id}/members",
    scopes: ["Chat.ReadBasic", "Chat.Read", "Chat.ReadWrite"],
    limitations: [
      "Membership ids are opaque and members can belong to other tenants.",
      "Federated group-chat member listing is limited by the tenant that initiated the chat.",
    ],
  },
  listChatMessages: {
    status: "supported",
    api: "GET /me/chats/{chat-id}/messages",
    scopes: ["Chat.Read", "Chat.ReadWrite"],
    limitations: [
      "Only descending lastModifiedDateTime or createdDateTime ordering is supported; ascending order is not supported.",
      "A lastModifiedDateTime filter is honored only when ordering by the same property, so this module uses an overlapping polling watermark rather than claiming server delta semantics.",
    ],
  },
  delegatedChatMessageDelta: {
    status: "unsupported",
    api: "GET /users/{id}/chats/getAllMessages/delta",
    scopes: [],
    reason:
      "Microsoft Graph v1.0 exposes chat-message delta only with application permissions (Chat.Read.All or Chat.ReadWrite.All); delegated tokens are documented as not supported. Use per-chat delegated polling instead.",
  },
  deletedMessageDetectionByPolling: {
    status: "partial",
    api: "GET /me/chats/{chat-id}/messages",
    scopes: ["Chat.Read", "Chat.ReadWrite"],
    reason:
      "Microsoft documents that deleted messages are not always returned by all APIs. This lane applies deletes when deletedDateTime is present but does not infer deletion from absence in a bounded page.",
  },
  outboundEdit: {
    status: "supported",
    api: "PATCH /chats/{chat-id}/messages/{message-id}",
    scopes: ["Chat.ReadWrite"],
    limitations: [
      "Microsoft Graph v1.0 documents chatMessage update for the global cloud only; US Government L4/L5 and China operated by 21Vianet are unavailable.",
      "The operation fails for chats containing Skype participants and can be limited by federation, compliance, or sender permissions.",
    ],
  },
  outboundDelete: {
    status: "supported",
    api: "POST /users/{user-id}/chats/{chat-id}/messages/{message-id}/softDelete",
    scopes: ["Chat.ReadWrite"],
    limitations: ["Application permissions are not supported; deletion is a Teams soft delete."],
  },
  outboundReaction: {
    status: "supported",
    api: "POST /chats/{chat-id}/messages/{message-id}/setReaction or /unsetReaction",
    scopes: ["Chat.ReadWrite", "ChatMessage.Send"],
    limitations: ["Application permissions are not supported."],
  },
  inboundHostedContent: {
    status: "supported",
    api: "GET /chats/{chat-id}/messages/{message-id}/hostedContents/{hosted-content-id}/$value",
    scopes: ["Chat.Read", "Chat.ReadWrite"],
    limitations: ["Hosted content retrieval for edited or deleted messages can require ConsistencyLevel: eventual and is unavailable for deleted threads."],
  },
  inboundFileAttachment: {
    status: "conditional",
    api: "GET /shares/{encoded-sharing-url}/driveItem/content",
    scopes: ["Files.Read", "Files.ReadWrite", "Files.Read.All", "Files.ReadWrite.All", "Sites.Read.All", "Sites.ReadWrite.All"],
    limitations: [
      "Teams file attachments live in SharePoint or OneDrive; the reference must be resolvable through the Microsoft Graph shares API and the user must have file access.",
      "Microsoft Graph and SharePoint can return a short-lived preauthenticated redirect. That URL may be used in memory for the server-side download but is never persisted or logged.",
    ],
  },
  outboundAttachment: {
    status: "conditional",
    api: "PUT /me/drive/root:/{path}:/content followed by POST /chats/{chat-id}/messages with a reference attachment",
    scopes: ["Files.ReadWrite", "ChannelMessage.Send or ChatMessage.Send or Chat.ReadWrite"],
    limitations: [
      "Microsoft Graph does not accept arbitrary file bytes directly on POST /chats/{chat-id}/messages; the file must first exist in OneDrive or SharePoint and then be referenced.",
      "This module implements the simple-upload flow only up to its configured byte bound; upload sessions for large files are not implemented.",
      "Microsoft documentation is inconsistent about whether POST /chats uses ChannelMessage.Send or ChatMessage.Send; Chat.ReadWrite is treated as sufficient because it is the documented higher-privilege chat write grant.",
    ],
  },
  meetingChats: {
    status: "supported",
    api: "GET /me/chats and GET /me/chats/{chat-id}/messages",
    scopes: ["Chat.Read", "Chat.ReadWrite"],
    limitations: ["Meeting chats are mirrored only because they are returned as chats for the consenting user; no meeting roster or recording data is synchronized."],
  },
} as const;

export type TeamsAdvancedCapabilityName = keyof typeof TEAMS_ADVANCED_CAPABILITIES;

export class TeamsAdvancedError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "TeamsAdvancedError";
  }
}

export class TeamsGraphError extends Error {
  constructor(
    readonly operation: string,
    readonly status: number,
    readonly graphCode: string | null = null,
    readonly retryAfterMs: number | null = null,
  ) {
    super(`Microsoft Graph ${operation} failed (${status}).`);
    this.name = "TeamsGraphError";
  }
}

const sha256Hex = async (value: string | Uint8Array | ArrayBuffer): Promise<string> => {
  const source = typeof value === "string" ? new TextEncoder().encode(value) : value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(value.slice(0));
  const bytes = new Uint8Array(source.byteLength);
  bytes.set(source);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

const nullable = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
const numberValue = (value: unknown): number => Number(value ?? 0);
const boolValue = (value: unknown): boolean => Number(value) === 1;
const millis = (value: unknown, fallback: number): number => {
  if (typeof value !== "string" || value.length > 64) return fallback;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const hasControlCharacter = (value: string): boolean => [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
const cleanId = (value: unknown, maxLength = 256): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength || hasControlCharacter(trimmed)) return null;
  return trimmed;
};
const escapeHtml = (value: string): string =>
  value.replace(/[&<>]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[character] ?? character);

async function one<T extends Row>(env: Db, sql: string, values: unknown[]): Promise<T | null> {
  return (await env.AGENT_AUDIT.prepare(sql).bind(...values).first<T>()) ?? null;
}

async function all<T extends Row>(env: Db, sql: string, values: unknown[]): Promise<T[]> {
  const rows = await env.AGENT_AUDIT.prepare(sql).bind(...values).all<T>();
  return rows.results ?? [];
}

function stableJson(value: unknown): string {
  const normalize = (input: unknown): unknown => {
    if (input === null || typeof input === "string" || typeof input === "number" || typeof input === "boolean") return input;
    if (Array.isArray(input)) return input.map(normalize);
    if (input && typeof input === "object") {
      return Object.fromEntries(
        Object.entries(input as Record<string, unknown>)
          .filter(([, entry]) => entry !== undefined)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([key, entry]) => [key, normalize(entry)]),
      );
    }
    return null;
  };
  return JSON.stringify(normalize(value));
}

function assertGraphUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new TeamsAdvancedError("teams_graph_url_invalid", "Microsoft Graph returned an invalid continuation URL.", 502);
  }
  if (parsed.origin !== GRAPH_ORIGIN) {
    throw new TeamsAdvancedError("teams_graph_url_untrusted", "Microsoft Graph returned a continuation outside graph.microsoft.com.", 502);
  }
}

async function parseGraphError(response: Response, operation: string): Promise<TeamsGraphError> {
  let graphCode: string | null = null;
  try {
    const body = (await response.clone().json()) as { error?: { code?: unknown } };
    if (typeof body.error?.code === "string" && /^[A-Za-z0-9_.:-]{1,120}$/.test(body.error.code)) graphCode = body.error.code;
  } catch {
    // Error bodies are not propagated; they can contain request-specific URLs or other sensitive echoes.
  }
  const retryHeader = response.headers.get("retry-after");
  const retrySeconds = retryHeader === null ? NaN : Number(retryHeader);
  const retryAfterMs = response.status === 429 && Number.isFinite(retrySeconds) ? Math.max(1, retrySeconds) * 1000 : null;
  return new TeamsGraphError(operation, response.status, graphCode, retryAfterMs);
}

async function graphRequest(
  token: string,
  url: string,
  init: RequestInit,
  fetchImpl: Fetch,
  operation: string,
): Promise<Response> {
  assertGraphUrl(url);
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  if (init.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
  const response = await fetchImpl(url, { ...init, headers, redirect: "manual" });
  if (!response.ok) throw await parseGraphError(response, operation);
  return response;
}

async function graphJson<T>(
  token: string,
  url: string,
  init: RequestInit,
  fetchImpl: Fetch,
  operation: string,
): Promise<T> {
  const response = await graphRequest(token, url, init, fetchImpl, operation);
  try {
    return (await response.json()) as T;
  } catch {
    throw new TeamsAdvancedError("teams_graph_response_invalid", `Microsoft Graph ${operation} returned invalid JSON.`, 502);
  }
}

/** Download endpoints legitimately answer with a redirect to temporary storage; keep that redirect out of error handling. */
async function graphDownloadRequest(token: string, url: string, fetchImpl: Fetch): Promise<Response> {
  assertGraphUrl(url);
  const headers = new Headers();
  headers.set("authorization", `Bearer ${token}`);
  const response = await fetchImpl(url, { method: "GET", headers, redirect: "manual" });
  if (!response.ok && ![301, 302, 303, 307, 308].includes(response.status)) throw await parseGraphError(response, "download attachment");
  return response;
}

function graphMessagesUrl(chatId: string, input: { top?: number; filterLastModifiedAfter?: string } = {}): string {
  const url = new URL(`${GRAPH_V1}/me/chats/${encodeURIComponent(chatId)}/messages`);
  url.searchParams.set("$top", String(Math.min(50, Math.max(1, input.top ?? 50))));
  url.searchParams.set("$orderby", "lastModifiedDateTime desc");
  if (input.filterLastModifiedAfter) {
    url.searchParams.set("$filter", `lastModifiedDateTime gt ${input.filterLastModifiedAfter}`);
  }
  return url.href;
}

function graphChatsUrl(top = 50): string {
  const url = new URL(`${GRAPH_V1}/me/chats`);
  url.searchParams.set("$top", String(Math.min(50, Math.max(1, top))));
  return url.href;
}

/** Scope checker for the delegated grant stored on a sync member account. */
export interface TeamsAdvancedScopeAssessment {
  hasOfflineAccess: boolean;
  hasChatRead: boolean;
  hasChatWrite: boolean;
  canReadChats: boolean;
  canSendMessages: boolean;
  canEditMessages: boolean;
  canDeleteMessages: boolean;
  canReactToMessages: boolean;
  canMirrorHostedContent: boolean;
  canMirrorFileAttachments: boolean;
  canUploadAttachments: boolean;
  reauthorizationRequired: boolean;
  missingScopes: string[];
  remediation: string | null;
}

const scopeSet = (input: readonly string[] | string | null | undefined): Set<string> => {
  const values = Array.isArray(input) ? input : typeof input === "string" ? input.split(/\s+/) : [];
  return new Set(values.map((scope) => scope.trim().toLowerCase()).filter(Boolean));
};
const hasScope = (granted: Set<string>, names: readonly string[]): boolean => names.some((scope) => granted.has(scope.toLowerCase()));

export function assessTeamsAdvancedMemberScopes(scopesInput: readonly string[] | string | null | undefined): TeamsAdvancedScopeAssessment {
  const granted = scopeSet(scopesInput);
  const hasOfflineAccess = hasScope(granted, ["offline_access"]);
  const hasChatRead = hasScope(granted, ["Chat.Read", "Chat.ReadWrite"]);
  const hasChatWrite = hasScope(granted, ["Chat.ReadWrite"]);
  const canSendMessages = hasChatWrite || hasScope(granted, ["ChatMessage.Send", "ChannelMessage.Send", "Group.ReadWrite.All"]);
  const canReactToMessages = hasChatWrite || hasScope(granted, ["ChatMessage.Send"]);
  const hasFileRead = hasScope(granted, ["Files.Read", "Files.ReadWrite", "Files.Read.All", "Files.ReadWrite.All", "Sites.Read.All", "Sites.ReadWrite.All"]);
  const hasFileWrite = hasScope(granted, ["Files.ReadWrite", "Files.ReadWrite.All", "Sites.ReadWrite.All"]);
  const missingScopes: string[] = [];
  if (!hasOfflineAccess) missingScopes.push("offline_access");
  if (!hasChatRead) missingScopes.push("Chat.Read");
  if (!hasChatWrite) missingScopes.push("Chat.ReadWrite");
  return {
    hasOfflineAccess,
    hasChatRead,
    hasChatWrite,
    canReadChats: hasChatRead,
    canSendMessages,
    canEditMessages: hasChatWrite,
    canDeleteMessages: hasChatWrite,
    canReactToMessages,
    canMirrorHostedContent: hasChatRead,
    canMirrorFileAttachments: hasChatRead && hasFileRead,
    canUploadAttachments: canSendMessages && hasFileWrite,
    reauthorizationRequired: missingScopes.length > 0,
    missingScopes,
    remediation:
      missingScopes.length > 0
        ? `Reauthorize the member with offline_access, Chat.Read, and Chat.ReadWrite for full Teams DM sync. Missing: ${missingScopes.join(", ")}.`
        : null,
  };
}

/** Encrypted delegated credential payload. Callers must never place this shape in HTTP responses or logs. */
export interface TeamsDelegatedCredentialPayload {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number | null;
  obtainedAt: number | null;
  scope: string | null;
  tokenType: string | null;
}

export interface TeamsDelegatedCredentialAccount {
  memberAccountId: string;
  tenantId: string;
  workspaceId: string;
  connectionId: string;
  externalUserId: string;
  tokenKeyId: string;
  tokenCipher: string;
}

export interface TeamsSecretCrypto {
  openSecret(
    env: Env,
    scope: { workspaceId: string; subject: string; purpose: string },
    stored: { keyId: string; cipher: string },
  ): Promise<string>;
  sealSecret(
    env: Env,
    scope: { workspaceId: string; subject: string; purpose: string },
    plaintext: string,
  ): Promise<{ keyId: string; cipher: string }>;
}

/** Parent integration seam: the default is the existing Worker keyring helper, with the exact Teams purpose binding. */
export const teamsAdvancedSecretCrypto: TeamsSecretCrypto = {
  openSecret: (env, scope, stored) => openSlackSecret(env, scope, stored),
  sealSecret: (env, scope, plaintext) => sealSlackSecret(env, scope, plaintext),
};

/** The purpose remains fixed to the member's Teams connection and external identity; only the subject is the owning account row. */
export function teamsDelegatedSecretScope(account: Pick<TeamsDelegatedCredentialAccount, "workspaceId" | "memberAccountId" | "connectionId" | "externalUserId">) {
  return {
    workspaceId: account.workspaceId,
    subject: account.memberAccountId,
    purpose: `teams-member:${account.connectionId}:${account.externalUserId}`,
  };
}

const tokenExpiryFromJwt = (token: string): number | null => {
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const encoded = parts[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const padded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=");
    const payload = JSON.parse(atob(padded)) as { exp?: unknown };
    return typeof payload.exp === "number" && Number.isFinite(payload.exp) ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
};

const epochMillis = (value: unknown): number | null => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return value < 10_000_000_000 ? Math.floor(value * 1000) : Math.floor(value);
};

export function parseTeamsDelegatedCredentialPayload(plaintext: string): TeamsDelegatedCredentialPayload {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(plaintext) as Record<string, unknown>;
  } catch {
    throw new TeamsAdvancedError("teams_member_credential_invalid", "Teams member credential payload is unavailable.", 503);
  }
  const accessToken = typeof parsed.accessToken === "string" ? parsed.accessToken : typeof parsed.access_token === "string" ? parsed.access_token : null;
  if (!accessToken || accessToken.length > 16_384) {
    throw new TeamsAdvancedError("teams_member_credential_invalid", "Teams member credential payload is unavailable.", 503);
  }
  const refreshToken =
    typeof parsed.refreshToken === "string" && parsed.refreshToken.length <= 16_384
      ? parsed.refreshToken
      : typeof parsed.refresh_token === "string" && parsed.refresh_token.length <= 16_384
        ? parsed.refresh_token
        : null;
  const obtainedAt = epochMillis(parsed.obtainedAt) ?? epochMillis(parsed.obtained_at);
  const expiresIn = typeof parsed.expiresIn === "number" ? parsed.expiresIn : typeof parsed.expires_in === "number" ? parsed.expires_in : null;
  const expiresAt = epochMillis(parsed.expiresAt) ?? epochMillis(parsed.expires_at) ?? (obtainedAt !== null && expiresIn !== null ? obtainedAt + expiresIn * 1000 : null) ?? tokenExpiryFromJwt(accessToken);
  const scope = typeof parsed.scope === "string" && parsed.scope.length <= 4096 ? parsed.scope : null;
  const tokenType = typeof parsed.tokenType === "string" ? parsed.tokenType : typeof parsed.token_type === "string" ? parsed.token_type : null;
  return { accessToken, refreshToken, expiresAt, obtainedAt, scope, tokenType };
}

export type TeamsDelegatedCredentialResult =
  | {
      status: "current" | "refreshed";
      accessToken: string;
      expiresAt: number | null;
      scopes: string[];
      payload: TeamsDelegatedCredentialPayload;
    }
  | {
      status: "credential_unavailable" | "refresh_unavailable" | "reauthorization_required" | "revoked";
      reason: string;
      retryAfterAt: number | null;
    };

export interface TeamsDelegatedCredentialOptions {
  fetchImpl?: Fetch;
  now?: () => number;
  crypto?: TeamsSecretCrypto;
  refreshSkewMs?: number;
  forceRefresh?: boolean;
  client?: { appId: string; appPassword: string; tenantId: string };
}

async function persistRefreshedTeamsCredential(
  env: Env,
  account: TeamsDelegatedCredentialAccount,
  crypto: TeamsSecretCrypto,
  payload: TeamsDelegatedCredentialPayload,
  now: number,
): Promise<boolean> {
  const sealed = await crypto.sealSecret(env, teamsDelegatedSecretScope(account), JSON.stringify(payload));
  const result = await env.AGENT_AUDIT.prepare(
    `UPDATE sync_member_accounts SET token_key_id=?, token_cipher=?, updated_at=?, dm_last_error=NULL
     WHERE tenant_id=? AND workspace_id=? AND member_account_id=? AND status='active'`,
  )
    .bind(sealed.keyId, sealed.cipher, now, account.tenantId, account.workspaceId, account.memberAccountId)
    .run();
  return Number(result.meta?.changes ?? 0) === 1;
}

/** Open, proactively refresh, and reseal a delegated Teams credential without changing its encryption purpose binding. */
export async function ensureTeamsDelegatedCredential(
  env: Env,
  account: TeamsDelegatedCredentialAccount,
  options: TeamsDelegatedCredentialOptions = {},
): Promise<TeamsDelegatedCredentialResult> {
  const now = options.now?.() ?? Date.now();
  const crypto = options.crypto ?? teamsAdvancedSecretCrypto;
  let payload: TeamsDelegatedCredentialPayload;
  try {
    payload = parseTeamsDelegatedCredentialPayload(await crypto.openSecret(env, teamsDelegatedSecretScope(account), { keyId: account.tokenKeyId, cipher: account.tokenCipher }));
  } catch {
    return { status: "credential_unavailable", reason: "Teams member credential is unavailable; reconnect the member grant.", retryAfterAt: null };
  }
  const expiring = payload.expiresAt !== null && payload.expiresAt <= now + (options.refreshSkewMs ?? DEFAULT_REFRESH_SKEW_MS);
  if (!expiring && !options.forceRefresh) {
    return { status: "current", accessToken: payload.accessToken, expiresAt: payload.expiresAt, scopes: scopeSet(payload.scope).size ? [...scopeSet(payload.scope)] : [], payload };
  }
  if (!payload.refreshToken) {
    if (!expiring && !options.forceRefresh) return { status: "current", accessToken: payload.accessToken, expiresAt: payload.expiresAt, scopes: [], payload };
    return { status: "reauthorization_required", reason: "The Teams delegated grant has no refresh token; reauthorize the member.", retryAfterAt: null };
  }
  const settings = options.client ?? teamsSettings(env);
  if (!settings) return { status: "credential_unavailable", reason: "The Teams application credential is not configured.", retryAfterAt: null };
  const fetchImpl = options.fetchImpl ?? fetch;
  const tokenUrl = `${LOGIN_HOST}/${encodeURIComponent(settings.tenantId)}/oauth2/v2.0/token`;
  let response: Response;
  try {
    response = await fetchImpl(tokenUrl, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: settings.appId,
        client_secret: settings.appPassword,
        grant_type: "refresh_token",
        refresh_token: payload.refreshToken,
        scope: payload.scope ?? "offline_access openid profile Chat.Read Chat.ReadWrite",
      }),
    });
  } catch {
    return { status: "refresh_unavailable", reason: "Microsoft identity platform refresh is temporarily unavailable.", retryAfterAt: null };
  }
  if (!response.ok) {
    let errorCode = "";
    try {
      const body = (await response.json()) as { error?: unknown };
      if (typeof body.error === "string" && /^[A-Za-z0-9_.:-]{1,80}$/.test(body.error)) errorCode = body.error;
    } catch {
      // Microsoft error descriptions are deliberately not copied into storage or results.
    }
    if (errorCode === "invalid_grant" || errorCode === "interaction_required") {
      return { status: "reauthorization_required", reason: "Microsoft rejected the stored Teams refresh grant; reauthorize the member.", retryAfterAt: null };
    }
    const retryAfter = Number(response.headers.get("retry-after") ?? "");
    return {
      status: response.status === 429 || response.status >= 500 ? "refresh_unavailable" : "credential_unavailable",
      reason: response.status === 429 || response.status >= 500 ? "Microsoft identity platform refresh is temporarily unavailable." : "Teams application credential refresh was rejected.",
      retryAfterAt: Number.isFinite(retryAfter) ? now + retryAfter * 1000 : null,
    };
  }
  let body: { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; scope?: unknown; token_type?: unknown };
  try {
    body = (await response.json()) as typeof body;
  } catch {
    return { status: "refresh_unavailable", reason: "Microsoft identity platform returned an invalid refresh response.", retryAfterAt: null };
  }
  if (typeof body.access_token !== "string" || !body.access_token) {
    return { status: "refresh_unavailable", reason: "Microsoft identity platform returned an incomplete refresh response.", retryAfterAt: null };
  }
  const expiresIn = typeof body.expires_in === "number" && Number.isFinite(body.expires_in) ? body.expires_in : 3600;
  const nextPayload: TeamsDelegatedCredentialPayload = {
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : payload.refreshToken,
    expiresAt: now + Math.max(1, expiresIn) * 1000,
    obtainedAt: now,
    scope: typeof body.scope === "string" && body.scope ? body.scope : payload.scope,
    tokenType: typeof body.token_type === "string" ? body.token_type : payload.tokenType,
  };
  if (!await persistRefreshedTeamsCredential(env, account, crypto, nextPayload, now)) {
    return { status: "revoked", reason: "The Teams member grant was disconnected while the token was being refreshed.", retryAfterAt: null };
  }
  return {
    status: "refreshed",
    accessToken: nextPayload.accessToken,
    expiresAt: nextPayload.expiresAt,
    scopes: scopeSet(nextPayload.scope).size ? [...scopeSet(nextPayload.scope)] : [],
    payload: nextPayload,
  };
}

export interface TeamsDmLifecycleInput {
  tenantId: string;
  workspaceId: string;
  userId: string;
  now?: number;
}

export async function grantTeamsDmConsent(env: Db, input: TeamsDmLifecycleInput): Promise<boolean> {
  const now = input.now ?? Date.now();
  const result = await env.AGENT_AUDIT.prepare(
    `UPDATE sync_member_accounts SET dm_opt_in=1, dm_consent_at=?, dm_revoked_at=NULL, dm_last_error=NULL, updated_at=?
     WHERE tenant_id=? AND workspace_id=? AND provider='teams' AND user_id=? AND status='active'`,
  )
    .bind(now, now, input.tenantId, input.workspaceId, input.userId)
    .run();
  return Number(result.meta?.changes ?? 0) === 1;
}

export async function pauseTeamsDmLinksForMember(env: Db, memberAccountId: string, now: number, error = "Teams DM consent revoked."): Promise<number> {
  const result = await env.AGENT_AUDIT.prepare(
    "UPDATE sync_dm_links SET state='paused', last_error=?, updated_at=? WHERE member_account_id=? AND active=1 AND state<>'unlinked'",
  )
    .bind(error, now, memberAccountId)
    .run();
  return Number(result.meta?.changes ?? 0);
}

export async function revokeTeamsDmConsent(env: Db, input: TeamsDmLifecycleInput): Promise<boolean> {
  const now = input.now ?? Date.now();
  const account = await one<{ member_account_id: string }>(
    env,
    "SELECT member_account_id FROM sync_member_accounts WHERE tenant_id=? AND workspace_id=? AND provider='teams' AND user_id=?",
    [input.tenantId, input.workspaceId, input.userId],
  );
  if (!account) return false;
  const memberAccountId = String(account.member_account_id);
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      `UPDATE sync_member_accounts SET dm_opt_in=0, dm_revoked_at=?, dm_poll_cursor=NULL, dm_last_error=?, updated_at=?
       WHERE tenant_id=? AND workspace_id=? AND provider='teams' AND user_id=?`,
    ).bind(now, "Teams DM consent revoked.", now, input.tenantId, input.workspaceId, input.userId),
    env.AGENT_AUDIT.prepare(
      "UPDATE sync_dm_links SET state='paused', last_error=?, updated_at=? WHERE member_account_id=? AND active=1 AND state<>'unlinked'",
    ).bind("Teams DM consent revoked.", now, memberAccountId),
    env.AGENT_AUDIT.prepare(
      "UPDATE sync_outbound_operations SET status='blocked', error=?, updated_at=? WHERE member_account_id=? AND status IN ('pending','sending')",
    ).bind("Teams DM consent revoked.", now, memberAccountId),
  ]);
  return true;
}

function consentWhereSql(alias: string): string {
  return `${alias}.status='active' AND ${alias}.dm_opt_in=1 AND ${alias}.dm_consent_at IS NOT NULL AND ${alias}.dm_revoked_at IS NULL AND ${alias}.token_cipher IS NOT NULL AND ${alias}.token_key_id IS NOT NULL`;
}

export async function pauseTeamsDmLink(env: Db, tenantId: string, workspaceId: string, dmLinkId: string, now = Date.now(), error: string | null = null): Promise<boolean> {
  const result = await env.AGENT_AUDIT.prepare(
    "UPDATE sync_dm_links SET state='paused', last_error=?, updated_at=? WHERE tenant_id=? AND workspace_id=? AND dm_link_id=? AND active=1 AND state<>'unlinked'",
  )
    .bind(error, now, tenantId, workspaceId, dmLinkId)
    .run();
  return Number(result.meta?.changes ?? 0) === 1;
}

export async function resumeTeamsDmLink(env: Db, tenantId: string, workspaceId: string, dmLinkId: string, now = Date.now()): Promise<boolean> {
  const result = await env.AGENT_AUDIT.prepare(
    `UPDATE sync_dm_links SET state=CASE WHEN history_complete=1 THEN 'syncing' ELSE 'history' END, last_error=NULL, updated_at=?
     WHERE tenant_id=? AND workspace_id=? AND dm_link_id=? AND active=1 AND state='paused'
       AND EXISTS (SELECT 1 FROM sync_member_accounts a WHERE a.member_account_id=sync_dm_links.member_account_id AND ${consentWhereSql("a")})`,
  )
    .bind(now, tenantId, workspaceId, dmLinkId)
    .run();
  return Number(result.meta?.changes ?? 0) === 1;
}

export interface TeamsDmExternalMember {
  externalUserId: string;
  displayName: string | null;
  tenantId?: string | null;
}

export interface TeamsDmLinkIdentity {
  dmLinkId: string;
  roomId: string;
  dmKey: string;
}

export async function teamsDmLinkIdentity(tenantId: string, workspaceId: string, memberAccountId: string, externalConversationId: string): Promise<TeamsDmLinkIdentity> {
  const digest = await sha256Hex(["teams-dm", tenantId, workspaceId, memberAccountId, externalConversationId].join(":"));
  return {
    dmLinkId: `sdml_${digest.slice(0, 32)}`,
    roomId: `dm_teams_${digest.slice(8, 40)}`,
    dmKey: `teamsdm:${digest.slice(0, 48)}`,
  };
}

/** sync_message_map has no member-account key; DM rows use this member-scoped conversation key to permit per-member private copies. */
export function teamsDmMessageMapScope(memberAccountId: string, externalConversationId: string): string {
  return `dm:${memberAccountId}:${externalConversationId}`;
}

export async function teamsDmMessageId(tenantId: string, workspaceId: string, memberAccountId: string, externalConversationId: string, externalMessageId: string): Promise<string> {
  const digest = await sha256Hex(["teams-dm-message", tenantId, workspaceId, memberAccountId, externalConversationId, externalMessageId].join(":"));
  return `tdmmsg_${digest.slice(0, 32)}`;
}

function externalSyntheticUserId(tenantHint: string, externalUserId: string): string {
  return `teams:${tenantHint}:${externalUserId}`;
}

function externalActorId(dmLinkId: string, externalUserId: string): string {
  return `teamsdm:${dmLinkId}:${externalUserId}`;
}

async function upsertTeamsIdentity(env: Db, input: {
  tenantId: string;
  workspaceId: string;
  connectionId: string;
  externalUserId: string;
  shibaUserId?: string | null;
  displayName?: string | null;
  now: number;
}): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO sync_identities (tenant_id,workspace_id,provider,connection_id,external_user_id,shiba_user_id,display_name,avatar_url,updated_at)
     VALUES (?,?,?,?,?,?,?,NULL,?)
     ON CONFLICT(tenant_id,workspace_id,provider,connection_id,external_user_id)
     DO UPDATE SET shiba_user_id=COALESCE(excluded.shiba_user_id,sync_identities.shiba_user_id),display_name=COALESCE(excluded.display_name,sync_identities.display_name),updated_at=excluded.updated_at`,
  )
    .bind(input.tenantId, input.workspaceId, "teams", input.connectionId, input.externalUserId, input.shibaUserId ?? null, input.displayName ?? null, input.now)
    .run();
}

async function ensureExternalTeamsMembership(env: Db, input: {
  tenantId: string;
  workspaceId: string;
  connectionId: string;
  dmLinkId: string;
  roomId: string;
  externalWorkspaceId: string;
  externalUserId: string;
  displayName: string | null;
  tenantHint?: string | null;
  now: number;
}): Promise<{ userId: string; actorId: string; displayName: string }> {
  const tenantHint = cleanId(input.tenantHint, 128) ?? input.externalWorkspaceId;
  const userId = externalSyntheticUserId(tenantHint, input.externalUserId);
  const actorId = externalActorId(input.dmLinkId, input.externalUserId);
  const displayName = input.displayName ?? `Teams user ${input.externalUserId}`;
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
     VALUES (?,?,?,?,?,?, 'human','member','active','["room.read"]',NULL,?)
     ON CONFLICT(tenant_id,workspace_id,room_id,actor_id) DO UPDATE SET display_name=excluded.display_name,status='active',removed_at=NULL`,
  )
    .bind(input.tenantId, input.workspaceId, input.roomId, userId, displayName, actorId, input.now)
    .run();
  await upsertTeamsIdentity(env, {
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    connectionId: input.connectionId,
    externalUserId: input.externalUserId,
    displayName,
    now: input.now,
  });
  return { userId, actorId, displayName };
}

export interface EnsureTeamsDmLinkInput {
  tenantId: string;
  workspaceId: string;
  connectionId: string;
  memberAccountId: string;
  userId: string;
  userDisplayName?: string | null;
  externalWorkspaceId: string;
  externalConversationId: string;
  externalConversationName?: string | null;
  externalMembers?: readonly TeamsDmExternalMember[];
  now?: number;
}

export type EnsureTeamsDmLinkResult =
  | { status: "created" | "existing"; dmLinkId: string; roomId: string }
  | { status: "inactive" | "blocked"; dmLinkId: string | null; roomId: string | null; reason: string };

/** Create the deterministic private DM room and sync link. Only the consenting Shiba member receives a real membership. */
export async function ensureTeamsDmLink(env: Db, input: EnsureTeamsDmLinkInput): Promise<EnsureTeamsDmLinkResult> {
  const now = input.now ?? Date.now();
  const externalConversationId = cleanId(input.externalConversationId);
  if (!externalConversationId) throw new TeamsAdvancedError("teams_dm_conversation_invalid", "Teams conversation id is invalid.", 400);
  const member = await one<Row>(
    env,
    "SELECT * FROM sync_member_accounts WHERE tenant_id=? AND workspace_id=? AND member_account_id=? AND provider='teams'",
    [input.tenantId, input.workspaceId, input.memberAccountId],
  );
  const consenting = member && member.status === "active" && Number(member.dm_opt_in) === 1 && member.dm_consent_at !== null && member.dm_revoked_at === null;
  const identity = await teamsDmLinkIdentity(input.tenantId, input.workspaceId, input.memberAccountId, externalConversationId);
  if (!consenting) return { status: "blocked", dmLinkId: null, roomId: null, reason: "Active Teams DM member consent is required before a private room is created." };
  const existing = await one<Row>(env, "SELECT * FROM sync_dm_links WHERE dm_link_id=?", [identity.dmLinkId]);
  if (existing && Number(existing.active) === 1) return { status: "existing", dmLinkId: identity.dmLinkId, roomId: String(existing.room_id) };
  if (existing) return { status: "inactive", dmLinkId: identity.dmLinkId, roomId: String(existing.room_id), reason: "This Teams conversation was previously unlinked and is not automatically recreated." };

  await ensureCollabV2Migrated(env);
  const title = (input.externalConversationName ?? "Teams private chat").slice(0, 120);
  const ownerActor = humanActorId(input.userId);
  const ownerCapabilities = JSON.stringify(COLLABORATION_CAPABILITIES);
  const statements = [
    env.AGENT_AUDIT.prepare(
      `INSERT OR IGNORE INTO collaboration_rooms (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at,kind,is_private,dm_key)
       VALUES (?,?,?,?,?,?,?,'dm',1,?)`,
    ).bind(identity.roomId, input.tenantId, input.workspaceId, title, "private", input.userId, now, identity.dmKey),
    env.AGENT_AUDIT.prepare(
      `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
       VALUES (?,?,?,?,?,?, 'human','owner','active',?,NULL,?)
       ON CONFLICT(tenant_id,workspace_id,room_id,actor_id) DO UPDATE SET status='active',removed_at=NULL,display_name=excluded.display_name`,
    ).bind(input.tenantId, input.workspaceId, identity.roomId, input.userId, input.userDisplayName ?? input.userId, ownerActor, ownerCapabilities, now),
  ];
  const externalSelf = String(member.external_user_id);
  const externalMembers = input.externalMembers ?? [];
  for (const external of externalMembers.slice(0, DEFAULT_MAX_MEMBERS_PER_CHAT)) {
    const externalUserId = cleanId(external.externalUserId, 128);
    if (!externalUserId || externalUserId === externalSelf) continue;
    const userId = externalSyntheticUserId(cleanId(external.tenantId, 128) ?? input.externalWorkspaceId, externalUserId);
    const actorId = externalActorId(identity.dmLinkId, externalUserId);
    statements.push(
      env.AGENT_AUDIT.prepare(
        `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
         VALUES (?,?,?,?,?,?, 'human','member','active','["room.read"]',NULL,?)
         ON CONFLICT(tenant_id,workspace_id,room_id,actor_id) DO UPDATE SET display_name=excluded.display_name,status='active',removed_at=NULL`,
      ).bind(input.tenantId, input.workspaceId, identity.roomId, userId, external.displayName ?? `Teams user ${externalUserId}`, actorId, now),
    );
  }
  statements.push(
    env.AGENT_AUDIT.prepare(
      `INSERT OR IGNORE INTO sync_dm_links
       (dm_link_id,tenant_id,workspace_id,provider,connection_id,member_account_id,user_id,external_conversation_id,external_conversation_name,room_id,state,active,history_percent,history_complete,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?, 'history',1,0,0,?,?)`,
    ).bind(
      identity.dmLinkId,
      input.tenantId,
      input.workspaceId,
      "teams",
      input.connectionId,
      input.memberAccountId,
      input.userId,
      externalConversationId,
      input.externalConversationName ?? null,
      identity.roomId,
      now,
      now,
    ),
  );
  const results = await env.AGENT_AUDIT.batch(statements);
  await upsertTeamsIdentity(env, {
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    connectionId: input.connectionId,
    externalUserId: externalSelf,
    shibaUserId: input.userId,
    displayName: input.userDisplayName ?? input.userId,
    now,
  });
  for (const external of externalMembers.slice(0, DEFAULT_MAX_MEMBERS_PER_CHAT)) {
    const externalUserId = cleanId(external.externalUserId, 128);
    if (!externalUserId || externalUserId === externalSelf) continue;
    await upsertTeamsIdentity(env, {
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      connectionId: input.connectionId,
      externalUserId,
      displayName: external.displayName,
      now,
    });
  }
  const linkChanges = Number(results[results.length - 1]?.meta?.changes ?? 0);
  return { status: linkChanges === 1 ? "created" : "existing", dmLinkId: identity.dmLinkId, roomId: identity.roomId };
}

export interface TeamsGraphConversationMember {
  id?: string;
  userId?: string;
  displayName?: string;
  email?: string;
  tenantId?: string;
  roles?: string[];
  "@odata.type"?: string;
}

export interface TeamsGraphChat {
  id?: string;
  chatType?: string;
  topic?: string | null;
  createdDateTime?: string;
  lastUpdatedDateTime?: string;
  members?: TeamsGraphConversationMember[];
}

export interface TeamsGraphAttachment {
  id?: string;
  contentType?: string;
  contentUrl?: string | null;
  content?: string | null;
  name?: string | null;
  thumbnailUrl?: string | null;
}

export interface TeamsGraphReaction {
  user?: { id?: string; displayName?: string | null; tenantId?: string | null };
  reactionType?: string;
  createdDateTime?: string;
}

export interface TeamsGraphHostedContent {
  id?: string;
  contentBytes?: string | null;
  contentType?: string | null;
}

export interface TeamsGraphDmMessage {
  id?: string;
  chatId?: string | null;
  messageType?: string;
  createdDateTime?: string;
  lastModifiedDateTime?: string;
  lastEditedDateTime?: string | null;
  deletedDateTime?: string | null;
  replyToId?: string | null;
  body?: { contentType?: string; content?: string };
  from?: { user?: { id?: string; displayName?: string | null; tenantId?: string | null } };
  attachments?: TeamsGraphAttachment[];
  hostedContents?: TeamsGraphHostedContent[];
  reactions?: TeamsGraphReaction[];
}

interface LinkContext {
  link: Row;
  member: Row;
  connectionStatus: string;
}

async function loadLinkContext(env: Db, dmLinkId: string): Promise<LinkContext | null> {
  const row = await one<Row>(
    env,
    `SELECT l.*, a.external_workspace_id AS account_external_workspace_id, a.external_user_id AS account_external_user_id,
       a.user_id AS account_user_id, a.status AS account_status, a.dm_opt_in AS account_dm_opt_in,
       a.dm_consent_at AS account_dm_consent_at, a.dm_revoked_at AS account_dm_revoked_at,
       a.scopes_json AS account_scopes_json, c.status AS connection_status
     FROM sync_dm_links l
     JOIN sync_member_accounts a ON a.member_account_id=l.member_account_id
     JOIN sync_connections c ON c.connection_id=l.connection_id
     WHERE l.dm_link_id=?`,
    [dmLinkId],
  );
  if (!row) return null;
  return {
    link: row,
    member: row,
    connectionStatus: String(row.connection_status ?? ""),
  };
}

function linkContextActive(context: LinkContext): boolean {
  const row = context.link;
  return (
    Number(row.active) === 1 &&
    !["paused", "error", "unlinked"].includes(String(row.state)) &&
    context.connectionStatus === "connected" &&
    row.account_status === "active" &&
    Number(row.account_dm_opt_in) === 1 &&
    row.account_dm_consent_at !== null &&
    row.account_dm_revoked_at === null
  );
}

async function mappedTeamsDmMessage(env: Db, tenantId: string, workspaceId: string, memberAccountId: string, chatId: string, externalMessageId: string) {
  return one<Row>(
    env,
    "SELECT * FROM sync_message_map WHERE tenant_id=? AND workspace_id=? AND provider='teams' AND external_channel_id=? AND external_message_id=?",
    [tenantId, workspaceId, teamsDmMessageMapScope(memberAccountId, chatId), externalMessageId],
  );
}

async function recordTeamsDmMap(env: Db, input: {
  tenantId: string;
  workspaceId: string;
  connectionId: string;
  dmLinkId: string;
  memberAccountId: string;
  chatId: string;
  externalMessageId: string;
  externalThreadId: string | null;
  externalUserId: string | null;
  roomId: string;
  messageId: string;
  direction: "inbound" | "outbound";
  now: number;
}): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `INSERT OR IGNORE INTO sync_message_map
     (tenant_id,workspace_id,provider,connection_id,link_id,external_channel_id,external_message_id,external_thread_ts,external_user_id,room_id,message_id,direction,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  )
    .bind(
      input.tenantId,
      input.workspaceId,
      "teams",
      input.connectionId,
      input.dmLinkId,
      teamsDmMessageMapScope(input.memberAccountId, input.chatId),
      input.externalMessageId,
      input.externalThreadId,
      input.externalUserId,
      input.roomId,
      input.messageId,
      input.direction,
      input.now,
      input.now,
    )
    .run();
}

async function syncIdentityMapForConnection(env: Db, tenantId: string, workspaceId: string, connectionId: string) {
  const rows = await all<Row>(env, "SELECT external_user_id,shiba_user_id,display_name FROM sync_identities WHERE tenant_id=? AND workspace_id=? AND provider='teams' AND connection_id=?", [tenantId, workspaceId, connectionId]);
  return new Map(rows.map((row) => [String(row.external_user_id), { shibaUserId: nullable(row.shiba_user_id), displayName: nullable(row.display_name) }]));
}

async function reconcileTeamsDmReactions(env: Db, context: LinkContext, externalMessage: TeamsGraphDmMessage, roomMessageId: string, now: number): Promise<number> {
  if (!Object.hasOwn(externalMessage, "reactions") || !Array.isArray(externalMessage.reactions)) return 0;
  const tenantId = String(context.link.tenant_id);
  const workspaceId = String(context.link.workspace_id);
  const connectionId = String(context.link.connection_id);
  const dmLinkId = String(context.link.dm_link_id);
  const roomId = String(context.link.room_id);
  const externalWorkspaceId = String(context.link.account_external_workspace_id);
  const desired = new Map<string, { userId: string; externalUserId: string; emoji: string; displayName: string | null; tenantHint: string | null }>();
  for (const reaction of externalMessage.reactions.slice(0, 200)) {
    const externalUserId = cleanId(reaction.user?.id, 128);
    const emoji = typeof reaction.reactionType === "string" ? reaction.reactionType.slice(0, 64) : "";
    if (!externalUserId || !emoji) continue;
    const tenantHint = cleanId(reaction.user?.tenantId, 128) ?? externalWorkspaceId;
    const userId = externalSyntheticUserId(tenantHint, externalUserId);
    desired.set(`${userId}\n${emoji}`, {
      userId,
      externalUserId,
      emoji,
      displayName: reaction.user?.displayName ?? null,
      tenantHint,
    });
  }
  let changed = 0;
  for (const item of desired.values()) {
    await ensureExternalTeamsMembership(env, {
      tenantId,
      workspaceId,
      connectionId,
      dmLinkId,
      roomId,
      externalWorkspaceId,
      externalUserId: item.externalUserId,
      displayName: item.displayName,
      tenantHint: item.tenantHint,
      now,
    });
    const inserted = await env.AGENT_AUDIT.prepare(
      "INSERT OR IGNORE INTO collaboration_reactions (tenant_id,workspace_id,room_id,message_id,user_id,emoji,created_at) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(tenantId, workspaceId, roomId, roomMessageId, item.userId, item.emoji, now)
      .run();
    changed += Number(inserted.meta?.changes ?? 0);
  }
  const existing = await all<Row>(
    env,
    "SELECT user_id,emoji FROM collaboration_reactions WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id=? AND user_id LIKE 'teams:%'",
    [tenantId, workspaceId, roomId, roomMessageId],
  );
  for (const row of existing) {
    const key = `${String(row.user_id)}\n${String(row.emoji)}`;
    if (desired.has(key)) continue;
    const deleted = await env.AGENT_AUDIT.prepare(
      "DELETE FROM collaboration_reactions WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id=? AND user_id=? AND emoji=?",
    )
      .bind(tenantId, workspaceId, roomId, roomMessageId, String(row.user_id), String(row.emoji))
      .run();
    changed += Number(deleted.meta?.changes ?? 0);
  }
  return changed;
}

export type TeamsDmMessageIngestResult = {
  status: "created" | "updated" | "deleted" | "duplicate" | "ignored" | "blocked";
  messageId: string | null;
  reactionsChanged: number;
  reason?: string;
};

/** Idempotently ingest one Teams chat message, current edit state, tombstone, and reaction projection. */
export async function ingestTeamsDmMessage(env: Db, dmLinkId: string, externalMessage: TeamsGraphDmMessage, deps: { now?: () => number } = {}): Promise<TeamsDmMessageIngestResult> {
  const now = deps.now?.() ?? Date.now();
  const context = await loadLinkContext(env, dmLinkId);
  if (!context) return { status: "ignored", messageId: null, reactionsChanged: 0, reason: "Teams DM link not found." };
  if (!linkContextActive(context)) return { status: "blocked", messageId: null, reactionsChanged: 0, reason: "Teams DM consent, connection, or link is not active." };
  const externalMessageId = cleanId(externalMessage.id, 256);
  const chatId = String(context.link.external_conversation_id);
  if (!externalMessageId || (externalMessage.chatId && externalMessage.chatId !== chatId)) {
    return { status: "ignored", messageId: null, reactionsChanged: 0, reason: "Teams message identity does not belong to this chat." };
  }
  const tenantId = String(context.link.tenant_id);
  const workspaceId = String(context.link.workspace_id);
  const roomId = String(context.link.room_id);
  const memberAccountId = String(context.link.member_account_id);
  const connectionId = String(context.link.connection_id);
  const mapped = await mappedTeamsDmMessage(env, tenantId, workspaceId, memberAccountId, chatId, externalMessageId);
  if (externalMessage.deletedDateTime) {
    if (!mapped) return { status: "duplicate", messageId: null, reactionsChanged: 0 };
    const roomMessageId = String(mapped.message_id);
    if (mapped.deleted_at === null) {
      await env.AGENT_AUDIT.batch([
        env.AGENT_AUDIT.prepare("UPDATE collaboration_messages SET body='', edited_at=? WHERE tenant_id=? AND workspace_id=? AND message_id=?").bind(now, tenantId, workspaceId, roomMessageId),
        env.AGENT_AUDIT.prepare("UPDATE sync_message_map SET deleted_at=?, updated_at=? WHERE tenant_id=? AND workspace_id=? AND provider='teams' AND external_channel_id=? AND external_message_id=?").bind(
          now,
          now,
          tenantId,
          workspaceId,
          teamsDmMessageMapScope(memberAccountId, chatId),
          externalMessageId,
        ),
        env.AGENT_AUDIT.prepare("UPDATE sync_attachments SET status='deleted', updated_at=? WHERE tenant_id=? AND workspace_id=? AND dm_link_id=? AND external_message_id=? AND direction='inbound'").bind(now, tenantId, workspaceId, dmLinkId, externalMessageId),
      ]);
      return { status: "deleted", messageId: roomMessageId, reactionsChanged: 0 };
    }
    return { status: "duplicate", messageId: roomMessageId, reactionsChanged: 0 };
  }
  if (externalMessage.messageType && externalMessage.messageType !== "message") {
    return { status: "ignored", messageId: null, reactionsChanged: 0, reason: "Teams system/control messages are not mirrored." };
  }
  const externalUserId = cleanId(externalMessage.from?.user?.id, 128);
  if (!externalUserId) return { status: "ignored", messageId: null, reactionsChanged: 0, reason: "Teams message has no user author." };
  const identities = await syncIdentityMapForConnection(env, tenantId, workspaceId, connectionId);
  if (!identities.has(externalUserId)) {
    identities.set(externalUserId, { shibaUserId: null, displayName: externalMessage.from?.user?.displayName ?? null });
  }
  const body = teamsHtmlToCollaboration(externalMessage.body?.content ?? "", identities);
  if (mapped) {
    const roomMessageId = String(mapped.message_id);
    const current = await one<{ body: string }>(env, "SELECT body FROM collaboration_messages WHERE tenant_id=? AND workspace_id=? AND message_id=?", [tenantId, workspaceId, roomMessageId]);
    const editedAt = externalMessage.lastEditedDateTime ? millis(externalMessage.lastEditedDateTime, now) : now;
    let changed = false;
    if (current && current.body !== body) {
      await env.AGENT_AUDIT.prepare("UPDATE collaboration_messages SET body=?, edited_at=? WHERE tenant_id=? AND workspace_id=? AND message_id=?")
        .bind(body, editedAt, tenantId, workspaceId, roomMessageId)
        .run();
      changed = true;
    } else if (externalMessage.lastEditedDateTime) {
      await env.AGENT_AUDIT.prepare("UPDATE collaboration_messages SET edited_at=? WHERE tenant_id=? AND workspace_id=? AND message_id=? AND COALESCE(edited_at,0)<?")
        .bind(editedAt, tenantId, workspaceId, roomMessageId, editedAt)
        .run();
    }
    const reactionsChanged = await reconcileTeamsDmReactions(env, context, externalMessage, roomMessageId, now);
    return { status: changed || reactionsChanged > 0 ? "updated" : "duplicate", messageId: roomMessageId, reactionsChanged };
  }

  const externalWorkspaceId = String(context.link.account_external_workspace_id);
  let senderUserId: string;
  let senderActorId: string;
  if (externalUserId === String(context.link.account_external_user_id)) {
    senderUserId = String(context.link.account_user_id);
    senderActorId = humanActorId(senderUserId);
  } else {
    const author = await ensureExternalTeamsMembership(env, {
      tenantId,
      workspaceId,
      connectionId,
      dmLinkId,
      roomId,
      externalWorkspaceId,
      externalUserId,
      displayName: externalMessage.from?.user?.displayName ?? null,
      tenantHint: externalMessage.from?.user?.tenantId ?? null,
      now,
    });
    senderUserId = author.userId;
    senderActorId = author.actorId;
  }
  let threadRootMessageId: string | null = null;
  if (externalMessage.replyToId) {
    const root = await mappedTeamsDmMessage(env, tenantId, workspaceId, memberAccountId, chatId, externalMessage.replyToId);
    threadRootMessageId = root ? String(root.message_id) : null;
  }
  const roomMessageId = await teamsDmMessageId(tenantId, workspaceId, memberAccountId, chatId, externalMessageId);
  const createdAt = millis(externalMessage.createdDateTime, now);
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      `INSERT OR IGNORE INTO collaboration_messages (tenant_id,workspace_id,room_id,message_id,sender_user_id,sender_actor_id,sender_kind,body,created_at)
       VALUES (?,?,?,?,?,?, 'human',?,?)`,
    ).bind(tenantId, workspaceId, roomId, roomMessageId, senderUserId, senderActorId, body, createdAt),
    env.AGENT_AUDIT.prepare(
      `INSERT OR IGNORE INTO sync_message_map
       (tenant_id,workspace_id,provider,connection_id,link_id,external_channel_id,external_message_id,external_thread_ts,external_user_id,room_id,message_id,direction,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      tenantId,
      workspaceId,
      "teams",
      connectionId,
      dmLinkId,
      teamsDmMessageMapScope(memberAccountId, chatId),
      externalMessageId,
      externalMessage.replyToId ?? null,
      externalUserId,
      roomId,
      roomMessageId,
      "inbound",
      now,
      now,
    ),
  ]);
  const inserted = await one<{ message_id: string }>(env, "SELECT message_id FROM collaboration_messages WHERE tenant_id=? AND workspace_id=? AND message_id=?", [tenantId, workspaceId, roomMessageId]);
  if (!inserted) return { status: "duplicate", messageId: roomMessageId, reactionsChanged: 0 };
  await attachMessageV2Metadata(env, { tenantId, workspaceId, userId: senderUserId }, { roomId, messageId: roomMessageId, threadRootMessageId }).catch(() => {});
  if (threadRootMessageId) {
    await env.AGENT_AUDIT.prepare("UPDATE collaboration_messages SET thread_root_id=? WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id=?")
      .bind(threadRootMessageId, tenantId, workspaceId, roomId, roomMessageId)
      .run();
  }
  const reactionsChanged = await reconcileTeamsDmReactions(env, context, externalMessage, roomMessageId, now);
  return { status: "created", messageId: roomMessageId, reactionsChanged };
}

export interface TeamsAttachmentMirrorSummary {
  mirrored: number;
  skipped: number;
  failed: number;
  boundedOmissions: number;
  reasons: string[];
}

interface AttachmentCandidate {
  externalFileId: string;
  fileName: string;
  mime: string;
  kind: "reference" | "hosted";
  contentUrl: string | null;
  hostedContentId: string | null;
}

const safeFileName = (value: string | null | undefined, fallback: string): string => {
  const candidate = [...(value ?? fallback)].map((character) => character === "\\" || character === "/" || hasControlCharacter(character) ? "_" : character).join("").trim();
  return (candidate || fallback).slice(0, 160);
};
const safeMime = (value: string | null | undefined): string => {
  const candidate = (value ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,80}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,80}$/.test(candidate) ? candidate : "application/octet-stream";
};

async function readBoundedResponseBytes(response: Response, maxBytes: number): Promise<{ bytes: Uint8Array; tooLarge: boolean }> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return { bytes: new Uint8Array(), tooLarge: true };
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    return { bytes: new Uint8Array(buffer), tooLarge: buffer.byteLength > maxBytes };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      const chunk = part.value instanceof Uint8Array ? part.value : new Uint8Array(part.value);
      total += chunk.byteLength;
      if (total > maxBytes) return { bytes: new Uint8Array(), tooLarge: true };
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, tooLarge: false };
}

function safeRedirectUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".local")) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

async function downloadWithOptionalRedirect(
  initialResponse: Response,
  fetchImpl: Fetch,
  maxBytes: number,
): Promise<{ response: Response | null; failure: string | null }> {
  if (initialResponse.ok) return { response: initialResponse, failure: null };
  if (![301, 302, 303, 307, 308].includes(initialResponse.status)) return { response: null, failure: `Download failed (${initialResponse.status}).` };
  const redirectUrl = safeRedirectUrl(initialResponse.headers.get("location"));
  if (!redirectUrl) return { response: null, failure: "Download redirect was not safe." };
  // The redirect target can be a short-lived preauthenticated URL. It stays in memory only:
  // no Authorization header is sent to it and the value is never returned, persisted, or logged.
  try {
    const redirected = await fetchImpl(redirectUrl, { method: "GET", redirect: "manual" });
    if (!redirected.ok) return { response: null, failure: `Download failed (${redirected.status}).` };
    return { response: redirected, failure: null };
  } catch {
    return { response: null, failure: "Download redirect could not be fetched." };
  }
}

function encodeSharingUrl(url: string): string {
  const bytes = new TextEncoder().encode(url);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `u!${btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}`;
}

async function upsertAttachmentRow(env: Db, input: {
  tenantId: string;
  workspaceId: string;
  connectionId: string;
  dmLinkId: string;
  roomId: string;
  messageId: string;
  externalMessageId: string;
  candidate: AttachmentCandidate;
  now: number;
}): Promise<Row | null> {
  const digest = await sha256Hex(["teams-attachment", input.tenantId, input.workspaceId, input.dmLinkId, input.externalMessageId, input.candidate.externalFileId].join(":"));
  const attachmentId = `satt_${digest.slice(0, 32)}`;
  const existing = await one<Row>(env, "SELECT * FROM sync_attachments WHERE tenant_id=? AND workspace_id=? AND provider='teams' AND external_message_id=? AND external_file_id=?", [
    input.tenantId,
    input.workspaceId,
    input.externalMessageId,
    input.candidate.externalFileId,
  ]);
  if (existing) return existing;
  await env.AGENT_AUDIT.prepare(
    `INSERT OR IGNORE INTO sync_attachments
     (attachment_id,tenant_id,workspace_id,provider,connection_id,link_id,dm_link_id,room_id,message_id,direction,external_message_id,external_file_id,file_name,mime,size_bytes,sha256,r2_key,status,error,created_at,updated_at)
     VALUES (?,?,?,?,?,NULL,?,?,?,?,?,?,?,?,0,NULL,NULL,'pending',NULL,?,?)`,
  )
    .bind(
      attachmentId,
      input.tenantId,
      input.workspaceId,
      "teams",
      input.connectionId,
      input.dmLinkId ?? null,
      input.roomId,
      input.messageId,
      "inbound",
      input.externalMessageId,
      input.candidate.externalFileId,
      input.candidate.fileName,
      input.candidate.mime,
      input.now,
      input.now,
    )
    .run();
  return one<Row>(env, "SELECT * FROM sync_attachments WHERE attachment_id=?", [attachmentId]);
}

async function finishAttachmentRow(env: Db, attachmentId: string, patch: { status: "mirrored" | "skipped" | "failed"; error: string | null; sizeBytes?: number; sha256?: string | null; r2Key?: string | null; mime?: string; now: number }): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    "UPDATE sync_attachments SET status=?, error=?, size_bytes=?, sha256=?, r2_key=?, mime=?, updated_at=? WHERE attachment_id=?",
  )
    .bind(patch.status, patch.error, patch.sizeBytes ?? 0, patch.sha256 ?? null, patch.r2Key ?? null, patch.mime ?? "application/octet-stream", patch.now, attachmentId)
    .run();
}

/** Mirror bounded hosted/file attachment bytes into private R2 without persisting content or download URLs. */
export async function mirrorTeamsDmAttachments(
  env: Db,
  dmLinkId: string,
  externalMessage: TeamsGraphDmMessage,
  roomMessageId: string,
  accessToken: string,
  deps: {
    fetchImpl?: Fetch;
    now?: () => number;
    r2?: R2Bucket;
    maxAttachmentsPerMessage?: number;
    maxAttachmentBytes?: number;
  } = {},
): Promise<TeamsAttachmentMirrorSummary> {
  const now = deps.now?.() ?? Date.now();
  const context = await loadLinkContext(env, dmLinkId);
  if (!context || !linkContextActive(context) || !cleanId(externalMessage.id)) return { mirrored: 0, skipped: 0, failed: 0, boundedOmissions: 0, reasons: ["Teams DM link is not active."] };
  const fetchImpl = deps.fetchImpl ?? fetch;
  const maxAttachments = deps.maxAttachmentsPerMessage ?? DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE;
  const maxBytes = deps.maxAttachmentBytes ?? DEFAULT_MAX_ATTACHMENT_BYTES;
  const candidates: AttachmentCandidate[] = [];
  for (const attachment of (externalMessage.attachments ?? []).filter((item) => item.contentType === "reference" || item.contentUrl)) {
    const id = cleanId(attachment.id, 256) ?? `attachment-${candidates.length + 1}`;
    candidates.push({
      externalFileId: `ref:${id}`,
      fileName: safeFileName(attachment.name, `teams-attachment-${candidates.length + 1}`),
      mime: attachment.contentType && attachment.contentType !== "reference" ? safeMime(attachment.contentType) : "application/octet-stream",
      kind: "reference",
      contentUrl: typeof attachment.contentUrl === "string" ? attachment.contentUrl : null,
      hostedContentId: null,
    });
  }
  let hosted = Array.isArray(externalMessage.hostedContents) ? externalMessage.hostedContents : [];
  const mayHaveHosted = hosted.length > 0 || /hostedContents\//i.test(externalMessage.body?.content ?? "");
  if (hosted.length === 0 && mayHaveHosted) {
    try {
      const listed = await graphJson<{ value?: TeamsGraphHostedContent[] }>(
        accessToken,
        `${GRAPH_V1}/chats/${encodeURIComponent(String(context.link.external_conversation_id))}/messages/${encodeURIComponent(String(externalMessage.id))}/hostedContents`,
        { method: "GET" },
        fetchImpl,
        "list hosted content",
      );
      hosted = listed.value ?? [];
    } catch {
      hosted = [];
    }
  }
  for (const item of hosted) {
    const id = cleanId(item.id, 512);
    if (!id) continue;
    candidates.push({
      externalFileId: `hosted:${id}`,
      fileName: `teams-hosted-content-${(await sha256Hex(id)).slice(0, 10)}`,
      mime: safeMime(item.contentType),
      kind: "hosted",
      contentUrl: null,
      hostedContentId: id,
    });
  }
  const summary: TeamsAttachmentMirrorSummary = { mirrored: 0, skipped: 0, failed: 0, boundedOmissions: Math.max(0, candidates.length - maxAttachments), reasons: [] };
  const scopes = (() => {
    try {
      return JSON.parse(String(context.link.account_scopes_json ?? "[]")) as string[];
    } catch {
      return [];
    }
  })();
  const assessment = assessTeamsAdvancedMemberScopes(scopes);
  const r2 = deps.r2 ?? (env as Partial<Env>).ATTACHMENTS;
  for (const candidate of candidates.slice(0, maxAttachments)) {
    const externalMessageId = String(externalMessage.id);
    const row = await upsertAttachmentRow(env, {
      tenantId: String(context.link.tenant_id),
      workspaceId: String(context.link.workspace_id),
      connectionId: String(context.link.connection_id),
      dmLinkId,
      roomId: String(context.link.room_id),
      messageId: roomMessageId,
      externalMessageId,
      candidate,
      now,
    });
    if (!row) continue;
    if (["mirrored", "deleted"].includes(String(row.status))) {
      if (String(row.status) === "mirrored") summary.mirrored += 1;
      continue;
    }
    const attachmentId = String(row.attachment_id);
    if (!r2) {
      await finishAttachmentRow(env, attachmentId, { status: "skipped", error: "Private attachment storage is not configured.", mime: candidate.mime, now });
      summary.skipped += 1;
      summary.reasons.push("Private attachment storage is not configured.");
      continue;
    }
    if (candidate.kind === "reference" && !assessment.canMirrorFileAttachments) {
      await finishAttachmentRow(env, attachmentId, { status: "skipped", error: "Mirroring this Teams file requires delegated Chat.Read plus Files.Read (or a documented broader file read scope); reauthorize to enable it.", mime: candidate.mime, now });
      summary.skipped += 1;
      summary.reasons.push("Teams file attachment mirroring requires a delegated file read scope.");
      continue;
    }
    if (candidate.kind === "hosted" && !assessment.canMirrorHostedContent) {
      await finishAttachmentRow(env, attachmentId, { status: "skipped", error: "Mirroring hosted Teams content requires delegated Chat.Read or Chat.ReadWrite.", mime: candidate.mime, now });
      summary.skipped += 1;
      summary.reasons.push("Hosted Teams content mirroring requires chat read scope.");
      continue;
    }
    if (candidate.kind === "reference" && !candidate.contentUrl) {
      await finishAttachmentRow(env, attachmentId, { status: "skipped", error: "Microsoft Graph did not expose server-side content for this attachment reference.", mime: candidate.mime, now });
      summary.skipped += 1;
      summary.reasons.push("Teams attachment reference has no server-side downloadable content.");
      continue;
    }
    try {
      const downloadUrl = candidate.kind === "hosted"
        ? `${GRAPH_V1}/chats/${encodeURIComponent(String(context.link.external_conversation_id))}/messages/${encodeURIComponent(externalMessageId)}/hostedContents/${encodeURIComponent(candidate.hostedContentId ?? "")}/$value`
        : `${GRAPH_V1}/shares/${encodeSharingUrl(candidate.contentUrl ?? "")}/driveItem/content`;
      const initial = await graphDownloadRequest(accessToken, downloadUrl, fetchImpl);
      const downloaded = await downloadWithOptionalRedirect(initial, fetchImpl, maxBytes);
      if (!downloaded.response) {
        await finishAttachmentRow(env, attachmentId, { status: "skipped", error: downloaded.failure ?? "Attachment bytes were unavailable.", mime: candidate.mime, now });
        summary.skipped += 1;
        summary.reasons.push(downloaded.failure ?? "Attachment bytes were unavailable.");
        continue;
      }
      const bounded = await readBoundedResponseBytes(downloaded.response, maxBytes);
      if (bounded.tooLarge) {
        await finishAttachmentRow(env, attachmentId, { status: "skipped", error: `Attachment exceeds the ${maxBytes}-byte mirror limit.`, mime: candidate.mime, now });
        summary.skipped += 1;
        summary.reasons.push("Attachment exceeds the configured byte limit.");
        continue;
      }
      const sha256 = await sha256Hex(bounded.bytes);
      const mime = safeMime(downloaded.response.headers.get("content-type") ?? candidate.mime);
      const namespace = await sha256Hex(`${context.link.tenant_id}:${context.link.workspace_id}:${dmLinkId}`);
      const r2Key = `teams-sync/${namespace}/${sha256}`;
      await r2.put(r2Key, bounded.bytes, { sha256, httpMetadata: { contentType: mime } });
      await finishAttachmentRow(env, attachmentId, {
        status: "mirrored",
        error: null,
        sizeBytes: bounded.bytes.byteLength,
        sha256,
        r2Key,
        mime,
        now,
      });
      summary.mirrored += 1;
    } catch (error) {
      const transient = error instanceof TeamsGraphError && (error.status === 429 || error.status >= 500);
      await finishAttachmentRow(env, attachmentId, {
        status: transient ? "failed" : "skipped",
        error: transient ? "Microsoft Graph attachment download is temporarily unavailable." : "Microsoft Graph did not provide authorized attachment bytes.",
        mime: candidate.mime,
        now,
      });
      if (transient) summary.failed += 1;
      else summary.skipped += 1;
      summary.reasons.push(transient ? "Attachment download is temporarily unavailable." : "Attachment bytes were not available through Microsoft Graph.");
    }
  }
  summary.reasons = [...new Set(summary.reasons)].slice(0, 5);
  return summary;
}

interface LiveCursor {
  watermark: string;
  pendingNext: string | null;
}

function parseLiveCursor(value: unknown): LiveCursor | null {
  if (typeof value !== "string" || !value) return null;
  if (value.startsWith("{")) {
    try {
      const parsed = JSON.parse(value) as { watermark?: unknown; pendingNext?: unknown };
      if (typeof parsed.watermark === "string" && Date.parse(parsed.watermark)) {
        return { watermark: parsed.watermark, pendingNext: typeof parsed.pendingNext === "string" && parsed.pendingNext ? parsed.pendingNext : null };
      }
    } catch {
      return null;
    }
  }
  return Date.parse(value) ? { watermark: value, pendingNext: null } : null;
}

function encodeLiveCursor(cursor: LiveCursor): string {
  return JSON.stringify({ v: 1, watermark: cursor.watermark, pendingNext: cursor.pendingNext });
}

export interface TeamsDmLinkPollSummary {
  dmLinkId: string;
  status: "completed" | "partial" | "blocked" | "error";
  messagesCreated: number;
  messagesUpdated: number;
  messagesDeleted: number;
  duplicates: number;
  reactionsChanged: number;
  attachmentsMirrored: number;
  attachmentsSkipped: number;
  attachmentsFailed: number;
  historyComplete: boolean;
  hasMoreLive: boolean;
  hasMoreHistory: boolean;
  error: string | null;
}

async function updateLinkAfterPoll(env: Db, dmLinkId: string, patch: {
  state?: "syncing" | "history" | "catching-up" | "paused" | "error";
  liveCursor?: string | null;
  historyCursor?: string | null;
  historyComplete?: boolean;
  retryAfterAt?: number | null;
  lastEventAt?: number | null;
  lastPolledAt: number;
  lastError?: string | null;
}): Promise<void> {
  const current = await one<Row>(env, "SELECT * FROM sync_dm_links WHERE dm_link_id=?", [dmLinkId]);
  if (!current) return;
  const historyComplete = patch.historyComplete ?? boolValue(current.history_complete);
  const state = patch.state ?? (historyComplete ? "syncing" : "catching-up");
  await env.AGENT_AUDIT.prepare(
    `UPDATE sync_dm_links SET state=?, live_cursor=?, history_cursor=?, history_percent=?, history_complete=?, retry_after_at=?, last_event_at=?, last_polled_at=?, last_error=?, updated_at=? WHERE dm_link_id=?`,
  )
    .bind(
      state,
      patch.liveCursor === undefined ? nullable(current.live_cursor) : patch.liveCursor,
      patch.historyCursor === undefined ? nullable(current.history_cursor) : patch.historyCursor,
      historyComplete ? 100 : Math.max(numberValue(current.history_percent), 50),
      historyComplete ? 1 : 0,
      patch.retryAfterAt === undefined ? nullable(current.retry_after_at) : patch.retryAfterAt,
      patch.lastEventAt === undefined ? nullable(current.last_event_at) : patch.lastEventAt,
      patch.lastPolledAt,
      patch.lastError === undefined ? nullable(current.last_error) : patch.lastError,
      patch.lastPolledAt,
      dmLinkId,
    )
    .run();
}

async function processGraphMessagePage(
  env: Db,
  context: LinkContext,
  messages: TeamsGraphDmMessage[],
  accessToken: string,
  summary: TeamsDmLinkPollSummary,
  deps: { fetchImpl: Fetch; now: () => number; r2?: R2Bucket; maxAttachmentBytes?: number },
): Promise<string | null> {
  let maxLastModified: string | null = null;
  for (const message of messages) {
    if (summary.messagesCreated + summary.messagesUpdated + summary.messagesDeleted + summary.duplicates >= DEFAULT_MAX_MESSAGES_PER_LINK) break;
    if (message.chatId && message.chatId !== String(context.link.external_conversation_id)) continue;
    const ingested = await ingestTeamsDmMessage(env, String(context.link.dm_link_id), message, { now: deps.now });
    if (ingested.status === "created") summary.messagesCreated += 1;
    else if (ingested.status === "updated") summary.messagesUpdated += 1;
    else if (ingested.status === "deleted") summary.messagesDeleted += 1;
    else if (ingested.status === "duplicate") summary.duplicates += 1;
    summary.reactionsChanged += ingested.reactionsChanged;
    if (ingested.messageId && !message.deletedDateTime) {
      const attachments = await mirrorTeamsDmAttachments(env, String(context.link.dm_link_id), message, ingested.messageId, accessToken, {
        fetchImpl: deps.fetchImpl,
        now: deps.now,
        r2: deps.r2,
        maxAttachmentBytes: deps.maxAttachmentBytes,
      });
      summary.attachmentsMirrored += attachments.mirrored;
      summary.attachmentsSkipped += attachments.skipped;
      summary.attachmentsFailed += attachments.failed;
    }
    const modified = message.lastModifiedDateTime ?? message.createdDateTime;
    if (modified && (!maxLastModified || Date.parse(modified) > Date.parse(maxLastModified))) maxLastModified = modified;
  }
  return maxLastModified;
}

async function pollLinkWithCredential(
  env: Db,
  context: LinkContext,
  accessToken: string,
  deps: {
    fetchImpl: Fetch;
    now: () => number;
    r2?: R2Bucket;
    maxMessagePagesPerLink?: number;
    maxAttachmentBytes?: number;
  },
): Promise<TeamsDmLinkPollSummary> {
  const now = deps.now();
  const dmLinkId = String(context.link.dm_link_id);
  const summary: TeamsDmLinkPollSummary = {
    dmLinkId,
    status: "completed",
    messagesCreated: 0,
    messagesUpdated: 0,
    messagesDeleted: 0,
    duplicates: 0,
    reactionsChanged: 0,
    attachmentsMirrored: 0,
    attachmentsSkipped: 0,
    attachmentsFailed: 0,
    historyComplete: boolValue(context.link.history_complete),
    hasMoreLive: false,
    hasMoreHistory: false,
    error: null,
  };
  if (!linkContextActive(context)) {
    summary.status = "blocked";
    summary.error = "Teams DM consent, connection, or link is not active.";
    return summary;
  }
  const chatId = String(context.link.external_conversation_id);
  const pageBudget = Math.max(1, deps.maxMessagePagesPerLink ?? DEFAULT_MAX_MESSAGE_PAGES_PER_LINK);
  let pagesUsed = 0;
  let liveCursor = parseLiveCursor(context.link.live_cursor);
  let historyCursor = nullable(context.link.history_cursor);
  let newestEventAt: number | null = null;
  try {
    if (liveCursor) {
      let requestUrl = liveCursor.pendingNext;
      if (!requestUrl) {
        const watermarkMs = Date.parse(liveCursor.watermark);
        const after = new Date(Math.max(0, watermarkMs - LIVE_CURSOR_OVERLAP_MS)).toISOString();
        requestUrl = graphMessagesUrl(chatId, { filterLastModifiedAfter: after });
      }
      let maxSeen: string | null = null;
      while (requestUrl && pagesUsed < pageBudget) {
        const page: { value?: TeamsGraphDmMessage[]; "@odata.nextLink"?: string } = await graphJson<{ value?: TeamsGraphDmMessage[]; "@odata.nextLink"?: string }>(accessToken, requestUrl, { method: "GET" }, deps.fetchImpl, "list Teams chat messages");
        pagesUsed += 1;
        const pageMax = await processGraphMessagePage(env, context, page.value ?? [], accessToken, summary, deps);
        if (pageMax && (!maxSeen || Date.parse(pageMax) > Date.parse(maxSeen))) maxSeen = pageMax;
        requestUrl = page["@odata.nextLink"] ?? null;
      }
      if (maxSeen && Date.parse(maxSeen) > Date.parse(liveCursor.watermark)) liveCursor.watermark = maxSeen;
      liveCursor.pendingNext = requestUrl;
      summary.hasMoreLive = requestUrl !== null;
      if (requestUrl) summary.status = "partial";
    }

    if (!summary.hasMoreLive && (!summary.historyComplete || !liveCursor) && pagesUsed < pageBudget) {
      const requestUrl = historyCursor ?? graphMessagesUrl(chatId);
      const page = await graphJson<{ value?: TeamsGraphDmMessage[]; "@odata.nextLink"?: string }>(accessToken, requestUrl, { method: "GET" }, deps.fetchImpl, "backfill Teams chat messages");
      pagesUsed += 1;
      const pageMax = await processGraphMessagePage(env, context, page.value ?? [], accessToken, summary, deps);
      historyCursor = page["@odata.nextLink"] ?? null;
      if (!liveCursor) {
        liveCursor = {
          watermark: pageMax ?? new Date(now - EMPTY_CURSOR_LOOKBACK_MS).toISOString(),
          pendingNext: null,
        };
      } else if (pageMax && Date.parse(pageMax) > Date.parse(liveCursor.watermark)) {
        liveCursor.watermark = pageMax;
      }
      if (!historyCursor) summary.historyComplete = true;
    }
    summary.hasMoreHistory = historyCursor !== null && !summary.historyComplete;
    if (summary.hasMoreHistory) summary.status = "partial";
    if (summary.messagesCreated + summary.messagesUpdated + summary.messagesDeleted > 0) newestEventAt = now;
    await updateLinkAfterPoll(env, dmLinkId, {
      state: summary.historyComplete ? "syncing" : "catching-up",
      liveCursor: liveCursor ? encodeLiveCursor(liveCursor) : null,
      historyCursor,
      historyComplete: summary.historyComplete,
      retryAfterAt: null,
      lastEventAt: newestEventAt,
      lastPolledAt: now,
      lastError: null,
    });
    return summary;
  } catch (error) {
    const retryAfterMs = error instanceof TeamsGraphError ? error.retryAfterMs : null;
    summary.status = "error";
    summary.error = error instanceof TeamsGraphError ? error.message : "Teams DM polling failed.";
    await updateLinkAfterPoll(env, dmLinkId, {
      state: "error",
      liveCursor: liveCursor ? encodeLiveCursor(liveCursor) : nullable(context.link.live_cursor),
      historyCursor,
      historyComplete: summary.historyComplete,
      retryAfterAt: retryAfterMs === null ? null : now + retryAfterMs,
      lastPolledAt: now,
      lastError: summary.error,
    });
    return summary;
  }
}

/** Poll one existing DM link with a fresh delegated credential. */
export async function pollTeamsDmLink(env: Env, dmLinkId: string, deps: {
  fetchImpl?: Fetch;
  now?: () => number;
  crypto?: TeamsSecretCrypto;
  r2?: R2Bucket;
  maxMessagePagesPerLink?: number;
  maxAttachmentBytes?: number;
} = {}): Promise<TeamsDmLinkPollSummary> {
  const context = await loadLinkContext(env, dmLinkId);
  if (!context) {
    return {
      dmLinkId,
      status: "blocked",
      messagesCreated: 0,
      messagesUpdated: 0,
      messagesDeleted: 0,
      duplicates: 0,
      reactionsChanged: 0,
      attachmentsMirrored: 0,
      attachmentsSkipped: 0,
      attachmentsFailed: 0,
      historyComplete: false,
      hasMoreLive: false,
      hasMoreHistory: false,
      error: "Teams DM link not found.",
    };
  }
  const account = {
    memberAccountId: String(context.link.member_account_id),
    tenantId: String(context.link.tenant_id),
    workspaceId: String(context.link.workspace_id),
    connectionId: String(context.link.connection_id),
    externalUserId: String(context.link.account_external_user_id),
    tokenKeyId: String(context.link.token_key_id ?? ""),
    tokenCipher: String(context.link.token_cipher ?? ""),
  };
  // The joined row does not select token fields from the member account under those names; query them explicitly.
  const memberSecret = await one<Row>(env, "SELECT token_key_id,token_cipher FROM sync_member_accounts WHERE member_account_id=?", [account.memberAccountId]);
  account.tokenKeyId = String(memberSecret?.token_key_id ?? "");
  account.tokenCipher = String(memberSecret?.token_cipher ?? "");
  if (!account.tokenKeyId || !account.tokenCipher) {
    return { ...await pollLinkUnavailable(env, context, "Teams member credential is unavailable."), dmLinkId };
  }
  const credential = await ensureTeamsDelegatedCredential(env, account, { fetchImpl: deps.fetchImpl, now: deps.now, crypto: deps.crypto });
  if (!("accessToken" in credential)) {
    return { ...await pollLinkUnavailable(env, context, credential.reason), dmLinkId };
  }
  return pollLinkWithCredential(env, context, credential.accessToken, {
    fetchImpl: deps.fetchImpl ?? fetch,
    now: deps.now ?? Date.now,
    r2: deps.r2,
    maxMessagePagesPerLink: deps.maxMessagePagesPerLink,
    maxAttachmentBytes: deps.maxAttachmentBytes,
  });
}

async function pollLinkUnavailable(env: Db, context: LinkContext, reason: string): Promise<TeamsDmLinkPollSummary> {
  const now = Date.now();
  const dmLinkId = String(context.link.dm_link_id);
  await updateLinkAfterPoll(env, dmLinkId, { state: "error", lastPolledAt: now, lastError: reason });
  return {
    dmLinkId,
    status: "blocked",
    messagesCreated: 0,
    messagesUpdated: 0,
    messagesDeleted: 0,
    duplicates: 0,
    reactionsChanged: 0,
    attachmentsMirrored: 0,
    attachmentsSkipped: 0,
    attachmentsFailed: 0,
    historyComplete: boolValue(context.link.history_complete),
    hasMoreLive: false,
    hasMoreHistory: false,
    error: reason,
  };
}

export interface TeamsDmMemberPollSummary {
  memberAccountId: string;
  status: "completed" | "partial" | "blocked" | "error";
  chatsDiscovered: number;
  linksCreated: number;
  linksPolled: number;
  messagesCreated: number;
  messagesUpdated: number;
  messagesDeleted: number;
  duplicates: number;
  reactionsChanged: number;
  attachmentsMirrored: number;
  attachmentsSkipped: number;
  attachmentsFailed: number;
  hasMoreChats: boolean;
  errors: string[];
  linkResults: TeamsDmLinkPollSummary[];
}

function chatMemberList(members: TeamsGraphConversationMember[] | undefined): TeamsDmExternalMember[] {
  return (members ?? [])
    .map((member) => ({
      externalUserId: cleanId(member.userId, 128) ?? "",
      displayName: typeof member.displayName === "string" ? member.displayName.slice(0, 160) : null,
      tenantId: typeof member.tenantId === "string" ? member.tenantId.slice(0, 128) : null,
    }))
    .filter((member) => member.externalUserId);
}

async function listChatMembers(token: string, chatId: string, fetchImpl: Fetch): Promise<TeamsDmExternalMember[]> {
  const response = await graphJson<{ value?: TeamsGraphConversationMember[] }>(
    token,
    `${GRAPH_V1}/chats/${encodeURIComponent(chatId)}/members`,
    { method: "GET" },
    fetchImpl,
    "list Teams chat members",
  );
  return chatMemberList(response.value).slice(0, DEFAULT_MAX_MEMBERS_PER_CHAT);
}

function conversationTitle(chat: TeamsGraphChat, members: readonly TeamsDmExternalMember[], selfExternalUserId: string): string {
  if (typeof chat.topic === "string" && chat.topic.trim()) return `Teams chat: ${chat.topic.trim().slice(0, 80)}`;
  const names = members.filter((member) => member.externalUserId !== selfExternalUserId && member.displayName).map((member) => member.displayName).slice(0, 3);
  return names.length > 0 ? `Teams chat with ${names.join(", ")}`.slice(0, 120) : "Teams private chat";
}

/** Poll chat discovery and due per-chat cursors for one explicitly opted-in active member. */
export async function pollTeamsDmMember(env: Env, input: {
  tenantId: string;
  workspaceId: string;
  memberAccountId: string;
}, deps: {
  fetchImpl?: Fetch;
  now?: () => number;
  crypto?: TeamsSecretCrypto;
  r2?: R2Bucket;
  maxChatsPerPoll?: number;
  maxChatPagesPerPoll?: number;
  maxLinksPerPoll?: number;
  maxMessagePagesPerLink?: number;
  maxAttachmentBytes?: number;
} = {}): Promise<TeamsDmMemberPollSummary> {
  const now = deps.now?.() ?? Date.now();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const summary: TeamsDmMemberPollSummary = {
    memberAccountId: input.memberAccountId,
    status: "completed",
    chatsDiscovered: 0,
    linksCreated: 0,
    linksPolled: 0,
    messagesCreated: 0,
    messagesUpdated: 0,
    messagesDeleted: 0,
    duplicates: 0,
    reactionsChanged: 0,
    attachmentsMirrored: 0,
    attachmentsSkipped: 0,
    attachmentsFailed: 0,
    hasMoreChats: false,
    errors: [],
    linkResults: [],
  };
  const member = await one<Row>(
    env,
    `SELECT a.*, c.status AS connection_status FROM sync_member_accounts a
     JOIN sync_connections c ON c.connection_id=a.connection_id
     WHERE a.tenant_id=? AND a.workspace_id=? AND a.member_account_id=? AND a.provider='teams'`,
    [input.tenantId, input.workspaceId, input.memberAccountId],
  );
  if (!member || member.status !== "active" || Number(member.dm_opt_in) !== 1 || member.dm_consent_at === null || member.dm_revoked_at !== null || member.connection_status !== "connected") {
    await pauseTeamsDmLinksForMember(env, input.memberAccountId, now);
    summary.status = "blocked";
    summary.errors.push("Active Teams DM member consent is required before polling.");
    return summary;
  }
  const scopes = (() => {
    try {
      return JSON.parse(String(member.scopes_json ?? "[]")) as string[];
    } catch {
      return [];
    }
  })();
  const assessment = assessTeamsAdvancedMemberScopes(scopes);
  if (!assessment.canReadChats) {
    const reason = assessment.remediation ?? "Teams delegated chat read scope is required.";
    await env.AGENT_AUDIT.prepare("UPDATE sync_member_accounts SET dm_last_error=?, updated_at=? WHERE member_account_id=?").bind(reason, now, input.memberAccountId).run();
    summary.status = "blocked";
    summary.errors.push(reason);
    return summary;
  }
  const account = {
    memberAccountId: input.memberAccountId,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    connectionId: String(member.connection_id),
    externalUserId: String(member.external_user_id),
    tokenKeyId: String(member.token_key_id ?? ""),
    tokenCipher: String(member.token_cipher ?? ""),
  };
  if (!account.tokenKeyId || !account.tokenCipher) {
    summary.status = "blocked";
    summary.errors.push("Teams member credential is unavailable; reconnect the member grant.");
    return summary;
  }
  const credential = await ensureTeamsDelegatedCredential(env, account, { fetchImpl, now: deps.now, crypto: deps.crypto });
  if (!("accessToken" in credential)) {
    await env.AGENT_AUDIT.prepare("UPDATE sync_member_accounts SET dm_last_error=?, updated_at=? WHERE member_account_id=?").bind(credential.reason, now, input.memberAccountId).run();
    summary.status = credential.status === "refresh_unavailable" ? "error" : "blocked";
    summary.errors.push(credential.reason);
    return summary;
  }

  let chatCursor = nullable(member.dm_poll_cursor);
  const maxChats = deps.maxChatsPerPoll ?? DEFAULT_MAX_CHATS_PER_POLL;
  const maxChatPages = deps.maxChatPagesPerPoll ?? DEFAULT_MAX_CHAT_PAGES_PER_POLL;
  try {
    for (let pageIndex = 0; pageIndex < maxChatPages && summary.chatsDiscovered < maxChats; pageIndex += 1) {
      const page = await graphJson<{ value?: TeamsGraphChat[]; "@odata.nextLink"?: string }>(
        credential.accessToken,
        chatCursor ?? graphChatsUrl(Math.min(50, maxChats - summary.chatsDiscovered)),
        { method: "GET" },
        fetchImpl,
        "list Teams chats",
      );
      for (const chat of (page.value ?? []).slice(0, maxChats - summary.chatsDiscovered)) {
        const chatId = cleanId(chat.id);
        if (!chatId || !["oneOnOne", "group", "meeting"].includes(String(chat.chatType))) continue;
        summary.chatsDiscovered += 1;
        let members: TeamsDmExternalMember[] = [];
        try {
          members = await listChatMembers(credential.accessToken, chatId, fetchImpl);
        } catch {
          summary.errors.push("Teams chat members could not be listed; message authors will be added as they appear.");
        }
        const name = conversationTitle(chat, members, String(member.external_user_id));
        const ensured = await ensureTeamsDmLink(env, {
          tenantId: input.tenantId,
          workspaceId: input.workspaceId,
          connectionId: String(member.connection_id),
          memberAccountId: input.memberAccountId,
          userId: String(member.user_id),
          userDisplayName: String(member.user_id),
          externalWorkspaceId: String(member.external_workspace_id),
          externalConversationId: chatId,
          externalConversationName: name,
          externalMembers: members,
          now,
        });
        if (ensured.status === "created") summary.linksCreated += 1;
      }
      chatCursor = page["@odata.nextLink"] ?? null;
      if (!chatCursor) break;
    }
  } catch (error) {
    summary.status = "error";
    summary.errors.push(error instanceof TeamsGraphError ? error.message : "Teams chat discovery failed.");
  }
  summary.hasMoreChats = chatCursor !== null;
  if (summary.hasMoreChats && summary.status === "completed") summary.status = "partial";

  const links = await all<Row>(
    env,
    `SELECT dm_link_id FROM sync_dm_links
     WHERE tenant_id=? AND workspace_id=? AND provider='teams' AND member_account_id=? AND active=1
       AND state IN ('syncing','history','catching-up') AND COALESCE(retry_after_at,0)<=?
     ORDER BY COALESCE(last_polled_at,0), created_at LIMIT ?`,
    [input.tenantId, input.workspaceId, input.memberAccountId, now, deps.maxLinksPerPoll ?? DEFAULT_MAX_LINKS_PER_POLL],
  );
  for (const linkRow of links) {
    const context = await loadLinkContext(env, String(linkRow.dm_link_id));
    if (!context) continue;
    const result = await pollLinkWithCredential(env, context, credential.accessToken, {
      fetchImpl,
      now: deps.now ?? Date.now,
      r2: deps.r2,
      maxMessagePagesPerLink: deps.maxMessagePagesPerLink,
      maxAttachmentBytes: deps.maxAttachmentBytes,
    });
    summary.linksPolled += 1;
    summary.messagesCreated += result.messagesCreated;
    summary.messagesUpdated += result.messagesUpdated;
    summary.messagesDeleted += result.messagesDeleted;
    summary.duplicates += result.duplicates;
    summary.reactionsChanged += result.reactionsChanged;
    summary.attachmentsMirrored += result.attachmentsMirrored;
    summary.attachmentsSkipped += result.attachmentsSkipped;
    summary.attachmentsFailed += result.attachmentsFailed;
    summary.linkResults.push(result);
    if (result.status === "partial" && summary.status === "completed") summary.status = "partial";
    if (result.status === "error") {
      if (summary.status === "completed") summary.status = "partial";
      if (result.error) summary.errors.push(result.error);
    }
  }
  const memberError = summary.errors[0] ?? null;
  await env.AGENT_AUDIT.prepare("UPDATE sync_member_accounts SET dm_last_poll_at=?, dm_poll_cursor=?, dm_last_error=?, updated_at=? WHERE member_account_id=?")
    .bind(now, chatCursor, memberError, now, input.memberAccountId)
    .run();
  summary.errors = [...new Set(summary.errors)].slice(0, 8);
  return summary;
}

export type TeamsOutboundOperationKind = "edit" | "delete" | "reaction_add" | "reaction_remove" | "attachment";

export interface TeamsOutboundOperationInput {
  tenantId: string;
  workspaceId: string;
  connectionId: string;
  dmLinkId?: string | null;
  linkId?: string | null;
  roomId: string;
  messageId: string;
  memberAccountId: string;
  externalConversationId: string;
  externalMessageId?: string | null;
  kind: TeamsOutboundOperationKind;
  operationKey: string;
  payload: unknown;
  now?: number;
}

const FORBIDDEN_PAYLOAD_KEY = /(accesstoken|refreshtoken|token|secret|ciphertext|clientstate|authorization|privatekey|contenturl|downloadurl|webdavurl|weburl|thumbnailurl)/i;

function payloadHasForbiddenKey(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(payloadHasForbiddenKey);
  return Object.entries(value as Record<string, unknown>).some(([key, entry]) => FORBIDDEN_PAYLOAD_KEY.test(key) || payloadHasForbiddenKey(entry));
}

export function validateTeamsOutboundOperationPayload(kind: TeamsOutboundOperationKind, payload: unknown): { ok: true; payloadJson: string } | { ok: false; reason: string } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { ok: false, reason: "Operation payload must be an object." };
  if (payloadHasForbiddenKey(payload)) return { ok: false, reason: "Operation payload must not contain tokens, ciphertext, client state, or content/download URLs." };
  const input = payload as Record<string, unknown>;
  if (kind === "edit") {
    if (typeof input.body !== "string" || input.body.length === 0 || input.body.length > 7000) return { ok: false, reason: "Edit payload requires a body of 1-7000 characters." };
  } else if (kind === "delete") {
    if (Object.keys(input).length !== 0) return { ok: false, reason: "Delete payload must be empty." };
  } else if (kind === "reaction_add" || kind === "reaction_remove") {
    if (typeof input.reactionType !== "string" || input.reactionType.length === 0 || input.reactionType.length > 64) return { ok: false, reason: "Reaction payload requires a bounded unicode reactionType." };
  } else if (kind === "attachment") {
    const fileName = typeof input.fileName === "string" ? input.fileName : "";
    const mime = typeof input.mime === "string" ? input.mime : "";
    const sizeBytes = typeof input.sizeBytes === "number" ? input.sizeBytes : NaN;
    const source = input.source;
    if (!fileName || fileName.length > 160 || fileName.split("").some((character) => character === "\\" || character === "/" || character === ":" || hasControlCharacter(character))) return { ok: false, reason: "Attachment payload requires a safe fileName." };
    if (!safeMime(mime) || safeMime(mime) === "application/octet-stream" && mime !== "application/octet-stream") return { ok: false, reason: "Attachment payload requires a safe MIME type." };
    if (!Number.isInteger(sizeBytes) || sizeBytes < 0 || sizeBytes > DEFAULT_MAX_ATTACHMENT_BYTES) return { ok: false, reason: `Attachment payload sizeBytes must be between 0 and ${DEFAULT_MAX_ATTACHMENT_BYTES}.` };
    if (!source || typeof source !== "object" || Array.isArray(source)) return { ok: false, reason: "Attachment payload requires an r2 or driveItem source." };
    const sourceRecord = source as Record<string, unknown>;
    if (sourceRecord.type === "r2") {
      const r2Key = typeof sourceRecord.r2Key === "string" ? sourceRecord.r2Key : "";
      if (!/^teams-sync\/outbound\/[A-Za-z0-9_.\/=-]{1,440}$/.test(r2Key) || r2Key.includes("..")) return { ok: false, reason: "Attachment r2 source must stay under teams-sync/outbound/." };
    } else if (sourceRecord.type === "driveItem") {
      const itemId = typeof sourceRecord.itemId === "string" ? sourceRecord.itemId : "";
      const driveId = sourceRecord.driveId === undefined || sourceRecord.driveId === null ? "" : String(sourceRecord.driveId);
      if (!itemId || itemId.length > 256 || /[/?#]/.test(itemId) || driveId.length > 256 || /[/?#]/.test(driveId)) return { ok: false, reason: "Attachment driveItem source requires opaque drive/item ids, not URLs." };
    } else {
      return { ok: false, reason: "Microsoft Graph does not accept arbitrary remote or bearer-protected attachment URLs; pre-stage bytes in private R2 or reference a driveItem by id." };
    }
  }
  const payloadJson = stableJson(payload);
  if (payloadJson.length > 16_000) return { ok: false, reason: "Operation payload is too large." };
  return { ok: true, payloadJson };
}

export async function teamsOutboundOperationKey(kind: TeamsOutboundOperationKind, dmLinkId: string, messageId: string, payload: unknown): Promise<string> {
  return `top_${(await sha256Hex(stableJson({ kind, dmLinkId, messageId, payload }))).slice(0, 48)}`;
}

export async function createTeamsOutboundOperation(env: Db, input: TeamsOutboundOperationInput): Promise<{ operationId: string; created: boolean; status: string }> {
  const operationKey = cleanId(input.operationKey, 256);
  if (!operationKey) throw new TeamsAdvancedError("teams_operation_key_invalid", "A bounded operation key is required for idempotency.", 400);
  const validated = validateTeamsOutboundOperationPayload(input.kind, input.payload);
  if (!validated.ok) throw new TeamsAdvancedError("teams_operation_payload_invalid", validated.reason, 400);
  if (!input.dmLinkId && !input.linkId) throw new TeamsAdvancedError("teams_operation_target_invalid", "A DM or channel link is required for an outbound operation.", 400);
  const now = input.now ?? Date.now();
  const operationId = `sop_${randomHex(12)}`;
  const inserted = await env.AGENT_AUDIT.prepare(
    `INSERT OR IGNORE INTO sync_outbound_operations
     (operation_id,tenant_id,workspace_id,provider,connection_id,link_id,dm_link_id,room_id,message_id,member_account_id,external_channel_id,external_message_id,kind,operation_key,payload_json,status,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)`,
  )
    .bind(
      operationId,
      input.tenantId,
      input.workspaceId,
      "teams",
      input.connectionId,
      input.linkId ?? null,
      input.dmLinkId ?? null,
      input.roomId,
      input.messageId,
      input.memberAccountId,
      input.externalConversationId,
      input.externalMessageId ?? null,
      input.kind,
      operationKey,
      validated.payloadJson,
      now,
      now,
    )
    .run();
  if (Number(inserted.meta?.changes ?? 0) === 1) return { operationId, created: true, status: "pending" };
  const existing = await one<Row>(
    env,
    "SELECT * FROM sync_outbound_operations WHERE tenant_id=? AND workspace_id=? AND provider='teams' AND operation_key=?",
    [input.tenantId, input.workspaceId, operationKey],
  );
  if (!existing) throw new TeamsAdvancedError("teams_operation_conflict", "The idempotency key is already in use.", 409);
  if (
    String(existing.kind) !== input.kind ||
    String(existing.payload_json) !== validated.payloadJson ||
    String(existing.dm_link_id ?? "") !== String(input.dmLinkId ?? "") ||
    String(existing.message_id) !== input.messageId
  ) {
    throw new TeamsAdvancedError("teams_operation_conflict", "The idempotency key is already in use for a different operation.", 409);
  }
  return { operationId: String(existing.operation_id), created: false, status: String(existing.status) };
}

async function finishOperation(env: Db, operationId: string, patch: {
  status: "sent" | "failed" | "unknown" | "blocked" | "unsupported";
  error: string | null;
  externalMessageId?: string | null;
  now: number;
}): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    "UPDATE sync_outbound_operations SET status=?, error=?, external_message_id=COALESCE(?,external_message_id), updated_at=?, sent_at=CASE WHEN ?='sent' THEN ? ELSE sent_at END WHERE operation_id=?",
  )
    .bind(patch.status, patch.error, patch.externalMessageId ?? null, patch.now, patch.status, patch.now, operationId)
    .run();
}

type MutationOutcome = { status: "sent"; externalMessageId: string | null } | { status: "failed" | "unknown" | "unsupported"; reason: string; retryAfterAt?: number | null };

function mutationFailure(error: unknown, unknownOnNetwork: boolean): MutationOutcome {
  if (error instanceof TeamsGraphError) {
    if (error.status >= 500) return { status: "unknown", reason: `Microsoft Graph outcome uncertain after a server error (${error.status}); reconcile the Teams message before retrying.`, retryAfterAt: error.retryAfterMs };
    return { status: "failed", reason: `Microsoft Graph rejected the operation (${error.status}).`, retryAfterAt: error.retryAfterMs };
  }
  if (error instanceof TeamsAdvancedError) return { status: "failed", reason: error.message };
  return unknownOnNetwork
    ? { status: "unknown", reason: "Microsoft Graph outcome uncertain after a network failure; reconcile the Teams message before retrying." }
    : { status: "failed", reason: "Microsoft Graph operation could not be started." };
}

async function executeEditDeleteOrReaction(token: string, operation: Row, payload: Record<string, unknown>, fetchImpl: Fetch): Promise<MutationOutcome> {
  const kind = String(operation.kind) as TeamsOutboundOperationKind;
  const chatOrChannelId = String(operation.external_channel_id);
  const externalMessageId = String(operation.external_message_id ?? "");
  const memberExternalUserId = String(operation.account_external_user_id ?? "");
  const isChannel = operation.dm_link_id === null || operation.dm_link_id === undefined || String(operation.dm_link_id) === "";
  const teamId = typeof operation.channel_external_team_id === "string" ? String(operation.channel_external_team_id) : "";
  if (isChannel && !teamId) return { status: "failed", reason: "Teams channel operation is missing its team id mapping." };
  const messageBase = isChannel
    ? `${GRAPH_V1}/teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(chatOrChannelId)}/messages/${encodeURIComponent(externalMessageId)}`
    : `${GRAPH_V1}/chats/${encodeURIComponent(chatOrChannelId)}/messages/${encodeURIComponent(externalMessageId)}`;
  try {
    if (kind === "edit") {
      await graphRequest(
        token,
        messageBase,
        {
          method: "PATCH",
          body: JSON.stringify({ body: { contentType: "html", content: `<p>${escapeHtml(String(payload.body ?? "")).replaceAll("\n", "<br>")}</p>` } }),
        },
        fetchImpl,
        "edit Teams message",
      );
      return { status: "sent", externalMessageId };
    }
    if (kind === "delete") {
      const deleteUrl = isChannel
        ? `${messageBase}/softDelete`
        : `${GRAPH_V1}/users/${encodeURIComponent(memberExternalUserId)}/chats/${encodeURIComponent(chatOrChannelId)}/messages/${encodeURIComponent(externalMessageId)}/softDelete`;
      await graphRequest(
        token,
        deleteUrl,
        { method: "POST", body: "{}" },
        fetchImpl,
        "soft-delete Teams message",
      );
      return { status: "sent", externalMessageId };
    }
    if (kind === "reaction_add" || kind === "reaction_remove") {
      const action = kind === "reaction_add" ? "setReaction" : "unsetReaction";
      await graphRequest(
        token,
        `${messageBase}/${action}`,
        { method: "POST", body: JSON.stringify({ reactionType: String(payload.reactionType ?? "") }) },
        fetchImpl,
        "update Teams message reaction",
      );
      return { status: "sent", externalMessageId };
    }
    return { status: "unsupported", reason: `Operation kind ${kind} is not an officially supported delegated Teams message mutation.` };
  } catch (error) {
    return mutationFailure(error, true);
  }
}

export interface TeamsDmAttachmentSendInput {
  chatId: string;
  fileName: string;
  mime: string;
  bytes: Uint8Array | ArrayBuffer;
  body?: string;
  operationId?: string;
}

export type TeamsDmAttachmentSendResult =
  | { status: "sent"; externalMessageId: string; driveItemId: string | null; sha256: string; sizeBytes: number; fileName: string; mime: string }
  | { status: "failed" | "unknown" | "unsupported"; reason: string };

function uuidFromEtag(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(value);
  return match?.[0] ?? null;
}

async function postTeamsAttachmentMessage(
  token: string,
  input: { chatId: string; body: string; contentUrl: string; fileName: string; attachmentId: string },
  fetchImpl: Fetch,
): Promise<{ id?: string }> {
  const text = input.body ? `<p>${escapeHtml(input.body).replaceAll("\n", "<br>")}</p>` : "";
  return graphJson<{ id?: string }>(
    token,
    `${GRAPH_V1}/chats/${encodeURIComponent(input.chatId)}/messages`,
    {
      method: "POST",
      body: JSON.stringify({
        body: { contentType: "html", content: `${text}<attachment id=\"${input.attachmentId}\"></attachment>` },
        attachments: [{ id: input.attachmentId, contentType: "reference", contentUrl: input.contentUrl, name: input.fileName }],
      }),
    },
    fetchImpl,
    "send Teams attachment message",
  );
}

/**
 * Officially supported outbound file flow: upload bounded bytes to the delegated user's OneDrive,
 * read the driveItem's webDavUrl in memory, and reference that existing file in a chat message.
 * The SharePoint/OneDrive URL is never returned or persisted by this helper.
 */
export async function sendTeamsDmAttachment(token: string, input: TeamsDmAttachmentSendInput, deps: {
  fetchImpl?: Fetch;
  maxAttachmentBytes?: number;
  randomUuid?: () => string;
} = {}): Promise<TeamsDmAttachmentSendResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const maxBytes = deps.maxAttachmentBytes ?? DEFAULT_MAX_ATTACHMENT_BYTES;
  const bytes = input.bytes instanceof Uint8Array ? input.bytes : new Uint8Array(input.bytes);
  const fileName = safeFileName(input.fileName, "attachment.bin");
  const mime = safeMime(input.mime);
  if (!cleanId(input.chatId)) return { status: "failed", reason: "Teams chat id is invalid." };
  if (bytes.byteLength > maxBytes) return { status: "unsupported", reason: `Attachment exceeds the ${maxBytes}-byte simple-upload helper limit; Microsoft Graph requires an upload session for larger files, which this module does not implement.` };
  if (/[\\/:]/.test(input.fileName)) return { status: "failed", reason: "Attachment file name must not contain path separators or colons." };
  const sha256 = await sha256Hex(bytes);
  const uploadName = `${input.operationId ?? (deps.randomUuid?.() ?? crypto.randomUUID())}-${fileName}`.slice(0, 180);
  let driveItem: { id?: unknown; name?: unknown; eTag?: unknown; webDavUrl?: unknown };
  try {
    const uploadPath = `${GRAPH_V1}/me/drive/root:/Shiba%20Sync/${encodeURIComponent(uploadName)}:/content`;
    const uploadBytes = new Uint8Array(bytes.byteLength);
    uploadBytes.set(bytes);
    const uploaded = await graphJson<{ id?: unknown }>(token, uploadPath, { method: "PUT", body: uploadBytes.buffer, headers: { "content-type": mime } }, fetchImpl, "upload Teams attachment to OneDrive");
    if (typeof uploaded.id !== "string" || !uploaded.id) return { status: "failed", reason: "Microsoft Graph did not return a drive item for the uploaded attachment." };
    driveItem = await graphJson<typeof driveItem>(
      token,
      `${GRAPH_V1}/me/drive/items/${encodeURIComponent(uploaded.id)}?$select=id,name,eTag,webDavUrl,file`,
      { method: "GET" },
      fetchImpl,
      "read Teams attachment drive item",
    );
  } catch (error) {
    return mutationFailure(error, false) as TeamsDmAttachmentSendResult;
  }
  if (typeof driveItem.webDavUrl !== "string" || !driveItem.webDavUrl.startsWith("https:")) {
    return { status: "unsupported", reason: "Microsoft Graph did not expose the driveItem webDavUrl required by the documented Teams reference-attachment flow." };
  }
  const attachmentId = uuidFromEtag(driveItem.eTag) ?? deps.randomUuid?.() ?? crypto.randomUUID();
  try {
    const posted = await postTeamsAttachmentMessage(token, {
      chatId: input.chatId,
      body: input.body ?? "",
      contentUrl: driveItem.webDavUrl,
      fileName: typeof driveItem.name === "string" && driveItem.name ? driveItem.name : fileName,
      attachmentId,
    }, fetchImpl);
    if (typeof posted.id !== "string" || !posted.id) return { status: "unknown", reason: "Microsoft Graph accepted the attachment message but omitted its id; reconcile before retrying." };
    return {
      status: "sent",
      externalMessageId: posted.id,
      driveItemId: typeof driveItem.id === "string" ? driveItem.id : null,
      sha256,
      sizeBytes: bytes.byteLength,
      fileName,
      mime,
    };
  } catch (error) {
    return mutationFailure(error, true) as TeamsDmAttachmentSendResult;
  }
}

async function executeAttachmentOperation(env: Db, token: string, operation: Row, payload: Record<string, unknown>, deps: {
  fetchImpl: Fetch;
  r2?: R2Bucket;
  maxAttachmentBytes?: number;
}): Promise<MutationOutcome> {
  const source = payload.source as Record<string, unknown> | undefined;
  if (!source || typeof source !== "object") return { status: "unsupported", reason: "Attachment operation has no supported source; arbitrary remote or bearer-protected URLs are intentionally unsupported." };
  if (source.type === "r2") {
    const r2 = deps.r2 ?? (env as Partial<Env>).ATTACHMENTS;
    const r2Key = typeof source.r2Key === "string" ? source.r2Key : "";
    if (!r2) return { status: "failed", reason: "Private attachment storage is not configured." };
    const object = await r2.get(r2Key);
    if (!object) return { status: "failed", reason: "Attachment bytes are no longer present in private storage." };
    const maxBytes = deps.maxAttachmentBytes ?? DEFAULT_MAX_ATTACHMENT_BYTES;
    if (object.size > maxBytes) return { status: "unsupported", reason: `Attachment exceeds the ${maxBytes}-byte simple-upload helper limit; upload sessions are not implemented.` };
    const bytes = new Uint8Array(await object.arrayBuffer());
    const result = await sendTeamsDmAttachment(token, {
      chatId: String(operation.external_channel_id),
      fileName: String(payload.fileName ?? "attachment.bin"),
      mime: String(payload.mime ?? "application/octet-stream"),
      bytes,
      body: typeof payload.body === "string" ? payload.body : "",
      operationId: String(operation.operation_id),
    }, { fetchImpl: deps.fetchImpl, maxAttachmentBytes: maxBytes });
    if (result.status !== "sent") return result;
    return { status: "sent", externalMessageId: result.externalMessageId };
  }
  if (source.type === "driveItem") {
    return {
      status: "unsupported",
      reason: "Drive-item reference attachment operations are recognized but not implemented in this module because they require a separately authorized item-selection contract; arbitrary URLs remain unsupported.",
    };
  }
  return { status: "unsupported", reason: "Microsoft Graph does not accept arbitrary remote or bearer-protected attachment URLs; pre-stage bytes in private R2 for the documented OneDrive reference flow." };
}

export type TeamsOutboundOperationProcessResult = {
  operationId: string;
  status: "sent" | "failed" | "unknown" | "blocked" | "unsupported" | "deferred" | "already_processed";
  reason: string | null;
  retryAfterAt?: number | null;
};

/** Claim and execute one idempotent outbound edit/delete/reaction/attachment operation with consent and revocation fencing. */
export async function processTeamsOutboundOperation(env: Env, operationId: string, deps: {
  fetchImpl?: Fetch;
  now?: () => number;
  crypto?: TeamsSecretCrypto;
  r2?: R2Bucket;
  maxAttachmentBytes?: number;
} = {}): Promise<TeamsOutboundOperationProcessResult> {
  const now = deps.now?.() ?? Date.now();
  const existing = await one<Row>(env, "SELECT * FROM sync_outbound_operations WHERE operation_id=? AND provider='teams'", [operationId]);
  if (!existing) return { operationId, status: "already_processed", reason: "Teams outbound operation not found." };
  if (existing.status !== "pending") return { operationId, status: "already_processed", reason: `Operation is already ${String(existing.status)}.` };
  const claim = await env.AGENT_AUDIT.prepare(
    `UPDATE sync_outbound_operations SET status='sending', updated_at=?
     WHERE operation_id=? AND status='pending'
       AND EXISTS (SELECT 1 FROM sync_member_accounts a WHERE a.member_account_id=sync_outbound_operations.member_account_id AND a.status='active' AND a.token_cipher IS NOT NULL AND a.token_key_id IS NOT NULL
         AND (sync_outbound_operations.dm_link_id IS NULL OR (a.dm_opt_in=1 AND a.dm_consent_at IS NOT NULL AND a.dm_revoked_at IS NULL)))
       AND (
         (sync_outbound_operations.dm_link_id IS NOT NULL AND EXISTS (SELECT 1 FROM sync_dm_links l WHERE l.dm_link_id=sync_outbound_operations.dm_link_id AND l.active=1 AND l.state IN ('syncing','history','catching-up')))
         OR (sync_outbound_operations.dm_link_id IS NULL AND EXISTS (SELECT 1 FROM sync_channel_links l WHERE l.link_id=sync_outbound_operations.link_id AND l.active=1 AND l.state IN ('syncing','history','catching-up')))
       )
       AND EXISTS (SELECT 1 FROM sync_connections c WHERE c.connection_id=sync_outbound_operations.connection_id AND c.status='connected')`,
  )
    .bind(now, operationId)
    .run();
  if (Number(claim.meta?.changes ?? 0) !== 1) {
    const current = await one<Row>(env, "SELECT status FROM sync_outbound_operations WHERE operation_id=?", [operationId]);
    return {
      operationId,
      status: current?.status === "pending" ? "deferred" : "already_processed",
      reason: current?.status === "pending" ? "Teams DM consent, connection, or link is not active." : `Operation is already ${String(current?.status)}.`,
    };
  }
  const operation = await one<Row>(
    env,
    `SELECT o.*, a.external_user_id AS account_external_user_id, a.external_workspace_id AS account_external_workspace_id,
       a.scopes_json AS account_scopes_json, a.token_key_id AS account_token_key_id, a.token_cipher AS account_token_cipher,
       a.connection_id AS account_connection_id,
       cl.external_team_id AS channel_external_team_id
     FROM sync_outbound_operations o
     JOIN sync_member_accounts a ON a.member_account_id=o.member_account_id
     LEFT JOIN sync_channel_links cl ON cl.link_id=o.link_id
     WHERE o.operation_id=?`,
    [operationId],
  );
  if (!operation) return { operationId, status: "blocked", reason: "Teams member account is unavailable." };
  const finish = async (patch: { status: "sent" | "failed" | "unknown" | "blocked" | "unsupported"; reason: string | null; externalMessageId?: string | null; retryAfterAt?: number | null }): Promise<TeamsOutboundOperationProcessResult> => {
    await finishOperation(env, operationId, { status: patch.status, error: patch.reason, externalMessageId: patch.externalMessageId ?? null, now });
    return { operationId, status: patch.status, reason: patch.reason, retryAfterAt: patch.retryAfterAt ?? null };
  };
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(String(operation.payload_json)) as Record<string, unknown>;
  } catch {
    return finish({ status: "unsupported", reason: "Operation payload is malformed and cannot be executed safely." });
  }
  const kind = String(operation.kind) as TeamsOutboundOperationKind;
  const validation = validateTeamsOutboundOperationPayload(kind, payload);
  if (!validation.ok) return finish({ status: "unsupported", reason: validation.reason });
  if ((kind === "edit" || kind === "delete" || kind === "reaction_add" || kind === "reaction_remove") && !operation.external_message_id) {
    return finish({ status: "failed", reason: "Teams message id is required for this operation." });
  }
  const scopes = (() => {
    try {
      return JSON.parse(String(operation.account_scopes_json ?? "[]")) as string[];
    } catch {
      return [];
    }
  })();
  const assessment = assessTeamsAdvancedMemberScopes(scopes);
  const isChannelOperation = operation.dm_link_id === null || operation.dm_link_id === undefined || String(operation.dm_link_id) === "";
  const scopeNames = scopeSet(scopes);
  const hasChannelWrite = hasScope(scopeNames, ["ChannelMessage.ReadWrite", "Group.ReadWrite.All"]);
  const hasChannelReaction = hasScope(scopeNames, ["ChannelMessage.Send", "ChannelMessage.ReadWrite", "Group.ReadWrite.All"]);
  const missingWrite = isChannelOperation
    ? ((kind === "edit" || kind === "delete") && !hasChannelWrite) ||
      ((kind === "reaction_add" || kind === "reaction_remove") && !hasChannelReaction) ||
      kind === "attachment"
    : (kind === "edit" && !assessment.canEditMessages) ||
      (kind === "delete" && !assessment.canDeleteMessages) ||
      ((kind === "reaction_add" || kind === "reaction_remove") && !assessment.canReactToMessages) ||
      (kind === "attachment" && !assessment.canUploadAttachments);
  if (missingWrite) {
    return finish({
      status: "blocked",
      reason: kind === "attachment"
        ? "Teams attachment sending requires delegated chat send/write plus Files.ReadWrite; reauthorize the member before retrying."
        : isChannelOperation
          ? "Microsoft Graph delegated ChannelMessage.ReadWrite is required for channel edits/deletes and ChannelMessage.Send or ChannelMessage.ReadWrite for reactions; reauthorize the member before retrying. Channel attachment upload requires a SharePoint write flow that is not implemented."
          : "Microsoft Graph delegated Chat.ReadWrite (or ChatMessage.Send for reactions) is required; reauthorize the member before retrying.",
    });
  }
  const credential = await ensureTeamsDelegatedCredential(env, {
    memberAccountId: String(operation.member_account_id),
    tenantId: String(operation.tenant_id),
    workspaceId: String(operation.workspace_id),
    connectionId: String(operation.connection_id),
    externalUserId: String(operation.account_external_user_id),
    tokenKeyId: String(operation.account_token_key_id ?? ""),
    tokenCipher: String(operation.account_token_cipher ?? ""),
  }, { fetchImpl: deps.fetchImpl, now: deps.now, crypto: deps.crypto });
  if (!("accessToken" in credential)) {
    return finish({ status: "blocked", reason: credential.reason });
  }
  const fetchImpl = deps.fetchImpl ?? fetch;
  const outcome = kind === "attachment"
    ? await executeAttachmentOperation(env, credential.accessToken, operation, payload, { fetchImpl, r2: deps.r2, maxAttachmentBytes: deps.maxAttachmentBytes })
    : await executeEditDeleteOrReaction(credential.accessToken, operation, payload, fetchImpl);
  if (outcome.status !== "sent") return finish({ status: outcome.status, reason: outcome.reason, retryAfterAt: outcome.retryAfterAt ?? null });
  if (kind === "attachment" && outcome.externalMessageId) {
    await recordTeamsDmMap(env, {
      tenantId: String(operation.tenant_id),
      workspaceId: String(operation.workspace_id),
      connectionId: String(operation.connection_id),
      dmLinkId: String(operation.dm_link_id),
      memberAccountId: String(operation.member_account_id),
      chatId: String(operation.external_channel_id),
      externalMessageId: outcome.externalMessageId,
      externalThreadId: null,
      externalUserId: String(operation.account_external_user_id),
      roomId: String(operation.room_id),
      messageId: String(operation.message_id),
      direction: "outbound",
      now,
    });
  }
  return finish({ status: "sent", reason: null, externalMessageId: outcome.externalMessageId });
}

/** Mark stalled claims unknown rather than repeating a potentially successful external mutation. */
export async function reconcileStaleTeamsOutboundOperations(env: Db, now = Date.now(), staleMs = 60_000, limit = 10): Promise<number> {
  const rows = await all<Row>(
    env,
    "SELECT operation_id FROM sync_outbound_operations WHERE provider='teams' AND status='sending' AND updated_at<? ORDER BY updated_at LIMIT ?",
    [now - staleMs, limit],
  );
  for (const row of rows) {
    await finishOperation(env, String(row.operation_id), {
      status: "unknown",
      error: "Teams mutation outcome uncertain after processor timeout; reconcile the Teams message before retrying.",
      now,
    });
  }
  return rows.length;
}

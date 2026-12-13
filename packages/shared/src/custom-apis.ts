/**
 * Custom API integrations: a workspace admin registers a REST API (base URL,
 * auth scheme, operations) and each operation becomes an employee tool.
 *
 * These are the Worker ↔ dashboard shapes. The credential is write-only on
 * this wire: the Worker encrypts it and attaches it at call time, so no shape
 * here ever carries key material back to a browser, a model or a container.
 */

export const CUSTOM_API_AUTH_SCHEMES = [
  "none",
  "bearer",
  "api_key_header",
  "api_key_query",
  "basic",
  "hmac_body",
] as const;
export type CustomApiAuthScheme = (typeof CUSTOM_API_AUTH_SCHEMES)[number];

export const CUSTOM_API_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type CustomApiMethod = (typeof CUSTOM_API_METHODS)[number];

export const CUSTOM_API_LIMITS = {
  maxApis: 20,
  maxOperations: 50,
  maxSchemaBytes: 16 * 1024,
  maxImportBytes: 512 * 1024,
  maxArgumentBytes: 32 * 1024,
  maxResponseBytes: 64 * 1024,
  timeoutMs: 10_000,
} as const;

/** Server-minted integration id. */
export const CUSTOM_API_ID_RE = /^capi_[a-f0-9]{24}$/;
/** Operation keys become part of a tool name, so they stay lower snake case. */
export const CUSTOM_API_OPERATION_KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
export const CUSTOM_API_HEADER_NAME_RE = /^[A-Za-z][A-Za-z0-9-]{0,63}$/;
export const CUSTOM_API_QUERY_NAME_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;

export function isCustomApiId(value: unknown): value is string {
  return typeof value === "string" && CUSTOM_API_ID_RE.test(value);
}

export function isCustomApiAuthScheme(value: unknown): value is CustomApiAuthScheme {
  return typeof value === "string" && (CUSTOM_API_AUTH_SCHEMES as readonly string[]).includes(value);
}

export function isCustomApiMethod(value: unknown): value is CustomApiMethod {
  return typeof value === "string" && (CUSTOM_API_METHODS as readonly string[]).includes(value);
}

/** GET is a read; every other method can change something and is treated as a write. */
export function customApiEffect(method: CustomApiMethod): "read" | "write" {
  return method === "GET" ? "read" : "write";
}

/** Non-secret settings for the auth scheme. The secret itself never appears here. */
export interface CustomApiAuthConfig {
  /** api_key_header: header that carries the key (default X-API-Key). */
  headerName?: string;
  /** api_key_query: query parameter that carries the key (default api_key). */
  queryName?: string;
  /** basic: the user name; the password is the stored secret. */
  username?: string;
  /** hmac_body: header that carries the hex HMAC-SHA256 of the body (default X-Signature). */
  signatureHeader?: string;
}

/** An operation as an admin enters it or an OpenAPI import proposes it. */
export interface CustomApiOperationInput {
  key: string;
  method: CustomApiMethod;
  /** Path under the base URL, with `{name}` placeholders for path parameters. */
  pathTemplate: string;
  description: string;
  /**
   * JSON-schema object for the tool arguments. Path placeholders and plain
   * properties are path/query parameters; a `body` property is the JSON body.
   */
  paramsSchema: Record<string, unknown>;
}

export interface CustomApiOperation extends CustomApiOperationInput {
  id: string;
  effect: "read" | "write";
  /** The name an employee passes to tool_call. */
  toolName: string;
  /** Key for the per-employee Ask/Auto/Off level. */
  capabilityId: string;
  /** Digest of method, path and schema; an edit invalidates pending approvals. */
  version: string;
}

export interface CustomApiIntegration {
  id: string;
  name: string;
  baseUrl: string;
  authScheme: CustomApiAuthScheme;
  authConfig: CustomApiAuthConfig;
  credential: { configured: boolean; last4?: string };
  generation: number;
  operations: CustomApiOperation[];
  createdAt: number;
  updatedAt: number;
}

export interface CustomApiSnapshot {
  /** False when the deployment leaves SHIBA_CUSTOM_API off. */
  enabled: boolean;
  /** True when the caller may add, edit or delete integrations. */
  canManage: boolean;
  apis: CustomApiIntegration[];
}

/** The exact request a person approves. Auth is described, never shown. */
export interface CustomApiRequestPreview {
  method: CustomApiMethod;
  url: string;
  body?: unknown;
  auth: string;
}

export interface CustomApiCallResult {
  status: number;
  contentType: string;
  body: string;
  truncated: boolean;
}

export interface CustomApiImportResult {
  baseUrl?: string;
  title?: string;
  operations: CustomApiOperationInput[];
  skipped: Array<{ method: string; path: string; reason: string }>;
}

export interface CustomApiLevelRow {
  apiId: string;
  operationId: string;
  capabilityId: string;
  toolName: string;
  level: "ask" | "auto" | "off";
  allowedLevels: Array<"ask" | "auto" | "off">;
  defaultLevel: "ask";
}

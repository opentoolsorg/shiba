/**
 * Custom API requests: build the exact request an operation's arguments
 * describe, attach the integration's credential in the Worker, and send it
 * with the outbound guard (public https host under the registered base URL,
 * no redirects, a timeout and a response size cap).
 *
 * The credential is added after the preview is taken, so a preview, an
 * approval payload or a tool result never contains it.
 */
import {
  CUSTOM_API_LIMITS,
  type CustomApiAuthConfig,
  type CustomApiAuthScheme,
  type CustomApiCallResult,
  type CustomApiMethod,
  type CustomApiRequestPreview,
} from "@shiba/shared";
import { hasEncodedPathEscape, isForbiddenEndpointHost, validateCustomEndpointBaseURL } from "./custom-endpoints.js";
import { pathPlaceholders } from "./custom-api-schema.js";
import { fetchNoRedirect } from "./no-redirect-fetch.js";

export interface CustomApiRequestTarget {
  baseUrl: string;
  authScheme: CustomApiAuthScheme;
  authConfig: CustomApiAuthConfig;
}

export interface CustomApiRequestOperation {
  method: CustomApiMethod;
  pathTemplate: string;
}

export interface BuiltCustomApiRequest {
  method: CustomApiMethod;
  url: URL;
  body?: string;
  preview: CustomApiRequestPreview;
}

export class CustomApiRequestError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "CustomApiRequestError";
  }
}

const FORBIDDEN_AUTH_HEADERS = new Set([
  "host", "content-length", "content-type", "transfer-encoding", "connection", "upgrade", "te", "trailer",
  "keep-alive", "proxy-authorization", "proxy-connection", "accept", "user-agent",
]);

/** Validate a base URL with the same public-https rules as custom model endpoints. */
export function validateCustomApiBaseUrl(raw: string): string {
  return validateCustomEndpointBaseURL(raw).baseURL;
}

/** Header names an admin may choose for an API key or signature. */
export function isAllowedAuthHeader(name: string): boolean {
  return /^[A-Za-z][A-Za-z0-9-]{0,63}$/.test(name) && !FORBIDDEN_AUTH_HEADERS.has(name.toLowerCase());
}

export function describeCustomApiAuth(scheme: CustomApiAuthScheme, config: CustomApiAuthConfig): string {
  switch (scheme) {
    case "none": return "No credential is sent.";
    case "bearer": return "Shiba adds the saved token as Authorization: Bearer.";
    case "api_key_header": return `Shiba adds the saved key in the ${config.headerName ?? "X-API-Key"} header.`;
    case "api_key_query": return `Shiba adds the saved key as the ${config.queryName ?? "api_key"} query parameter.`;
    case "basic": return `Shiba adds basic auth for ${config.username ?? "the saved user"} with the saved password.`;
    case "hmac_body": return `Shiba signs the exact body with the saved secret (HMAC-SHA256, hex) in the ${config.signatureHeader ?? "X-Signature"} header.`;
  }
}

function scalar(value: unknown, name: string): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  throw new CustomApiRequestError("invalid_arguments", `${name} must be a string, number or boolean.`);
}

/**
 * Turn checked arguments into the exact request. Path values are encoded and
 * the result must stay under the base URL's host and path, so an argument can
 * never move the request to another host or escape the registered prefix.
 */
export function buildCustomApiRequest(
  target: CustomApiRequestTarget,
  operation: CustomApiRequestOperation,
  args: Record<string, unknown>,
): BuiltCustomApiRequest {
  const base = new URL(validateCustomApiBaseUrl(target.baseUrl));
  const placeholders = pathPlaceholders(operation.pathTemplate);
  let path = operation.pathTemplate;
  for (const name of placeholders) {
    if (!Object.hasOwn(args, name)) throw new CustomApiRequestError("invalid_arguments", `${name} is required.`);
    const value = scalar(args[name], name);
    if (!value || value === "." || value === "..") throw new CustomApiRequestError("invalid_arguments", `${name} must not be empty or a dot segment.`);
    path = path.replace(`{${name}}`, encodeURIComponent(value));
  }
  const basePath = base.pathname.replace(/\/+$/, "");
  const url = new URL(`${base.origin}${basePath}${path}`);
  for (const [name, value] of Object.entries(args)) {
    if (name === "body" || placeholders.includes(name) || value === undefined || value === null) continue;
    if (Array.isArray(value)) for (const item of value) url.searchParams.append(name, scalar(item, name));
    else url.searchParams.append(name, scalar(value, name));
  }
  if (url.origin !== base.origin || !(url.pathname === basePath || url.pathname.startsWith(`${basePath}/`)) ||
      hasEncodedPathEscape(url.pathname) || isForbiddenEndpointHost(url.hostname)) {
    throw new CustomApiRequestError("destination_not_allowed", "The request would leave the registered base URL.");
  }
  if (target.authScheme === "api_key_query" && url.searchParams.has(target.authConfig.queryName ?? "api_key")) {
    throw new CustomApiRequestError("invalid_arguments", "An argument uses the query parameter reserved for the API key.");
  }
  const hasBody = Object.hasOwn(args, "body") && args.body !== undefined && operation.method !== "GET";
  const body = hasBody ? JSON.stringify(args.body) : undefined;
  if (body !== undefined && new TextEncoder().encode(body).byteLength > CUSTOM_API_LIMITS.maxArgumentBytes) {
    throw new CustomApiRequestError("invalid_arguments", "The request body is larger than 32 KB.");
  }
  return {
    method: operation.method,
    url,
    ...(body !== undefined ? { body } : {}),
    preview: {
      method: operation.method,
      url: url.href,
      ...(hasBody ? { body: args.body } : {}),
      auth: describeCustomApiAuth(target.authScheme, target.authConfig),
    },
  };
}

function base64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Attach the credential for one scheme. Runs only in the Worker, after any preview. */
export async function applyCustomApiAuth(
  scheme: CustomApiAuthScheme,
  config: CustomApiAuthConfig,
  secret: string | null,
  request: { url: URL; headers: Headers; body?: string },
): Promise<void> {
  if (scheme === "none") return;
  if (!secret) throw new CustomApiRequestError("credential_missing", "This API has no saved credential.");
  switch (scheme) {
    case "bearer":
      request.headers.set("authorization", `Bearer ${secret}`);
      return;
    case "api_key_header":
      request.headers.set(config.headerName ?? "X-API-Key", secret);
      return;
    case "api_key_query":
      request.url.searchParams.set(config.queryName ?? "api_key", secret);
      return;
    case "basic":
      request.headers.set("authorization", `Basic ${base64(`${config.username ?? ""}:${secret}`)}`);
      return;
    case "hmac_body":
      request.headers.set(config.signatureHeader ?? "X-Signature", await hmacHex(secret, request.body ?? ""));
      return;
  }
}

async function readCapped(response: Response, limit: number): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) return { text: "", truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = limit - size;
    if (value.byteLength > room) {
      chunks.push(value.subarray(0, Math.max(0, room)));
      size = limit;
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  const joined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
  return { text: new TextDecoder().decode(joined), truncated };
}

/** Send a built request with the credential attached. Never follows a redirect. */
export async function sendCustomApiRequest(
  target: CustomApiRequestTarget,
  built: BuiltCustomApiRequest,
  secret: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<CustomApiCallResult> {
  const url = new URL(built.url.href);
  if (url.protocol !== "https:" || isForbiddenEndpointHost(url.hostname)) {
    throw new CustomApiRequestError("destination_not_allowed", "The request host is not a public https endpoint.");
  }
  const headers = new Headers({ accept: "application/json, text/plain;q=0.9, */*;q=0.1", "user-agent": "Shiba-CustomApi/1" });
  if (built.body !== undefined) headers.set("content-type", "application/json");
  await applyCustomApiAuth(target.authScheme, target.authConfig, secret, { url, headers, ...(built.body !== undefined ? { body: built.body } : {}) });
  let response: Response;
  try {
    response = await fetchNoRedirect(fetchImpl, url.href, {
      method: built.method,
      headers,
      ...(built.body !== undefined ? { body: built.body } : {}),
      signal: AbortSignal.timeout(CUSTOM_API_LIMITS.timeoutMs),
    });
  } catch (error) {
    if (error instanceof Error && error.message === "redirect_rejected") {
      throw new CustomApiRequestError("redirect_rejected", "The API answered with a redirect, which Shiba does not follow.");
    }
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new CustomApiRequestError("timeout", `The API did not answer within ${CUSTOM_API_LIMITS.timeoutMs / 1000} seconds.`);
    }
    throw new CustomApiRequestError("transport_unavailable", "The API could not be reached.");
  }
  const { text, truncated } = await readCapped(response, CUSTOM_API_LIMITS.maxResponseBytes);
  return {
    status: response.status,
    contentType: (response.headers.get("content-type") ?? "").slice(0, 200),
    body: text,
    truncated,
  };
}

/**
 * Custom OpenAI-compatible endpoint connections (per-user BYOK).
 *
 * Metadata lives in AGENT_TOKENS KV as unencrypted JSON under
 * `user_custom_endpoint:<userId>:<connId>` — label and baseURL are not
 * secret. The API key is encrypted per-user in the same vault lane as the
 * fixed provider keys (`user_provider_secret:<userId>:custom:<connId>`) and
 * never leaves the Worker: egress injects it as a bearer token outside the
 * container.
 *
 * The base URL is validated here at connect time with the same rigor the
 * egress lane applies in fetchWithUserKey — exact scheme/host/port, no
 * userinfo, no query — plus the SSRF guard: no localhost, private, loopback,
 * link-local, or internal hosts. The frozen route carries the normalized
 * baseURL and host; neither is ever derived from model text at runtime.
 */

import type { ApprovedRoute } from "@shiba/shared";
import {
  type CustomEndpointConnection,
  isCustomEndpointConnection,
  isCustomEndpointId,
} from "@shiba/shared";
import type { Env } from "./env.js";
import { assertCustomEndpointHostAllowed } from "./harness/types.js";
import {
  assertPastableSecret,
  customEndpointSecretKind,
  deleteUserProviderSecret,
  putUserProviderSecret,
  readUserProviderSecret,
} from "./user-provider-keys.js";

const METADATA_PREFIX = "user_custom_endpoint:";
const MAX_LABEL_LENGTH = 80;
const MAX_DEFAULT_MODEL_LENGTH = 256;

type KeyEnv = Pick<Env, "MODEL_CREDENTIAL_KEY" | "VAULT_KEYRING" | "VAULT_WRITE_V2"> & {
  AGENT_TOKENS?: Env["AGENT_TOKENS"];
};

function metadataKey(userId: string, connectionId: string): string {
  return `${METADATA_PREFIX}${encodeURIComponent(userId)}:${connectionId}`;
}

function metadataPrefix(userId: string): string {
  return `${METADATA_PREFIX}${encodeURIComponent(userId)}:`;
}

// ---------------------------------------------------------------------------
// baseURL validation — the connect-time SSRF guard
// ---------------------------------------------------------------------------

function parseIPv4(host: string): number[] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    nums.push(n);
  }
  return nums;
}

/** Expand a URL-normalized IPv6 host (brackets optional) into its 8 hextets. */
function parseIPv6(host: string): number[] | null {
  const bare = host.replace(/^\[/, "").replace(/\]$/, "").toLowerCase();
  if (!bare.includes(":")) return null;
  if ((bare.match(/::/g) ?? []).length > 1) return null;
  const pieces: number[] = [];
  const parseSide = (side: string): number[] | null => {
    if (side === "") return [];
    const out: number[] = [];
    for (const part of side.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      out.push(parseInt(part, 16));
    }
    return out;
  };
  if (bare.includes("::")) {
    const [left, right] = bare.split("::") as [string, string];
    const l = parseSide(left);
    const r = parseSide(right);
    if (l === null || r === null) return null;
    const missing = 8 - l.length - r.length;
    if (missing < 1) return null;
    pieces.push(...l, ...new Array<number>(missing).fill(0), ...r);
  } else {
    const all = parseSide(bare);
    if (all === null || all.length !== 8) return null;
    pieces.push(...all);
  }
  return pieces.length === 8 ? pieces : null;
}

function isPrivateIPv4(nums: number[]): boolean {
  const [a, b, c] = nums as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true;
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local (incl. cloud metadata 169.254.169.254)
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT shared space
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast + reserved
  return false;
}

function isPrivateIPv6(pieces: number[]): boolean {
  const [p0, p1, p2, p3, p4, p5, p6, p7] = pieces as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  // fc00::/7 unique-local
  if ((p0 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 link-local, and fec0::/10, the old site-local range
  if ((p0 & 0xff80) === 0xfe80) return true;
  // ff00::/8 multicast
  if ((p0 & 0xff00) === 0xff00) return true;
  // Tunnels and local NAT64 (2002::/16, 2001::/32, 64:ff9b:1::/48) can lead to any IPv4 address.
  if (p0 === 0x2002 || (p0 === 0x2001 && p1 === 0) || (p0 === 0x64 && p1 === 0xff9b && p2 === 1)) return true;
  // These forms hold an IPv4 address in the last two parts, and it decides:
  // ::a.b.c.d (also :: and ::1), ::ffff:a.b.c.d, ::ffff:0:a.b.c.d and NAT64 64:ff9b::a.b.c.d.
  const prefix = [p0, p1, p2, p3, p4, p5].map((part) => part.toString(16)).join(":");
  if (["0:0:0:0:0:0", "0:0:0:0:0:ffff", "0:0:0:0:ffff:0", "64:ff9b:0:0:0:0"].includes(prefix)) {
    return isPrivateIPv4([(p6 >> 8) & 0xff, p6 & 0xff, (p7 >> 8) & 0xff, p7 & 0xff]);
  }
  return false;
}

/** Loopback/private/link-local/internal hosts the SSRF guard refuses. */
export function isForbiddenEndpointHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/\.+$/, "");
  if (normalized === "") return true;
  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal") ||
    normalized.endsWith(".lan") ||
    normalized.endsWith(".home.arpa")
  ) {
    return true;
  }
  const v4 = parseIPv4(normalized);
  if (v4 !== null) return isPrivateIPv4(v4);
  if (normalized.includes(":") || normalized.startsWith("[")) {
    const v6 = parseIPv6(normalized);
    if (v6 === null) return true; // unparseable IP literal — fail closed
    return isPrivateIPv6(v6);
  }
  return false;
}

/**
 * Detect percent-encoded separators or dot segments, including repeated
 * encoding, before a credential-bearing prefix check trusts a URL path.
 * The URL parser canonicalizes plain dot segments; this catches the encoded
 * forms upstream servers may decode after our check.
 */
export function hasEncodedPathEscape(pathname: string): boolean {
  let current = pathname;
  for (let depth = 0; depth < 8; depth += 1) {
    const slashCanonical = current.replace(/\\/g, "/");
    const segments = slashCanonical.split("/");
    if (segments.includes(".") || segments.includes("..")) return true;
    if (!current.includes("%")) return false;
    if (/%2f|%5c/i.test(current)) return true;
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) return true;
      current = decoded;
    } catch {
      return true;
    }
  }
  return true;
}

export interface ValidatedEndpointBaseURL {
  /** Normalized base URL: https origin + path, no trailing slash, no query/fragment. */
  baseURL: string;
  /** Lowercased exact host egress pins per run. */
  host: string;
  /** URL-normalized explicit port, or "" for the https default. */
  port: string;
  /** Path prefix requests must stay under ("" when the URL is origin-only). */
  pathPrefix: string;
}

/**
 * Validate and normalize a user-supplied OpenAI-compatible base URL.
 * Throws with an operator-readable reason. The rules match the egress
 * lane's own destination check, plus the SSRF host guard:
 *  - https only, no userinfo, no query or fragment (credential smuggling);
 *  - host must not be localhost, private, loopback, link-local, or internal;
 *  - port is the https default or an explicit high port (>= 1024).
 */
export function validateCustomEndpointBaseURL(raw: string): ValidatedEndpointBaseURL {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.length > 2048) {
    throw new Error("Enter the endpoint's base URL, e.g. https://api.example.com/v1.");
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("The base URL is not a valid URL.");
  }
  if (url.protocol !== "https:") {
    throw new Error("The base URL must use https — keys are attached to these requests.");
  }
  if (url.username !== "" || url.password !== "") {
    throw new Error(
      "The base URL must not carry a username or password — paste the key in the key field.",
    );
  }
  if (url.search !== "" || url.hash !== "") {
    throw new Error("The base URL must not carry query parameters or a fragment.");
  }
  if (isForbiddenEndpointHost(url.hostname)) {
    throw new Error(
      "The base URL host must be a public endpoint — not localhost, a private address, or an internal host.",
    );
  }
  try {
    assertCustomEndpointHostAllowed(url.hostname);
  } catch {
    throw new Error("The base URL host is reserved for Shiba's protected provider, git, subscription, or control-plane egress lanes.");
  }
  if (hasEncodedPathEscape(url.pathname)) {
    throw new Error("The base URL path must not contain encoded separators or dot segments.");
  }
  if (url.port !== "") {
    const port = Number(url.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      throw new Error("The base URL port must be 443 or a high port (1024+).");
    }
  }
  const path = url.pathname.replace(/\/+$/, "");
  const portPart = url.port === "" ? "" : `:${url.port}`;
  const hostPart = url.hostname.includes(":")
    ? `[${url.hostname.replace(/^\[|\]$/g, "")}]`
    : url.hostname;
  const baseURL = `https://${hostPart}${portPart}${path}`;
  return { baseURL, host: url.hostname.toLowerCase(), port: url.port, pathPrefix: path };
}

// ---------------------------------------------------------------------------
// Connection CRUD — metadata in KV, key in the encrypted vault lane
// ---------------------------------------------------------------------------

function mintConnectionId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return `ep_${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export interface CreateCustomEndpointInput {
  label: string;
  baseURL: string;
  key: string;
  defaultModel?: string;
}

/**
 * Connect one endpoint: validate the destination, encrypt the key into the
 * per-user vault lane, then write the metadata record. A partial failure
 * after the key write cleans the key up — no orphaned credential material.
 */
export async function createCustomEndpoint(
  env: KeyEnv,
  userId: string,
  input: CreateCustomEndpointInput,
): Promise<CustomEndpointConnection> {
  if (!env.AGENT_TOKENS) {
    throw new Error("Sign-in storage is not ready on this deployment.");
  }
  const label = input.label.trim();
  if (label === "" || label.length > MAX_LABEL_LENGTH) {
    throw new Error(`Name the endpoint in ${MAX_LABEL_LENGTH} characters or fewer.`);
  }
  const validated = validateCustomEndpointBaseURL(input.baseURL);
  const secret = assertPastableSecret(input.key);
  const defaultModel = input.defaultModel?.trim() ?? "";
  if (defaultModel.length > MAX_DEFAULT_MODEL_LENGTH || /\s/.test(defaultModel)) {
    throw new Error("The default model must be a single model id, e.g. gemini-2.5-flash.");
  }
  const id = mintConnectionId();
  await putUserProviderSecret(env, userId, customEndpointSecretKind(id), secret);
  const record: CustomEndpointConnection = {
    id,
    label,
    baseURL: validated.baseURL,
    createdAt: Date.now(),
    ...(defaultModel !== "" ? { defaultModel } : {}),
  };
  try {
    await env.AGENT_TOKENS.put(metadataKey(userId, id), JSON.stringify(record));
  } catch (error) {
    await deleteUserProviderSecret(env, userId, customEndpointSecretKind(id)).catch(() => {});
    throw error;
  }
  return record;
}

function parseMetadata(raw: string | null): CustomEndpointConnection | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isCustomEndpointConnection(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** One user's connections, oldest first. Key material is never read here. */
export async function listCustomEndpoints(
  env: KeyEnv,
  userId: string,
): Promise<CustomEndpointConnection[]> {
  if (!env.AGENT_TOKENS) return [];
  const prefix = metadataPrefix(userId);
  const names: string[] = [];
  let cursor: string | undefined;
  do {
    const listed = await env.AGENT_TOKENS.list({
      prefix,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    names.push(...listed.keys.map((key) => key.name));
    cursor = listed.list_complete ? undefined : listed.cursor;
  } while (cursor !== undefined);
  const records = await Promise.all(
    names.map(async (name) => parseMetadata(await env.AGENT_TOKENS!.get(name, { type: "text" }))),
  );
  return records
    .filter((record): record is CustomEndpointConnection => record !== null)
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** Look up one connection for its owner. Returns null when missing or foreign. */
export async function getCustomEndpoint(
  env: KeyEnv,
  userId: string,
  connectionId: string,
): Promise<CustomEndpointConnection | null> {
  if (!env.AGENT_TOKENS || !isCustomEndpointId(connectionId)) return null;
  return parseMetadata(
    await env.AGENT_TOKENS.get(metadataKey(userId, connectionId), { type: "text" }),
  );
}

/** Delete both the metadata record and the encrypted key. Idempotent. */
export async function deleteCustomEndpoint(
  env: KeyEnv,
  userId: string,
  connectionId: string,
): Promise<void> {
  if (!env.AGENT_TOKENS || !isCustomEndpointId(connectionId)) return;
  await env.AGENT_TOKENS.delete(metadataKey(userId, connectionId));
  await deleteUserProviderSecret(env, userId, customEndpointSecretKind(connectionId));
}

/** The normalized endpoint pin a frozen route carries — derived only from the stored record. */
export function endpointPinFor(record: CustomEndpointConnection): {
  connectionId: string;
  baseURL: string;
  host: string;
  label: string;
  pathPrefix: string;
} {
  const validated = validateCustomEndpointBaseURL(record.baseURL);
  return {
    connectionId: record.id,
    baseURL: validated.baseURL,
    host: validated.host,
    label: record.label,
    pathPrefix: validated.pathPrefix === "" ? "/" : validated.pathPrefix,
  };
}

/**
 * The async dispatch/preflight recheck for a frozen custom endpoint route:
 * the connection must still exist for the initiating user, its normalized
 * pin must match what approval froze, and the encrypted key must still read.
 * Every failure is closed — a deleted or altered endpoint never substitutes.
 */
export async function revalidateCustomEndpointRoute(
  env: KeyEnv,
  userId: string | undefined,
  route: ApprovedRoute,
): Promise<string | null> {
  const pin = route.customEndpoint;
  if (pin === undefined) return null;
  if (userId === undefined || userId.trim() === "") {
    return "The run has no initiating user for its custom endpoint.";
  }
  const record = await getCustomEndpoint(env, userId, pin.connectionId);
  if (record === null) {
    return "The approved custom endpoint no longer exists.";
  }
  let current: { baseURL: string; host: string; label: string; pathPrefix: string };
  try {
    current = endpointPinFor(record);
  } catch {
    return "The approved custom endpoint record is invalid.";
  }
  if (current.baseURL !== pin.baseURL || current.host !== pin.host || (pin.label !== undefined && current.label !== pin.label) || (pin.pathPrefix !== undefined && current.pathPrefix !== pin.pathPrefix)) {
    return "The approved custom endpoint changed since approval.";
  }
  const secret = await readUserProviderSecret(
    env,
    userId,
    customEndpointSecretKind(pin.connectionId),
  );
  if (secret === null) {
    return "The approved custom endpoint key is missing — reconnect it in Settings → Providers.";
  }
  return null;
}

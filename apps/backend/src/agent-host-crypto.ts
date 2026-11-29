import {
  AGENT_HOST_CREDENTIAL_TTL_MS,
  type AgentHostFolderGrant,
} from "@shiba/shared";

const encoder = new TextEncoder();

export function bytesToBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (const byte of input) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

export function base64UrlToBytes(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/u.test(value)) return null;
  try {
    const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
    return out;
  } catch {
    return null;
  }
}

export async function sha256Bytes(value: string | Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", typeof value === "string" ? encoder.encode(value) : value as unknown as BufferSource));
}

export async function sha256Hex(value: string | Uint8Array): Promise<string> {
  return [...await sha256Bytes(value)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function sha256Base64Url(value: string | Uint8Array): Promise<string> {
  return bytesToBase64Url(await sha256Bytes(value));
}

export function randomBase64Url(bytes = 24): string {
  const out = new Uint8Array(bytes);
  crypto.getRandomValues(out);
  return bytesToBase64Url(out);
}

export async function hmacSha256(secret: string, value: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

async function hmacVerify(secret: string, value: string, signature: Uint8Array): Promise<boolean> {
  if (signature.length !== 32) return false;
  try {
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    return await crypto.subtle.verify("HMAC", key, signature as unknown as BufferSource, encoder.encode(value));
  } catch {
    return false;
  }
}

export async function verifyEd25519(publicKeyBase64Url: string, message: string, signatureBase64Url: string): Promise<boolean> {
  const publicKeyBytes = base64UrlToBytes(publicKeyBase64Url);
  const signature = base64UrlToBytes(signatureBase64Url);
  // Ed25519 SPKI keys are 44 bytes here because the host stores the WebCrypto
  // export, while signatures are exactly 64 bytes. Length-check first: some
  // workerd compatibility modes throw rather than returning false.
  if (publicKeyBytes?.length !== 44 || signature?.length !== 64) return false;
  try {
    const key = await crypto.subtle.importKey("spki", publicKeyBytes as unknown as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, signature as unknown as BufferSource, encoder.encode(message));
  } catch {
    return false;
  }
}

const WORDS = [
  "amber", "anchor", "apple", "arch", "atlas", "basil", "beacon", "birch",
  "breeze", "brook", "cable", "canyon", "cedar", "cinder", "clover", "comet",
  "coral", "cricket", "crystal", "dawn", "delta", "drift", "ember", "falcon",
  "fern", "flint", "forest", "frost", "garden", "glacier", "harbor", "hazel",
  "heron", "island", "jasper", "juniper", "kestrel", "lagoon", "lantern", "linden",
  "lotus", "lumen", "maple", "meadow", "meridian", "mesa", "mist", "onyx",
  "orchid", "otter", "pebble", "pepper", "pilot", "pine", "plover", "quartz",
  "raven", "reed", "ridge", "river", "rocket", "saffron", "sage", "shadow",
  "sierra", "silver", "solace", "sparrow", "spruce", "stone", "summit", "thicket",
  "timber", "topaz", "trails", "tulip", "umber", "valley", "velvet", "violet",
  "walnut", "willow", "zephyr", "zinnia",
] as const;

/** Deterministic human comparison phrase bound to the single-use code and host key. */
export async function agentHostVerificationPhrase(pairingCodeHash: string, publicKeyBase64Url: string): Promise<string> {
  const digest = await sha256Bytes(`shiba-agent-host-verification-v1\n${pairingCodeHash}\n${publicKeyBase64Url}`);
  return [0, 1, 2].map((index) => WORDS[(digest[index] ?? 0) % WORDS.length]).join("-");
}

export function canonicalAgentHostRequest(input: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  bodySha256: string;
  credentialId?: string;
}): string {
  return [
    "shiba-agent-host-request-v1",
    input.method.toUpperCase(),
    input.path,
    input.timestamp,
    input.nonce,
    input.bodySha256,
    input.credentialId ?? "",
  ].join("\n");
}

export function canonicalEnrollmentProof(hostId: string, proofChallenge: string, timestamp: string, nonce: string): string {
  return ["shiba-agent-host-enrollment-v2", hostId, proofChallenge, timestamp, nonce].join("\n");
}

export interface AgentHostCredentialClaims {
  version: 1;
  audience: "shiba-agent-host";
  credentialId: string;
  hostId: string;
  ownerId: string;
  keyFingerprint: string;
  grantHash: string;
  grantVersion: number;
  issuedAt: number;
  expiresAt: number;
}

export async function agentHostKeyFingerprint(publicKeyBase64Url: string): Promise<string | null> {
  const bytes = base64UrlToBytes(publicKeyBase64Url);
  if (bytes?.length !== 44) return null;
  return (await sha256Hex(bytes)).slice(0, 32);
}

export async function canonicalizeFolderGrant(input: {
  roots: string[];
  approvedAt: number;
  approvedBy: string;
}): Promise<AgentHostFolderGrant | null> {
  const roots = [...new Set(input.roots.map((root) => root.trim()).filter((root) => root.startsWith("/") && !root.includes("\0") && !root.includes("..")))].sort();
  if (roots.length === 0 || roots.length > 16) return null;
  return {
    version: 1,
    mode: "selected_roots",
    roots,
    approvedAt: Math.floor(input.approvedAt),
    approvedBy: input.approvedBy.slice(0, 200),
  };
}

export async function folderGrantHash(grant: AgentHostFolderGrant): Promise<string> {
  return sha256Hex(JSON.stringify(grant));
}

export async function issueAgentHostCredential(secret: string, input: {
  hostId: string;
  ownerId: string;
  keyFingerprint: string;
  grant: AgentHostFolderGrant;
  credentialId?: string;
  issuedAt?: number;
}): Promise<{ token: string; claims: AgentHostCredentialClaims }> {
  const issuedAt = input.issuedAt ?? Date.now();
  const claims: AgentHostCredentialClaims = {
    version: 1,
    audience: "shiba-agent-host",
    credentialId: input.credentialId ?? `ahcred_${randomBase64Url(18)}`,
    hostId: input.hostId,
    ownerId: input.ownerId,
    keyFingerprint: input.keyFingerprint,
    grantHash: await folderGrantHash(input.grant),
    grantVersion: input.grant.version,
    issuedAt,
    expiresAt: issuedAt + AGENT_HOST_CREDENTIAL_TTL_MS,
  };
  const payload = bytesToBase64Url(encoder.encode(JSON.stringify(claims)));
  const signed = `shiba-agent-host-credential-v1.${payload}`;
  const signature = bytesToBase64Url(await hmacSha256(secret, signed));
  return { token: `shah1.${payload}.${signature}`, claims };
}

export async function verifyAgentHostCredential(secret: string, token: string): Promise<AgentHostCredentialClaims | null> {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "shah1") return null;
  const payloadBytes = base64UrlToBytes(parts[1] ?? "");
  const signature = base64UrlToBytes(parts[2] ?? "");
  if (!payloadBytes || payloadBytes.length > 2048 || !signature) return null;
  const signed = `shiba-agent-host-credential-v1.${parts[1]}`;
  if (!await hmacVerify(secret, signed, signature)) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes)) as Partial<AgentHostCredentialClaims>;
    if (parsed.version !== 1 || parsed.audience !== "shiba-agent-host" ||
      typeof parsed.credentialId !== "string" || typeof parsed.hostId !== "string" ||
      typeof parsed.ownerId !== "string" || typeof parsed.keyFingerprint !== "string" ||
      typeof parsed.grantHash !== "string" || parsed.grantVersion !== 1 ||
      typeof parsed.issuedAt !== "number" || typeof parsed.expiresAt !== "number" ||
      parsed.expiresAt - parsed.issuedAt !== AGENT_HOST_CREDENTIAL_TTL_MS || parsed.expiresAt <= Date.now()) return null;
    return parsed as AgentHostCredentialClaims;
  } catch {
    return null;
  }
}

export interface AgentHostPairingCodeClaims {
  version: 1;
  audience: "shiba-agent-host-pair";
  ownerId: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
}

export async function issueAgentHostPairingCode(secret: string, ownerId: string, expiresInMs: number): Promise<{ code: string; claims: AgentHostPairingCodeClaims }> {
  const issuedAt = Date.now();
  const claims: AgentHostPairingCodeClaims = {
    version: 1,
    audience: "shiba-agent-host-pair",
    ownerId,
    nonce: randomBase64Url(24),
    issuedAt,
    expiresAt: issuedAt + expiresInMs,
  };
  const payload = bytesToBase64Url(encoder.encode(JSON.stringify(claims)));
  const signed = `shiba-agent-host-pairing-code-v1.${payload}`;
  const signature = bytesToBase64Url(await hmacSha256(secret, signed));
  return { code: `ahp1.${payload}.${signature}`, claims };
}

export async function verifyAgentHostPairingCode(secret: string, code: string): Promise<AgentHostPairingCodeClaims | null> {
  const parts = code.split(".");
  if (parts.length !== 3 || parts[0] !== "ahp1") return null;
  const payloadBytes = base64UrlToBytes(parts[1] ?? "");
  const signature = base64UrlToBytes(parts[2] ?? "");
  if (!payloadBytes || payloadBytes.length > 1024 || !signature) return null;
  if (!await hmacVerify(secret, `shiba-agent-host-pairing-code-v1.${parts[1]}`, signature)) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes)) as Partial<AgentHostPairingCodeClaims>;
    if (parsed.version !== 1 || parsed.audience !== "shiba-agent-host-pair" ||
      typeof parsed.ownerId !== "string" || parsed.ownerId.length === 0 || parsed.ownerId.length > 200 ||
      typeof parsed.nonce !== "string" || parsed.nonce.length < 16 ||
      typeof parsed.issuedAt !== "number" || typeof parsed.expiresAt !== "number" ||
      parsed.expiresAt <= Date.now() || parsed.expiresAt <= parsed.issuedAt) return null;
    return parsed as AgentHostPairingCodeClaims;
  } catch {
    return null;
  }
}

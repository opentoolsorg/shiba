/**
 * `/api/agent-hosts` is the dashboard operator's enrollment surface.
 * `/api/agent-host/*` is the outbound host surface and authenticates itself:
 * every device request carries a 15-minute HMAC credential plus an Ed25519
 * proof over method, path, timestamp, nonce, body digest, and credential id.
 */
import {
  AGENT_HOST_CREDENTIAL_HEADER,
  AGENT_HOST_ID_HEADER,
  AGENT_HOST_NONCE_HEADER,
  AGENT_HOST_PAIRING_CODE_TTL_MS,
  AGENT_HOST_SIGNATURE_HEADER,
  AGENT_HOST_TIMESTAMP_HEADER,
  LOCAL_RUNTIME_FLAG,
  agentHostApproveRequestSchema,
  agentHostCredentialRequestSchema,
  agentHostEnrollRequestSchema,
} from "@shiba/shared";
import type { Env } from "./env.js";
import { localDispatchStub } from "./local-dispatch.js";
import { isAuthorizedRequest, rejectCrossSiteDashboardMutation, requireJsonContentType, resolveUserId } from "./request-auth.js";
import { isTeamDeploymentOperator } from "./team-member-auth.js";
import { methodNotAllowed } from "./route-utils.js";
import {
  agentHostKeyFingerprint,
  agentHostVerificationPhrase,
  canonicalizeFolderGrant,
  issueAgentHostPairingCode,
  sha256Hex,
  verifyAgentHostCredential,
  verifyAgentHostPairingCode,
} from "./agent-host-crypto.js";

const DEVICE_PREFIX = "/api/agent-host/";
const ADMIN_PREFIX = "/api/agent-hosts";
const OWNER_DEFAULT = "default";

export function isAgentHostDevicePath(pathname: string): boolean {
  return pathname.startsWith(DEVICE_PREFIX);
}

function signingSecret(env: Env): string | null {
  const secret = env.PAIRING_SECRET?.trim() ?? "";
  return env[LOCAL_RUNTIME_FLAG] === "1" && env.LocalDispatch && secret.length >= 32 ? secret : null;
}

async function jsonObject(request: Request, maxBytes = 32 * 1024): Promise<Record<string, unknown> | Response> {
  const text = await request.text();
  if (text.length > maxBytes) return Response.json({ error: "Request body is too large." }, { status: 413 });
  try {
    const parsed = JSON.parse(text || "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("object");
    return { ...parsed as Record<string, unknown>, __rawBody: text };
  } catch {
    return Response.json({ error: "Request body must be a JSON object." }, { status: 400 });
  }
}

async function operatorOwner(request: Request, env: Env): Promise<string | null> {
  if (!await isAuthorizedRequest(request, env) || !await isTeamDeploymentOperator(request, env)) return null;
  return (await resolveUserId(request, env)) ?? OWNER_DEFAULT;
}

function stripInternalFields(body: Record<string, unknown>): Record<string, unknown> {
  const { __rawBody: _raw, ...rest } = body;
  return rest;
}

async function forwardOwner(env: Env, ownerId: string, path: string, body: unknown): Promise<Response> {
  return localDispatchStub(env, ownerId).fetch(new Request(`https://local-dispatch${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function handleAgentHostAdmin(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== ADMIN_PREFIX && !url.pathname.startsWith(`${ADMIN_PREFIX}/`)) return null;
  if (!signingSecret(env)) return Response.json({ error: "Agent host runtime is not enabled." }, { status: 404 });
  const ownerId = await operatorOwner(request, env);
  if (!ownerId) return Response.json({ error: "Deployment operator authentication required." }, { status: 401 });
  const mutationRejected = rejectCrossSiteDashboardMutation(request) ?? (request.method === "GET" || request.method === "HEAD" ? null : requireJsonContentType(request));
  if (mutationRejected) return mutationRejected;

  if (url.pathname === `${ADMIN_PREFIX}/pairing-codes`) {
    if (request.method !== "POST") return methodNotAllowed();
    const secret = signingSecret(env) ?? "";
    const issued = await issueAgentHostPairingCode(secret, ownerId, AGENT_HOST_PAIRING_CODE_TTL_MS);
    const origin = url.origin;
    return Response.json({
      pairingCode: issued.code,
      expiresAt: issued.claims.expiresAt,
      connectCommand: `SHIBA_AGENT_HOST=1 SHIBA_AGENT_HOST_CODE='${issued.code}' node scripts/shiba-local-daemon.mjs --connect ${origin}`,
    });
  }

  if (url.pathname === ADMIN_PREFIX) {
    if (request.method !== "GET") return methodNotAllowed();
    return forwardOwner(env, ownerId, "/agent-host/list", { ownerId });
  }

  const match = /^\/api\/agent-hosts\/(ah_[a-f0-9]{32})(?:\/(approve|revoke))?$/.exec(url.pathname);
  if (!match) return Response.json({ error: "Not found." }, { status: 404 });
  const [, hostId, action] = match;
  if (action === "approve") {
    if (request.method !== "POST") return methodNotAllowed();
    const body = await jsonObject(request);
    if (body instanceof Response) return body;
    const parsed = agentHostApproveRequestSchema.safeParse(stripInternalFields(body));
    if (!parsed.success) return Response.json({ error: "Invalid agent host approval." }, { status: 400 });
    const grant = await canonicalizeFolderGrant({ roots: parsed.data.roots, approvedAt: Date.now(), approvedBy: ownerId });
    if (!grant) return Response.json({ error: "Folder grants must be absolute host-local roots without traversal." }, { status: 400 });
    return forwardOwner(env, ownerId, "/agent-host/approve", {
      hostId,
      ownerId,
      verificationPhrase: parsed.data.verificationPhrase,
      folderGrant: grant,
    });
  }
  if (action === "revoke" || request.method === "DELETE") {
    if (!["POST", "DELETE"].includes(request.method)) return methodNotAllowed();
    return forwardOwner(env, ownerId, "/agent-host/revoke", { hostId, ownerId });
  }
  return Response.json({ error: "Not found." }, { status: 404 });
}

async function signedDeviceAuth(request: Request, env: Env, rawBody: string, payload: Record<string, unknown>): Promise<{ ownerId: string; auth: Record<string, unknown> } | Response> {
  const secret = signingSecret(env);
  if (!secret) return Response.json({ error: "Agent host runtime is not enabled." }, { status: 404 });
  const credential = request.headers.get(AGENT_HOST_CREDENTIAL_HEADER) ?? "";
  const hostId = request.headers.get(AGENT_HOST_ID_HEADER) ?? "";
  const timestamp = request.headers.get(AGENT_HOST_TIMESTAMP_HEADER) ?? "";
  const nonce = request.headers.get(AGENT_HOST_NONCE_HEADER) ?? "";
  const signature = request.headers.get(AGENT_HOST_SIGNATURE_HEADER) ?? "";
  if (!credential || !hostId || !timestamp || !nonce || !signature) {
    return Response.json({ error: "Agent host credential and request proof are required." }, { status: 401 });
  }
  const claims = await verifyAgentHostCredential(secret, credential);
  const url = new URL(request.url);
  if (!claims || claims.hostId !== hostId) {
    return Response.json({ error: "Agent host credential is invalid." }, { status: 401 });
  }
  return {
    ownerId: claims.ownerId,
    auth: {
      credential,
      claims,
      hostId,
      timestamp,
      nonce,
      signature,
      method: request.method,
      path: url.pathname,
      bodySha256: await sha256Hex(rawBody),
      payloadSize: payload ? JSON.stringify(payload).length : 0,
    },
  };
}

export async function handleAgentHostDevice(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (!isAgentHostDevicePath(url.pathname)) return null;
  const secret = signingSecret(env);
  if (!secret) return Response.json({ error: "Agent host runtime is not enabled." }, { status: 404 });

  if (url.pathname === `${DEVICE_PREFIX}enroll`) {
    if (request.method !== "POST") return methodNotAllowed();
    const body = await jsonObject(request);
    if (body instanceof Response) return body;
    const parsed = agentHostEnrollRequestSchema.safeParse(stripInternalFields(body));
    if (!parsed.success) return Response.json({ error: "Invalid agent host enrollment." }, { status: 400 });
    const codeClaims = await verifyAgentHostPairingCode(secret, parsed.data.pairingCode);
    const keyFingerprint = await agentHostKeyFingerprint(parsed.data.publicKey);
    if (!codeClaims || !keyFingerprint) return Response.json({ error: "Pairing code or device key is invalid." }, { status: 401 });
    const codeHash = await sha256Hex(parsed.data.pairingCode);
    const verificationPhrase = await agentHostVerificationPhrase(codeHash, parsed.data.publicKey);
    const response = await forwardOwner(env, codeClaims.ownerId, "/agent-host/enroll", {
      ownerId: codeClaims.ownerId,
      nonceHash: await sha256Hex(codeClaims.nonce),
      enrollment: parsed.data,
      keyFingerprint,
      verificationPhrase,
    });
    if (response.ok) {
      const enrolled = await response.clone().json() as { hostId?: string };
      if (typeof enrolled.hostId === "string") {
        const indexed = await forwardOwner(env, OWNER_DEFAULT, "/agent-host/index", { hostId: enrolled.hostId, ownerId: codeClaims.ownerId });
        if (!indexed.ok) return Response.json({ error: "Agent host enrollment index is unavailable; retry pairing." }, { status: 503 });
      }
    }
    return response;
  }

  if (url.pathname === `${DEVICE_PREFIX}credentials`) {
    if (request.method !== "POST") return methodNotAllowed();
    const body = await jsonObject(request);
    if (body instanceof Response) return body;
    const parsed = agentHostCredentialRequestSchema.safeParse(stripInternalFields(body));
    if (!parsed.success) return Response.json({ error: "Invalid agent host credential request." }, { status: 400 });
    const lookup = await forwardOwner(env, OWNER_DEFAULT, "/agent-host/lookup-host", { hostId: parsed.data.hostId });
    if (!lookup.ok) return Response.json({ error: "Agent host not found." }, { status: 404 });
    const { ownerId } = await lookup.json() as { ownerId: string };
    return forwardOwner(env, ownerId, "/agent-host/credential/enroll", parsed.data);
  }

  const deviceMatch = /^\/api\/agent-host\/(heartbeat|poll|ack|events|approval|control|credentials\/refresh)(?:\/(ahc_[a-f0-9]{32}))?\/?$/.exec(url.pathname);
  if (!deviceMatch) return Response.json({ error: "Not found." }, { status: 404 });
  if (request.method !== "POST") return methodNotAllowed();
  const [, verb, commandId] = deviceMatch;
  if (verb === "ack" && !commandId) return Response.json({ error: "Not found." }, { status: 404 });
  const body = await jsonObject(request, verb === "events" ? 1024 * 1024 : verb === "ack" ? 24 * 1024 * 1024 : 64 * 1024);
  if (body instanceof Response) return body;
  const rawBody = String(body.__rawBody ?? "{}");
  const payload = stripInternalFields(body);
  const signed = await signedDeviceAuth(request, env, rawBody, payload);
  if (signed instanceof Response) return signed;
  const internalVerb = verb === "credentials/refresh" ? "credential/refresh" : verb;
  const path = `/agent-host/device/${internalVerb}${verb === "ack" ? `/${commandId}` : ""}`;
  return forwardOwner(env, signed.ownerId, path, { auth: signed.auth, payload });
}

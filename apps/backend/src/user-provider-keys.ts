/**
 * Per-user provider secrets (API keys and a Claude setup-token).
 * Ciphertext lives in AGENT_TOKENS. Egress reads it; responses never do.
 */
import type { Env } from "./env.js";
import { decryptAuthJson, encryptAuthJson, modelCredentialKeyConfigured } from "./subscription-credentials.js";

export const USER_SECRET_KINDS = ["google", "xai", "opencode", "claude-setup", "openai-api", "anthropic-api", "openrouter", "groq", "copilot", "kimi", "meta",
  "deepseek", "zai", "minimax", "qwen", "mistral"] as const;
export type UserSecretKind = (typeof USER_SECRET_KINDS)[number];

/**
 * Custom OpenAI-compatible endpoint keys are per-connection: the kind is
 * `custom:<connId>` where the id is server-minted (`ep_*`). They never appear
 * in USER_SECRET_KINDS — that list is the fixed provider catalog — but they
 * share the same encrypted vault lane, so every helper here accepts them.
 */
export type CustomEndpointSecretKind = `custom:${string}`;
export type SecretKind = UserSecretKind | CustomEndpointSecretKind;

/** Validate a secret kind string: a fixed provider kind or `custom:<server-minted id>`. */
export function isSecretKind(kind: string): kind is SecretKind {
  if ((USER_SECRET_KINDS as readonly string[]).includes(kind)) return true;
  return /^custom:ep_[a-z0-9]{8,64}$/.test(kind);
}

/** The vault kind for one custom endpoint connection's key. */
export function customEndpointSecretKind(connectionId: string): CustomEndpointSecretKind {
  return `custom:${connectionId}`;
}

const SECRET_PREFIX = "user_provider_secret:";
const OWNER_PREFIX = "user_provider_owner:";
const WORKSPACE = "installation";

type KeyEnv = Pick<Env, "MODEL_CREDENTIAL_KEY" | "VAULT_KEYRING" | "VAULT_WRITE_V2"> & {
  AGENT_TOKENS?: Env["AGENT_TOKENS"];
};

function secretKey(userId: string, kind: SecretKind): string {
  return `${SECRET_PREFIX}${encodeURIComponent(userId)}:${kind}`;
}

function ownerKey(orgId: string, kind: SecretKind): string {
  return `${OWNER_PREFIX}${encodeURIComponent(orgId)}:${kind}`;
}

export function pasteProviderKind(id: string): UserSecretKind | null {
  if (id === "gemini") return "google";
  if (id === "grok") return "xai";
  if (id === "opencode") return "opencode";
  if (id === "openai") return "openai-api";
  if (id === "anthropic") return "anthropic-api";
  if (id === "deepseek" || id === "zai" || id === "minimax" || id === "qwen" || id === "mistral") return id;
  if (id === "openrouter" || id === "groq" || id === "copilot" || id === "kimi" || id === "meta") return id;
  return null;
}

export function kindForHost(host: string): UserSecretKind | null {
  if (host === "generativelanguage.googleapis.com") return "google";
  if (host === "api.x.ai") return "xai";
  if (host === "opencode.ai") return "opencode";
  if (host === "api.anthropic.com") return "anthropic-api";
  if (host === "api.openai.com") return "openai-api";
  if (host === "openrouter.ai") return "openrouter";
  if (host === "api.groq.com") return "groq";
  if (host === "api.githubcopilot.com") return "copilot";
  if (host === "api.kimi.ai") return "kimi";
  if (host === "api.meta.ai") return "meta";
  if (host === "api.deepseek.com") return "deepseek";
  if (host === "api.z.ai") return "zai";
  if (host === "api.minimax.io") return "minimax";
  if (host === "dashscope-intl.aliyuncs.com") return "qwen";
  if (host === "api.mistral.ai") return "mistral";
  return null;
}

export function assertPastableSecret(value: string): string {
  const secret = value.trim();
  if (secret.length < 12 || secret.length > 4_000 || /\s/.test(secret)) {
    throw new Error("Paste the key from the provider. This page does not take a file or a sentence.");
  }
  return secret;
}

export async function putUserProviderSecret(
  env: KeyEnv,
  userId: string,
  kind: SecretKind,
  secret: string,
): Promise<void> {
  if (!env.AGENT_TOKENS || !modelCredentialKeyConfigured(env)) {
    throw new Error("Sign-in storage is not ready on this deployment.");
  }
  const cipher = await encryptAuthJson(secret, env, WORKSPACE, userId, kind);
  await env.AGENT_TOKENS.put(secretKey(userId, kind), cipher);
  await env.AGENT_TOKENS.put(ownerKey(userId, kind), userId);
}

export async function readUserProviderSecret(
  env: KeyEnv,
  userId: string,
  kind: SecretKind,
): Promise<string | null> {
  if (!env.AGENT_TOKENS || !modelCredentialKeyConfigured(env) || userId.trim() === "") return null;
  const cipher = await env.AGENT_TOKENS.get(secretKey(userId, kind), { type: "text" });
  if (!cipher) return null;
  try {
    const plain = await decryptAuthJson(cipher, env, WORKSPACE, userId, kind);
    return plain.trim() === "" ? null : plain;
  } catch {
    return null;
  }
}

export async function readProviderSecretForOrg(
  env: KeyEnv,
  orgId: string | undefined,
  kind: SecretKind,
  credentialUserId?: string,
): Promise<string | null> {
  const org = orgId?.trim() || "self-hosted";
  if (credentialUserId?.trim()) {
    return readUserProviderSecret(env, credentialUserId.trim(), kind);
  }
  const direct = await readUserProviderSecret(env, org, kind);
  if (direct) return direct;
  if (!env.AGENT_TOKENS) return null;
  const owner = await env.AGENT_TOKENS.get(ownerKey(org, kind), { type: "text" });
  if (!owner || owner === org) return null;
  if (credentialUserId !== undefined && credentialUserId.trim() !== "" && owner !== credentialUserId.trim()) {
    return null;
  }
  return readUserProviderSecret(env, owner, kind);
}

export async function deleteUserProviderSecret(env: KeyEnv, userId: string, kind: SecretKind): Promise<void> {
  if (!env.AGENT_TOKENS) return;
  await env.AGENT_TOKENS.delete(secretKey(userId, kind));
  // The owner alias is written paired with the secret by the same put; a
  // delete that leaves it behind is half a delete.
  await env.AGENT_TOKENS.delete(ownerKey(userId, kind));
}

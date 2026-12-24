import { ORG_MODEL_PROVIDERS, type OrgModelProvider } from "@shiba/shared";
import type { AuditEnv } from "./audit.js";
import {
  deleteOrgSecret,
  getDecryptedOrgSecret,
  getOrgSecretMeta,
  putOrgSecret,
} from "./org-secrets-store.js";

export function isSupportedModelProvider(raw: string): raw is OrgModelProvider {
  return (ORG_MODEL_PROVIDERS as readonly string[]).includes(raw);
}

/**
 * Providers whose company key the sandbox egress proxy attaches to a run
 * (egress.ts). A saved key of any other provider pays for chat only.
 */
const SANDBOX_KEY_PROVIDERS: readonly OrgModelProvider[] = ["anthropic", "openai", "google", "xai"];

export function isSandboxKeyProvider(raw: string): raw is OrgModelProvider {
  return (SANDBOX_KEY_PROVIDERS as readonly string[]).includes(raw);
}

export interface OrgModelKeyStatus {
  provider: OrgModelProvider;
  configured: boolean;
  last4?: string;
  updatedAt?: number;
}

export async function setOrgModelKey(
  env: AuditEnv & { MODEL_CREDENTIAL_KEY?: string; VAULT_KEYRING?: string; VAULT_WRITE_V2?: string },
  orgId: string,
  provider: OrgModelProvider,
  apiKey: string,
): Promise<OrgModelKeyStatus> {
  const meta = await putOrgSecret(env, orgId, "model_key", provider, apiKey);
  return {
    provider,
    configured: true,
    last4: meta.last4,
    updatedAt: meta.updatedAt,
  };
}

export async function getOrgModelKeyStatus(
  env: AuditEnv,
  orgId: string,
  provider: OrgModelProvider,
): Promise<OrgModelKeyStatus> {
  const meta = await getOrgSecretMeta(env, orgId, "model_key", provider);
  return {
    provider,
    configured: meta.configured,
    ...(meta.last4 ? { last4: meta.last4 } : {}),
    ...(meta.updatedAt ? { updatedAt: meta.updatedAt } : {}),
  };
}

/** The names of the providers that have a key, as a statement for a shared call. */
export function orgModelKeyNames(env: AuditEnv, orgId: string): D1PreparedStatement {
  return env.AGENT_AUDIT.prepare("SELECT name FROM org_secrets WHERE org_id = ? AND kind = 'model_key'").bind(orgId);
}

export async function listOrgModelKeyStatuses(
  env: AuditEnv,
  orgId: string,
): Promise<OrgModelKeyStatus[]> {
  return Promise.all(ORG_MODEL_PROVIDERS.map((provider) => getOrgModelKeyStatus(env, orgId, provider)));
}

export async function getDecryptedOrgModelKey(
  env: AuditEnv & { MODEL_CREDENTIAL_KEY?: string; VAULT_KEYRING?: string; VAULT_WRITE_V2?: string },
  orgId: string,
  provider: OrgModelProvider,
): Promise<string | null> {
  return getDecryptedOrgSecret(env, orgId, "model_key", provider);
}

export async function deleteOrgModelKey(
  env: AuditEnv,
  orgId: string,
  provider: OrgModelProvider,
): Promise<void> {
  await deleteOrgSecret(env, orgId, "model_key", provider);
}

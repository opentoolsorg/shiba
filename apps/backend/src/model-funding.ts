/**
 * Who pays the model provider for a run's model calls.
 *
 * "client" means the customer's own access: a plan subscription
 * (`authAccount`), a paired local computer, a custom endpoint the user
 * registered, the initiator's own provider key or xAI sign-in, or a model key
 * that a team workspace stored for itself. "deployment" means the operator's
 * AI Gateway token or a deployment-owned model connection.
 *
 * Credits are charged for model cost only when the deployment paid it, so a
 * client that brings its own access pays compute alone. With
 * SHIBA_CLIENT_MODEL_KEYS_ONLY on, deployment-funded model calls are refused
 * at intake and at egress, so every run that reaches a provider is
 * client-funded.
 */
import type { ApprovedRoute } from "@shiba/shared";
import { teamWorkspaceFromOrgId } from "./billing-subject.js";
import type { Env } from "./env.js";
import { getOrgModelKeyStatus, isSupportedModelProvider } from "./org-model-keys-store.js";
import { readUserProviderSecret, type UserSecretKind } from "./user-provider-keys.js";
import { userOAuthStatus, userProviderOAuthReady } from "./user-provider-oauth-store.js";

export type ModelFunding = "client" | "deployment";

export const CLIENT_MODEL_KEYS_ONLY_MESSAGE =
  "This deployment runs on client-owned model access. Add your own provider key in Settings → Providers, ask a workspace owner or admin to add a workspace model key, or connect a plan subscription.";

/** The personal provider key kind behind each model namespace (`<provider>/<model>`). */
export const PERSONAL_KEY_KINDS: Readonly<Record<string, UserSecretKind>> = {
  openai: "openai-api",
  anthropic: "anthropic-api",
  google: "google",
  xai: "xai",
  openrouter: "openrouter",
  groq: "groq",
  "github-copilot": "copilot",
  opencode: "opencode",
  "kimi-code": "kimi",
  meta: "meta",
  deepseek: "deepseek",
  zai: "zai",
  minimax: "minimax",
  qwen: "qwen",
  mistral: "mistral",
};

/** "1", "true" or "on" turns client-owned model access on for the whole deployment. */
export function clientModelKeysOnly(env: Pick<Env, "SHIBA_CLIENT_MODEL_KEYS_ONLY">): boolean {
  const raw = env.SHIBA_CLIENT_MODEL_KEYS_ONLY?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "on";
}

/** The provider namespace of a model id, such as `xai` for `xai/grok-4`. */
export function modelProvider(modelId: string | undefined): string {
  return (modelId ?? "").split("/")[0]?.trim().toLowerCase() ?? "";
}

export interface ModelFundingInput {
  route?: Pick<ApprovedRoute, "connectionId" | "modelId" | "customEndpoint">;
  codingModel?: string;
  authAccount?: string;
  runtime?: string;
  orgId?: string;
  initiatorUserId?: string | null;
}

/**
 * Only a team workspace's own key counts as client-owned. A key stored under
 * the deployment-wide `self-hosted` org belongs to the operator.
 */
export async function teamModelKeyConfigured(
  env: Pick<Env, "AGENT_AUDIT">,
  orgId: string | undefined,
  provider: string,
): Promise<boolean> {
  const team = orgId?.trim() ?? "";
  if (
    !env.AGENT_AUDIT ||
    teamWorkspaceFromOrgId(team) === null ||
    !isSupportedModelProvider(provider)
  ) {
    return false;
  }
  return (await getOrgModelKeyStatus(env, team, provider)).configured;
}

export async function resolveModelFunding(
  env: Env,
  input: ModelFundingInput,
): Promise<ModelFunding> {
  if (
    input.authAccount?.trim() ||
    input.runtime === "local" ||
    input.route?.customEndpoint !== undefined
  ) {
    return "client";
  }
  // Model connections are deployment-owned (model-connections.ts).
  if (input.route?.connectionId) return "deployment";
  const provider = modelProvider(input.route?.modelId ?? input.codingModel);
  const kind = PERSONAL_KEY_KINDS[provider];
  const user = input.initiatorUserId?.trim();
  if (user && kind) {
    if (await readUserProviderSecret(env, user, kind)) return "client";
    if (
      kind === "xai" &&
      userProviderOAuthReady(env) &&
      (await userOAuthStatus(env, user, "xai")).connected
    ) {
      return "client";
    }
  }
  const team = input.orgId?.trim() ?? "";
  if (
    kind &&
    teamWorkspaceFromOrgId(team) !== null &&
    (await readUserProviderSecret(env, team, kind))
  ) {
    return "client";
  }
  if (await teamModelKeyConfigured(env, input.orgId, provider)) return "client";
  return "deployment";
}

/** Egress refusal for a model call the deployment would pay for. */
export function clientModelKeysOnlyResponse(): Response {
  return new Response(CLIENT_MODEL_KEYS_ONLY_MESSAGE, {
    status: 503,
    headers: { "x-shiba-error": "client_model_keys_only" },
  });
}

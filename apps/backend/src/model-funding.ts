/**
 * Who pays the model provider for a run's model calls.
 *
 * "client" means the customer's own access: a plan subscription
 * harness or subscription connection, a paired local computer, a custom endpoint the user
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
  // OpenCode Go models reach opencode.ai with the same personal key.
  "opencode-go": "opencode",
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
  route?: Pick<ApprovedRoute, "connectionId" | "modelId" | "customEndpoint" | "harness">;
  codingModel?: string;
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

/** Durable-storage key prefix for a run's funding answer (orchestrator). */
export const MODEL_FUNDING_KEY_PREFIX = "model-funding:";

/** Sandbox Durable Object key for the funding of the model calls its egress sent. */
export const SANDBOX_MODEL_FUNDING_KEY = "model-funding:v1";

/**
 * Folds one model call into a run's funding: one call the deployment paid
 * makes the whole run's model cost billable.
 */
export function mergeModelFunding(
  previous: ModelFunding | null,
  next: ModelFunding,
): ModelFunding {
  return previous === "deployment" ? "deployment" : next;
}

/**
 * The orchestrator's stored answer for one run: from the sandbox's egress
 * records, or from a key lookup when the calls left no record.
 */
export interface StoredModelFunding {
  funding: ModelFunding;
  source: "egress" | "lookup";
  /** Set once the run has settled, so later sweeps do not read the sandbox again. */
  final?: true;
}

/** A stored run answer, or null for anything else. */
export function readStoredModelFunding(value: unknown): StoredModelFunding | null {
  if (typeof value !== "object" || value === null) return null;
  const { funding, source } = value as { funding?: unknown; source?: unknown };
  const parsed = parseModelFunding(funding);
  if (parsed === null || (source !== "egress" && source !== "lookup")) return null;
  return { funding: parsed, source, ...((value as { final?: unknown }).final === true ? { final: true } : {}) };
}

/** A stored funding value, or null for anything else. */
export function parseModelFunding(value: unknown): ModelFunding | null {
  return value === "client" || value === "deployment" ? value : null;
}

/** Harnesses that sign in with the client's own plan subscription. */
const SUBSCRIPTION_HARNESSES = new Set([
  "claude-subscription",
  "codex-subscription",
  "cursor-subscription",
]);

/**
 * True when the run rides a plan subscription lane: a subscription harness, or
 * a model in a `*-subscription` namespace such as a connected ChatGPT plan.
 * An account name alone is not evidence of a subscription.
 */
function subscriptionLane(input: ModelFundingInput): boolean {
  const harness = input.route?.harness;
  if (harness !== undefined && SUBSCRIPTION_HARNESSES.has(harness)) return true;
  return modelProvider(input.route?.modelId ?? input.codingModel).endsWith("-subscription");
}

export async function resolveModelFunding(
  env: Env,
  input: ModelFundingInput,
): Promise<ModelFunding> {
  if (input.runtime === "local" || input.route?.customEndpoint !== undefined) return "client";
  // A plan subscription is the client's own, whether named by account or by a
  // per-user subscription connection.
  if (subscriptionLane(input)) return "client";
  // Other model connections are deployment-owned (model-connections.ts).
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

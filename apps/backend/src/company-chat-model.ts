/**
 * The model a team workspace's chat runs on, always paid by the company's own
 * provider key. There is no fallback to Shiba's model or to a member's key.
 */
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { OrgModelProvider } from "@shiba/shared";
import { defaultSettingsMiddleware, type LanguageModel, type LanguageModelMiddleware, wrapLanguageModel } from "ai";
import { teamWorkspaceFromOrgId } from "./billing-subject.js";
import type { Env } from "./env.js";
import { log } from "./obs/log.js";
import { DEEPSEEK_NO_THINKING, ORG_PROVIDER_BASE_URLS } from "./org-model-key-probe.js";
import { getDecryptedOrgModelKey } from "./org-model-keys-store.js";
import { getWorkspaceAiSettings, isSafeModelId } from "./workspace-ai-settings-store.js";

/**
 * Thinking counts toward the output cap, and the default models think unless
 * told otherwise. A 1,024 cap could leave a background summary empty.
 */
const MAX_OUTPUT_TOKENS = { reply: 8_192, background: 4_096 } as const;

export class CompanyChatModelError extends Error {
  readonly code = "no_key" as const;
  constructor() {
    super("An owner or admin needs to connect an AI key first.");
    this.name = "CompanyChatModelError";
  }
}

export interface CompanyChatModel {
  model: LanguageModel;
  provider: OrgModelProvider;
  modelId: string;
  maxOutputTokens: number;
}

/**
 * `employeeModel` is the model stored on an employee. It counts for replies
 * only, and only with the prefix of the configured provider.
 */
export async function resolveCompanyChatModel(
  env: Env,
  orgId: string,
  purpose: "reply" | "background",
  employeeModel?: string | null,
): Promise<CompanyChatModel> {
  if (teamWorkspaceFromOrgId(orgId) === null) throw new CompanyChatModelError();
  const settings = await getWorkspaceAiSettings(env, orgId);
  const { provider } = settings;
  let modelId = purpose === "reply" ? settings.model : settings.backgroundModel;
  if (!provider || !modelId) throw new CompanyChatModelError();
  if (purpose === "reply" && employeeModel?.startsWith(`${provider}/`)) {
    const own = employeeModel.slice(provider.length + 1);
    if (isSafeModelId(own)) modelId = own;
  }
  let apiKey: string | null;
  try {
    apiKey = await getDecryptedOrgModelKey(env, orgId, provider);
  } catch {
    log.error("company_ai_key_unreadable", { provider });
    throw new CompanyChatModelError();
  }
  if (!apiKey) throw new CompanyChatModelError();
  return {
    model: languageModel(provider, apiKey, modelId),
    provider,
    modelId,
    maxOutputTokens: MAX_OUTPUT_TOKENS[purpose],
  };
}

/** A redirect could carry the key to another host, so it is never followed. */
const keyedFetch: typeof fetch = (input, init) => fetch(input, { ...init, redirect: "manual" });

/** These providers share only the plain JSON mode, which does not carry the schema, so the prompt does. */
const schemaInPrompt: LanguageModelMiddleware = {
  transformParams: async ({ params }) => {
    const format = params.responseFormat;
    if (format?.type !== "json" || !format.schema) return params;
    const content = `Answer with one JSON object only. It must match this JSON schema:\n${JSON.stringify(format.schema)}`;
    return { ...params, responseFormat: { type: "json" }, prompt: [{ role: "system", content }, ...params.prompt] };
  },
};

function languageModel(provider: OrgModelProvider, apiKey: string, modelId: string): LanguageModel {
  const options = { apiKey, baseURL: ORG_PROVIDER_BASE_URLS[provider], fetch: keyedFetch };
  if (provider === "anthropic") return createAnthropic(options)(modelId);
  if (provider === "google") return createGoogle(options)(modelId);
  if (provider === "openai") {
    // The Responses API stores each answer at OpenAI unless told not to.
    return wrapLanguageModel({
      model: createOpenAI(options)(modelId),
      middleware: defaultSettingsMiddleware({
        settings: { providerOptions: { openai: { store: false } } },
      }),
    });
  }
  if (provider === "deepseek" || provider === "mistral" || provider === "opencode") {
    // Unlike createOpenAI, this sends a model's thinking back between the tool calls of one reply. Some models need it.
    const compatible = createOpenAICompatible({
      ...options,
      name: provider,
      ...(provider === "deepseek" ? { transformRequestBody: (body) => ({ ...body, ...DEEPSEEK_NO_THINKING }) } : {}),
    });
    return wrapLanguageModel({ model: compatible.chatModel(modelId), middleware: schemaInPrompt });
  }
  // OpenRouter and xAI speak the chat-completions protocol.
  return createOpenAI({ ...options, name: provider }).chat(modelId);
}

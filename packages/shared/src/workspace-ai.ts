/** AI providers a team workspace can connect with its own key, in the order Shiba picks one. */
export const ORG_MODEL_PROVIDERS = ["anthropic", "openai", "google", "openrouter", "xai", "deepseek", "mistral", "opencode"] as const;
export type OrgModelProvider = (typeof ORG_MODEL_PROVIDERS)[number];

export const ORG_MODEL_PROVIDER_LABELS: Readonly<Record<OrgModelProvider, string>> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google Gemini",
  openrouter: "OpenRouter",
  xai: "xAI",
  deepseek: "DeepSeek",
  mistral: "Mistral",
  opencode: "OpenCode",
};

/** Reply and background models used until an owner picks others. xAI needs a typed model. */
export const WORKSPACE_AI_DEFAULT_MODELS: Readonly<
  Record<OrgModelProvider, { model: string; backgroundModel: string } | null>
> = {
  anthropic: { model: "claude-sonnet-5-6", backgroundModel: "claude-haiku-5-5" },
  openai: { model: "gpt-6.2-sol", backgroundModel: "gpt-6-luna" },
  google: { model: "gemini-3.5-flash", backgroundModel: "gemini-3.1-flash-lite" },
  openrouter: { model: "anthropic/claude-sonnet-5.6", backgroundModel: "anthropic/claude-haiku-5.5" },
  xai: null,
  deepseek: { model: "deepseek-v4-pro", backgroundModel: "deepseek-flash" },
  mistral: { model: "mistral-large-latest", backgroundModel: "mistral-small-latest" },
  opencode: { model: "glm-5.3", backgroundModel: "glm-5.3-flash" },
};

export const WORKSPACE_AI_DEFAULT_DAILY_REPLIES = 300;
export const WORKSPACE_AI_MAX_DAILY_REPLIES = 10_000;

export interface WorkspaceAiSettings {
  /** Null when the workspace has no usable key. */
  provider: OrgModelProvider | null;
  model: string | null;
  backgroundModel: string | null;
  dailyReplyLimit: number;
}

/** `GET /api/org/model-keys/settings`. Never holds a key. */
export interface WorkspaceAiStatus extends WorkspaceAiSettings {
  configured: boolean;
  repliesToday: number;
  /** Owners and admins only: which providers have a saved key. */
  keys?: { provider: OrgModelProvider; configured: boolean; last4?: string }[];
  /** Members only: who to ask for a change. The same people, in the same order, as `TeamStartStatus.managers`. */
  managers?: string[];
}

/** What a check of an AI key says. The message is always Shiba's own sentence. */
export interface WorkspaceAiKeyCheck {
  ok: boolean;
  message: string;
  /** The provider was busy or silent, so the key is neither proved nor refused. */
  open?: true;
}

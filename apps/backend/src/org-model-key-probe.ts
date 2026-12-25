/**
 * Checks a company AI key. The reply model must give one very short answer, so
 * an account without credit is found before the key is stored. Answers with
 * Shiba's own sentences only: provider text can hold parts of a key.
 */
import { ORG_MODEL_PROVIDER_LABELS, type OrgModelProvider, WORKSPACE_AI_DEFAULT_MODELS, type WorkspaceAiKeyCheck } from "@shiba/shared";
import { classifyEmployeeRuntimeError } from "./employee-runtime-errors.js";

/** Fixed hosts, so an environment variable can never send a company key elsewhere. */
export const ORG_PROVIDER_BASE_URLS: Readonly<Record<OrgModelProvider, string>> = {
  anthropic: "https://api.anthropic.com/v1",
  openai: "https://api.openai.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta",
  openrouter: "https://openrouter.ai/api/v1",
  xai: "https://api.x.ai/v1",
  deepseek: "https://api.deepseek.com",
  mistral: "https://api.mistral.ai/v1",
  opencode: "https://opencode.ai/inference/openai/v1",
};

/** DeepSeek thinks unless told not to, and then refuses a tool call whose earlier thinking is not sent back. */
export const DEEPSEEK_NO_THINKING = { thinking: { type: "disabled" } } as const;

/** Long enough for a model that thinks before a short answer. */
const PROBE_TIMEOUT_MS = 20_000;
const PROBE_TEXT = "Reply with the word OK.";
/**
 * Keeps the cost of a check small. Thinking counts toward it at most providers, so an answer can be cut off, and
 * that still proves the account. OpenAI refuses a limit below 16. No thinking setting is sent: no value fits all models.
 */
const PROBE_MAX_TOKENS = 64;

/** The list that every answer of a provider has, also an answer that was cut off. */
const ANSWER_FIELD: Readonly<Record<OrgModelProvider, string>> = {
  anthropic: "content",
  openai: "output",
  google: "candidates",
  openrouter: "choices",
  xai: "choices",
  deepseek: "choices",
  mistral: "choices",
  opencode: "choices",
};

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (value !== null && typeof value === "object" ? (value as Fields) : {});

function authHeaders(provider: OrgModelProvider, apiKey: string): Record<string, string> {
  if (provider === "anthropic") return { "x-api-key": apiKey, "anthropic-version": "2023-06-01" };
  if (provider === "google") return { "x-goog-api-key": apiKey };
  return { authorization: `Bearer ${apiKey}` };
}

const modelPath = (provider: OrgModelProvider, model: string) =>
  `models/${provider === "google" ? model.replace(/^models\//, "") : model}`;

/** The smallest request for one answer, on the same address that replies use. */
function answerRequest(provider: OrgModelProvider, model: string): { path: string; body: Fields } {
  const messages = [{ role: "user", content: PROBE_TEXT }];
  if (provider === "anthropic") return { path: "messages", body: { model, max_tokens: PROBE_MAX_TOKENS, messages } };
  if (provider === "openai") {
    // OpenAI stores each answer unless told not to.
    return { path: "responses", body: { model, input: PROBE_TEXT, max_output_tokens: PROBE_MAX_TOKENS, store: false } };
  }
  if (provider === "google") {
    return {
      path: `${modelPath(provider, model)}:generateContent`,
      body: { contents: [{ role: "user", parts: [{ text: PROBE_TEXT }] }], generationConfig: { maxOutputTokens: PROBE_MAX_TOKENS } },
    };
  }
  if (provider === "deepseek" || provider === "mistral" || provider === "opencode") {
    return {
      path: "chat/completions",
      body: { model, messages, max_tokens: PROBE_MAX_TOKENS, ...(provider === "deepseek" ? DEEPSEEK_NO_THINKING : {}) },
    };
  }
  return { path: "chat/completions", body: { model, messages, max_completion_tokens: PROBE_MAX_TOKENS } };
}

/**
 * Without a `model` only the key is checked, because there is nothing to ask.
 * The background model costs nothing here: the provider only says if it exists.
 */
export async function probeOrgModelKey(
  provider: OrgModelProvider,
  apiKey: string,
  chosen: { model?: string | null; backgroundModel?: string | null },
): Promise<WorkspaceAiKeyCheck> {
  const { backgroundModel } = chosen;
  // OpenCode shows its model list to everybody, so only an answer proves its key.
  const model = chosen.model || (provider === "opencode" ? WORKSPACE_AI_DEFAULT_MODELS.opencode?.model : null);
  const label = ORG_MODEL_PROVIDER_LABELS[provider];
  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  // A redirect could carry the key to another host, so it is never followed.
  const send = (path: string, body?: Fields) =>
    fetch(`${ORG_PROVIDER_BASE_URLS[provider]}/${path}`, {
      headers: { ...authHeaders(provider, apiKey), ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      redirect: "manual",
      signal,
    });

  try {
    if (!model) {
      const key = await send(provider === "openrouter" ? "key" : "models");
      return key.ok ? { ok: true, message: `${label} accepted the key.` } : explain(label, key.status, await key.text());
    }
    const request = answerRequest(provider, model);
    const failure = await failureOf(provider, await send(request.path, request.body));
    if (failure) return explain(label, failure.status, failure.text, model);
    // The answer already proves the key, so from here only a model that is not there counts.
    if (backgroundModel && backgroundModel !== model && (await isMissing(provider, backgroundModel, send).catch(() => false))) {
      return { ok: false, message: unknownModel(label, backgroundModel) };
    }
    return { ok: true, message: `${label} answered. The key works.` };
  } catch {
    // The error can name the request and its headers, so it is not shown or logged.
    return { ok: false, open: true, message: `${label} did not answer. Try again in a minute.` };
  }
}

/** Null when the AI answered. OpenRouter can also report an error inside a 200, when the model failed after the start. */
async function failureOf(provider: OrgModelProvider, response: Response): Promise<{ status: number; text: string } | null> {
  const text = await response.text();
  const data = fields(parsed(text));
  const error = data.error ?? fields(Array.isArray(data.choices) ? data.choices[0] : undefined).error;
  if (fields(fields(error).metadata).error_type === "max_tokens_exceeded") return null;
  if (!response.ok) return { status: response.status, text };
  if (!error && Array.isArray(data[ANSWER_FIELD[provider]])) return null;
  const { code } = fields(error);
  return { status: typeof code === "number" ? code : 502, text: JSON.stringify({ error }) };
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function isMissing(provider: OrgModelProvider, model: string, send: (path: string) => Promise<Response>): Promise<boolean> {
  if (provider === "deepseek" || provider === "opencode") {
    // Neither has an address for one model. OpenCode also lists models that need another protocol than chat completions.
    const list = await send("models");
    if (!list.ok) return false;
    const { data } = (await list.json()) as { data: { id: string; api?: Fields }[] };
    return !data.some(({ id, api }) => id === model && (!api || "chat-completions" in api));
  }
  if (provider !== "openrouter") {
    const found = await send(modelPath(provider, model));
    await found.body?.cancel();
    return found.status === 404;
  }
  // Lists only what this account's own privacy and provider rules allow.
  const list = await send("models/user?limit=1000");
  if (!list.ok) return false;
  const ids = new Set(((await list.json()) as { data: { id: string }[] }).data.map(({ id }) => id));
  // The list leaves out routing suffixes such as ":nitro".
  return !ids.has(model) && !ids.has(model.split(":")[0] ?? model);
}

const unknownModel = (label: string, model: string) => `The key works, but ${label} does not offer ${model} for it. Choose another model.`;

/** Turns a refusal into one of Shiba's sentences, with the same classes as a reply that fails. */
function explain(label: string, status: number, text: string, model?: string): WorkspaceAiKeyCheck {
  const refused = (message: string): WorkspaceAiKeyCheck => ({ ok: false, message });
  const undecided = (message: string): WorkspaceAiKeyCheck => ({ ok: false, open: true, message: `${message} Try again in a minute.` });
  // A redirect says nothing about the key.
  if (status < 400) return undecided(`${label} could not check the key.`);
  if (model && (status === 404 || /model_not_found|not a valid model/i.test(text))) return refused(unknownModel(label, model));
  switch (classifyEmployeeRuntimeError({ statusCode: status, data: parsed(text), responseBody: text })) {
    case "bad_key":
      if (status === 403) return refused(`${label} refused this key, or the key may not use ${model ?? "the AI models"}.`);
      return refused(`${label} refused this key. Check that you copied all of it.`);
    case "no_credit":
      return refused(`The ${label} account has no credit, or it reached its spending limit. Add credit there, then try again.`);
    case "busy":
      return undecided(`${label} is busy, or the account reached its limit.`);
  }
  if (status >= 500) return undecided(`${label} could not check the key.`);
  return refused(model
    ? `${label} gave no answer with ${model}. Check the key and the model.`
    : `${label} refused this key. Check that you copied all of it.`);
}

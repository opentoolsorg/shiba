/**
 * The model behind a ready-made job. A team workspace uses the AI key its owner saved, so the
 * company pays its provider directly. The personal workspace uses the deployment's Workers AI.
 * A team without a key gets a clear refusal, never the deployment's model.
 */
import { isTeamWorkspaceId } from "@shiba/shared";
import type { Env } from "../env.js";
import { isHostedProviderAccessStopped } from "../hosted-provider-kill-switch.js";
import { CLIENT_MODEL_KEYS_ONLY_MESSAGE, clientModelKeysOnly } from "../model-funding.js";
import {
  getDecryptedOrgModelKey,
  SUPPORTED_MODEL_PROVIDERS,
  type SupportedModelProvider,
} from "../org-model-keys-store.js";
import { DEFAULT_ORCHESTRATOR_MODEL } from "../session-distill.js";

/** A failure whose message is safe to show to the person who started the job. */
export class JobError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "JobError";
  }
}

export interface JobPrompt {
  system: string;
  user: string;
  maxOutputTokens: number;
}
/** Runs one text prompt and returns the model's complete answer. */
export type JobModel = (prompt: JobPrompt) => Promise<string>;

const CALL_TIMEOUT_MS = 120_000;

const NO_KEY =
  "This workspace has no AI key yet. Ask an owner or admin to add one in Settings.";
const KEY_REFUSED = "Your company's AI key was refused. An owner or admin can replace it in Settings.";
const NO_CREDIT = "Your company's AI account is out of credit.";
const BUSY = "The AI provider is busy. Try again in a minute.";
const CUT_OFF = "The answer was cut off, so nothing was saved. Try a shorter text.";
const DECLINED = "The AI provider declined this text.";
const UNAVAILABLE = "The AI provider could not answer. Try again in a minute.";

interface ProviderCall {
  url: string;
  headers: (key: string) => Record<string, string>;
  body: (prompt: JobPrompt) => unknown;
  /** Returns the text, or throws a JobError when the answer is not complete. */
  read: (response: unknown) => string;
}

type Dict = Record<string, unknown>;
const dict = (value: unknown): Dict =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Dict) : {};
const list = (value: unknown): Dict[] => (Array.isArray(value) ? value.map(dict) : []);
const texts = (parts: Dict[], type?: string) =>
  parts
    .filter((part) => type === undefined || part.type === type)
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("");

/** Reasoning counts toward these providers' output limits, so leave room for it. */
const REASONING_HEADROOM_TOKENS = 8_000;

const PROVIDER_CALLS: Record<SupportedModelProvider, ProviderCall> = {
  anthropic: {
    url: "https://api.anthropic.com/v1/messages",
    headers: (key) => ({ "x-api-key": key, "anthropic-version": "2023-06-01" }),
    body: (prompt) => ({
      model: "claude-sonnet-5-6",
      max_tokens: prompt.maxOutputTokens + REASONING_HEADROOM_TOKENS,
      system: prompt.system,
      messages: [{ role: "user", content: prompt.user }],
    }),
    read: (response) => {
      const body = dict(response);
      if (body.stop_reason === "refusal") throw new JobError(DECLINED, 422);
      if (body.stop_reason !== "end_turn") throw new JobError(CUT_OFF, 422);
      return texts(list(body.content), "text");
    },
  },
  openai: {
    url: "https://api.openai.com/v1/responses",
    headers: (key) => ({ Authorization: `Bearer ${key}` }),
    body: (prompt) => ({
      model: "gpt-6.2-sol",
      max_output_tokens: prompt.maxOutputTokens + REASONING_HEADROOM_TOKENS,
      instructions: prompt.system,
      input: prompt.user,
      store: false,
    }),
    read: (response) => {
      const body = dict(response);
      if (body.status !== "completed") throw new JobError(CUT_OFF, 422);
      const content = list(body.output)
        .filter((item) => item.type === "message")
        .flatMap((item) => list(item.content));
      if (content.some((part) => part.type === "refusal")) throw new JobError(DECLINED, 422);
      return texts(content, "output_text");
    },
  },
  google: {
    url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent",
    headers: (key) => ({ "x-goog-api-key": key }),
    body: (prompt) => ({
      systemInstruction: { parts: [{ text: prompt.system }] },
      contents: [{ role: "user", parts: [{ text: prompt.user }] }],
      generationConfig: { maxOutputTokens: prompt.maxOutputTokens + REASONING_HEADROOM_TOKENS },
    }),
    read: (response) => {
      const candidate = list(dict(response).candidates)[0];
      if (!candidate) throw new JobError(DECLINED, 422);
      if (candidate.finishReason === "MAX_TOKENS") throw new JobError(CUT_OFF, 422);
      if (candidate.finishReason !== "STOP") throw new JobError(DECLINED, 422);
      return texts(list(dict(candidate.content).parts).filter((part) => part.thought !== true));
    },
  },
  xai: {
    url: "https://api.x.ai/v1/chat/completions",
    headers: (key) => ({ Authorization: `Bearer ${key}` }),
    body: (prompt) => ({
      model: "grok-4.6",
      max_completion_tokens: prompt.maxOutputTokens + REASONING_HEADROOM_TOKENS,
      messages: [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ],
    }),
    read: (response) => {
      const choice = list(dict(response).choices)[0] ?? {};
      if (choice.finish_reason !== "stop") throw new JobError(CUT_OFF, 422);
      const content = dict(choice.message).content;
      return typeof content === "string" ? content : "";
    },
  },
};

/** Provider error bodies can repeat request details, so only the status decides the words. */
function providerFailure(status: number): JobError {
  if (status === 401 || status === 403) return new JobError(KEY_REFUSED, 409);
  if (status === 402) return new JobError(NO_CREDIT, 409);
  if (status === 429 || status === 503 || status === 529) return new JobError(BUSY, 503);
  return new JobError(UNAVAILABLE, 502);
}

function companyKeyModel(provider: SupportedModelProvider, key: string): JobModel {
  const call = PROVIDER_CALLS[provider];
  return async (prompt) => {
    let response: Response;
    let body: unknown;
    try {
      response = await fetch(call.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...call.headers(key) },
        body: JSON.stringify(call.body(prompt)),
        redirect: "manual",
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
      body = await response.json().catch(() => null);
    } catch {
      throw new JobError(UNAVAILABLE, 502);
    }
    if (!response.ok) throw providerFailure(response.status);
    const text = call.read(body);
    if (!text.trim()) throw new JobError(UNAVAILABLE, 502);
    return text;
  };
}

function workersAiModel(env: Env): JobModel {
  return async (prompt) => {
    let result: unknown;
    try {
      result = await env.AI.run(env.ORCHESTRATOR_MODEL || DEFAULT_ORCHESTRATOR_MODEL, {
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ],
        max_tokens: prompt.maxOutputTokens,
      });
    } catch {
      throw new JobError(UNAVAILABLE, 502);
    }
    const body = dict(result);
    const choice = list(body.choices)[0];
    if (choice?.finish_reason === "length") throw new JobError(CUT_OFF, 422);
    const text = choice ? dict(choice.message).content : body.response;
    if (typeof text !== "string" || !text.trim()) throw new JobError(UNAVAILABLE, 502);
    return text;
  };
}

export async function resolveJobModel(env: Env, orgId: string): Promise<JobModel> {
  if (isHostedProviderAccessStopped(env))
    throw new JobError("AI access is paused on this deployment.", 503);
  if (isTeamWorkspaceId(orgId.replace(/^team:/, ""))) {
    for (const provider of SUPPORTED_MODEL_PROVIDERS) {
      const key = await getDecryptedOrgModelKey(env, orgId, provider);
      if (key) return companyKeyModel(provider, key);
    }
    throw new JobError(NO_KEY, 409);
  }
  if (clientModelKeysOnly(env)) throw new JobError(CLIENT_MODEL_KEYS_ONLY_MESSAGE, 409);
  if (!env.AI) throw new JobError("AI is not set up on this deployment.", 503);
  return workersAiModel(env);
}

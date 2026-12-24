/**
 * The model behind a ready-made job. A team workspace uses the AI key its owner saved, so the
 * company pays its provider directly. The personal workspace uses the deployment's Workers AI.
 * A team without a key gets a clear refusal, never the deployment's model.
 */
import { type EmployeeRuntimeErrorCode, isTeamWorkspaceId } from "@shiba/shared";
import { generateText } from "ai";
import { type CompanyChatModel, CompanyChatModelError, resolveCompanyChatModel } from "../company-chat-model.js";
import { classifyEmployeeRuntimeError } from "../employee-runtime-errors.js";
import type { Env } from "../env.js";
import { isHostedProviderAccessStopped } from "../hosted-provider-kill-switch.js";
import { CLIENT_MODEL_KEYS_ONLY_MESSAGE, clientModelKeysOnly } from "../model-funding.js";
import { DEFAULT_ORCHESTRATOR_MODEL } from "../session-distill.js";

/** A failure whose message is safe to show to the person who started the job. */
export class JobError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Only for a fault that the AI settings end, so the page can lead there. */
    readonly code?: EmployeeRuntimeErrorCode,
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
const TOO_LONG = "The text is too long for this AI model. Try a shorter text.";
const DECLINED = "The AI provider declined this text.";
const UNAVAILABLE = "The AI provider could not answer. Try again in a minute.";

type Dict = Record<string, unknown>;
const dict = (value: unknown): Dict =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Dict) : {};
const list = (value: unknown): Dict[] => (Array.isArray(value) ? value.map(dict) : []);

/** Reasoning counts toward these providers' output limits, so leave room for it. */
const REASONING_HEADROOM_TOKENS = 8_000;

/** Provider error text can repeat request details, so only its code decides the words. */
function providerFailure(error: unknown): JobError {
  switch (classifyEmployeeRuntimeError(error)) {
    case "bad_key": return new JobError(KEY_REFUSED, 409, "bad_key");
    case "no_credit": return new JobError(NO_CREDIT, 409, "no_credit");
    case "busy": return new JobError(BUSY, 503);
    case "too_long": return new JobError(TOO_LONG, 422);
    default: return new JobError(UNAVAILABLE, 502);
  }
}

/** The same key and reply model as employee chat, chosen under "AI for this workspace". */
function companyKeyModel({ model }: CompanyChatModel): JobModel {
  return async (prompt) => {
    const result = await generateText({
      model,
      system: prompt.system,
      prompt: prompt.user,
      maxOutputTokens: prompt.maxOutputTokens + REASONING_HEADROOM_TOKENS,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    }).catch((error: unknown) => { throw providerFailure(error); });
    if (result.finishReason === "content-filter") throw new JobError(DECLINED, 422);
    if (result.finishReason !== "stop") throw new JobError(CUT_OFF, 422);
    if (!result.text.trim()) throw new JobError(UNAVAILABLE, 502);
    return result.text;
  };
}

function workersAiModel(env: Env, employeeModel?: string): JobModel {
  return async (prompt) => {
    let result: unknown;
    try {
      result = await env.AI.run(employeeModel || env.ORCHESTRATOR_MODEL || DEFAULT_ORCHESTRATOR_MODEL, {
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

/** `employeeModel` is the model saved on an employee. A team uses it only with its own provider, as in chat. */
export async function resolveJobModel(env: Env, orgId: string, employeeModel?: string): Promise<JobModel> {
  if (isHostedProviderAccessStopped(env))
    throw new JobError("AI access is paused on this deployment.", 503);
  if (isTeamWorkspaceId(orgId.replace(/^team:/, ""))) {
    try {
      return companyKeyModel(await resolveCompanyChatModel(env, orgId, "reply", employeeModel));
    } catch (error) {
      if (error instanceof CompanyChatModelError) throw new JobError(NO_KEY, 409, "no_key");
      throw error;
    }
  }
  if (clientModelKeysOnly(env)) throw new JobError(CLIENT_MODEL_KEYS_ONLY_MESSAGE, 409);
  if (!env.AI) throw new JobError("AI is not set up on this deployment.", 503);
  return workersAiModel(env, employeeModel);
}

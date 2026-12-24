import type { EmployeeRuntimeErrorCode } from "@shiba/shared";
import { CompanyChatModelError } from "./company-chat-model.js";

/**
 * Turns a provider error into a code and a sentence that Shiba wrote.
 * Provider text can hold parts of a key or an account, so nothing here returns it.
 */

const TEAM_SENTENCES: Record<EmployeeRuntimeErrorCode, string> = {
  bad_key: "Your company's AI key was refused. An owner or admin can replace it.",
  no_credit: "Your company's AI account is out of credit.",
  busy: "The AI provider is busy. Try again in a minute.",
  too_long: "This chat is full. Start a new one.",
  cut_off: "The answer was cut off. The text so far is saved.",
  failed: "Employee inference failed.",
  no_key: "An owner or admin needs to connect an AI key first.",
  daily_limit: "Your company reached its daily limit of AI replies. An owner or admin can change it.",
};

const PERSONAL_SENTENCES: Record<EmployeeRuntimeErrorCode, string> = {
  ...TEAM_SENTENCES,
  bad_key: "The AI key was refused. Replace it and try again.",
  no_credit: "The AI account is out of credit.",
};

export function employeeRuntimeErrorSentence(code: EmployeeRuntimeErrorCode, orgId: string | undefined): string {
  return (orgId?.startsWith("team:") ? TEAM_SENTENCES : PERSONAL_SENTENCES)[code];
}

const CODE_BY_PROVIDER_TYPE: Record<string, EmployeeRuntimeErrorCode> = {
  authentication_error: "bad_key",
  permission_error: "bad_key",
  permission_denied: "bad_key",
  unauthenticated: "bad_key",
  invalid_api_key: "bad_key",
  api_key_invalid: "bad_key",
  billing_error: "no_credit",
  billing_not_active: "no_credit",
  insufficient_quota: "no_credit",
  insufficient_credits: "no_credit",
  credit_balance_exhausted: "no_credit",
  organization_spend_limit_exceeded: "no_credit",
  organization_usage_limit_exceeded: "no_credit",
  project_spend_limit_exceeded: "no_credit",
  api_key_spend_limit_exceeded: "no_credit",
  context_length_exceeded: "too_long",
  request_too_large: "too_long",
  rate_limit_error: "busy",
  rate_limit_exceeded: "busy",
  overloaded_error: "busy",
  resource_exhausted: "busy",
};

const CODE_BY_STATUS: Record<number, EmployeeRuntimeErrorCode> = {
  401: "bad_key", 402: "no_credit", 413: "too_long",
  408: "busy", 429: "busy", 502: "busy", 503: "busy", 504: "busy", 529: "busy",
};

const CODE_BY_TEXT: Array<[RegExp, EmployeeRuntimeErrorCode]> = [
  [/credit balance is too low|insufficient (credits|funds|balance)|out of credits?|used all (available )?credits|credits? (is|are|have been) (depleted|exhausted)|have any credits|requires more credits|spending limit|api usage limits|(key|budget) limit exceeded|used up your .*allocation/, "no_credit"],
  [/(invalid|incorrect|expired|revoked) (x-)?api[- ]?key|api[- ]?key (is |was |has been )?(not valid|invalid|expired|revoked|disabled)/, "bad_key"],
  [/prompt is too long|context (length|window)|maximum (context|prompt length)|token count .*exceed/, "too_long"],
  [/rate.?limit|overloaded|too many requests|resource.?exhausted|capacity/, "busy"],
];

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields | undefined {
  return value !== null && typeof value === "object" ? value as Fields : undefined;
}

function codeFromFields(...sources: Array<Fields | undefined>): EmployeeRuntimeErrorCode | undefined {
  const values = sources.flatMap((source) => source ? [source.type, source.code, source.status, source.statusCode] : []);
  for (const value of values) {
    const code = typeof value === "string" ? CODE_BY_PROVIDER_TYPE[value.toLowerCase()] : undefined;
    if (code) return code;
  }
  for (const value of values) {
    const code = typeof value === "number" ? CODE_BY_STATUS[value] : undefined;
    if (code) return code;
  }
  return undefined;
}

function codeFromText(text: string): EmployeeRuntimeErrorCode | undefined {
  const lower = text.toLowerCase();
  return CODE_BY_TEXT.find(([pattern]) => pattern.test(lower))?.[1];
}

export function classifyEmployeeRuntimeError(error: unknown, depth = 0): EmployeeRuntimeErrorCode {
  if (error instanceof CompanyChatModelError) return error.code;
  if (typeof error === "string") return codeFromText(error) ?? "failed";
  const record = fields(error);
  if (!record || depth > 4) return "failed";
  // `data` is the parsed provider body: `{ error: { type, code, status } }` for most providers.
  const data = fields(record.data);
  const structured = codeFromFields(fields(data?.error), data, record);
  if (structured && structured !== "busy") return structured;
  const text = codeFromText([record.message, record.responseBody].filter((part) => typeof part === "string").join("\n"));
  // Some providers answer 429 for an empty account, where a retry does not help.
  if (structured === "busy") return text === "no_credit" ? "no_credit" : "busy";
  return text ?? classifyEmployeeRuntimeError(record.lastError ?? record.cause, depth + 1);
}

/** What a log may hold about a model error. The message stays out on purpose. */
export function employeeRuntimeErrorLog(error: unknown): { code: EmployeeRuntimeErrorCode; name: string; status?: number } {
  const status = fields(error)?.statusCode;
  return {
    code: classifyEmployeeRuntimeError(error),
    name: error instanceof Error ? error.name : typeof error,
    ...(typeof status === "number" ? { status } : {}),
  };
}

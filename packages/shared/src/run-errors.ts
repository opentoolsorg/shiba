import { redactSecrets } from "./security.js";
/**
 * Run-level error classification: a closed RunErrorCode vocabulary, an
 * HTTP-status/known-text classifier, and a single wire projection
 * (`runErrorWire`) for API responses and Slack posts. Deterministic only.
 */
export type RunErrorCode =
  | "authentication_error"
  | "resource_not_found"
  | "request_timeout"
  | "rate_limit_exceeded"
  | "server_overloaded"
  | "server_error"
  | "invalid_request"
  | "executor_failed"
  | "outcome_unknown"
  | "egress_denied"
  | "cancelled"
  | "internal_error"
  | "container_lost"
  | "credential_expired"
  | "quota_exhausted"
  | "budget_exceeded"
  | "timeout_scope"
  | "supervision_exhausted"
  | "model_region_blocked"
  | "provider_unreachable";

/** HTTP status -> error code, ported from their statusToTurnCode. */
export function statusToRunCode(httpStatus: number | null): RunErrorCode {
  if (httpStatus === null) return "internal_error";
  if (httpStatus === 401 || httpStatus === 403) return "authentication_error";
  if (httpStatus === 404) return "resource_not_found";
  if (httpStatus === 408) return "request_timeout";
  if (httpStatus === 429) return "rate_limit_exceeded";
  if (httpStatus === 503 || httpStatus === 529) return "server_overloaded";
  if (httpStatus >= 500) return "server_error";
  if (httpStatus >= 400) return "invalid_request";
  return "internal_error";
}

export const RUN_ERROR_DEFS = {
  authentication_error: {
    userFacing: true,
    summary: "The provider key didn't work — check it in Settings and try again.",
  },
  resource_not_found: {
    userFacing: true,
    summary: "A requested resource was not found.",
  },
  request_timeout: {
    userFacing: true,
    summary: "The request timed out; retrying may succeed.",
  },
  rate_limit_exceeded: {
    userFacing: true,
    summary: "The provider is limiting requests right now — wait a few minutes and try again.",
  },
  server_overloaded: {
    userFacing: true,
    summary: "The provider is overloaded; retry later.",
  },
  server_error: {
    userFacing: false,
    summary: "An upstream server error occurred.",
  },
  invalid_request: {
    userFacing: true,
    summary: "The request was rejected as invalid.",
  },
  executor_failed: {
    userFacing: true,
    summary: "The agent working on this task stopped unexpectedly before finishing.",
  },
  model_region_blocked: {
    userFacing: true,
    summary: "This model is not available in the region your Shiba server runs in — choose a different model or provider in Settings.",
  },
  provider_unreachable: {
    userFacing: true,
    summary: "A network request failed before the task could finish — this is usually temporary, so try again in a few minutes.",
  },
  outcome_unknown: {
    userFacing: true,
    summary: "The run's outcome is unknown — side effects are unverified; it may have pushed or opened a PR.",
  },
  egress_denied: {
    userFacing: true,
    summary: "A network request was blocked by the workspace security policy.",
  },
  cancelled: {
    userFacing: true,
    summary: "The run was cancelled. Side effects already in flight may have completed — verify repository state before retrying.",
  },
  internal_error: {
    userFacing: false,
    summary: "An internal error occurred.",
  },
  container_lost: {
    userFacing: true,
    summary: "The sandbox container died mid-run — side effects are unverified.",
  },
  credential_expired: {
    userFacing: true,
    summary: "The provider credential expired — rotate or refresh it and retry.",
  },
  quota_exhausted: {
    userFacing: true,
    summary: "A usage limit was reached — check your plan and provider limits.",
  },
  budget_exceeded: {
    userFacing: true,
    summary: "Stopped because it would go over your spending limit.",
  },
  timeout_scope: {
    userFacing: true,
    summary: "The run hit its overall deadline — side effects are unverified; verify repository state before retrying.",
  },
  supervision_exhausted: {
    userFacing: false,
    summary: "The retry budget was exhausted after repeated failed attempts.",
  },
} satisfies Record<RunErrorCode, { userFacing: boolean; summary: string }>;

export interface RunErrorWire {
  status: "error" | "unknown";
  code: RunErrorCode;
  userMessage: string;
}

/**
 * The single projection for API responses and Slack posts. Carries no raw
 * error text — raw text lives on the run record after redactSecrets.
 */
export function runErrorWire(code: RunErrorCode): RunErrorWire {
  return {
    status: code === "outcome_unknown" || code === "container_lost" ? "unknown" : "error",
    code,
    userMessage: RUN_ERROR_DEFS[code].summary,
  };
}

/**
 * A classified error lands as its matching terminal status — the same
 * mapping the orchestrator applied pre-T40. `cancelled` maps to its own
 * status; the indeterminate family lands as `unknown` so the wire
 * projection and the dashboard agree the outcome is unverified.
 */
export function terminalStatusForError(code: RunErrorCode): "error" | "cancelled" | "unknown" {
  return code === "cancelled"
    ? "cancelled"
    : code === "outcome_unknown" || code === "container_lost"
      ? "unknown"
      : "error";
}

/**
 * Codes the classifiers derive from raw upstream/runtime text (provider
 * responses, thrown exceptions, harness envelopes). Their stored error/summary
 * is technical noise, so the reducer projects it. Codes absent here carry
 * text Shiba composed itself with operator guidance — `outcome_unknown`
 * (restart, deadline reclaim: "inspect the mailbox before re-sending"),
 * `budget_exceeded`, `cancelled` — or are a default bucket (`executor_failed`
 * is what every bare "error" transition gets), and must not be overwritten
 * unless the writer attests the text is raw by supplying errorDetail.
 */
const RAW_TEXT_CODES: ReadonlySet<RunErrorCode> = new Set<RunErrorCode>([
  "authentication_error",
  "resource_not_found",
  "request_timeout",
  "rate_limit_exceeded",
  "server_overloaded",
  "server_error",
  "invalid_request",
  "model_region_blocked",
  "provider_unreachable",
  "egress_denied",
  "internal_error",
  "container_lost",
  "credential_expired",
  "quota_exhausted",
  "timeout_scope",
  "supervision_exhausted",
]);

const GENERIC_FAILURE_SENTENCE =
  "Something went wrong before the run could finish. The technical details are kept with the run.";

/**
 * Write-time failure projection, applied at the reducer seam on terminal
 * error/unknown writes: when the text is raw (a raw-text classification, or
 * the writer passed errorDetail), the user-facing error/summary become the
 * plain-language sentence for the classified failure and the raw technical
 * text is preserved — secret-redacted — in errorDetail, never deleted.
 * Non-user-facing classifications degrade to one honest generic sentence;
 * specificity is never invented. Composed operator text is left untouched.
 */
export function projectRunFailurePatch<T extends { errorCode?: RunErrorCode; error?: string; summary?: string; errorDetail?: string }>(
  patch: T,
): T {
  // Projection keys on the classification alone: raw-text codes are derived
  // from upstream noise, everything else carries composed operator guidance
  // that must survive. errorDetail is preserved-debugging metadata, never a
  // projection trigger — the composition boundary owns the composed-vs-raw
  // distinction field-by-field.
  if (patch.errorCode === undefined || !RAW_TEXT_CODES.has(patch.errorCode)) return patch;
  const raw = (patch.errorDetail ?? patch.error ?? patch.summary ?? "").slice(0, 4000);
  if (!raw) return patch;
  const def = patch.errorCode ? RUN_ERROR_DEFS[patch.errorCode] : undefined;
  const sentence = def?.userFacing ? def.summary : GENERIC_FAILURE_SENTENCE;
  return {
    ...patch,
    ...(patch.summary !== undefined ? { summary: sentence } : {}),
    ...(patch.error !== undefined ? { error: sentence } : {}),
    errorDetail: redactSecrets(raw).slice(0, 4000),
  };
}

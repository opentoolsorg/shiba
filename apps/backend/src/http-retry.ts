/**
 * Bounded backoff for GitHub and model HTTP calls. Aborts are never
 * retried. POST retries only when the server says the call did not land
 * (408, 429, 503) or the socket failed before a response. The waits and the
 * cancel come from `withRetry`; this file only says what an answer means.
 */
import { RetryExhaustedError, withRetry, type RetryPolicy } from "./harness/retry.js";

export interface FetchBackoffOptions {
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

const RETRY_POST_STATUSES = new Set([408, 429, 503]);
const RETRY_GET_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

export function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "TimeoutError") return true;
  return /timed out|timeout/i.test(error.message) && error.name !== "AbortError";
}

function cancelled(): Error {
  const error = new Error("Run cancelled.");
  error.name = "AbortError";
  return error;
}

function retryStatus(method: string, status: number): boolean {
  if (method === "GET" || method === "HEAD") return RETRY_GET_STATUSES.has(status);
  return RETRY_POST_STATUSES.has(status);
}

/** A retryable answer, thrown so the shared budget waits and tries again. */
class RetryableResponse extends Error {
  constructor(readonly response: Response) {
    super(`status ${response.status}`);
  }
}

export async function fetchWithBackoff(
  input: RequestInfo | URL,
  init?: RequestInit,
  options: FetchBackoffOptions = {},
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? ((resource: RequestInfo | URL, next?: RequestInit) => fetch(resource, next));
  const signal = options.signal ?? init?.signal ?? undefined;
  const method = (init?.method ?? "GET").toUpperCase();
  const policy: RetryPolicy = {
    maxAttempts: options.attempts ?? 3,
    baseDelayMs: options.baseDelayMs ?? 200,
    maxDelayMs: options.maxDelayMs ?? 2000,
    retryIf: () => true,
  };
  try {
    return await withRetry(policy, async () => {
      const response = await fetchImpl(input, { ...init, signal });
      if (retryStatus(method, response.status)) throw new RetryableResponse(response);
      return response;
    }, signal);
  } catch (error) {
    // `retryIf` accepts every error, so the only other rejection is an abort.
    if (!(error instanceof RetryExhaustedError)) throw cancelled();
    const last = error.cause;
    if (last instanceof RetryableResponse) return last.response;
    if (isTimeoutError(last)) throw new Error("request timed out (status 408)");
    throw last;
  }
}

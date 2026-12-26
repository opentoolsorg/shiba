import {
  chromeBrowserInputSchema,
  labelUntrustedPageText,
  parseChromeBrowserPageUrl,
  selectorTargetsSensitiveField,
  type ChromeBrowserInput,
  type ChromeBrowserResult,
  type ChromeBrowserCommandStatus,
} from "@shiba/shared";
import { Effect, Schedule } from "effect";
import { RunFailure, runWorkerEffect, tryRunPromise } from "../effect/runtime.js";
import type { Env } from "../env.js";
import { log } from "../obs/log.js";
import { browserCommand, chromeBrowserKey } from "./browser-sessions.js";
import { selectorRequiresSubmitApproval } from "./browser-url.js";

export { chromeBrowserKey };

export class ChromeBrowserToolError extends Error {}

export function validateChromeBrowserInput(raw: unknown): ChromeBrowserInput {
  const parsed = chromeBrowserInputSchema.safeParse(raw);
  if (!parsed.success) throw new ChromeBrowserToolError("Invalid chrome_browser action.");
  const input = parsed.data;
  if (input.action === "open") {
    const url = parseChromeBrowserPageUrl(input.url);
    if (!url) throw new ChromeBrowserToolError("Enter an HTTP or HTTPS URL without embedded credentials.");
    input.url = url.href;
  }
  if ((input.action === "click" || input.action === "type") && selectorTargetsSensitiveField(input.selector)) {
    throw new ChromeBrowserToolError("chrome_browser never interacts with password, one-time-code, or payment card fields.");
  }
  return input;
}

export function chromeBrowserNeedsApproval(input: ChromeBrowserInput): boolean {
  if (input.action === "click") return selectorRequiresSubmitApproval(input.selector);
  if (input.action === "type") return selectorRequiresSubmitApproval(input.selector, input.text);
  return false;
}

type StatusResponse = {
  status: ChromeBrowserCommandStatus;
  result?: ChromeBrowserResult;
  stopped?: boolean;
};

/** Longer than one action may wait in the queue, so the queue normally answers first. */
const RESULT_TIMEOUT = "125 seconds";
const ENQUEUE_TIMEOUT_MS = 5_000;

/**
 * Queues one action for the dashboard bridge and waits for the result of the extension. An interrupt
 * or a lost response triggers cancellation. An action that Chrome already took, or one whose
 * cancellation cannot be confirmed, can still finish.
 */
export const runChromeCommand = Effect.fn("ChromeBrowser.runCommand")(function* (
  env: Pick<Env, "BrowserSession">,
  threadName: string,
  actor: string,
  input: ChromeBrowserInput,
) {
  const key = chromeBrowserKey(threadName);
  const base = { actor, runId: threadName };
  // The caller makes the id so a lost enqueue response does not lose the ability to cancel.
  const commandId = crypto.randomUUID().replaceAll("-", "");
  const cancel = tryRunPromise(() => browserCommand(env, key, { kind: "chrome-cancel", ...base, commandId })).pipe(
    // Cleanup itself is protected, but each attempt must be interruptible by its own deadline.
    Effect.interruptible,
    Effect.timeout("2 seconds"),
    Effect.retry({ times: 2, schedule: Schedule.spaced("250 millis") }),
    // Do not log provider-controlled error messages or raw input.
    Effect.catch(() => Effect.sync(() => log.warn("chrome_browser.cancel_failed", { commandId }))),
  );
  // A caller id plus relay cancellation tombstone make the enqueue safely interruptible.
  // A deadline also rejects late requests after the tombstone's finite retention.
  const enqueueDeadlineAt = Date.now() + ENQUEUE_TIMEOUT_MS;
  return yield* Effect.gen(function* () {
    yield* tryRunPromise(() => browserCommand(env, key, { kind: "chrome-enqueue", ...base, input, commandId, enqueueDeadlineAt }))
      .pipe(Effect.timeout(ENQUEUE_TIMEOUT_MS));
    const result = Effect.gen(function* () {
      for (;;) {
        const status = yield* tryRunPromise(() => browserCommand<StatusResponse>(env, key, { kind: "chrome-status", ...base, commandId }));
        if (status.status === "done" && status.result) return status.result;
        if (status.status === "cancelled" || status.status === "expired") {
          return status.result ?? { ok: false, action: input.action, error: "The Chrome browser bridge did not answer in time." };
        }
        yield* Effect.sleep("350 millis");
      }
    });
    return yield* result.pipe(Effect.timeoutOrElse({
      duration: RESULT_TIMEOUT,
      orElse: () => Effect.succeed<ChromeBrowserResult>({
        ok: false, action: input.action, approval: "required", error: "Waiting for the person to approve or connect the Chrome browser extension.",
      }),
    }));
  }).pipe(Effect.onError(() => cancel));
});

/** Runs one Chrome action for a chat. `signal` is the stop of that chat. */
export async function executeChromeBrowserCommand(
  env: Pick<Env, "BrowserSession">,
  threadName: string,
  actor: string,
  rawInput: unknown,
  options: { signal?: AbortSignal } = {},
): Promise<ChromeBrowserResult> {
  const input = validateChromeBrowserInput(rawInput);
  // An already stopped chat must not enter the uninterruptible enqueue step.
  if (options.signal?.aborted) throw new RunFailure("cancelled", "interrupted");
  if (input.action === "stop") {
    return browserCommand<ChromeBrowserResult>(env, chromeBrowserKey(threadName), { kind: "chrome-enqueue", actor, runId: threadName, input });
  }
  const result = await runWorkerEffect(runChromeCommand(env, threadName, actor, input), options);
  return result.action === "read" && typeof result.text === "string"
    ? { ...result, trust: "untrusted", text: labelUntrustedPageText(result.text) }
    : result;
}

import {
  chromeBrowserInputSchema,
  labelUntrustedPageText,
  parseChromeBrowserPageUrl,
  selectorTargetsSensitiveField,
  type ChromeBrowserInput,
  type ChromeBrowserResult,
} from "@shiba/shared";
import type { Env } from "../env.js";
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

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type StatusResponse = {
  status: "pending" | "claimed" | "done" | "cancelled" | "expired";
  result?: ChromeBrowserResult;
  stopped?: boolean;
};

/** Queue one command for the authenticated dashboard bridge and wait for its extension result. */
export async function executeChromeBrowserCommand(
  env: Pick<Env, "BrowserSession">,
  threadName: string,
  actor: string,
  rawInput: unknown,
  options: { timeoutMs?: number; pollMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<ChromeBrowserResult> {
  const input = validateChromeBrowserInput(rawInput);
  const key = chromeBrowserKey(threadName);
  if (input.action === "stop") {
    return browserCommand<ChromeBrowserResult>(env, key, { kind: "chrome-enqueue", actor, runId: threadName, input });
  }
  const queued = await browserCommand<{ commandId: string }>(env, key, { kind: "chrome-enqueue", actor, runId: threadName, input });
  const timeoutMs = options.timeoutMs ?? 125_000;
  const pollMs = options.pollMs ?? 350;
  const wait = options.sleep ?? sleep;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const status = await browserCommand<StatusResponse>(env, key, { kind: "chrome-status", actor, runId: threadName, commandId: queued.commandId });
    if (status.status === "done" && status.result) {
      if (status.result.action === "read" && typeof status.result.text === "string") {
        return { ...status.result, trust: "untrusted", text: labelUntrustedPageText(status.result.text) };
      }
      return status.result;
    }
    if (status.status === "cancelled" || status.status === "expired") {
      return status.result ?? { ok: false, action: input.action, error: "The Chrome browser bridge did not answer in time." };
    }
    if (Date.now() >= deadline) {
      return { ok: false, action: input.action, approval: "required", error: "Waiting for the person to approve or connect the Chrome browser extension." };
    }
    await wait(pollMs);
  }
}

import type { Env } from "../env.js";
import { redactSecrets } from "../security.js";
import { browserCommand, type BrowserTarget } from "./browser-sessions.js";
import { selectorRequiresSubmitApproval } from "./browser-url.js";
import type { BrowserProfileRef } from "./browser-profiles.js";
import { browserStepsSchema, type BrowserSnapshot } from "./browser-page.js";

type BrowserEnv = Pick<Env, "BrowserSession">;

/** A selector that names a password or code field. The registered browser_type refuses it, also after an approval. */
export function selectorIsCredential(selector: string): boolean {
  return /password|passwd|passcode|one-time-code/i.test(selector);
}

export function browserOpen(env: BrowserEnv, key: BrowserTarget, runId: string, url: string, profile?: BrowserProfileRef) {
  return browserCommand<{ sessionId: string; title: string; url: string; snapshot: BrowserSnapshot }>(env, key, { kind: "open", runId, url, ...(profile ? { profile } : {}) });
}

export function browserRead(env: BrowserEnv, key: BrowserTarget) {
  return browserCommand<{ text: string; title: string; url: string }>(env, key, { kind: "read" });
}

export function browserSnapshot(env: BrowserEnv, key: BrowserTarget) {
  return browserCommand<{ snapshot: BrowserSnapshot }>(env, key, { kind: "snapshot" });
}

export async function browserClick(env: BrowserEnv, key: BrowserTarget, selector: string | undefined, options?: { approved?: boolean; ref?: string }) {
  if (!options?.approved && selector && selectorRequiresSubmitApproval(selector)) {
    throw new Error("browser_click requires human approval for submit-like selectors.");
  }
  return browserCommand<{ clicked: boolean; selector: string; ref?: string; snapshot: BrowserSnapshot }>(env, key, { kind: "click", ...(selector ? { selector } : {}), ...(options?.ref ? { ref: options.ref } : {}), ...(options?.approved ? { approved: true } : {}) });
}

export async function browserType(env: BrowserEnv, key: BrowserTarget, selector: string | undefined, text: string, options?: { approved?: boolean; ref?: string }) {
  if (!options?.approved && selector && selectorRequiresSubmitApproval(selector, text)) {
    throw new Error("browser_type requires human approval for password or submit fields.");
  }
  return browserCommand<{ typed: boolean; selector: string; ref?: string; snapshot: BrowserSnapshot }>(env, key, { kind: "type", ...(selector ? { selector } : {}), ...(options?.ref ? { ref: options.ref } : {}), ...(options?.approved ? { approved: true } : {}), text });
}

export function browserRunSteps(env: BrowserEnv, key: BrowserTarget, steps: unknown) {
  const parsed = browserStepsSchema.safeParse(steps);
  if (!parsed.success) throw new Error("Provide 1-12 bounded snapshot-reference browser steps.");
  return browserCommand<{ results: Array<Record<string, unknown>>; snapshot: BrowserSnapshot }>(env, key, { kind: "steps", steps: parsed.data, approved: true });
}

export function browserScreenshot(env: BrowserEnv, key: BrowserTarget, runId: string) {
  return browserCommand<{ key: string; url: null; bytes: number }>(env, key, { kind: "screenshot", runId });
}

export function browserToolError(error: unknown): { isError: true; message: string } {
  return { isError: true, message: redactSecrets(error instanceof Error ? error.message : String(error)) };
}

import type { Env } from "../env.js";
import type { ChromeBrowserInput, ChromeBrowserResult } from "@shiba/shared";
import { z } from "zod";
import type { BrowserProfileRef } from "./browser-profiles.js";
import type { BrowserStep } from "./browser-page.js";

const coord = z.number().min(0).max(2000);
const delta = z.number().min(-2000).max(2000);
const input = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("click"), x: coord, y: coord }),
  z.strictObject({ kind: z.literal("scroll"), x: coord, y: coord, deltaX: delta, deltaY: delta }),
  z.strictObject({ kind: z.literal("text"), text: z.string().min(1).max(2000) }),
  z.strictObject({ kind: z.literal("key"), key: z.enum([
    "Enter", "Tab", "Backspace", "Delete", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown",
  ]) }),
]);
export const browserControlSchema = z.union([
  z.strictObject({ action: z.enum(["takeover", "handback", "stop", "record-start", "record-stop"]) }),
  z.strictObject({ action: z.literal("input"), input }),
]);

export type BrowserControl = z.output<typeof browserControlSchema>;
export type BrowserControlInput = Extract<BrowserControl, { action: "input" }>["input"];
export type BrowserSecretKind = "password" | "otp" | "card" | "secret";
export type BrowserCommand =
  | { kind: "open"; runId: string; url: string; profile?: BrowserProfileRef }
  | { kind: "read" | "close" | "end" | "snapshot" }
  | { kind: "click"; selector?: string; ref?: string; approved?: boolean }
  | { kind: "type"; selector?: string; ref?: string; text: string; approved?: boolean }
  | { kind: "steps"; steps: BrowserStep[]; approved?: boolean }
  | { kind: "screenshot"; runId: string }
  | { kind: "frame"; actor: string }
  | { kind: "control"; actor: string; runId: string; control: BrowserControl }
  | { kind: "prepare-sign-in" | "sign-in"; loginId: string; actor: string; toolCallId: string }
  | { kind: "validate-secret-target"; ref: string; origin: string }
  | { kind: "fill-secret"; actor: string; browserKey: string; toolCallId: string }
  | { kind: "secret-prepare"; actor: string; browserKey: string; toolCallId: string; origin: string; label: string; ref: string; secretKind: BrowserSecretKind }
  | { kind: "secret-submit"; actor: string; toolCallId: string; secret: string }
  | { kind: "secret-cancel"; actor: string; toolCallId: string }
  | { kind: "secret-describe" | "secret-take"; browserKey: string; toolCallId: string }
  | { kind: "chrome-enqueue"; actor: string; runId: string; input: ChromeBrowserInput; commandId?: string; enqueueDeadlineAt?: number }
  | { kind: "chrome-status" | "chrome-cancel"; actor: string; runId: string; commandId: string }
  | { kind: "chrome-poll"; actor: string; runId: string }
  | { kind: "chrome-result"; actor: string; runId: string; commandId: string; result: ChromeBrowserResult }
  | { kind: "chrome-stop"; actor: string; runId: string }
  | { kind: "chrome-start"; actor: string; runId: string; reconnectNonce: string };

export function chatBrowserKey(threadName: string) {
  return JSON.stringify(["chat", threadName]);
}

/** One browser for each employee and actor, so the dashboard can find it without a run id. */
export function employeeBrowserKey(profile: BrowserProfileRef, actorId: string) {
  return JSON.stringify(["mcp-profile", profile.orgId, profile.employeeId, actorId]);
}

export function chromeBrowserKey(threadName: string) {
  return JSON.stringify(["chrome", threadName]);
}

export function secretRequestKey(toolCallId: string) {
  return JSON.stringify(["secret-request", toolCallId]);
}

export class BrowserSessionError extends Error {}

/** `owner` is the conversation that uses an employee's browser. It must come from the server, never from a tool argument. */
export type BrowserTarget = string | { key: string; owner?: string };

export async function browserCommand<T>(env: Pick<Env, "BrowserSession">, target: BrowserTarget, command: BrowserCommand): Promise<T> {
  if (!env.BrowserSession) throw new BrowserSessionError("Live browser sessions are not configured.");
  const { key, owner } = typeof target === "string" ? { key: target } : target;
  const stub = env.BrowserSession.get(env.BrowserSession.idFromName(key));
  const response = await stub.fetch("https://browser-session.internal/command", { method: "POST", body: JSON.stringify({ ...command, ...(owner ? { owner } : {}) }) });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string } | null;
    throw new BrowserSessionError(body?.error ?? "Browser request failed.");
  }
  return response.json<T>();
}

export async function closeBrowserSession(env: Pick<Env, "BrowserSession">, threadName: string): Promise<void> {
  if (env.BrowserSession) await browserCommand(env, chatBrowserKey(threadName), { kind: "end" });
}

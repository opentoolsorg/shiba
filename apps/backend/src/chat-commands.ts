/**
 * In-chat control commands (`!stop`, `!fast`, `!deep`, `!mute`, `!unmute`,
 * `!help`) for the Slack, Discord, Teams and Telegram intakes. The parser and
 * the help text live in `@shiba/shared` so the dashboard composer reads the
 * same commands; this module owns the Worker side: per-thread state in the
 * `chat_thread_controls` D1 table and the cancel path for `!stop`.
 *
 * A command never queues a run or mints an approval. `!stop` only cancels
 * runs that are already active, through the orchestrator's existing
 * `DELETE /api/runs/:runId` operation, and only for a person on the
 * platform's approver allowlist. `!fast` and `!deep` record a one-shot tier
 * that the next queued task freezes into its approval, so the approver still
 * sees the exact reasoning effort before anything runs.
 */
import {
  CHAT_REPLY_TIER_EFFORT,
  chatCommandHelpText,
  chatReplyTierEffort,
  isActiveStatus,
  isChatReplyTier,
  type ChatCommand,
  type ChatReplyTier,
  type ReasoningEffort,
  type RunStatus,
} from "@shiba/shared";
import { flag } from "./config/flags.js";
import type { Env } from "./env.js";
import { log } from "./obs/log.js";
import { redactSecrets } from "./security.js";

type ControlsEnv = Pick<Env, "AGENT_AUDIT">;

export interface ChatThreadControls {
  muted: boolean;
  nextTier: ChatReplyTier | null;
}

export interface ChatCommandOrchestrator {
  fetch(request: Request): Promise<Response>;
}

const MAX_CONTROL_KEY = 512;
const MAX_ACTOR = 200;
/** Newest runs a stop inspects in one orchestrator; matches the interactive list cap's spirit. */
const STOP_SCAN_LIMIT = 100;

const NO_CONTROLS: ChatThreadControls = { muted: false, nextTier: null };

/** Commands in the channel intakes are off until the operator opts in. */
export function chatCommandsEnabled(env: unknown): boolean {
  return flag(env, "SHIBA_CHAT_COMMANDS") === "1";
}

function validKey(key: string): boolean {
  return key.length > 0 && key.length <= MAX_CONTROL_KEY;
}

export async function readChatThreadControls(env: ControlsEnv, key: string): Promise<ChatThreadControls> {
  if (!validKey(key) || !env.AGENT_AUDIT) return NO_CONTROLS;
  const row = await env.AGENT_AUDIT.prepare("SELECT muted, next_tier FROM chat_thread_controls WHERE control_key=?")
    .bind(key).first<{ muted: number; next_tier: string | null }>();
  if (!row) return NO_CONTROLS;
  return { muted: row.muted === 1, nextTier: isChatReplyTier(row.next_tier) ? row.next_tier : null };
}

async function writeControl(env: ControlsEnv, key: string, column: "muted" | "next_tier", value: number | string | null, by: string, now: number): Promise<void> {
  if (!validKey(key)) throw new Error("Chat thread key is invalid.");
  const muted = column === "muted" ? value : 0;
  const tier = column === "next_tier" ? value : null;
  await env.AGENT_AUDIT.prepare(`INSERT INTO chat_thread_controls (control_key, muted, next_tier, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(control_key) DO UPDATE SET ${column}=excluded.${column}, updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
    .bind(key, muted, tier, by.slice(0, MAX_ACTOR), now).run();
}

export function setChatThreadMuted(env: ControlsEnv, key: string, muted: boolean, by: string, now = Date.now()): Promise<void> {
  return writeControl(env, key, "muted", muted ? 1 : 0, by, now);
}

export function setChatThreadNextTier(env: ControlsEnv, key: string, tier: ChatReplyTier, by: string, now = Date.now()): Promise<void> {
  return writeControl(env, key, "next_tier", tier, by, now);
}

/** Clear the one-shot tier once a task froze it, unless someone picked another meanwhile. */
export async function clearChatThreadNextTier(env: ControlsEnv, key: string, tier: ChatReplyTier): Promise<void> {
  if (!validKey(key) || !env.AGENT_AUDIT) return;
  await env.AGENT_AUDIT.prepare("UPDATE chat_thread_controls SET next_tier=NULL WHERE control_key=? AND next_tier=?")
    .bind(key, tier).run();
}

/**
 * Whether unmentioned follow-ups in this thread should be ignored. A read
 * failure answers false: mute is a preference, and the thread keeps its
 * pre-command behavior rather than going silent on an outage.
 */
export async function isChatThreadMuted(env: Env, key: string): Promise<boolean> {
  if (!chatCommandsEnabled(env)) return false;
  try {
    return (await readChatThreadControls(env, key)).muted;
  } catch (error) {
    log.warn("chat_thread_controls_read_failed", { error: redactSecrets(String(error)) });
    return false;
  }
}

/**
 * The one-shot tier waiting for the next task in this thread, as the effort
 * that task's harness can honor. Returns null when commands are off, nothing
 * is waiting, the harness has no effort setting, or the read fails.
 */
export async function pendingChatReplyEffort(
  env: Env,
  key: string,
  harness: string | undefined,
): Promise<{ tier: ChatReplyTier; effort: ReasoningEffort } | null> {
  if (!chatCommandsEnabled(env)) return null;
  let tier: ChatReplyTier | null;
  try {
    tier = (await readChatThreadControls(env, key)).nextTier;
  } catch (error) {
    log.warn("chat_thread_controls_read_failed", { error: redactSecrets(String(error)) });
    return null;
  }
  const effort = chatReplyTierEffort(tier, harness);
  return tier && effort ? { tier, effort } : null;
}

/** Best-effort clear after a successful queue; a failure only means the tier applies once more. */
export async function consumeChatReplyTier(env: Env, key: string, tier: ChatReplyTier): Promise<void> {
  try {
    await clearChatThreadNextTier(env, key, tier);
  } catch (error) {
    log.warn("chat_thread_controls_clear_failed", { error: redactSecrets(String(error)) });
  }
}

/**
 * Cancel every active top-level run in the given orchestrators. Child runs
 * are left to their parent, whose cancel fences the whole tree.
 */
export async function stopChatThreadRuns(orchestrators: ChatCommandOrchestrator[]): Promise<{ cancelled: number; failed: number }> {
  let cancelled = 0;
  let failed = 0;
  for (const stub of orchestrators) {
    let runs: Array<{ runId?: unknown; status?: unknown; parentRunId?: unknown }>;
    try {
      const listed = await stub.fetch(new Request(`https://internal/api/runs?view=summary&limit=${STOP_SCAN_LIMIT}`, { method: "GET" }));
      if (!listed.ok) throw new Error(`Run listing failed (${listed.status}).`);
      const body = (await listed.json().catch(() => ({}))) as { runs?: unknown };
      runs = Array.isArray(body.runs) ? body.runs : [];
    } catch (error) {
      log.warn("chat_stop_list_failed", { error: redactSecrets(String(error)) });
      failed += 1;
      continue;
    }
    for (const run of runs) {
      if (typeof run.runId !== "string" || typeof run.status !== "string" || run.parentRunId) continue;
      if (!isActiveStatus(run.status as RunStatus)) continue;
      try {
        const response = await stub.fetch(new Request(`https://internal/api/runs/${encodeURIComponent(run.runId)}`, { method: "DELETE" }));
        if (!response.ok) throw new Error(`Run cancel failed (${response.status}).`);
        cancelled += 1;
      } catch (error) {
        log.warn("chat_stop_cancel_failed", { error: redactSecrets(String(error)) });
        failed += 1;
      }
    }
  }
  return { cancelled, failed };
}

export interface ChatCommandContext {
  command: ChatCommand;
  /** The thread or conversation the command controls. */
  controlKey: string;
  /** Platform-qualified actor recorded on the control row, e.g. `slack:U123`. */
  actor: string;
  /** True only when the actor may approve or steer runs on this channel. */
  canStop: boolean;
  /** Orchestrators whose active runs `!stop` cancels. Resolved only for `!stop`. */
  orchestrators: () => Promise<ChatCommandOrchestrator[]>;
  /** The platform's slash command, when it has one, for the help text. */
  slashCommand?: string;
  now?: number;
}

export const CHAT_STOP_REFUSED = "Only people on this channel's approver list can stop work here.";

/** Carry out one command and return the reply to post where it arrived. Never throws. */
export async function runChatCommand(env: Env, context: ChatCommandContext): Promise<string> {
  const { command, controlKey, actor } = context;
  const now = context.now ?? Date.now();
  try {
    switch (command.name) {
      case "help":
        return chatCommandHelpText(context.slashCommand ? { slashCommand: context.slashCommand } : {});
      case "stop": {
        if (!context.canStop) return CHAT_STOP_REFUSED;
        const { cancelled, failed } = await stopChatThreadRuns(await context.orchestrators());
        if (failed > 0) {
          return cancelled > 0
            ? `Stopped ${cancelled === 1 ? "1 run" : `${cancelled} runs`}, but some work here could not be stopped. Check it in Shiba.`
            : "I could not stop the work in this thread. Check it in Shiba.";
        }
        if (cancelled === 0) return "Nothing is running in this thread.";
        return `Stopped ${cancelled === 1 ? "the run" : `${cancelled} runs`} in this thread.`;
      }
      case "fast":
      case "deep":
        await setChatThreadNextTier(env, controlKey, command.name, actor, now);
        return `The next task queued in this thread will use ${CHAT_REPLY_TIER_EFFORT[command.name]} reasoning effort where its agent supports it. It still needs approval before it runs.`;
      case "mute":
        await setChatThreadMuted(env, controlKey, true, actor, now);
        return "Muted. I won't answer follow-ups in this thread unless someone mentions me. Send !unmute to undo.";
      case "unmute":
        await setChatThreadMuted(env, controlKey, false, actor, now);
        return "Unmuted. I'll answer follow-ups in this thread again.";
    }
  } catch (error) {
    log.error("Chat command failed", redactSecrets(String(error)));
    return command.name === "stop"
      ? "I could not stop the work in this thread. Check it in Shiba."
      : "I could not save that setting. Try again in a moment.";
  }
}

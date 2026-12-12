/**
 * In-chat control commands shared by every chat intake (Slack, Discord,
 * Microsoft Teams, Telegram and the dashboard composer).
 *
 * A command is a whole message of the form `!<name>`. Where a platform has a
 * `/shiba` slash command, its argument may also be a bare command word
 * (`/shiba stop`). Commands only change thread controls or cancel work that is
 * already running; none of them queues a run or mints an approval.
 */
import { HARNESS_REASONING_EFFORTS, type ReasoningEffort } from "./model.js";

export const CHAT_COMMAND_PREFIX = "!";

export const CHAT_COMMAND_NAMES = ["stop", "fast", "deep", "mute", "unmute", "help"] as const;
export type ChatCommandName = (typeof CHAT_COMMAND_NAMES)[number];

export interface ChatCommand {
  name: ChatCommandName;
}

/** Model tier a person can pick for the next reply in one thread. */
export type ChatReplyTier = "fast" | "deep";
export const CHAT_REPLY_TIERS: readonly ChatReplyTier[] = ["fast", "deep"];

/** Each tier maps onto an existing reasoning effort; no provider or model is added. */
export const CHAT_REPLY_TIER_EFFORT: Readonly<Record<ChatReplyTier, ReasoningEffort>> = {
  fast: "low",
  deep: "high",
};

/** Slack reaction name that mutes a thread, the same as sending `!mute`. */
export const CHAT_MUTE_REACTION = "checkered_flag";

const MAX_COMMAND_TEXT = 40;
const PREFIXED = /^!([a-z]+)$/i;
const BARE = /^!?([a-z]+)$/i;

export function isChatCommandName(value: string): value is ChatCommandName {
  return (CHAT_COMMAND_NAMES as readonly string[]).includes(value);
}

export function isChatReplyTier(value: unknown): value is ChatReplyTier {
  return typeof value === "string" && (CHAT_REPLY_TIERS as readonly string[]).includes(value);
}

/**
 * Read a control command from message text whose platform mention tokens are
 * already removed. The whole message must be the command, so a task that
 * merely contains "!stop" is never mistaken for one. `slashArgument` marks
 * text that is the argument of the platform's `/shiba` command, where a bare
 * word such as `stop` also counts.
 */
export function parseChatCommand(text: string, options: { slashArgument?: boolean } = {}): ChatCommand | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_COMMAND_TEXT) return null;
  const match = PREFIXED.exec(trimmed) ?? (options.slashArgument ? BARE.exec(trimmed) : null);
  const name = match?.[1]?.toLowerCase() ?? "";
  return isChatCommandName(name) ? { name } : null;
}

/**
 * The reasoning effort a tier applies to a run on `harness`, or undefined when
 * that harness has no effort setting. Callers leave the run's route unchanged
 * then, because the orchestrator refuses an effort the harness cannot honor.
 */
export function chatReplyTierEffort(tier: ChatReplyTier | null | undefined, harness: string | undefined): ReasoningEffort | undefined {
  if (!tier || !harness) return undefined;
  const effort = CHAT_REPLY_TIER_EFFORT[tier];
  return (HARNESS_REASONING_EFFORTS[harness] ?? []).includes(effort) ? effort : undefined;
}

/** The command list every channel shows for `!help`. */
export function chatCommandHelpText(options: { slashCommand?: string } = {}): string {
  const lines = [
    "Chat commands. Send one as its own message in this thread:",
    "!stop: cancel the work running in this thread. Approvers only.",
    `!fast: use ${CHAT_REPLY_TIER_EFFORT.fast} reasoning effort for the next task queued here.`,
    `!deep: use ${CHAT_REPLY_TIER_EFFORT.deep} reasoning effort for the next task queued here.`,
    "!mute: stop answering follow-ups here unless someone mentions me.",
    "!unmute: answer follow-ups here again.",
    "!help: show this list.",
  ];
  if (options.slashCommand) lines.push(`You can also send ${options.slashCommand} <command>, for example ${options.slashCommand} stop.`);
  lines.push("Commands never start work or create an approval.");
  return lines.join("\n");
}

/**
 * Conversation reminders: one-off follow-ups Shiba posts back into the
 * conversation that asked for them.
 *
 * The workspace's Automations object stores the reminders and fires due ones
 * on its cron tick (so a reminder lands within one tick, about five minutes,
 * of its time). Posting is done by the conversation's own orchestrator through
 * the same thread post-back as progress replies, so a reviewed Slack channel,
 * Teams, Discord and Telegram follow their existing rules. A reminder never
 * starts a run, queues an approval or grants anything.
 */
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import {
  CONVERSATION_REMINDER_LIMITS,
  conversationReminderInputSchema,
  reminderDueAtError,
  type ConversationReminder,
  type ConversationReminderInput,
} from "@shiba/shared";
import { automationsStub } from "./automations-stub.js";
import { flag } from "./config/flags.js";
import type { Env } from "./env.js";

export function conversationRemindersEnabled(env: unknown): boolean {
  return flag(env, "SHIBA_CONVERSATION_REMINDERS") === "1";
}

/** Total scheduled reminders one workspace object holds across conversations. */
export const WORKSPACE_REMINDER_CAP = 500;

export type ReminderAddResult =
  | { ok: true; reminders: ConversationReminder[]; reminder: ConversationReminder }
  | { ok: false; error: string };

export function addReminder(
  reminders: readonly ConversationReminder[],
  input: ConversationReminderInput,
  context: { conversation: string; createdBy: string; anchorMessageId?: string; nowMs: number; id?: string },
): ReminderAddResult {
  const conversation = context.conversation.trim();
  if (!conversation || conversation.length > 512) return { ok: false, error: "Reminder needs a conversation." };
  const dueError = reminderDueAtError(input.dueAt, context.nowMs);
  if (dueError) return { ok: false, error: dueError };
  const scheduled = reminders.filter((item) => item.status === "scheduled");
  if (scheduled.filter((item) => item.conversation === conversation).length >= CONVERSATION_REMINDER_LIMITS.maxPerConversation) {
    return { ok: false, error: `This conversation already has ${CONVERSATION_REMINDER_LIMITS.maxPerConversation} scheduled reminders. Cancel one first.` };
  }
  if (scheduled.length >= WORKSPACE_REMINDER_CAP) return { ok: false, error: "This workspace has too many scheduled reminders." };
  const reminder: ConversationReminder = {
    id: context.id ?? `rem_${crypto.randomUUID()}`,
    conversation,
    text: input.text.trim(),
    dueAt: input.dueAt,
    onlyIfNoReply: input.onlyIfNoReply,
    ...(context.anchorMessageId ? { anchorMessageId: context.anchorMessageId.slice(0, 256) } : {}),
    createdAt: context.nowMs,
    createdBy: context.createdBy.slice(0, 320),
    status: "scheduled",
  };
  return { ok: true, reminders: [...reminders, reminder], reminder };
}

export function dueReminders(reminders: readonly ConversationReminder[], nowMs: number): ConversationReminder[] {
  return reminders.filter((item) => item.status === "scheduled" && item.dueAt <= nowMs).sort((a, b) => a.dueAt - b.dueAt);
}

/** Settle one scheduled reminder; settled history is bounded, newest kept. */
export function settleReminder(
  reminders: readonly ConversationReminder[],
  id: string,
  outcome: { status: Exclude<ConversationReminder["status"], "scheduled">; detail?: string },
  nowMs: number,
): ConversationReminder[] {
  const updated = reminders.map((item) => item.id === id && item.status === "scheduled"
    ? { ...item, status: outcome.status, settledAt: nowMs, ...(outcome.detail ? { detail: outcome.detail.slice(0, 200) } : {}) }
    : item);
  const settled = updated.filter((item) => item.status !== "scheduled")
    .sort((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0))
    .slice(0, CONVERSATION_REMINDER_LIMITS.settledHistory);
  const keep = new Set(settled.map((item) => item.id));
  return updated.filter((item) => item.status === "scheduled" || keep.has(item.id));
}

export function listReminders(reminders: readonly ConversationReminder[], conversation?: string): ConversationReminder[] {
  return reminders
    .filter((item) => conversation === undefined || item.conversation === conversation)
    .sort((a, b) => (a.status === "scheduled" ? 0 : 1) - (b.status === "scheduled" ? 0 : 1) || a.dueAt - b.dueAt);
}

/**
 * Whether anyone wrote after the anchor message. Null when it cannot be told
 * (the anchor is no longer in the retained conversation).
 */
export function repliedSinceAnchor(messages: readonly { id: string; role: string }[], anchorMessageId: string | undefined): boolean | null {
  if (!anchorMessageId) return messages.some((message) => message.role === "user") ? null : false;
  const index = messages.findIndex((message) => message.id === anchorMessageId);
  if (index < 0) return null;
  return messages.slice(index + 1).some((message) => message.role === "user");
}

export function reminderPostText(text: string): string {
  return `Reminder: ${text}`;
}

/** The decision a conversation makes when a reminder comes due. */
export function reminderDecision(
  reminder: Pick<ConversationReminder, "onlyIfNoReply" | "anchorMessageId">,
  messages: readonly { id: string; role: string }[],
): { post: true } | { post: false; detail: string } {
  if (!reminder.onlyIfNoReply) return { post: true };
  const replied = repliedSinceAnchor(messages, reminder.anchorMessageId);
  if (replied === false) return { post: true };
  return { post: false, detail: replied ? "Someone replied after the reminder was set." : "Shiba could not confirm that nobody replied, so the reminder was not posted." };
}

/** Client for the workspace's reminder store, used by the conversation that sets one. */
export function reminderStore(env: Pick<Env, "Automations" | "SHIBA_SCOPED_DO">, workspaceId?: string) {
  const stub = automationsStub(env, workspaceId);
  const call = async (path: string, init?: { method: string; body?: unknown }) => {
    const response = await stub.fetch(new Request(`https://internal${path}`, init?.body === undefined
      ? { method: init?.method ?? "GET" }
      : { method: init.method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }));
    const body = await response.json().catch(() => ({})) as { error?: string; reminder?: ConversationReminder; reminders?: ConversationReminder[] };
    if (!response.ok) throw new Error(body.error ?? `Reminder store failed (${response.status}).`);
    return body;
  };
  return {
    async create(input: ConversationReminderInput & { conversation: string; createdBy: string; anchorMessageId?: string }) {
      const { reminder } = await call("/internal/reminders", { method: "POST", body: input });
      if (!reminder) throw new Error("The reminder store did not return the reminder.");
      return reminder;
    },
    async list(conversation: string) {
      return (await call(`/internal/reminders?conversation=${encodeURIComponent(conversation)}`)).reminders ?? [];
    },
    async cancel(conversation: string, id: string) {
      await call("/internal/reminders/cancel", { method: "POST", body: { conversation, id } });
    },
  };
}

export interface ReminderToolHost {
  schedule(input: ConversationReminderInput): Promise<ConversationReminder>;
  list(): Promise<ConversationReminder[]>;
  cancel(id: string): Promise<void>;
}

const scheduleReminderSchema = z.strictObject({
  text: z.string().trim().min(1).max(CONVERSATION_REMINDER_LIMITS.maxTextChars)
    .describe("What to say when the reminder comes due, written to the people in this conversation."),
  at: z.string().max(64).describe("When to post, as an ISO 8601 date-time with an offset or Z, at least one minute and at most one year ahead."),
  onlyIfNoReply: z.boolean().optional().describe("Post only when nobody wrote in this conversation after the reminder was set."),
});

function publicReminder(reminder: ConversationReminder) {
  return { id: reminder.id, text: reminder.text, dueAt: new Date(reminder.dueAt).toISOString(), onlyIfNoReply: reminder.onlyIfNoReply, status: reminder.status };
}

/** Agent tools for a conversation turn. The host binds them to the current conversation. */
export function createReminderTools(host: ReminderToolHost): ToolSet {
  return {
    schedule_reminder: tool({
      description: "Schedule a one-off follow-up message in this same conversation at a later time " +
        `(at most ${CONVERSATION_REMINDER_LIMITS.maxPerConversation} scheduled per conversation, up to one year ahead). ` +
        "The reminder is posted as a plain message; it does not start work or ask for approval.",
      inputSchema: scheduleReminderSchema,
      execute: async ({ text, at, onlyIfNoReply }) => {
        const dueAt = Date.parse(at);
        if (!Number.isFinite(dueAt) || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(at.trim())) {
          return { ok: false, error: "Give the time as an ISO 8601 date-time with an offset or Z." };
        }
        const parsed = conversationReminderInputSchema.safeParse({ text, dueAt, onlyIfNoReply: onlyIfNoReply ?? false });
        if (!parsed.success) return { ok: false, error: "Invalid reminder." };
        try {
          return { ok: true, reminder: publicReminder(await host.schedule(parsed.data)) };
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : "Reminder could not be scheduled." };
        }
      },
    }),
    list_reminders: tool({
      description: "List the reminders scheduled in this conversation.",
      inputSchema: z.strictObject({}),
      execute: async () => {
        try {
          return { ok: true, reminders: (await host.list()).filter((item) => item.status === "scheduled").map(publicReminder) };
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : "Reminders could not be listed." };
        }
      },
    }),
    cancel_reminder: tool({
      description: "Cancel one scheduled reminder in this conversation by its id.",
      inputSchema: z.strictObject({ id: z.string().min(1).max(128) }),
      execute: async ({ id }) => {
        try {
          await host.cancel(id);
          return { ok: true };
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : "Reminder could not be cancelled." };
        }
      },
    }),
  };
}

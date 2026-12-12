import { z } from "zod";

/**
 * Routine report delivery and conversation reminders.
 *
 * A routine run still waits for its own approval; these shapes only say where
 * the finished report is posted afterwards. A reminder is a one-off message
 * Shiba posts back into the conversation that asked for it.
 */

export const ROUTINE_DELIVERY_LIMITS = {
  /** Targets one routine may post to, the dashboard included. */
  maxTargets: 5,
  /** Characters of the run's answer copied into an external report. */
  maxReportChars: 3_500,
  /** Delivery receipts kept on a routine, newest last. */
  receiptHistory: 20,
} as const;

export const CONVERSATION_REMINDER_LIMITS = {
  /** Scheduled (not yet sent) reminders one conversation may hold. */
  maxPerConversation: 15,
  /** Furthest a reminder may be scheduled ahead. */
  maxAheadMs: 365 * 24 * 60 * 60_000,
  /** Earliest a reminder may be scheduled ahead. */
  minAheadMs: 60_000,
  maxTextChars: 2_000,
  /** Settled reminders kept for the list, per workspace. */
  settledHistory: 50,
} as const;

const SLACK_PLACE = /^[CDG][A-Z0-9]{2,80}$/;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export const routineDeliveryTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("dashboard") }).strict(),
  z.object({ kind: z.literal("slack"), channelId: z.string().regex(SLACK_PLACE) }).strict(),
  /** An existing Teams conversation Shiba already replies in (`teams:…` thread key). */
  z.object({ kind: z.literal("teams"), threadKey: z.string().regex(/^teams:[A-Za-z0-9:@._;=-]{1,300}$/) }).strict(),
  z.object({ kind: z.literal("email"), address: z.string().trim().toLowerCase().max(320).regex(EMAIL) }).strict(),
]);
export type RoutineDeliveryTarget = z.infer<typeof routineDeliveryTargetSchema>;

export const routineDeliveryInputSchema = z.object({
  delivery: z.array(routineDeliveryTargetSchema).max(ROUTINE_DELIVERY_LIMITS.maxTargets),
}).strict();

/** Stable key for one target, used for receipts and duplicate checks. */
export function routineDeliveryTargetKey(target: RoutineDeliveryTarget): string {
  switch (target.kind) {
    case "dashboard": return "dashboard";
    case "slack": return `slack:${target.channelId}`;
    case "teams": return target.threadKey;
    case "email": return `email:${target.address}`;
  }
}

export function isExternalDeliveryTarget(target: RoutineDeliveryTarget): boolean {
  return target.kind !== "dashboard";
}

export interface RoutineDeliveryReceipt {
  runId: string;
  target: string;
  status: "posted" | "failed" | "skipped";
  /** Short operator-facing reason; never a credential or message body. */
  detail?: string;
  at: number;
}

export const conversationReminderInputSchema = z.object({
  text: z.string().trim().min(1).max(CONVERSATION_REMINDER_LIMITS.maxTextChars),
  /** Epoch milliseconds. */
  dueAt: z.number().int().positive(),
  /** Post only when nobody wrote in the conversation after the reminder was set. */
  onlyIfNoReply: z.boolean().default(false),
}).strict();
export type ConversationReminderInput = z.infer<typeof conversationReminderInputSchema>;

export type ConversationReminderStatus = "scheduled" | "delivered" | "skipped" | "cancelled" | "failed";

export interface ConversationReminder {
  id: string;
  /** Orchestrator conversation key the reminder posts into. */
  conversation: string;
  text: string;
  dueAt: number;
  onlyIfNoReply: boolean;
  /** Last conversation message when the reminder was set; replies are counted after it. */
  anchorMessageId?: string;
  createdAt: number;
  /** Who asked: a member id, or `agent` when the employee set it in a turn. */
  createdBy: string;
  status: ConversationReminderStatus;
  settledAt?: number;
  detail?: string;
}

/** Bounds a reminder due time against now; returns an error message or null. */
export function reminderDueAtError(dueAt: number, nowMs: number): string | null {
  if (!Number.isSafeInteger(dueAt)) return "Reminder time must be a whole number of milliseconds.";
  if (dueAt < nowMs + CONVERSATION_REMINDER_LIMITS.minAheadMs) return "Reminder time must be at least one minute from now.";
  if (dueAt > nowMs + CONVERSATION_REMINDER_LIMITS.maxAheadMs) return "Reminder time must be within one year.";
  return null;
}

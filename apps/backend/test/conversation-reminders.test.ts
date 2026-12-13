import { describe, expect, it, vi } from "vitest";
import { CONVERSATION_REMINDER_LIMITS, type ConversationReminder } from "@shiba/shared";
import {
  addReminder,
  createReminderTools,
  dueReminders,
  reminderDecision,
  settleReminder,
} from "../src/conversation-reminders.js";

const NOW = Date.UTC(2026, 11, 12, 9, 0);
const HOUR = 3_600_000;

function add(list: ConversationReminder[], conversation = "slack:T1:C1:1.0", dueAt = NOW + HOUR) {
  const result = addReminder(list, { text: "Check the invoice", dueAt, onlyIfNoReply: false }, { conversation, createdBy: "agent", nowMs: NOW });
  if (!result.ok) throw new Error(result.error);
  return result.reminders;
}

describe("conversation reminders", () => {
  it("caps scheduled reminders per conversation", () => {
    let list: ConversationReminder[] = [];
    for (let index = 0; index < CONVERSATION_REMINDER_LIMITS.maxPerConversation; index++) list = add(list);
    const refused = addReminder(list, { text: "one more", dueAt: NOW + HOUR, onlyIfNoReply: false }, { conversation: "slack:T1:C1:1.0", createdBy: "agent", nowMs: NOW });
    expect(refused).toEqual({ ok: false, error: expect.stringContaining("already has 15") });
    expect(addReminder(list, { text: "elsewhere", dueAt: NOW + HOUR, onlyIfNoReply: false }, { conversation: "discord:9", createdBy: "agent", nowMs: NOW }).ok).toBe(true);
  });

  it.each([
    ["in the past", NOW - 1],
    ["more than a year ahead", NOW + CONVERSATION_REMINDER_LIMITS.maxAheadMs + 1],
  ])("refuses a time %s", (_label, dueAt) => {
    expect(addReminder([], { text: "x", dueAt, onlyIfNoReply: false }, { conversation: "discord:9", createdBy: "agent", nowMs: NOW }).ok).toBe(false);
  });

  it("returns only scheduled reminders that are due, oldest first", () => {
    const list = add(add(add([], "discord:9", NOW + 2 * HOUR), "discord:9", NOW + HOUR), "discord:9", NOW + 3 * HOUR);
    expect(dueReminders(list, NOW + 2 * HOUR).map((item) => item.dueAt)).toEqual([NOW + HOUR, NOW + 2 * HOUR]);
  });

  it("settles once and keeps settled history bounded", () => {
    let list: ConversationReminder[] = [];
    for (let index = 0; index < CONVERSATION_REMINDER_LIMITS.settledHistory + 5; index++) list = add(list, `discord:${index}`);
    for (const [index, item] of list.entries()) list = settleReminder(list, item.id, { status: "delivered" }, NOW + index);
    expect(list).toHaveLength(CONVERSATION_REMINDER_LIMITS.settledHistory);
    const [first] = list;
    const again = settleReminder(list, first?.id ?? "", { status: "cancelled" }, NOW + 10_000);
    expect(again[0]?.status).toBe("delivered");
  });

  it.each([
    ["posts without the reply check", { onlyIfNoReply: false }, [{ id: "a", role: "user" }, { id: "b", role: "user" }], true],
    ["posts when nobody wrote after the anchor", { onlyIfNoReply: true, anchorMessageId: "a" }, [{ id: "a", role: "user" }, { id: "b", role: "assistant" }], true],
    ["skips when someone replied", { onlyIfNoReply: true, anchorMessageId: "a" }, [{ id: "a", role: "user" }, { id: "c", role: "user" }], false],
    ["skips when the anchor is gone", { onlyIfNoReply: true, anchorMessageId: "gone" }, [{ id: "c", role: "user" }], false],
  ])("%s", (_label, reminder, messages, post) => {
    expect(reminderDecision(reminder, messages).post).toBe(post);
  });

  it("schedule_reminder needs an absolute time with an offset", async () => {
    const schedule = vi.fn(async (input: { text: string; dueAt: number; onlyIfNoReply: boolean }) => ({
      id: "rem_1", conversation: "discord:9", createdAt: NOW, createdBy: "agent", status: "scheduled" as const, ...input,
    }));
    const tools = createReminderTools({ schedule, list: async () => [], cancel: async () => undefined });
    const execute = tools.schedule_reminder?.execute as ((input: unknown, options: unknown) => Promise<unknown>) | undefined;
    const run = async (at: string) => execute?.({ text: "Follow up", at }, {});
    await expect(run("2026-12-13T09:00")).resolves.toEqual(expect.objectContaining({ ok: false }));
    await expect(run("2026-12-13T09:00:00Z")).resolves.toEqual(expect.objectContaining({ ok: true }));
    expect(schedule).toHaveBeenCalledExactlyOnceWith({ text: "Follow up", dueAt: Date.UTC(2026, 11, 13, 9), onlyIfNoReply: false });
  });
});

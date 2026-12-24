import type { Handoff, Message, RoomDetail } from "../../collaboration-client";
import { resolveHandoffStatus, type HandoffCardStatus } from "./HandoffCard";

export function hasApprovedRoomRun(handoff: Handoff): boolean {
  return Boolean(handoff.runId && handoff.execution?.approvalStatus === "approved" &&
    handoff.execution.runStatus && handoff.execution.runStatus !== "unknown" &&
    !handoff.execution.unavailable);
}

export function messagePayload(raw: string | null | undefined): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw ?? "null");
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export function messageHandoffId(raw: string | null | undefined): string | undefined {
  const value = messagePayload(raw).handoffId;
  return typeof value === "string" ? value : undefined;
}

export function cardThreadId(item: Message, detail: RoomDetail): string | undefined {
  const payload = messagePayload(item.payloadJson);
  const childId = payload.childThreadRootId;
  if (typeof childId === "string" && detail.messages.some((message) =>
    message.messageId === childId || message.threadRootId === childId)) return childId;
  const result = detail.messages.find((message) => message.messageId === payload.resultMessageId);
  return result?.threadRootId || item.threadRootId || undefined;
}

export function handoffCardStatus(item: Message, detail: RoomDetail): HandoffCardStatus {
  const handoffId = messageHandoffId(item.payloadJson);
  const handoff = handoffId ? detail.handoffs.find((row) => row.handoffId === handoffId) : undefined;
  const reported = Boolean(handoffId && detail.messages.some((message) =>
    message.sourceHandoffId === handoffId || (message.messageKind === "handoff_report" && messageHandoffId(message.payloadJson) === handoffId)));
  return resolveHandoffStatus({
    handoffStatus: handoff?.status,
    reported,
    runStarted: Boolean(handoff && hasApprovedRoomRun(handoff)),
  });
}

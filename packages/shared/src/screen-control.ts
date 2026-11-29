import { z } from "zod";

/** Reasons a person may temporarily take a cloud computer away from the agent. */
export const SCREEN_TAKEOVER_REASONS = ["sign_in", "captcha", "payment", "other"] as const;
export const screenTakeoverReasonSchema = z.enum(SCREEN_TAKEOVER_REASONS);
export type ScreenTakeoverReason = z.infer<typeof screenTakeoverReasonSchema>;

/** Additive live-control state returned by the run screen endpoint. */
export interface ScreenControlSnapshot {
  control: "agent" | "you" | "other";
  leaseExpiresAt?: number;
  takeoverReason?: ScreenTakeoverReason;
}

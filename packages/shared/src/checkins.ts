import { z } from "zod";

/**
 * Proactive check-in contracts. A check-in is a short digest Shiba builds from
 * its own workspace state (approvals, runs, tasks, schedules, credits) without a
 * model call, delivered through the existing notification paths at times the
 * member chose. The weekly digest is the owner/admin summary of the same state.
 */

export const CHECKIN_LIMITS = {
  /** Most check-in times a member can choose per day. */
  maxTimes: 4,
  /** Times must fall on this minute grid so the 5-minute job tick can reach them. */
  minuteStep: 5,
  /** Upper bound for the admin-set "minutes saved per completed run" assumption. */
  maxMinutesSavedPerRun: 480,
} as const;

/** 0 = Sunday … 6 = Saturday, matching `Date#getDay`. */
export type CheckinWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface CheckinPreferences {
  /** Daily check-ins are opt-in; the default is off. */
  enabled: boolean;
  /** Local "HH:MM" times, sorted, on the 5-minute grid. */
  times: string[];
  /** Local weekdays a daily check-in may be sent on. */
  weekdays: CheckinWeekday[];
  /** IANA time zone the times and weekdays are read in. */
  timeZone: string;
  /** Owner/admin weekly digest opt-in; ignored for plain members. */
  weeklyDigest: boolean;
  weeklyDay: CheckinWeekday;
  weeklyTime: string;
}

export const DEFAULT_CHECKIN_PREFERENCES: CheckinPreferences = {
  enabled: false,
  times: ["09:00", "15:00"],
  weekdays: [1, 2, 3, 4, 5],
  timeZone: "UTC",
  weeklyDigest: false,
  weeklyDay: 1,
  weeklyTime: "09:00",
};

/** Default shown, clearly labelled as an estimate, until an admin sets one. */
export const DEFAULT_MINUTES_SAVED_PER_RUN = 15;

export interface CheckinWorkspaceSettings {
  /** Minutes of human work one completed run is assumed to save. */
  minutesSavedPerRun: number;
  /** True while no admin has set the assumption. */
  isDefault: boolean;
}

export interface CheckinSettingsResponse {
  /** Deployment flag SHIBA_CHECKINS; when false nothing is ever sent. */
  available: boolean;
  prefs: CheckinPreferences;
  /** Owners and admins may receive the weekly digest and see credit status. */
  canReceiveWeeklyDigest: boolean;
  /** Owners and admins may change the workspace assumption. */
  canEditWorkspace: boolean;
  workspace: CheckinWorkspaceSettings;
}

export function isCheckinTimeZone(value: string): boolean {
  if (!value.trim() || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(0);
    return true;
  } catch {
    return false;
  }
}

const clockSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "times must be HH:MM")
  .refine(
    (value) => Number(value.slice(3)) % CHECKIN_LIMITS.minuteStep === 0,
    `times must fall on a ${CHECKIN_LIMITS.minuteStep}-minute step`,
  );
const weekdaySchema = z.literal([0, 1, 2, 3, 4, 5, 6]);

export const checkinPreferencesInputSchema = z
  .object({
    enabled: z.boolean().optional(),
    times: z
      .array(clockSchema)
      .max(CHECKIN_LIMITS.maxTimes)
      .refine((times) => new Set(times).size === times.length, "times must be unique")
      .optional(),
    weekdays: z
      .array(weekdaySchema)
      .max(7)
      .refine((days) => new Set(days).size === days.length, "weekdays must be unique")
      .optional(),
    timeZone: z.string().refine(isCheckinTimeZone, "timeZone must be an IANA time zone").optional(),
    weeklyDigest: z.boolean().optional(),
    weeklyDay: weekdaySchema.optional(),
    weeklyTime: clockSchema.optional(),
  })
  .strict();
export type CheckinPreferencesInput = z.infer<typeof checkinPreferencesInputSchema>;

export const checkinWorkspaceInputSchema = z
  .object({
    minutesSavedPerRun: z.number().int().min(0).max(CHECKIN_LIMITS.maxMinutesSavedPerRun),
  })
  .strict();

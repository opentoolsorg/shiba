/** Routines of a team's AI employee: saved work that starts by itself at a set time. */
import { z } from "zod";

export const TEAM_ROUTINES_PER_EMPLOYEE = 5;
export const TEAM_ROUTINES_PER_TEAM = 20;
export const TEAM_ROUTINE_PROMPT_MAX_CHARS = 2000;

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(0);
    return true;
  } catch {
    return false;
  }
}

export const teamRoutineInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(TEAM_ROUTINE_PROMPT_MAX_CHARS),
  mode: z.enum(["daily", "weekdays", "weekly"]),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
  /** 0 is Sunday. Only a weekly routine has one. */
  weekday: z.number().int().min(0).max(6).nullable(),
  timezone: z.string().trim().min(1).max(64).refine(isTimeZone, "Unknown time zone."),
  enabled: z.boolean(),
}).strict().refine((routine) => (routine.mode === "weekly") === (routine.weekday !== null), "A weekly routine needs a day, and no other routine has one.");
export type TeamRoutineInput = z.infer<typeof teamRoutineInputSchema>;

export const teamRoutineUpdateSchema = z.object({ expectedVersion: z.number().int().min(1), routine: teamRoutineInputSchema }).strict();

export type TeamRoutineRunStatus = "queued" | "running" | "ready" | "failed";

export interface TeamRoutineRun {
  id: string;
  status: TeamRoutineRunStatus;
  /** The planned time, or the time when a person pressed "Run now". */
  scheduledFor: number;
  finishedAt: number | null;
  result: string | null;
  error: string | null;
}

export interface TeamRoutine extends TeamRoutineInput {
  id: string;
  employeeId: string;
  version: number;
  nextRunAt: number | null;
  /** Why Shiba turned the routine off. Null when a person did, or when it is on. */
  pausedReason: string | null;
  /** The newest runs first. */
  runs: TeamRoutineRun[];
}

export interface TeamRoutineList {
  routines: TeamRoutine[];
  /** True for an owner or admin, while the employee is not archived. */
  canChange: boolean;
}

/** One finished run, for Home. */
export interface TeamRoutineResult {
  run: TeamRoutineRun;
  routineName: string;
  employeeId: string;
  employeeName: string;
}

/**
 * The first-run flow: pick an employee, connect a model, send a first task,
 * then approve it and see the result in the same chat thread.
 *
 * Every step is derived from the saved onboarding draft plus live readiness,
 * so a reload resumes on the same step. The flow reuses the draft fields the
 * progress API already accepts: `currentStep` is "employee" while choosing,
 * "goal" once an employee is saved and "review" once the first task is sent.
 * Skipping the model step is saved as "connections" in `skippedSteps`.
 * Nothing here approves work or marks the account activated.
 */
import type { OnboardingDraft, OnboardingDraftPatch } from "./onboarding-draft";

export const FIRST_RUN_STEPS = ["employee", "model", "task", "result"] as const;
export type FirstRunStep = (typeof FIRST_RUN_STEPS)[number];

/** Steps shown as a full-screen setup screen; later steps live in the chat thread. */
export function isTakeoverStep(step: FirstRunStep | "done"): step is "employee" | "model" {
  return step === "employee" || step === "model";
}

export interface FirstRunInput {
  draft: Pick<OnboardingDraft, "currentStep" | "employeeId" | "employeeVersion" | "skippedSteps" | "completedSteps" | "goal"> | null;
  /** False once the directory has loaded without the saved employee in it. */
  employeeAvailable: boolean;
  modelReady: boolean;
  /** A run finished after approval, or the server recorded activation. */
  resultReady: boolean;
}

export function deriveFirstRunStep(input: FirstRunInput): FirstRunStep | "done" {
  const draft = input.draft;
  const employeeSaved = Boolean(draft?.employeeId && draft.employeeVersion != null && input.employeeAvailable);
  if (!draft || !employeeSaved || draft.currentStep === "employee") return "employee";
  const firstTaskSent = draft.completedSteps.includes("goal") && draft.goal.trim() !== "";
  if (!firstTaskSent && !input.modelReady && !draft.skippedSteps.includes("connections")) return "model";
  if (!firstTaskSent) return "task";
  if (!input.resultReady) return "result";
  return "done";
}

/** 1-based position for "Step n of 4". */
export function firstRunStepNumber(step: FirstRunStep): number {
  return FIRST_RUN_STEPS.indexOf(step) + 1;
}

/** The draft patch that records a chosen employee and moves on to the model step. */
export function employeeChosenPatch(
  draft: Pick<OnboardingDraft, "completedSteps" | "skippedSteps"> | null,
  employee: { id: string; version: number; name: string; templateId: OnboardingDraft["employeeTemplateId"] },
): OnboardingDraftPatch {
  return {
    currentStep: "goal",
    employeeAnswer: employee.name,
    employeeId: employee.id,
    employeeVersion: employee.version,
    employeeTemplateId: employee.templateId,
    employeeTemplateVersion: employee.templateId ? 1 : null,
    completedSteps: [...new Set([...(draft?.completedSteps ?? []), "employee" as const])],
    skippedSteps: (draft?.skippedSteps ?? []).filter((step) => step !== "employee"),
  };
}

/** The draft patch for "Do this later" on the model step. */
export function modelSkippedPatch(draft: Pick<OnboardingDraft, "skippedSteps">): OnboardingDraftPatch {
  return { skippedSteps: [...new Set([...draft.skippedSteps, "connections" as const])] };
}

/** The progress API caps an answer at 4000 characters. */
const GOAL_LIMIT = 4000;

/** The draft patch that records the first message sent to the employee. */
export function firstTaskSentPatch(draft: Pick<OnboardingDraft, "completedSteps" | "skippedSteps">, message: string): OnboardingDraftPatch | null {
  const goal = message.trim().slice(0, GOAL_LIMIT).trim();
  if (!goal) return null;
  return {
    goal,
    currentStep: "review",
    completedSteps: [...new Set([...draft.completedSteps, "goal" as const])],
    skippedSteps: draft.skippedSteps.filter((step) => step !== "goal"),
  };
}

const inviteKey = (scope: string) => `shiba:first-run-invite:${encodeURIComponent(scope.trim().toLowerCase())}`;

/** The "Invite your team" card shows once per account and browser. */
export function inviteCardSeen(scope: string): boolean {
  try {
    return localStorage.getItem(inviteKey(scope)) === "1";
  } catch {
    return false;
  }
}

export function markInviteCardSeen(scope: string): void {
  try {
    localStorage.setItem(inviteKey(scope), "1");
  } catch {
    /* Storage is optional; the card hides for this session either way. */
  }
}

import type { EmployeeTemplate } from "./employee-templates";

export const OUTCOME_STEPS = ["heard", "name", "role", "team", "help", "goal", "audience", "acceptance", "employee", "context", "connections", "review"] as const;
export type OutcomeStepId = typeof OUTCOME_STEPS[number];

/** Attribution choices are a presentation list; the stored answer is a free string so future sources need no schema change. "Somewhere else" stays last. */
export const ONBOARDING_HEARD_FROM = ["X", "LinkedIn", "Product Hunt", "Hacker News", "A friend or colleague", "Search", "YouTube", "Somewhere else"] as const;
export const ONBOARDING_TEAM_CHOICES = ["Just me", "With a team"] as const;

export const ONBOARDING_GOAL_CHOICES = ["A code change ready for review", "A reply draft grounded in a selected email", "A research brief with sources", "A campaign brief for review"] as const;

const GOAL_LEADS: readonly [RegExp, string][] = [
  [/engineering|coding|developer|software/i, "A code change ready for review"],
  [/marketing|sales|gtm|growth|campaign/i, "A campaign brief for review"],
  [/writing|content|editing|email|reply|follow/i, "A reply draft grounded in a selected email"],
  [/research|operations|founder|operator|product|planning|synthesis/i, "A research brief with sources"],
];

/** The same answers always order the same suggestions: the first matching lead wins, the rest keep their canonical order. */
export function goalSuggestionsFor(role: string, help: string): string[] {
  const text = `${role}\n${help}`;
  const lead = GOAL_LEADS.find(([match]) => match.test(text))?.[1];
  return lead ? [lead, ...ONBOARDING_GOAL_CHOICES.filter((choice) => choice !== lead)] : [...ONBOARDING_GOAL_CHOICES];
}

const NAME_LEAD = /^(?:you\s+can\s+call\s+me|you\s+may\s+call\s+me|just\s+call\s+me|please\s+call\s+me|call\s+me|i\s+am|i['’]m|my\s+name\s+is|my\s+name['’]?s|name['’]?s|it['’]?s|this\s+is|i\s+go\s+by)(?:\s+|$)/i;
/* Bare "im" is only conversational in lowercase; capitalized "Im" can be part of a real name. */
const NAME_LEAD_LOWER = /^im(?:\s+|$)/;

/** Turns a conversational answer into a display name: "You can call me ada." becomes "Ada". */
export function normalizeOnboardingName(raw: string): string {
  let value = raw.trim().replace(/\s+/g, " ");
  value = value.replace(/^(?:hi|hey|hello|yo)(?=$|[\s,!.])[\s,!.]*(?:there\b[\s,!.]*)?/i, "");
  value = value.replace(NAME_LEAD, "").replace(NAME_LEAD_LOWER, "");
  // "Last, First" is a name order, not a conversational tail: reorder before cutting clauses.
  const inverted = value.match(/^([\p{Lu}][\p{Ll}'’-]+),\s+([\p{Lu}][\p{Ll}'’-]+(?:\s+[\p{Lu}][\p{Ll}'’-]+)?)$/u);
  if (inverted?.[1] && inverted[2] && !/^(?:thanks|thank|regards|best|cheers)\b/i.test(inverted[2])) value = `${inverted[2]} ${inverted[1]}`;
  value = value.replace(/\s*(?:,|\bbut\b|\band\b|\bthough\b).*$/i, "");
  value = value.replace(/\s+(?:please|thanks|thank\s+you)$/i, "").replace(/[.!?;:"'`]+$/g, "").replace(/^["'`]+/, "");
  const words = value.split(" ").filter(Boolean);
  // Mixed-case input is a name as its owner writes it; only all-lowercase answers get title-cased.
  const typed = words.some((word) => /\p{Lu}/u.test(word));
  return (typed ? words : words.map((word) => word[0]!.toUpperCase() + word.slice(1))).join(" ").slice(0, 60);
}

/** Browser mirror of the authenticated onboarding-progress DTO. No execution authority. */
export interface OnboardingDraft {
  schemaVersion: 2;
  version: number;
  currentStep: OutcomeStepId;
  heardFrom: string;
  name: string;
  team: string;
  goal: string;
  audience: string;
  acceptance: string;
  roleAnswer: string;
  helpAnswer: string;
  employeeAnswer: string;
  contextAnswer: string;
  connectionAnswer: string;
  employeeId: string | null;
  employeeVersion: number | null;
  employeeTemplateId: EmployeeTemplate["id"] | null;
  employeeTemplateVersion: 1 | null;
  sourceIds: string[];
  sourceRefs: { id: string; version: number; sha256: string }[];
  completedSteps: OutcomeStepId[];
  skippedSteps: OutcomeStepId[];
  preparedAt: number | null;
}

export type OnboardingDraftPatch = Partial<Omit<OnboardingDraft, "schemaVersion" | "sourceRefs" | "version" | "preparedAt">>;

type OnboardingAnswerField = {
  [Key in keyof OnboardingDraft]: OnboardingDraft[Key] extends string ? Key : never;
}[keyof OnboardingDraft];

const OUTCOME_STEP_FIELDS: Record<Exclude<OutcomeStepId, "review">, OnboardingAnswerField> = {
  heard: "heardFrom",
  name: "name",
  role: "roleAnswer",
  team: "team",
  help: "helpAnswer",
  goal: "goal",
  audience: "audience",
  acceptance: "acceptance",
  employee: "employeeAnswer",
  context: "contextAnswer",
  connections: "connectionAnswer",
};

/** First question that still needs attention, in canonical conversation order. */
export function nextUnresolvedOnboardingStep(draft: OnboardingDraft, patch: OnboardingDraftPatch = {}): OutcomeStepId {
  const completedSteps = patch.completedSteps ?? draft.completedSteps;
  const skippedSteps = patch.skippedSteps ?? draft.skippedSteps;
  return OUTCOME_STEPS.find((step) => {
    if (step === "review") return true;
    if (completedSteps.includes(step) || skippedSteps.includes(step)) return false;
    const field = OUTCOME_STEP_FIELDS[step];
    const patched = patch[field];
    const value = typeof patched === "string" ? patched : draft[field];
    return !value.trim();
  }) ?? "review";
}

export interface SelectedOnboardingDraft {
  draftTaskId: string;
  version: number;
  draftTask: OnboardingDraft;
}
export type OnboardingDraftRef = Pick<SelectedOnboardingDraft, "draftTaskId" | "version">;
export function isOnboardingDraftRef(value: unknown): value is OnboardingDraftRef {
  if (!value || typeof value !== "object") return false;
  const ref = value as Partial<OnboardingDraftRef>;
  return typeof ref.draftTaskId === "string" && /^draft_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ref.draftTaskId) && Number.isSafeInteger(ref.version) && Number(ref.version) > 0;
}

export const EMPTY_ONBOARDING_DRAFT: OnboardingDraft = {
  schemaVersion: 2, sourceRefs: [], version: 0, currentStep: "heard", heardFrom: "", name: "", team: "", goal: "", audience: "", acceptance: "", roleAnswer: "", helpAnswer: "",
  employeeAnswer: "", contextAnswer: "", connectionAnswer: "", employeeId: null, employeeVersion: null,
  employeeTemplateId: null, employeeTemplateVersion: null, sourceIds: [], completedSteps: [], skippedSteps: [], preparedAt: null,
};


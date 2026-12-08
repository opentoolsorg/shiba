import { describe, expect, it } from "vitest";
import { EMPTY_ONBOARDING_DRAFT, ONBOARDING_GOAL_CHOICES, ONBOARDING_HEARD_FROM, ONBOARDING_TEAM_CHOICES, goalSuggestionsFor, nextUnresolvedOnboardingStep, normalizeOnboardingName, type OnboardingDraft } from "./onboarding-draft";

describe("normalizeOnboardingName", () => {
  it.each([
    ["you can call me ada.", "Ada"],
    ["You can call me Ada", "Ada"],
    ["call me Ada", "Ada"],
    ["my name is Ada Lovelace", "Ada Lovelace"],
    ["hi, I'm ada", "Ada"],
    ["hey there, this is ada", "Ada"],
    ["I'm Ada, but you can call me Al", "Ada"],
    ["ada!", "Ada"],
    ["  ada   marie  ", "Ada Marie"],
    ["McReady", "McReady"],
    ["Ada Lovelace", "Ada Lovelace"],
    ["just call me ada please", "Ada"],
    ["i go by ada lovelace hopper", "Ada Lovelace Hopper"],
    ["Im Soo-jung", "Im Soo-jung"],
    ["Yo-Yo Ma", "Yo-Yo Ma"],
    ["im ada", "Ada"],
    ["I’m Ada", "Ada"],
    ["it’s ada", "Ada"],
    ["Doe, Jane", "Jane Doe"],
    ["Ada, Thanks", "Ada"],
    ["Ada, nice to meet you", "Ada"],
    ["Ada Lovelace Countess of Code", "Ada Lovelace Countess of Code"],
  ])("normalizes %j to %j", (raw, expected) => {
    expect(normalizeOnboardingName(raw)).toBe(expected);
  });

  it("strips a trailing name lead even without a name", () => {
    expect(normalizeOnboardingName("")).toBe("");
    expect(normalizeOnboardingName("my name is")).toBe("");
    expect(normalizeOnboardingName("call me")).toBe("");
  });

  it("keeps initials uppercase and truncates to 60 characters", () => {
    const long = normalizeOnboardingName("a".repeat(80));
    expect(long).toBe("A" + "a".repeat(59));
    expect(long).toHaveLength(60);
  });
});

describe("goalSuggestionsFor", () => {
  it("leads with the matching work type and keeps every canonical choice", () => {
    const suggestions = goalSuggestionsFor("Engineering", "");
    expect(suggestions[0]).toBe("A code change ready for review");
    expect(suggestions).toEqual(expect.arrayContaining([...ONBOARDING_GOAL_CHOICES]));
    expect(suggestions).toHaveLength(ONBOARDING_GOAL_CHOICES.length);
  });

  it("uses either the role or the help answer to pick the lead", () => {
    expect(goalSuggestionsFor("", "Writing and editing")[0]).toBe("A reply draft grounded in a selected email");
    expect(goalSuggestionsFor("Founder or operator", "Research and synthesis")[0]).toBe("A research brief with sources");
    expect(goalSuggestionsFor("Marketing", "Planning")[0]).toBe("A campaign brief for review");
  });

  it("is deterministic and falls back to the canonical order when nothing matches", () => {
    expect(goalSuggestionsFor("", "")).toEqual([...ONBOARDING_GOAL_CHOICES]);
    expect(goalSuggestionsFor("Design", "Meetings")).toEqual([...ONBOARDING_GOAL_CHOICES]);
    expect(goalSuggestionsFor("Engineering", "Planning")).toEqual(goalSuggestionsFor("Engineering", "Planning"));
  });
});

describe("nextUnresolvedOnboardingStep", () => {
  it("returns leading profile questions before the brief", () => {
    expect(nextUnresolvedOnboardingStep(EMPTY_ONBOARDING_DRAFT, { employeeAnswer: "Scout", completedSteps: ["employee"] })).toBe("heard");
  });

  it("respects explicitly skipped profile questions", () => {
    const draft: OnboardingDraft = { ...EMPTY_ONBOARDING_DRAFT, skippedSteps: ["heard", "name", "role", "team", "help"] };
    expect(nextUnresolvedOnboardingStep(draft)).toBe("goal");
  });

  it("uses patched answers without requiring a completed-step write first", () => {
    expect(nextUnresolvedOnboardingStep(EMPTY_ONBOARDING_DRAFT, { heardFrom: "Search", completedSteps: ["heard"] })).toBe("name");
  });
});

describe("attribution and team choices", () => {
  it("keeps Somewhere else last and includes community sources", () => {
    expect(ONBOARDING_HEARD_FROM.at(-1)).toBe("Somewhere else");
    expect(ONBOARDING_HEARD_FROM).toEqual(expect.arrayContaining(["Product Hunt", "Hacker News"]));
  });

  it("offers exactly the solo and team options", () => {
    expect(ONBOARDING_TEAM_CHOICES).toEqual(["Just me", "With a team"]);
  });

  it("starts a fresh draft on the attribution step with empty identity answers", () => {
    expect(EMPTY_ONBOARDING_DRAFT).toMatchObject({ currentStep: "heard", heardFrom: "", name: "", team: "" });
  });
});

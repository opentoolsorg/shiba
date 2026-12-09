import { describe, expect, it } from "vitest";
import { deriveFirstRunStep, employeeChosenPatch, firstTaskSentPatch, modelSkippedPatch, type FirstRunInput } from "./first-run-flow";
import { EMPTY_ONBOARDING_DRAFT } from "./onboarding-draft";

const withEmployee = { ...EMPTY_ONBOARDING_DRAFT, currentStep: "goal" as const, employeeId: "employee_1", employeeVersion: 2, completedSteps: ["employee" as const] };
const input = (overrides: Partial<FirstRunInput> = {}): FirstRunInput => ({
  draft: withEmployee, employeeAvailable: true, modelReady: false, resultReady: false, ...overrides,
});

describe("deriveFirstRunStep", () => {
  it("starts on the employee step with no saved draft", () => {
    expect(deriveFirstRunStep(input({ draft: null }))).toBe("employee");
  });

  it("returns to the employee step when the saved employee is gone or the person went back", () => {
    expect(deriveFirstRunStep(input({ employeeAvailable: false }))).toBe("employee");
    expect(deriveFirstRunStep(input({ draft: { ...withEmployee, currentStep: "employee" } }))).toBe("employee");
  });

  it("asks for a model only while none is ready and the step was not skipped", () => {
    expect(deriveFirstRunStep(input())).toBe("model");
    expect(deriveFirstRunStep(input({ modelReady: true }))).toBe("task");
    expect(deriveFirstRunStep(input({ draft: { ...withEmployee, skippedSteps: ["connections"] } }))).toBe("task");
  });

  it("waits for the result once the first task is sent, then finishes", () => {
    const sent = { ...withEmployee, currentStep: "review" as const, goal: "Draft a brief", completedSteps: ["employee" as const, "goal" as const] };
    expect(deriveFirstRunStep(input({ draft: sent }))).toBe("result");
    expect(deriveFirstRunStep(input({ draft: sent, resultReady: true }))).toBe("done");
  });
});

describe("first-run draft patches", () => {
  it("records the chosen employee and its role template", () => {
    expect(employeeChosenPatch(null, { id: "employee_1", version: 2, name: "Research bot", templateId: "research" })).toEqual({
      currentStep: "goal", employeeAnswer: "Research bot", employeeId: "employee_1", employeeVersion: 2,
      employeeTemplateId: "research", employeeTemplateVersion: 1, completedSteps: ["employee"], skippedSteps: [],
    });
    expect(employeeChosenPatch(withEmployee, { id: "employee_2", version: 1, name: "Scout", templateId: null })).toMatchObject({
      employeeTemplateId: null, employeeTemplateVersion: null, completedSteps: ["employee"],
    });
  });

  it("saves skipping the model step as a skipped connection", () => {
    expect(modelSkippedPatch(withEmployee)).toEqual({ skippedSteps: ["connections"] });
  });

  it("saves the first message as the goal, capped to what the server accepts", () => {
    expect(firstTaskSentPatch(withEmployee, "  Draft a brief  ")).toEqual({
      goal: "Draft a brief", currentStep: "review", completedSteps: ["employee", "goal"], skippedSteps: [],
    });
    expect(firstTaskSentPatch(withEmployee, "x".repeat(5000))?.goal).toHaveLength(4000);
    expect(firstTaskSentPatch(withEmployee, "   ")).toBeNull();
  });
});

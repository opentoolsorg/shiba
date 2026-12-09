import { describe, expect, it } from "vitest";
import { EMPTY_ONBOARDING_DRAFT } from "./onboarding-draft";

describe("EMPTY_ONBOARDING_DRAFT", () => {
  it("starts a fresh draft on the attribution step with empty identity answers", () => {
    expect(EMPTY_ONBOARDING_DRAFT).toMatchObject({ currentStep: "heard", heardFrom: "", name: "", team: "" });
  });
});

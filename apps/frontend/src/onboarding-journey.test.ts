import { describe, expect, it } from "vitest";
import { opensFirstRunHere, shouldOpenJourney } from "./onboarding-journey";

describe("shouldOpenJourney", () => {
  it("opens for an unfinished account and stays shut for a finished or returning one", () => {
    expect(shouldOpenJourney({ activated: false, dismissed: false, hasSettledRun: false })).toBe(true);
    expect(shouldOpenJourney({ activated: true, dismissed: false, hasSettledRun: false })).toBe(false);
    expect(shouldOpenJourney({ activated: false, dismissed: true, hasSettledRun: false })).toBe(false);
    expect(shouldOpenJourney({ activated: false, dismissed: false, hasSettledRun: true })).toBe(false);
  });
});

describe("opensFirstRunHere", () => {
  it("opens on the chat and employees landings and nowhere else", () => {
    expect(opensFirstRunHere("threads")).toBe(true);
    expect(opensFirstRunHere("custom-agents")).toBe(true);
    for (const view of ["settings", "work", "team", "providers", "memory", null]) expect(opensFirstRunHere(view)).toBe(false);
  });
});

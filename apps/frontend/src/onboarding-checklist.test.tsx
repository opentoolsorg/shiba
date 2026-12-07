// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { CHECKLIST_ITEMS, checklistVisible, enableChecklist, parseChecklistState, readChecklist, writeChecklist } from "./onboarding-checklist";

beforeEach(() => window.localStorage.clear());

describe("parseChecklistState", () => {
  it("treats missing or malformed storage as a disabled empty checklist", () => {
    expect(parseChecklistState(null)).toEqual({ enabled: false, dismissed: false, tooltipSeen: false, done: [] });
    expect(parseChecklistState("not json")).toEqual({ enabled: false, dismissed: false, tooltipSeen: false, done: [] });
    expect(parseChecklistState("42")).toEqual({ enabled: false, dismissed: false, tooltipSeen: false, done: [] });
  });

  it("drops unknown item ids and duplicate entries instead of trusting storage", () => {
    const parsed = parseChecklistState(JSON.stringify({ enabled: true, done: ["provider", "nonsense", "provider"] }));
    expect(parsed.enabled).toBe(true);
    expect(parsed.done).toEqual(["provider"]);
  });
});

describe("enableChecklist", () => {
  it("enables on finish or skip and marks the first task only once it exists", () => {
    enableChecklist("acct", false);
    expect(readChecklist("acct")).toMatchObject({ enabled: true, done: [] });
    enableChecklist("acct", true);
    expect(readChecklist("acct").done).toEqual(["first-task"]);
  });

  it("is idempotent and preserves clicks already recorded", () => {
    enableChecklist("acct", true);
    const current = readChecklist("acct");
    writeChecklist("acct", { ...current, done: [...current.done, "slack"] });
    enableChecklist("acct", true);
    expect(readChecklist("acct").done).toEqual(["first-task", "slack"]);
  });

  it("keeps checklists separate per scope", () => {
    enableChecklist("acct-a", true);
    expect(readChecklist("acct-b").enabled).toBe(false);
  });
});

describe("checklistVisible", () => {
  const base = { enabled: true, dismissed: false, tooltipSeen: true, done: [] as never[] };

  it("shows only after enablement, until dismissed or everything is done", () => {
    expect(checklistVisible({ ...base, enabled: false }, [])).toBe(false);
    expect(checklistVisible(base, [])).toBe(true);
    expect(checklistVisible({ ...base, dismissed: true }, [])).toBe(false);
  });

  it("hides when clicks plus derived state cover every item", () => {
    const clicked = CHECKLIST_ITEMS.slice(0, 3).map((item) => item.id);
    const derived = CHECKLIST_ITEMS.slice(3).map((item) => item.id);
    expect(checklistVisible({ ...base, done: clicked as never[] }, derived)).toBe(false);
    expect(checklistVisible({ ...base, done: clicked as never[] }, derived.slice(0, -1))).toBe(true);
  });
});

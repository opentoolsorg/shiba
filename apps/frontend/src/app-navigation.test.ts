import { describe, expect, it } from "vitest";
import {
  APP_AREAS,
  APP_NAV_ITEMS,
  areaForView,
  pathForMemoryView,
  pathForView,
  readNavigationView,
} from "./app-navigation";

describe("deployed navigation contracts", () => {
  it("assigns every current destination to exactly one of six areas", () => {
    expect(APP_AREAS.map((area) => area.label)).toEqual([
      "Home",
      "Chat",
      "Work",
      "Team",
      "Knowledge",
      "Settings",
    ]);
    expect(APP_NAV_ITEMS).toHaveLength(6);
    const destinations = APP_AREAS.flatMap((area) => area.views);
    expect(new Set(destinations).size).toBe(destinations.length);
    for (const item of APP_NAV_ITEMS) expect(destinations).toContain(item.id);
    expect(APP_AREAS).toHaveLength(6);
  });
  it.each(APP_NAV_ITEMS)("round trips the primary $id flat route", ({ id }) => {
    expect(pathForView(id)).toBe(`/${id}/`);
    expect(readNavigationView(pathForView(id), "")).toBe(id);
    expect(areaForView(id).views).toContain(id);
  });
  it.each(["/app", "/app/", "/"])("preserves legacy query links at %s", (path) => {
    for (const { id } of APP_NAV_ITEMS) {
      expect(readNavigationView(path, `?tab=${id}`)).toBe(id);
      expect(readNavigationView(path, `?view=${id}`)).toBe(id);
    }
  });
  it("maps the memory wiki knowledge route without adding a navigation destination", () => {
    expect(readNavigationView("/knowledge/wiki", "")).toBe("memory");
    expect(readNavigationView("/knowledge/wiki/", "")).toBe("memory");
    expect(pathForView("memory")).toBe("/memory/");
    expect(pathForMemoryView("wiki")).toBe("/knowledge/wiki/");
    expect(pathForMemoryView("facts")).toBe("/memory/");
  });
  it("keeps aliases, hosted space links, and path precedence", () => {
    expect(readNavigationView("/", "")).toBe("home");
    expect(readNavigationView("/home/", "")).toBe("home");
    expect(readNavigationView("/dashboard/", "")).toBe("home");
    expect(readNavigationView("/run-registry/", "")).toBe("analytics");
    expect(readNavigationView("/app/", "?view=orchestrator")).toBe("activity");
    expect(readNavigationView("/mailbox/", "")).toBe("inbox");
    expect(readNavigationView("/spaces/hosted-id/", "")).toBe("spaces");
    expect(readNavigationView("/skills/", "?tab=providers")).toBe("skills");
    expect(readNavigationView("/app/", "?tab=unknown&view=providers")).toBe("providers");
    expect(readNavigationView("/missing/", "?tab=unknown")).toBeNull();
  });
  it("resolves persisted work selection without confusing layout and destination selectors", () => {
    expect(readNavigationView("/app/", "?view=board&task=task-1&tab=diff")).toBe("work");
    expect(readNavigationView("/work/", "?view=timeline")).toBe("work");
    expect(readNavigationView("/app/", "?view=organization")).toBe("work");
  });
});

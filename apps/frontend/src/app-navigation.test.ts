import { describe, expect, it } from "vitest";
import {
  APP_AREAS,
  APP_NAV_ITEMS,
  areaEntryView,
  areaForView,
  areaShortcutTarget,
  areaSubpages,
  areasForScope,
  areaViewsForScope,
  isAppNavView,
  navigationLabel,
  pathForMemoryView,
  pathForView,
  readNavigationView,
  TEAM_WORKSPACE_VIEWS,
} from "./app-navigation";

describe("deployed navigation contracts", () => {
  it("assigns every current destination to exactly one of nine areas", () => {
    expect(APP_AREAS.map((area) => area.label)).toEqual([
      "Agents",
      "Library",
      "Apps",
      "Automations",
      "All tasks",
      "Memory",
      "Skills",
      "Activity",
      "Settings",
    ]);
    expect(APP_NAV_ITEMS).toHaveLength(7);
    const destinations = APP_AREAS.flatMap((area) => area.views);
    expect(new Set(destinations).size).toBe(destinations.length);
    for (const item of APP_NAV_ITEMS) expect(destinations).toContain(item.id);
  });
  it.each(APP_NAV_ITEMS)("round trips the primary $id flat route", ({ id }) => {
    const [path, query = ""] = pathForView(id).split("?");
    expect(readNavigationView(path ?? "", query)).toBe(id);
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
    expect(readNavigationView("/", "")).toBe("custom-agents");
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
  it("only places routable views in areas and names each one", () => {
    for (const view of APP_AREAS.flatMap((area) => area.views)) {
      expect(isAppNavView(view)).toBe(true);
      expect(navigationLabel(view)).not.toBe(view);
    }
  });
  it("keeps Alt+1..7 on Agents, Chats, All tasks, Library, Apps, Automations, Settings", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(areaShortcutTarget)).toEqual([
      "custom-agents",
      "threads",
      "work",
      "library",
      "integrations",
      "automations",
      "settings",
    ]);
    expect(areaShortcutTarget(8)).toBeNull();
  });
  it("puts every page about the agents in Agents, and keeps normalized targets resolvable", () => {
    for (const view of ["home", "dashboard", "operations", "approvals", "threads", "collaboration", "chief-of-staff"] as const)
      expect(areaForView(view).id).toBe("agents");
    expect(areaForView("work").id).toBe("work");
    expect(areaForView("memory").id).toBe("memory");
    expect(areaForView("inbox").id).toBe("extensions");
  });
  it("lists only the views that open for a team, and keeps every personal view for a person", () => {
    const listed = (team: boolean) => APP_AREAS.map((area) => [area.id, areaViewsForScope(area, team)]);
    expect(Object.fromEntries(listed(true))).toEqual({
      agents: ["custom-agents", "threads", "jobs"],
      work: ["work"],
      activity: [],
      files: ["library", "files", "notes", "pages", "projects"],
      extensions: ["integrations"],
      skills: ["skills"],
      // Memory stays because it opens the team's shared Company brain.
      memory: ["memory"],
      automations: [],
      settings: ["settings"],
    });
    const personalOnly = ["tasks", "swarm", "activity", "employee-tools", "chief-of-staff", "automations", "outputs"];
    expect(listed(false).flatMap(([, views]) => views)).toEqual(expect.arrayContaining(personalOnly));
    // Apps is one page: its Advanced list opens these, so no menu names them.
    for (const view of ["marketplace", "agents", "spaces", "inbox"] as const) {
      expect(areaForView(view).id).toBe("extensions");
      expect(listed(false).flatMap(([, views]) => views)).not.toContain(view);
    }
    // Settings lists these beside its page.
    for (const view of ["team", "providers", "remote", "analytics"] as const) {
      expect(areaForView(view).id).toBe("settings");
      expect(listed(false).flatMap(([, views]) => views)).not.toContain(view);
    }
    // Old links still resolve, so a direct address reaches the personal-workspace notice.
    expect(readNavigationView("/work/", "?tab=automations")).toBe("automations");
  });
  it("lists Group chats once for a team, and not for a person, whose own chats open from Agents", () => {
    const pages = (team: boolean) => areaSubpages(areaForView("custom-agents"), { team }).map((page) => page.label);
    expect(pages(true)).toEqual(["Group chats", "Jobs"]);
    expect(pages(false)).toEqual(["Jobs", "What it may do", "Chief of staff"]);
    expect(TEAM_WORKSPACE_VIEWS.has("collaboration")).toBe(true);
  });
  it("leaves out an area or a page that the deployment has off", () => {
    const areas = (companyBrainAvailable: boolean) => areasForScope({ team: true, companyBrainAvailable }).map((area) => area.id);
    expect(areas(true)).toContain("memory");
    expect(areas(false)).not.toContain("memory");
    const library = (pagesAvailable: boolean) => areaSubpages(areaForView("library"), { team: true, pagesAvailable }).map((page) => page.label);
    expect(library(true)).toEqual(["Files", "Notes", "Pages", "Projects"]);
    expect(library(false)).toEqual(["Files", "Notes", "Projects"]);
  });
  it("lists the Needs you page nowhere, and its older approvals address opens in both workspaces", () => {
    for (const team of [false, true]) {
      expect(areaViewsForScope(areaForView("approvals"), team)).not.toContain("operations");
      expect(areaEntryView(areaForView("approvals"), team)).toBe("custom-agents");
    }
    expect(TEAM_WORKSPACE_VIEWS.has("approvals")).toBe(true);
    expect(navigationLabel("approvals")).toBe("Needs you");
    expect(navigationLabel("operations")).toBe("Needs you");
  });
  it("emits canonical container URLs for retired flat surfaces", () => {
    expect(pathForView("operations")).toBe("/home/?tab=operations");
    expect(pathForView("approvals")).toBe("/home/?tab=approvals");
    expect(pathForView("collaboration")).toBe("/threads/?tab=collaboration");
    expect(pathForView("tasks")).toBe("/work/?tab=tasks");
    expect(pathForView("diff")).toBe("/work/?tab=diff");
    expect(pathForView("automations")).toBe("/work/?tab=automations");
    expect(pathForView("outputs")).toBe("/work/?tab=outputs");
    expect(pathForView("employee-tools")).toBe("/custom-agents/?tab=employee-tools");
    expect(pathForView("files")).toBe("/memory/?tab=files");
    expect(pathForView("library")).toBe("/memory/?tab=library");
    expect(pathForView("providers")).toBe("/settings/?tab=providers");
    expect(pathForView("dashboard")).toBe("/home/");
    expect(pathForView("chief-of-staff")).toBe("/home/?tab=chief-of-staff");
  });
  it("reads canonical surface tabs as their hosted internal surface", () => {
    expect(readNavigationView("/home/", "?tab=operations")).toBe("operations");
    expect(readNavigationView("/home/", "?tab=approvals")).toBe("approvals");
    expect(readNavigationView("/threads/", "?tab=collaboration")).toBe("collaboration");
    expect(readNavigationView("/work/", "?tab=tasks")).toBe("tasks");
    expect(readNavigationView("/custom-agents/", "?tab=employee-tools")).toBe("employee-tools");
    expect(readNavigationView("/memory/", "?tab=files")).toBe("files");
    expect(readNavigationView("/settings/", "?tab=providers")).toBe("providers");
  });
  it("resolves persisted work selection without confusing layout and destination selectors", () => {
    expect(readNavigationView("/app/", "?view=board&task=task-1&tab=diff")).toBe("work");
    expect(readNavigationView("/work/", "?view=timeline")).toBe("work");
    expect(readNavigationView("/app/", "?view=organization")).toBe("work");
  });
});

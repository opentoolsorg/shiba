import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { mergeDashboardRedirectTarget } from "@shiba/shared";
import { EmployeeRuntimeStore, type SqlRow } from "../src/employee-runtime-store.js";

// Regression coverage for the integrated chain review findings.

describe("mergeDashboardRedirectTarget", () => {
  it("preserves inspector tab state from legacy /tasks deep links", () => {
    const merged = mergeDashboardRedirectTarget("/work/?tab=tasks", "?view=board&task=agent-tool%3Aa1&taskKind=run&tab=steps");
    const params = new URLSearchParams(merged.split("?")[1]);
    expect(params.get("tab")).toBe("steps");
    expect(params.get("view")).toBe("board");
    expect(params.get("task")).toBe("agent-tool:a1");
    expect(params.get("taskKind")).toBe("run");
  });

  it("keeps approval inspector tabs through the redirect", () => {
    const merged = mergeDashboardRedirectTarget("/work/?tab=tasks", "?task=x&tab=approval");
    expect(new URLSearchParams(merged.split("?")[1]).get("tab")).toBe("approval");
  });

  it("alias-owned surface selector still wins for non-inspector tab values", () => {
    const merged = mergeDashboardRedirectTarget("/work/?tab=tasks", "?tab=swarm");
    // tab=swarm is a surface id, not inspector state: the original is a
    // surface-level deep link, so it survives as the surface selector value.
    expect(new URLSearchParams(merged.split("?")[1]).get("tab")).toBe("tasks");
  });

  it("integrations special case is preserved", () => {
    const merged = mergeDashboardRedirectTarget("/settings/?tab=integrations", "?tab=slack");
    const params = new URLSearchParams(merged.split("?")[1]);
    expect(params.get("tab")).toBe("integrations");
    expect(params.get("integration")).toBe("slack");
  });

  it("explicit integration param wins over tab-derived selector regardless of order", () => {
    for (const search of ["?tab=mcp&integration=connectors", "?integration=connectors&tab=mcp"]) {
      const merged = mergeDashboardRedirectTarget("/settings/?tab=integrations", search);
      const params = new URLSearchParams(merged.split("?")[1]);
      expect(params.get("integration")).toBe("connectors");
    }
    // fallback still applies when no explicit integration is present
    const fallback = mergeDashboardRedirectTarget("/settings/?tab=integrations", "?tab=mcp");
    expect(new URLSearchParams(fallback.split("?")[1]).get("integration")).toBe("mcp");
  });
});

describe("memory prune partitions", () => {
  function store() {
    const db = new DatabaseSync(":memory:");
    const exec = (sql: string, ...params: Array<string | number | boolean | null>) => {
      const statement = db.prepare(sql);
      if (statement.columns().length) return statement.all(...params as SQLInputValue[]) as unknown as SqlRow[];
      statement.run(...params as SQLInputValue[]);
      return [];
    };
    const instance = new EmployeeRuntimeStore(exec);
    instance.init();
    return instance;
  }

  it("a personal-scope writer cannot evict employee-scope memory", () => {
    const s = store();
    const employeeMemory = s.createMemory({ scope: "employee", kind: "fact", content: "shared employee fact", essential: false });
    // Fill the store with personal memories beyond MAX_MEMORIES: every write
    // prunes, but only inside the writer's own conversation partition.
    for (let i = 0; i < 1100; i++) {
      try {
        s.createMemory({ scope: "personal", conversationId: "conv-1", kind: "fact", content: `personal note ${i}`, essential: false });
      } catch {
        // storage-full errors are acceptable: eviction must never cross scopes
        break;
      }
    }
    expect(s.getMemory(employeeMemory.id)?.content).toBe("shared employee fact");
  });

  it("team-scope memory is visible to team-scope reads but not personal-scope reads", () => {
    const s = store();
    s.createMemory({ scope: "team", kind: "fact", content: "team-wide fact", essential: false });
    const teamReads = s.listMemories({ readerScope: "team" });
    expect(teamReads.some((memory) => memory.content === "team-wide fact")).toBe(true);
    const personalReads = s.listMemories({ readerScope: "personal", conversationId: "conv-1" });
    expect(personalReads.some((memory) => memory.content === "team-wide fact")).toBe(false);
    const teamSearch = s.searchMemories("team-wide", { readerScope: "team" });
    expect(teamSearch.some((memory) => memory.content === "team-wide fact")).toBe(true);
  });
});

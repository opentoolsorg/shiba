import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  INSPECTABLE_MEMORY_MAIN_MAX_BYTES,
  renderInspectableMemoryFiles,
} from "../src/employee-memory-files.js";
import { EmployeeRuntimeStore, type SqlRow } from "../src/employee-runtime-store.js";
import { evaluateMemoryReviewOperations } from "../src/memory-benchmarks.js";

function store() {
  const db = new DatabaseSync(":memory:");
  const exec = (sql: string, ...params: Array<string | number | boolean | null>) => {
    const statement = db.prepare(sql);
    const rows = statement.columns().length ? statement.all(...params as SQLInputValue[]) : (statement.run(...params as SQLInputValue[]), []);
    return rows as unknown as SqlRow[];
  };
  const memory = new EmployeeRuntimeStore(exec);
  memory.init();
  return { db, memory };
}

describe("inspectable employee memory", () => {
  it("renders MEMORY.md within the 8 KiB UTF-8 cap plus topic, daily, and undo files", () => {
    const { memory } = store();
    const first = memory.createMemory({ scope: "employee", kind: "fact", topic: "Release", content: `Release owner is Ada ${"x".repeat(9000)}`, essential: true, now: 10 });
    const second = memory.createMemory({ scope: "thread", conversationId: "default", kind: "preference", content: "Prefer concise updates", essential: false, now: 20 });
    const files = renderInspectableMemoryFiles({
      memories: [first, second],
      journal: memory.listMemoryJournal({ conversationId: "default" }),
      now: 30,
    });
    const main = files.find((file) => file.path === "MEMORY.md")!;
    expect(main.bytes).toBeLessThanOrEqual(INSPECTABLE_MEMORY_MAIN_MAX_BYTES);
    expect(main.content).toContain("Read-only inspection projection");
    expect(files.some((file) => file.path === "topics/release.md")).toBe(true);
    expect(files.some((file) => file.path === "topics/preference.md")).toBe(true);
    expect(files.some((file) => file.path.startsWith("daily/"))).toBe(true);
    expect(files.find((file) => file.path === "undo.jsonl")?.content).toContain('"action":"create"');
  });

  it("journals create/update/delete and undo restores the exact prior state without cascading undo", () => {
    const { memory } = store();
    const created = memory.createMemory({ scope: "thread", conversationId: "default", kind: "fact", topic: "Release", content: "Initial fact", essential: false, now: 10 });
    const updated = memory.updateMemory(created.id, { content: "Updated fact", now: 20 });
    expect(updated?.content).toBe("Updated fact");

    expect(memory.undoLatestMemoryChange({ conversationId: "default", now: 30 })).toMatchObject({ status: "undone" });
    expect(memory.getMemory(created.id)).toMatchObject({ content: "Initial fact", topic: "Release" });

    expect(memory.undoLatestMemoryChange({ conversationId: "default", now: 40 })).toMatchObject({ status: "undone" });
    expect(memory.getMemory(created.id)).toBeNull();
    expect(memory.undoLatestMemoryChange({ conversationId: "default", now: 50 }).status).toBe("none");
    expect(memory.listMemoryJournal({ conversationId: "default" }).some((entry) => entry.action === "undo")).toBe(true);
  });

  it("keeps thread undo entries invisible to another exact conversation", () => {
    const { memory } = store();
    memory.createMemory({ scope: "thread", conversationId: "private-a", kind: "fact", content: "Private fact", essential: false });
    expect(memory.undoLatestMemoryChange({ conversationId: "private-b" }).status).toBe("none");
  });

  it("scores add/update/forget benchmark operations and reports hallucinations", () => {
    const result = evaluateMemoryReviewOperations({
      expected: [
        { type: "add", key: "preference", content: "Prefer concise updates" },
        { type: "forget", key: "mem_old" },
      ],
      actual: [
        { type: "add", key: "preference", content: "prefer   concise updates" },
        { type: "add", key: " invented", content: "Unrequested fact" },
      ],
      usage: { inputTokens: 100, outputTokens: 20 },
      elapsedMs: 900,
    });
    expect(result).toMatchObject({ totalExpected: 2, correct: 1, missing: 1, hallucinated: 1, operationAccuracy: 0.5, hallucinationRate: 0.5, inputTokens: 100, outputTokens: 20, elapsedMs: 900 });
  });
});

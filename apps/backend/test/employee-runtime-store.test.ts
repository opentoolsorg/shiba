import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { EmployeeRuntimeStore, type SqlExec, type SqlRow } from "../src/employee-runtime-store.js";

function makeStore(): EmployeeRuntimeStore {
  const db = new DatabaseSync(":memory:");
  const exec: SqlExec = (sql, ...params) => {
    const sqliteParams = params.map((value) => typeof value === "boolean" ? Number(value) : value);
    const statement = db.prepare(sql);
    if (statement.columns().length) return statement.all(...sqliteParams) as SqlRow[];
    statement.run(...sqliteParams);
    return [];
  };
  const store = new EmployeeRuntimeStore(exec);
  store.init();
  return store;
}

const profile = {
  orgId: "org-1",
  employeeId: "emp-1",
  employeeVersion: 3,
  name: "Riley",
  instructions: "Be concise.",
};

describe("EmployeeRuntimeStore", () => {

  it("migrates legacy delegation rows into the cancellation/receipt schema", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE employee_runtime_delegations(
      id TEXT PRIMARY KEY,conversation_id TEXT NOT NULL,parent_execution_id TEXT NOT NULL,child_employee_id TEXT NOT NULL,
      child_conversation_id TEXT NOT NULL,child_execution_id TEXT,status TEXT NOT NULL CHECK(status IN ('pending','completed','blocked','failed')),
      task TEXT NOT NULL,lineage_json TEXT NOT NULL,permission_ceiling_json TEXT NOT NULL,result TEXT,error TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL
    )`);
    db.prepare(`INSERT INTO employee_runtime_delegations VALUES('del_legacy','default','run_parent','emp-child','delegation:child',NULL,'completed','task','{}','[]','done','',1,2)`).run();
    const exec: SqlExec = (sql, ...params) => {
      const sqliteParams = params.map((value) => typeof value === "boolean" ? Number(value) : value);
      const statement = db.prepare(sql);
      if (statement.columns().length) return statement.all(...sqliteParams) as SqlRow[];
      statement.run(...sqliteParams);
      return [];
    };
    const store = new EmployeeRuntimeStore(exec);
    store.init();
    expect(store.getDelegation("del_legacy")).toMatchObject({ status: "completed", result: "done" });
    const pending = store.createDelegation({
      id: "del_new", conversationId: "default", parentExecutionId: "run_parent", childEmployeeId: "emp-child",
      childConversationId: "delegation:new", task: "new task",
      lineage: { delegationId: "del_new", rootDelegationId: "del_new", parentDelegationId: null, hop: 1, employeePath: [] },
      permissionCeiling: [],
    });
    const cancelled = store.cancelPendingDelegationsForExecution("run_parent", "cancelled", 10).map((row) => row.id);
    expect(cancelled).toEqual([pending.id]);
    expect(store.getDelegation(pending.id)).toMatchObject({ status: "cancelled", cancelledAt: 10 });
  });



  it("migrates pre-topic/origin legacy memory tables without losing rows", () => {
    const db = new DatabaseSync(":memory:");
    // Legacy schema: narrow scope CHECK (no 'personal') and no topic/origin columns —
    // the shape an older production table can actually have.
    db.exec(`CREATE TABLE employee_runtime_memories(
      id TEXT PRIMARY KEY, conversation_id TEXT,
      scope TEXT NOT NULL CHECK(scope IN ('employee','team','thread')),
      kind TEXT NOT NULL CHECK(kind IN ('fact','preference','summary','skill')),
      content TEXT NOT NULL, essential INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    )`);
    db.exec(`CREATE TABLE employee_runtime_memory_journal(
      id TEXT PRIMARY KEY, memory_id TEXT,
      action TEXT NOT NULL CHECK(action IN ('create','update','delete','undo')),
      scope TEXT NOT NULL CHECK(scope IN ('employee','team','thread')),
      conversation_id TEXT, before_json TEXT, after_json TEXT,
      actor TEXT NOT NULL CHECK(actor IN ('manual','automatic','undo')),
      created_at INTEGER NOT NULL, undone_at INTEGER
    )`);
    db.prepare(`INSERT INTO employee_runtime_memories VALUES('mem_legacy','default','employee','fact','legacy fact',0,1,2)`).run();
    db.prepare(`INSERT INTO employee_runtime_memory_journal VALUES('jrn_legacy','mem_legacy','create','employee','default',NULL,'{}','manual',1,NULL)`).run();
    const exec: SqlExec = (sql, ...params) => {
      const sqliteParams = params.map((value) => typeof value === "boolean" ? Number(value) : value);
      const statement = db.prepare(sql);
      if (statement.columns().length) return statement.all(...sqliteParams) as SqlRow[];
      statement.run(...sqliteParams);
      return [];
    };
    const store = new EmployeeRuntimeStore(exec);
    // Must not throw on the missing legacy columns, and rows must survive the rebuild.
    store.init();
    const rows = exec(`SELECT id, content, origin, topic FROM employee_runtime_memories WHERE id='mem_legacy'`);
    expect(rows).toHaveLength(1);
    expect(String(rows[0]?.content)).toBe("legacy fact");
    expect(String(rows[0]?.origin)).toBe("manual");
    const journal = exec(`SELECT id, memory_id FROM employee_runtime_memory_journal WHERE id='jrn_legacy'`);
    expect(journal).toHaveLength(1);
  });

  it("persists conversation messages and pinned employee profiles in order", () => {
    const store = makeStore();
    store.pinProfile("default", profile, 10);
    const first = store.appendMessage({ conversationId: "default", role: "user", content: "hello", now: 11 });
    const second = store.appendMessage({ conversationId: "default", role: "assistant", content: "hi", now: 12 });
    store.appendMessage({ conversationId: "other", role: "user", content: "wrong room", now: 13 });

    expect(store.profile("default")).toMatchObject({ employeeId: "emp-1", employeeVersion: 3 });
    expect(store.listMessages("default").map((message) => message.id)).toEqual([first.id, second.id]);
    expect(store.listMessages("other")).toHaveLength(1);
  });

  it("creates searchable essential and thread-scoped memories without leaking other threads", () => {
    const store = makeStore();
    const essential = store.createMemory({ scope: "employee", kind: "preference", content: "Use concise launch updates", essential: true });
    const thread = store.createMemory({ scope: "thread", kind: "summary", content: "Launch plan uses approval gates", essential: false, conversationId: "default" });
    store.createMemory({ scope: "thread", kind: "summary", content: "Other thread secret", essential: false, conversationId: "other" });

    expect(store.searchMemories("approval gates", { conversationId: "default" }).map((memory) => memory.id)).toEqual([thread.id]);
    expect(store.searchMemories("Other thread secret", { conversationId: "default" })).toEqual([]);
    expect(store.listMemories({ essential: true }).map((memory) => memory.id)).toEqual([essential.id]);
  });

  it("updates, searches, and deletes memories through the FTS index", () => {
    const store = makeStore();
    const memory = store.createMemory({ scope: "employee", kind: "fact", content: "initial fact", essential: false });
    expect(store.updateMemory(memory.id, { content: "changed operational fact", essential: true })).toMatchObject({ essential: true });
    expect(store.searchMemories("changed operational").map((row) => row.id)).toEqual([memory.id]);
    expect(store.searchMemories("initial fact")).toEqual([]);
    expect(store.deleteMemory(memory.id)).toBe(true);
    expect(store.searchMemories("changed operational")).toEqual([]);
    expect(store.deleteMemory(memory.id)).toBe(false);
  });

  it("records execution checkpoints and marks interrupted work recoverable", () => {
    const store = makeStore();
    const execution = store.createExecution({ conversationId: "default", mode: "chat", inputJson: "{}", now: 20 });
    expect(store.updateExecution(execution.id, { checkpoint: "inference", now: 21 })).toMatchObject({ status: "running", checkpoint: "inference" });
    store.updateExecution(execution.id, { status: "interrupted", checkpoint: "recovery_required", code: "cut_off", now: 22 });
    expect(store.getExecution(execution.id)).toMatchObject({ status: "interrupted", checkpoint: "recovery_required", code: "cut_off" });
    store.updateExecution(execution.id, { status: "completed", code: null, now: 23 });
    expect(store.getExecution(execution.id)?.code).toBeUndefined();
  });

  it("adds the error code column to an execution table from an older version", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE employee_runtime_executions(id TEXT PRIMARY KEY,conversation_id TEXT NOT NULL,mode TEXT NOT NULL,status TEXT NOT NULL,checkpoint TEXT NOT NULL,
      input_json TEXT NOT NULL,result_json TEXT,error TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)`);
    db.exec("INSERT INTO employee_runtime_executions VALUES('run_old','default','chat','failed','inference_failed','{}',NULL,'old',1,1)");
    const store = new EmployeeRuntimeStore((sql, ...params) => {
      const statement = db.prepare(sql);
      const values = params.map((value) => typeof value === "boolean" ? Number(value) : value);
      return statement.columns().length ? statement.all(...values) as SqlRow[] : (statement.run(...values), []);
    });
    store.init();
    expect(store.getExecution("run_old")?.code).toBeUndefined();
    expect(store.updateExecution("run_old", { code: "busy" })).toMatchObject({ code: "busy" });
  });

  it("stores an answer that is longer than a person may type", () => {
    const store = makeStore();
    const content = "a".repeat(40_000);
    expect(store.appendMessage({ conversationId: "default", role: "assistant", content }).content).toHaveLength(40_000);
    expect(() => store.appendMessage({ conversationId: "default", role: "user", content })).toThrow("1-16000");
  });

  it("does not mix execution history across conversations", () => {
    const store = makeStore();
    const first = store.createExecution({ conversationId: "default", mode: "chat", inputJson: "{}", now: 1 });
    store.createExecution({ conversationId: "other", mode: "work", inputJson: "{}", now: 2 });
    expect(store.listExecutions("default").map((execution) => execution.id)).toEqual([first.id]);
  });

  it("keeps a dashboard turn however often a routine runs", () => {
    const store = makeStore();
    const { id } = store.createExecution({ conversationId: "default", mode: "chat", inputJson: "{}", now: 1 });
    for (let run = 0; run < 501; run++) store.createExecution({ conversationId: `routine:${run}`, mode: "chat", inputJson: "{}", now: 2 + run });
    expect(store.getExecution(id)).toMatchObject({ id });
  });

  it("evicts nonessential memories before essential memories at the storage cap", () => {
    const store = makeStore();
    const essential = store.createMemory({ scope: "employee", kind: "fact", content: "must remain", essential: true, now: 1 });
    for (let index = 0; index < 1000; index += 1) {
      store.createMemory({ scope: "employee", kind: "fact", content: `ordinary ${index}`, essential: false, now: index + 2 });
    }
    expect(store.getMemory(essential.id)).toMatchObject({ content: "must remain", essential: true });
    expect(store.listMemories({ limit: 500 }).some((memory) => memory.content === "ordinary 0")).toBe(false);
  });

  it("clears automatic thread memories while preserving manual thread memories", () => {
    const store = makeStore();
    const manual = store.createMemory({ scope: "thread", conversationId: "default", kind: "fact", content: "manual fact", essential: true });
    const automatic = store.createMemory({ scope: "thread", conversationId: "default", kind: "fact", content: "derived fact", essential: false, origin: "automatic" });
    store.clearConversation("default");
    expect(store.getMemory(manual.id)).toMatchObject({ content: "manual fact", origin: "manual" });
    expect(store.getMemory(automatic.id)).toBeNull();
  });

  it("prunes routine messages separately without deleting interactive history", () => {
    const store = makeStore();
    for (let index = 0; index < 400; index += 1) {
      store.appendMessage({ conversationId: "default", role: "user", content: `interactive ${index}`, now: index + 1 });
    }
    for (let index = 0; index < 101; index += 1) {
      store.appendMessage({ conversationId: "default", role: "assistant", content: `routine ${index}`, now: 1000 + index, origin: "routine" });
    }
    const contents = store.listMessages("default", 500).map((message) => message.content);
    expect(contents).toContain("interactive 0");
    expect(contents).not.toContain("routine 0");
    expect(contents).toContain("routine 100");
  });

  it("rejects new memories instead of silently dropping them when essential memories fill storage", () => {
    const store = makeStore();
    for (let index = 0; index < 1000; index += 1) {
      store.createMemory({ scope: "employee", kind: "fact", content: `essential ${index}`, essential: true, now: index + 1 });
    }
    expect(() => store.createMemory({ scope: "employee", kind: "fact", content: "would vanish", essential: false })).toThrow(/full of essential memories/);
    expect(store.listMemories({ limit: 500 })).toHaveLength(500);
    expect(() => store.createMemory({ scope: "employee", kind: "fact", content: "another essential", essential: true })).toThrow(/full of essential memories/);
  });

  it("treats user-edited automatic memories as manual provenance", () => {
    const store = makeStore();
    const automatic = store.createMemory({ scope: "thread", conversationId: "default", kind: "fact", content: "derived fact", essential: false, origin: "automatic" });
    expect(store.updateMemory(automatic.id, { essential: true })).toMatchObject({ origin: "manual", essential: true });
    store.clearConversation("default");
    expect(store.getMemory(automatic.id)).toMatchObject({ content: "derived fact", origin: "manual", essential: true });
  });

  it("preserves manual provenance when the automatic reviewer edits a memory", () => {
    const store = makeStore();
    const manual = store.createMemory({ scope: "thread", conversationId: "default", kind: "fact", content: "Release Monday", essential: false });
    const updated = store.updateMemory(manual.id, { content: "Release Tuesday", actor: "automatic" });
    expect(updated).toMatchObject({ content: "Release Tuesday", origin: "manual" });
    expect(store.listMemoryJournal({ conversationId: "default" })[0]).toMatchObject({ actor: "automatic", action: "update" });
    store.clearConversation("default");
    expect(store.getMemory(manual.id)).toMatchObject({ content: "Release Tuesday", origin: "manual" });
  });

  it("retires cleared automatic-memory undo candidates before older manual edits", () => {
    const store = makeStore();
    const manual = store.createMemory({ scope: "thread", conversationId: "default", kind: "fact", content: "Initial fact", essential: false, now: 1 });
    store.updateMemory(manual.id, { content: "Edited fact", now: 2 });
    const automatic = store.createMemory({ scope: "thread", conversationId: "default", kind: "fact", content: "Derived fact", essential: false, origin: "automatic", now: 3 });
    store.clearConversation("default");
    expect(store.getMemory(automatic.id)).toBeNull();
    expect(store.listMemoryJournal({ conversationId: "default" }).find((entry) => entry.memoryId === automatic.id)).toMatchObject({ retiredAt: expect.any(Number) });
    expect(store.undoLatestMemoryChange({ conversationId: "default", now: 4 })).toMatchObject({ status: "undone" });
    expect(store.getMemory(manual.id)).toMatchObject({ content: "Initial fact" });
  });

  it("requires explicit employee-memory authority for undo", () => {
    const store = makeStore();
    const employee = store.createMemory({ scope: "employee", kind: "fact", content: "Shared fact", essential: false });
    expect(store.undoLatestMemoryChange({ conversationId: "default" })).toMatchObject({ status: "forbidden" });
    expect(store.getMemory(employee.id)).toMatchObject({ content: "Shared fact" });
    expect(store.undoLatestMemoryChange({ conversationId: "default", allowEmployee: true })).toMatchObject({ status: "undone" });
    expect(store.getMemory(employee.id)).toBeNull();
  });

  it("promotion at the exact memory cap evicts an unprotected memory rather than its private source", () => {
    const store = makeStore();
    const source = store.createMemory({ scope: "thread", conversationId: "default", kind: "fact", content: "private source fact", essential: false, now: 1 });
    const victim = store.createMemory({ scope: "employee", kind: "fact", content: "oldest unprotected fact", essential: false, now: 2 });
    for (let index = 0; index < 998; index += 1) {
      store.createMemory({ scope: "employee", kind: "fact", content: `boundary filler ${index}`, essential: false, now: index + 3 });
    }

    const promoted = store.promoteThreadMemory(source.id, "default", 2000);

    expect(promoted).toMatchObject({ scope: "employee", content: "private source fact" });
    if (!promoted) throw new Error("promotion did not create a memory");
    expect(store.getMemory(source.id)).toMatchObject({ scope: "thread", content: "private source fact" });
    expect(store.getMemory(promoted.id)).toMatchObject({ scope: "employee" });
    expect(store.getMemory(victim.id)).toBeNull();
  });

  it("rejects promotion at the exact memory cap when only the private source could be evicted", () => {
    const store = makeStore();
    for (let index = 0; index < 999; index += 1) {
      store.createMemory({ scope: "employee", kind: "fact", content: `essential boundary ${index}`, essential: true, now: index + 1 });
    }
    const source = store.createMemory({ scope: "thread", conversationId: "default", kind: "fact", content: "irreplaceable private fact", essential: false, now: 1000 });

    expect(() => store.promoteThreadMemory(source.id, "default", 2000)).toThrow(/protected source memory/);

    expect(store.getMemory(source.id)).toMatchObject({ scope: "thread", content: "irreplaceable private fact" });
    expect(store.listMemories({ limit: 10 }).some((memory) => memory.content === "irreplaceable private fact")).toBe(false);
  });
});

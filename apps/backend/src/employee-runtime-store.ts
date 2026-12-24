import type {
  EmployeeRuntimeExecution,
  EmployeeRuntimeMemory,
  EmployeeRuntimeMemoryWrite,
  EmployeeRuntimeMessage,
  EmployeeRuntimeMode,
  EmployeeRuntimeProfile,
  EmployeeRuntimeDelegation,
  EmployeeRuntimeErrorCode,
} from "@shiba/shared";
import { InputError } from "./security.js";

export type SqlRow = Record<string, unknown>;
export type SqlExec = (sql: string, ...params: Array<string | number | boolean | null>) => SqlRow[];

export type EmployeeMemoryReaderScope = "personal" | "employee" | "team";
export interface EmployeeMemoryReader {
  scope: EmployeeMemoryReaderScope;
  conversationId?: string;
}

/** `thread` is the legacy wire name for actor-private memory; storage uses the canonical personal scope. */
export function canonicalMemoryScope(scope: EmployeeRuntimeMemory["scope"]): "personal" | "employee" | "team" {
  return scope === "thread" ? "personal" : scope;
}

function scopeRank(scope: EmployeeMemoryReaderScope): number {
  return scope === "personal" ? 0 : scope === "employee" ? 1 : 2;
}

/**
 * Exact-read authorization for scoped memory. Broader memories are refused,
 * never silently exposed, and personal memory additionally requires the exact
 * actor-scoped conversation key that wrote it.
 */
export function assertMemoryScopeReadable(memory: EmployeeRuntimeMemory, reader: EmployeeMemoryReader): void {
  const writeScope = canonicalMemoryScope(memory.scope);
  if (scopeRank(writeScope) > scopeRank(reader.scope)) {
    throw new InputError("Cannot read memory from a narrower memory scope.");
  }
  if (writeScope === "personal" && memory.conversationId !== reader.conversationId) {
    throw new InputError("Cannot read memory from a narrower memory scope.");
  }
}

function memoryVisibilitySql(readerScope: EmployeeMemoryReaderScope, hasConversation: boolean): { sql: string; params: string[] } {
  if (!hasConversation) {
    if (readerScope === "personal") return { sql: "1=0", params: [] };
    if (readerScope === "employee") return { sql: "scope='employee'", params: [] };
    return { sql: "scope IN ('employee','team')", params: [] };
  }
  if (readerScope === "personal") return { sql: "scope IN ('personal','thread') AND conversation_id=?", params: ["__conversation__"] };
  if (readerScope === "employee") return { sql: "(scope='employee' OR (scope IN ('personal','thread') AND conversation_id=?))", params: ["__conversation__"] };
  return { sql: "(scope IN ('employee','team') OR (scope IN ('personal','thread') AND conversation_id=?))", params: ["__conversation__"] };
}

const MAX_MESSAGE_LENGTH = 16_000;
/** An answer has its own limit, because one turn can write far more than a person types. */
export const MAX_ANSWER_LENGTH = 100_000;
export const MAX_STREAM_EVENT_LENGTH = 16_000;
const MAX_MESSAGES = 500;
const MAX_ROUTINE_MESSAGES = 100;
const MAX_MEMORIES = 1000;
const MAX_EXECUTIONS = 500;
const MAX_DELEGATIONS = 200;

export const EMPLOYEE_RUNTIME_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS employee_runtime_messages(
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('user','assistant','system')),
    content TEXT NOT NULL,
    execution_id TEXT,
    origin TEXT NOT NULL DEFAULT 'interactive',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS employee_runtime_messages_conversation
    ON employee_runtime_messages(conversation_id,created_at,id)`,
  `CREATE TABLE IF NOT EXISTS employee_runtime_summaries(
    conversation_id TEXT PRIMARY KEY,
    summary TEXT NOT NULL,
    through_message_id TEXT NOT NULL,
    message_count INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS employee_runtime_profiles(
    conversation_id TEXT PRIMARY KEY,
    profile_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS employee_runtime_memories(
    id TEXT PRIMARY KEY,
    conversation_id TEXT,
    scope TEXT NOT NULL CHECK(scope IN ('personal','employee','team','thread')),
    kind TEXT NOT NULL CHECK(kind IN ('fact','preference','summary','skill')),
    content TEXT NOT NULL,
    topic TEXT,
    essential INTEGER NOT NULL DEFAULT 0,
    origin TEXT NOT NULL DEFAULT 'manual',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS employee_runtime_memories_scope
    ON employee_runtime_memories(scope,essential,updated_at)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS employee_runtime_memory_fts USING fts5(
    memory_id UNINDEXED,
    content
  )`,
  `CREATE TABLE IF NOT EXISTS employee_runtime_executions(
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('chat','work')),
    status TEXT NOT NULL CHECK(status IN ('running','completed','failed','cancelled','interrupted')),
    checkpoint TEXT NOT NULL,
    input_json TEXT NOT NULL,
    result_json TEXT,
    error TEXT,
    error_code TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS employee_runtime_executions_conversation
    ON employee_runtime_executions(conversation_id,created_at,id)`,
  `CREATE TABLE IF NOT EXISTS employee_runtime_stream_events(
    execution_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    event_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(execution_id,seq)
  )`,
  `CREATE INDEX IF NOT EXISTS employee_runtime_stream_events_conversation
    ON employee_runtime_stream_events(conversation_id,seq)`,
  `CREATE TABLE IF NOT EXISTS employee_runtime_memory_journal(
    id TEXT PRIMARY KEY,
    memory_id TEXT,
    action TEXT NOT NULL CHECK(action IN ('create','update','delete','undo')),
    scope TEXT NOT NULL CHECK(scope IN ('personal','employee','team','thread')),
    conversation_id TEXT,
    before_json TEXT,
    after_json TEXT,
    actor TEXT NOT NULL CHECK(actor IN ('manual','automatic','undo')),
    created_at INTEGER NOT NULL,
    undone_at INTEGER,
    retired_at INTEGER,
    undo_of TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS employee_runtime_memory_journal_visibility
    ON employee_runtime_memory_journal(scope,conversation_id,created_at)`,
  `CREATE TABLE IF NOT EXISTS employee_runtime_memory_review_state(
    conversation_id TEXT PRIMARY KEY,
    last_reviewed_turn_count INTEGER NOT NULL,
    last_review_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS employee_runtime_delegations(
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    parent_execution_id TEXT NOT NULL,
    child_employee_id TEXT NOT NULL,
    child_conversation_id TEXT NOT NULL,
    child_execution_id TEXT,
    status TEXT NOT NULL CHECK(status IN ('pending','completed','blocked','failed','cancelled')),
    task TEXT NOT NULL,
    lineage_json TEXT NOT NULL,
    permission_ceiling_json TEXT NOT NULL,
    result TEXT,
    error TEXT,
    cancelled_at INTEGER,
    cancellation_reason TEXT,
    receipt_json TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS employee_runtime_delegations_conversation
    ON employee_runtime_delegations(conversation_id,created_at,id)`,
  `CREATE TABLE IF NOT EXISTS employee_runtime_delegation_cancellation_fences(
    conversation_id TEXT NOT NULL,
    root_delegation_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(conversation_id,root_delegation_id)
  )`,
] as const;

function id(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`;
}

function cleanId(value: string, label: string): string {
  const clean = value.trim();
  if (!clean || clean.length > 600) throw new InputError(`${label} must be 1-600 characters.`);
  return clean;
}

function escapeFtsQuery(query: string): string {
  const terms = query.toLowerCase().match(/[\p{L}\p{N}_-]{1,64}/gu) ?? [];
  if (!terms.length) throw new InputError("Memory search needs at least one letter or number.");
  return terms.slice(0, 12).map((term) => `"${term.replaceAll('"', '""')}"`).join(" AND ");
}


export interface EmployeeRuntimeSummary {
  conversationId: string;
  summary: string;
  throughMessageId: string;
  messageCount: number;
  createdAt: number;
  updatedAt: number;
}

function rowToSummary(row: SqlRow): EmployeeRuntimeSummary {
  return {
    conversationId: String(row.conversation_id),
    summary: String(row.summary),
    throughMessageId: String(row.through_message_id),
    messageCount: Number(row.message_count),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export interface EmployeeRuntimeMemoryJournalEntry {
  id: string;
  memoryId?: string;
  action: "create" | "update" | "delete" | "undo";
  scope: EmployeeRuntimeMemory["scope"];
  conversationId?: string;
  before?: EmployeeRuntimeMemory;
  after?: EmployeeRuntimeMemory;
  actor: "manual" | "automatic" | "undo";
  createdAt: number;
  undoneAt?: number;
  retiredAt?: number;
  undoOf?: string;
}

function parseMemoryJson(value: unknown): EmployeeRuntimeMemory | undefined {
  if (value == null) return undefined;
  try { return JSON.parse(String(value)) as EmployeeRuntimeMemory; } catch { return undefined; }
}

function rowToMemoryJournal(row: SqlRow): EmployeeRuntimeMemoryJournalEntry {
  return {
    id: String(row.id),
    ...(row.memory_id != null ? { memoryId: String(row.memory_id) } : {}),
    action: row.action as EmployeeRuntimeMemoryJournalEntry["action"],
    scope: row.scope as EmployeeRuntimeMemoryJournalEntry["scope"],
    ...(row.conversation_id != null ? { conversationId: String(row.conversation_id) } : {}),
    ...(parseMemoryJson(row.before_json) ? { before: parseMemoryJson(row.before_json) } : {}),
    ...(parseMemoryJson(row.after_json) ? { after: parseMemoryJson(row.after_json) } : {}),
    actor: row.actor as EmployeeRuntimeMemoryJournalEntry["actor"],
    createdAt: Number(row.created_at),
    ...(row.undone_at != null ? { undoneAt: Number(row.undone_at) } : {}),
    ...(row.retired_at != null ? { retiredAt: Number(row.retired_at) } : {}),
    ...(row.undo_of != null ? { undoOf: String(row.undo_of) } : {}),
  };
}

function sameMemoryState(left: EmployeeRuntimeMemory, right: EmployeeRuntimeMemory): boolean {
  return left.id === right.id && left.scope === right.scope && left.kind === right.kind &&
    left.content === right.content && (left.topic ?? "") === (right.topic ?? "") &&
    left.essential === right.essential && (left.conversationId ?? "") === (right.conversationId ?? "");
}

export class EmployeeRuntimeStore {
  constructor(private readonly exec: SqlExec) {}

  init(): void {
    this.migrateMemoryScopeTable("employee_runtime_memories");
    this.migrateMemoryScopeTable("employee_runtime_memory_journal");
    for (const statement of EMPLOYEE_RUNTIME_SCHEMA) this.exec(statement);
    const columns = this.exec(`PRAGMA table_info(employee_runtime_messages)`).map((row) => String(row.name));
    if (!columns.includes("execution_id")) this.exec(`ALTER TABLE employee_runtime_messages ADD COLUMN execution_id TEXT`);
    if (!columns.includes("origin")) this.exec(`ALTER TABLE employee_runtime_messages ADD COLUMN origin TEXT NOT NULL DEFAULT 'interactive'`);
    const executionColumns = this.exec(`PRAGMA table_info(employee_runtime_executions)`).map((row) => String(row.name));
    if (!executionColumns.includes("error_code")) this.exec(`ALTER TABLE employee_runtime_executions ADD COLUMN error_code TEXT`);
    const memoryColumns = this.exec(`PRAGMA table_info(employee_runtime_memories)`).map((row) => String(row.name));
    if (!memoryColumns.includes("origin")) this.exec(`ALTER TABLE employee_runtime_memories ADD COLUMN origin TEXT NOT NULL DEFAULT 'manual'`);
    if (!memoryColumns.includes("topic")) this.exec(`ALTER TABLE employee_runtime_memories ADD COLUMN topic TEXT`);
    const journalColumns = this.exec(`PRAGMA table_info(employee_runtime_memory_journal)`).map((row) => String(row.name));
    if (!journalColumns.includes("retired_at")) this.exec(`ALTER TABLE employee_runtime_memory_journal ADD COLUMN retired_at INTEGER`);
    const delegationTable = this.exec(`SELECT sql FROM sqlite_master WHERE type='table' AND name='employee_runtime_delegations'`)[0];
    if (delegationTable && !String(delegationTable.sql).includes("'cancelled'")) {
      this.exec(`DROP INDEX IF EXISTS employee_runtime_delegations_conversation`);
      this.exec(`ALTER TABLE employee_runtime_delegations RENAME TO employee_runtime_delegations_legacy`);
      this.exec(`CREATE TABLE employee_runtime_delegations(
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        parent_execution_id TEXT NOT NULL,
        child_employee_id TEXT NOT NULL,
        child_conversation_id TEXT NOT NULL,
        child_execution_id TEXT,
        status TEXT NOT NULL CHECK(status IN ('pending','completed','blocked','failed','cancelled')),
        task TEXT NOT NULL,
        lineage_json TEXT NOT NULL,
        permission_ceiling_json TEXT NOT NULL,
        result TEXT,
        error TEXT,
        cancelled_at INTEGER,
        cancellation_reason TEXT,
        receipt_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`);
      this.exec(`INSERT INTO employee_runtime_delegations(id,conversation_id,parent_execution_id,child_employee_id,child_conversation_id,child_execution_id,status,task,lineage_json,permission_ceiling_json,result,error,created_at,updated_at)
        SELECT id,conversation_id,parent_execution_id,child_employee_id,child_conversation_id,child_execution_id,status,task,lineage_json,permission_ceiling_json,result,error,created_at,updated_at FROM employee_runtime_delegations_legacy`);
      this.exec(`DROP TABLE employee_runtime_delegations_legacy`);
      this.exec(`CREATE INDEX IF NOT EXISTS employee_runtime_delegations_conversation ON employee_runtime_delegations(conversation_id,created_at,id)`);
    }
    const delegationColumns = this.exec(`PRAGMA table_info(employee_runtime_delegations)`).map((row) => String(row.name));
    if (!delegationColumns.includes("cancelled_at")) this.exec(`ALTER TABLE employee_runtime_delegations ADD COLUMN cancelled_at INTEGER`);
    if (!delegationColumns.includes("cancellation_reason")) this.exec(`ALTER TABLE employee_runtime_delegations ADD COLUMN cancellation_reason TEXT`);
    if (!delegationColumns.includes("receipt_json")) this.exec(`ALTER TABLE employee_runtime_delegations ADD COLUMN receipt_json TEXT`);
  }

  /** SQLite CHECK constraints cannot be widened in place; rebuild only the two memory tables when they predate canonical scopes. */
  private migrateMemoryScopeTable(table: "employee_runtime_memories" | "employee_runtime_memory_journal"): void {
    const existing = this.exec(`SELECT sql FROM sqlite_master WHERE type='table' AND name=?`, table)[0];
    if (!existing || String(existing.sql).includes("'personal'")) return;
    const legacy = `${table}_scope_legacy`;
    this.exec(`ALTER TABLE ${table} RENAME TO ${legacy}`);
    // The rebuild SELECTs columns the legacy table may predate; add them
    // additively to the legacy copy before the INSERT..SELECT, or init fails
    // on older production tables (no such column: topic).
    const legacyColumns = (): string[] => this.exec(`PRAGMA table_info(${legacy})`).map((row) => String(row.name));
    const ensureLegacyColumn = (column: string, ddl: string): void => {
      if (!legacyColumns().includes(column)) this.exec(`ALTER TABLE ${legacy} ADD COLUMN ${ddl}`);
    };
    if (table === "employee_runtime_memories") {
      ensureLegacyColumn("topic", "topic TEXT");
      ensureLegacyColumn("origin", "origin TEXT NOT NULL DEFAULT 'manual'");
    } else {
      ensureLegacyColumn("retired_at", "retired_at INTEGER");
      ensureLegacyColumn("undo_of", "undo_of TEXT");
    }
    if (table === "employee_runtime_memories") {
      this.exec(`CREATE TABLE employee_runtime_memories(
        id TEXT PRIMARY KEY,
        conversation_id TEXT,
        scope TEXT NOT NULL CHECK(scope IN ('personal','employee','team','thread')),
        kind TEXT NOT NULL CHECK(kind IN ('fact','preference','summary','skill')),
        content TEXT NOT NULL,
        topic TEXT,
        essential INTEGER NOT NULL DEFAULT 0,
        origin TEXT NOT NULL DEFAULT 'manual',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`);
      this.exec(`INSERT INTO employee_runtime_memories(id,conversation_id,scope,kind,content,topic,essential,origin,created_at,updated_at)
        SELECT id,conversation_id,scope,kind,content,topic,essential,origin,created_at,updated_at FROM ${legacy}`);
    } else {
      this.exec(`CREATE TABLE employee_runtime_memory_journal(
        id TEXT PRIMARY KEY,
        memory_id TEXT,
        action TEXT NOT NULL CHECK(action IN ('create','update','delete','undo')),
        scope TEXT NOT NULL CHECK(scope IN ('personal','employee','team','thread')),
        conversation_id TEXT,
        before_json TEXT,
        after_json TEXT,
        actor TEXT NOT NULL CHECK(actor IN ('manual','automatic','undo')),
        created_at INTEGER NOT NULL,
        undone_at INTEGER,
        retired_at INTEGER,
        undo_of TEXT
      )`);
      this.exec(`INSERT INTO employee_runtime_memory_journal(id,memory_id,action,scope,conversation_id,before_json,after_json,actor,created_at,undone_at,retired_at,undo_of)
        SELECT id,memory_id,action,scope,conversation_id,before_json,after_json,actor,created_at,undone_at,retired_at,undo_of FROM ${legacy}`);
    }
    this.exec(`DROP TABLE ${legacy}`);
  }

  pinProfile(conversationId: string, profile: EmployeeRuntimeProfile, now = Date.now()): void {
    this.exec(
      `INSERT OR REPLACE INTO employee_runtime_profiles(conversation_id,profile_json,updated_at) VALUES(?,?,?)`,
      cleanId(conversationId, "conversationId"), JSON.stringify(profile), now,
    );
  }

  profile(conversationId: string): EmployeeRuntimeProfile | null {
    const row = this.exec(`SELECT profile_json FROM employee_runtime_profiles WHERE conversation_id=?`, cleanId(conversationId, "conversationId"))[0];
    if (!row) return null;
    try { return JSON.parse(String(row.profile_json)) as EmployeeRuntimeProfile; } catch { return null; }
  }

  appendMessage(input: { conversationId: string; role: EmployeeRuntimeMessage["role"]; content: string; executionId?: string; now?: number; origin?: "interactive" | "routine" }): EmployeeRuntimeMessage {
    const content = input.content.trim();
    const maxLength = input.role === "assistant" ? MAX_ANSWER_LENGTH : MAX_MESSAGE_LENGTH;
    if (!content || content.length > maxLength) throw new InputError(`Message content must be 1-${maxLength} characters.`);
    const message: EmployeeRuntimeMessage = {
      id: id("msg"), conversationId: cleanId(input.conversationId, "conversationId"), role: input.role,
      content, createdAt: input.now ?? Date.now(),
      ...(input.executionId ? { executionId: input.executionId } : {}),
      ...(input.origin ? { origin: input.origin } : {}),
    };
    this.exec(
      `INSERT INTO employee_runtime_messages(id,conversation_id,role,content,execution_id,origin,created_at) VALUES(?,?,?,?,?,?,?)`,
      message.id, message.conversationId, message.role, message.content, message.executionId ?? null, input.origin ?? "interactive", message.createdAt,
    );
    this.pruneMessages(message.conversationId);
    return message;
  }

  listMessages(conversationId: string, limit = 100): EmployeeRuntimeMessage[] {
    const rows = this.exec(
      `SELECT * FROM employee_runtime_messages WHERE conversation_id=? ORDER BY created_at DESC, rowid DESC,id DESC LIMIT ?`,
      cleanId(conversationId, "conversationId"), Math.max(1, Math.min(500, Math.floor(limit))),
    );
    return rows.reverse().map(rowToMessage);
  }

  answerForExecution(executionId: string): EmployeeRuntimeMessage | null {
    const row = this.exec(`SELECT * FROM employee_runtime_messages WHERE execution_id=? AND role='assistant' LIMIT 1`, cleanId(executionId, "executionId"))[0];
    return row ? rowToMessage(row) : null;
  }

  deleteMessage(messageId: string): void {
    this.exec(`DELETE FROM employee_runtime_messages WHERE id=?`, cleanId(messageId, "messageId"));
  }

  conversationSummary(conversationId: string): EmployeeRuntimeSummary | null {
    const row = this.exec(`SELECT * FROM employee_runtime_summaries WHERE conversation_id=?`, cleanId(conversationId, "conversationId"))[0];
    return row ? rowToSummary(row) : null;
  }

  upsertConversationSummary(conversationId: string, summary: string, throughMessageId: string, messageCount: number, now = Date.now()): void {
    const clean = summary.trim();
    if (!clean || clean.length > 8000) throw new InputError("Conversation summary must be 1-8000 characters.");
    this.exec(
      `INSERT INTO employee_runtime_summaries(conversation_id,summary,through_message_id,message_count,created_at,updated_at)
       VALUES(?,?,?,?,?,?)
       ON CONFLICT(conversation_id) DO UPDATE SET summary=excluded.summary,through_message_id=excluded.through_message_id,message_count=excluded.message_count,updated_at=excluded.updated_at`,
      cleanId(conversationId, "conversationId"), clean, cleanId(throughMessageId, "throughMessageId"), Math.max(0, Math.floor(messageCount)), now, now,
    );
  }

  private pruneMessages(conversationId: string): void {
    this.exec(
      `DELETE FROM employee_runtime_messages WHERE conversation_id=? AND origin='interactive' AND id NOT IN (
        SELECT id FROM employee_runtime_messages WHERE conversation_id=? AND origin='interactive' ORDER BY created_at DESC, rowid DESC,id DESC LIMIT ?
      )`, conversationId, conversationId, MAX_MESSAGES,
    );
    this.exec(
      `DELETE FROM employee_runtime_messages WHERE conversation_id=? AND origin='routine' AND id NOT IN (
        SELECT id FROM employee_runtime_messages WHERE conversation_id=? AND origin='routine' ORDER BY created_at DESC, rowid DESC,id DESC LIMIT ?
      )`, conversationId, conversationId, MAX_ROUTINE_MESSAGES,
    );
  }

  clearConversation(conversationId: string): void {
    const clean = cleanId(conversationId, "conversationId");
    this.exec(`DELETE FROM employee_runtime_messages WHERE conversation_id=?`, clean);
    this.exec(`DELETE FROM employee_runtime_summaries WHERE conversation_id=?`, clean);
    this.exec(`DELETE FROM employee_runtime_executions WHERE conversation_id=?`, clean);
    this.exec(`DELETE FROM employee_runtime_stream_events WHERE conversation_id=?`, clean);
    this.exec(`DELETE FROM employee_runtime_profiles WHERE conversation_id=?`, clean);
    this.exec(`DELETE FROM employee_runtime_delegations WHERE conversation_id=?`, clean);
    const automatic = this.exec(`SELECT id FROM employee_runtime_memories WHERE conversation_id=? AND origin='automatic'`, clean);
    const now = Date.now();
    for (const row of automatic) {
      const memoryId = String(row.id);
      this.exec(`DELETE FROM employee_runtime_memories WHERE id=?`, memoryId);
      this.exec(`DELETE FROM employee_runtime_memory_fts WHERE memory_id=?`, memoryId);
      this.exec(`UPDATE employee_runtime_memory_journal SET retired_at=? WHERE memory_id=? AND retired_at IS NULL`, now, memoryId);
    }
  }

  /** Erases the words of a conversation that another place keeps. The turns stay, because the employee's status counts them. */
  eraseConversationWords(conversationId: string): void {
    const clean = cleanId(conversationId, "conversationId");
    for (const table of ["messages", "summaries", "stream_events", "profiles"]) {
      this.exec(`DELETE FROM employee_runtime_${table} WHERE conversation_id=?`, clean);
    }
    // Without its words an interrupted turn cannot be recovered, so it must not wait for that.
    this.exec(
      `UPDATE employee_runtime_executions SET input_json='{}',status=CASE status WHEN 'interrupted' THEN 'failed' ELSE status END WHERE conversation_id=?`, clean,
    );
  }

  createMemory(input: EmployeeRuntimeMemoryWrite & { now?: number; origin?: "manual" | "automatic"; protectedMemoryIds?: string[] }): EmployeeRuntimeMemory {
    const scope = canonicalMemoryScope(input.scope);
    if (scope === "personal" && !input.conversationId) throw new InputError("Personal memories require conversationId.");
    const protectedMemoryIds = [...new Set(input.protectedMemoryIds ?? [])].map((memoryId) => cleanId(memoryId, "memoryId"));
    const essentialCount = Number(this.exec(`SELECT COUNT(*) AS n FROM employee_runtime_memories WHERE essential=1`)[0]?.n ?? 0);
    if (essentialCount >= MAX_MEMORIES) throw new InputError("Memory storage is full of essential memories; remove or unmark one before adding more.");
    const totalCount = Number(this.exec(`SELECT COUNT(*) AS n FROM employee_runtime_memories`)[0]?.n ?? 0);
    const overflow = totalCount + 1 - MAX_MEMORIES;
    if (overflow > 0) {
      const placeholders = protectedMemoryIds.map(() => "?").join(",");
      const exclusion = protectedMemoryIds.length ? `AND id NOT IN (${placeholders})` : "";
      const overflowPartitionSql = scope === "personal" ? `AND scope='personal' AND conversation_id=?` : `AND scope=?`;
      const overflowPartitionParam = scope === "personal" ? (input.conversationId ?? "") : scope;
      const deletable = Number(this.exec(
        `SELECT COUNT(*) AS n FROM employee_runtime_memories WHERE essential=0 ${exclusion} ${overflowPartitionSql}`,
        ...protectedMemoryIds, overflowPartitionParam,
      )[0]?.n ?? 0);
      if (deletable < overflow) {
        throw new InputError("Memory storage is full; adding this memory would evict a protected source memory.");
      }
    }
    const now = input.now ?? Date.now();
    const memory: EmployeeRuntimeMemory = {
      id: id("mem"),
      ...(input.conversationId ? { conversationId: cleanId(input.conversationId, "conversationId") } : {}),
      scope: input.scope, kind: input.kind, content: input.content.trim(),
      ...(input.topic ? { topic: input.topic.trim() } : {}), essential: input.essential,
      origin: input.origin ?? "manual", createdAt: now, updatedAt: now,
    };
    this.exec(
      `INSERT INTO employee_runtime_memories(id,conversation_id,scope,kind,content,topic,essential,origin,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)`,
      memory.id, memory.conversationId ?? null, memory.scope, memory.kind, memory.content, memory.topic ?? null,
      memory.essential ? 1 : 0, memory.origin ?? "manual", memory.createdAt, memory.updatedAt,
    );
    this.exec(`INSERT INTO employee_runtime_memory_fts(memory_id,content) VALUES(?,?)`, memory.id, memory.content);
    this.appendMemoryJournal({ action: "create", memory: null, after: memory, actor: memory.origin ?? "manual", now });
    this.pruneMemories([...protectedMemoryIds, memory.id], { scope, conversationId: memory.conversationId });
    return memory;
  }

  /** Copy is deliberate: later workspace edits never write back to the personal source. */
  promoteThreadMemory(memoryId: string, conversationId: string, now = Date.now()): EmployeeRuntimeMemory | null {
    const source = this.getMemory(memoryId);
    if (!source || canonicalMemoryScope(source.scope) !== "personal" || source.conversationId !== cleanId(conversationId, "conversationId")) return null;
    return this.createMemory({
      scope: "employee", kind: source.kind, content: source.content,
      ...(source.topic ? { topic: source.topic } : {}), essential: source.essential,
      now, origin: "manual", protectedMemoryIds: [source.id],
    });
  }

  updateMemory(memoryId: string, input: { content?: string; topic?: string; essential?: boolean; now?: number; origin?: "manual" | "automatic"; actor?: "manual" | "automatic" }): EmployeeRuntimeMemory | null {
    const current = this.getMemory(memoryId);
    if (!current) return null;
    const content = input.content?.trim() || current.content;
    if (!content || content.length > 8000) throw new InputError("Memory content must be 1-8000 characters.");
    const topic = input.topic?.trim() || current.topic;
    if (topic && topic.length > 80) throw new InputError("Memory topic must be 80 characters or fewer.");
    const essential = input.essential ?? current.essential;
    const currentOrigin = current.origin ?? "manual";
    const origin = input.origin ?? (input.actor ? currentOrigin : "manual");
    const actor = input.actor ?? origin;
    const now = input.now ?? Date.now();
    this.exec(`UPDATE employee_runtime_memories SET content=?,topic=?,essential=?,origin=?,updated_at=? WHERE id=?`, content, topic ?? null, essential ? 1 : 0, origin, now, memoryId);
    this.exec(`DELETE FROM employee_runtime_memory_fts WHERE memory_id=?`, memoryId);
    this.exec(`INSERT INTO employee_runtime_memory_fts(memory_id,content) VALUES(?,?)`, memoryId, content);
    const memory = { ...current, content, ...(topic ? { topic } : {}), essential, origin, updatedAt: now };
    this.appendMemoryJournal({ action: "update", memory: current, after: memory, actor, now });
    return memory;
  }

  deleteMemory(memoryId: string, input: { actor?: "manual" | "automatic"; now?: number; journal?: boolean } = {}): boolean {
    const clean = cleanId(memoryId, "memoryId");
    const current = this.getMemory(clean);
    this.deleteMemoryRaw(clean);
    if (current && input.journal !== false) {
      this.appendMemoryJournal({ action: "delete", memory: current, after: null, actor: input.actor ?? "manual", now: input.now });
    }
    return current !== null;
  }

  getMemory(memoryId: string): EmployeeRuntimeMemory | null {
    const row = this.exec(`SELECT * FROM employee_runtime_memories WHERE id=?`, cleanId(memoryId, "memoryId"))[0];
    return row ? rowToMemory(row) : null;
  }

  listMemories(input: { conversationId?: string; essential?: boolean; limit?: number; offset?: number; readerScope?: EmployeeMemoryReaderScope } = {}): EmployeeRuntimeMemory[] {
    const limit = Math.max(1, Math.min(500, Math.floor(input.limit ?? 100)));
    const offset = Math.max(0, Math.min(10000, Math.floor(input.offset ?? 0)));
    const readerScope = input.readerScope ?? "employee";
    const visibility = memoryVisibilitySql(readerScope, input.conversationId !== undefined);
    const params = visibility.params.map((value) => value === "__conversation__" ? cleanId(input.conversationId ?? "", "conversationId") : value);
    const rows = this.exec(
      `SELECT * FROM employee_runtime_memories WHERE ${input.essential ? "essential=1 AND " : ""}${visibility.sql} ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
      ...params, limit, offset,
    );
    return rows.map(rowToMemory);
  }

  searchMemories(query: string, input: { conversationId?: string; limit?: number; readerScope?: EmployeeMemoryReaderScope } = {}): EmployeeRuntimeMemory[] {
    const match = escapeFtsQuery(query);
    const limit = Math.max(1, Math.min(100, Math.floor(input.limit ?? 20)));
    const readerScope = input.readerScope ?? "employee";
    const visibility = memoryVisibilitySql(readerScope, input.conversationId !== undefined);
    const params = visibility.params.map((value) => value === "__conversation__" ? cleanId(input.conversationId ?? "", "conversationId") : value);
    const rows = this.exec(
      `SELECT m.* FROM employee_runtime_memory_fts f JOIN employee_runtime_memories m ON m.id=f.memory_id
       WHERE employee_runtime_memory_fts MATCH ? AND ${visibility.sql.replaceAll("scope", "m.scope").replaceAll("conversation_id", "m.conversation_id")}
       ORDER BY m.updated_at DESC LIMIT ?`, match, ...params, limit,
    );
    return rows.map(rowToMemory);
  }

  private pruneMemories(protectedMemoryIds: readonly string[] = [], partition?: { scope: string; conversationId?: string }): void {
    const protectedIds = [...new Set(protectedMemoryIds)];
    const placeholders = protectedIds.map(() => "?").join(",");
    const exclusion = protectedIds.length ? `AND id NOT IN (${placeholders})` : "";
    // A write may only evict memory inside its own scope partition: personal
    // writes prune only their own conversation, employee writes only employee
    // memory, team writes only team memory. Narrower-scope callers must never
    // delete wider memory as a side effect of writing.
    const partitionSql = partition
      ? partition.scope === "personal"
        ? `AND scope='personal' AND conversation_id=?`
        : `AND scope=?`
      : "";
    const partitionParams: Array<string | number | boolean | null> = partition
      ? [partition.scope === "personal" ? (partition.conversationId ?? "") : partition.scope]
      : [];
    const essentialCount = Number(this.exec(`SELECT COUNT(*) AS n FROM employee_runtime_memories WHERE essential=1`)[0]?.n ?? 0);
    const protectedNonessential = protectedIds.length
      ? Number(this.exec(
        `SELECT COUNT(*) AS n FROM employee_runtime_memories WHERE essential=0 AND id IN (${placeholders})`,
        ...protectedIds,
      )[0]?.n ?? 0)
      : 0;
    const keepNonessential = Math.max(0, MAX_MEMORIES - essentialCount - protectedNonessential);
    const kept = new Set(this.exec(
      `SELECT id FROM employee_runtime_memories WHERE essential=0 ${exclusion} ${partitionSql} ORDER BY updated_at DESC,rowid DESC LIMIT ?`,
      ...protectedIds, ...partitionParams, keepNonessential,
    ).map((row) => String(row.id)));
    const candidates = this.exec(
      `SELECT id FROM employee_runtime_memories WHERE essential=0 ${exclusion} ${partitionSql}`,
      ...protectedIds, ...partitionParams,
    );
    for (const row of candidates) {
      const memoryId = String(row.id);
      if (kept.has(memoryId)) continue;
      this.exec(`DELETE FROM employee_runtime_memories WHERE id=?`, memoryId);
      this.exec(`DELETE FROM employee_runtime_memory_fts WHERE memory_id=?`, memoryId);
    }
  }

  private deleteMemoryRaw(memoryId: string): void {
    this.exec(`DELETE FROM employee_runtime_memories WHERE id=?`, memoryId);
    this.exec(`DELETE FROM employee_runtime_memory_fts WHERE memory_id=?`, memoryId);
  }

  private insertMemoryRaw(memory: EmployeeRuntimeMemory): void {
    this.exec(
      `INSERT INTO employee_runtime_memories(id,conversation_id,scope,kind,content,topic,essential,origin,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)`,
      memory.id, memory.conversationId ?? null, memory.scope, memory.kind, memory.content, memory.topic ?? null,
      memory.essential ? 1 : 0, memory.origin ?? "manual", memory.createdAt, memory.updatedAt,
    );
    this.exec(`DELETE FROM employee_runtime_memory_fts WHERE memory_id=?`, memory.id);
    this.exec(`INSERT INTO employee_runtime_memory_fts(memory_id,content) VALUES(?,?)`, memory.id, memory.content);
  }

  private appendMemoryJournal(input: {
    action: "create" | "update" | "delete" | "undo";
    memory: EmployeeRuntimeMemory | null;
    after: EmployeeRuntimeMemory | null;
    actor: "manual" | "automatic" | "undo";
    now?: number;
    undoOf?: string;
  }): EmployeeRuntimeMemoryJournalEntry {
    const subject = input.after ?? input.memory;
    if (!subject) throw new Error("Memory journal entries require a memory snapshot.");
    const entry: EmployeeRuntimeMemoryJournalEntry = {
      id: id("memjournal"),
      memoryId: subject.id,
      action: input.action,
      scope: subject.scope,
      ...(subject.conversationId ? { conversationId: subject.conversationId } : {}),
      ...(input.memory ? { before: input.memory } : {}),
      ...(input.after ? { after: input.after } : {}),
      actor: input.actor,
      createdAt: input.now ?? Date.now(),
      ...(input.undoOf ? { undoOf: input.undoOf } : {}),
    };
    this.exec(
      `INSERT INTO employee_runtime_memory_journal(id,memory_id,action,scope,conversation_id,before_json,after_json,actor,created_at,undo_of) VALUES(?,?,?,?,?,?,?,?,?,?)`,
      entry.id, entry.memoryId ?? null, entry.action, entry.scope, entry.conversationId ?? null,
      input.memory ? JSON.stringify(input.memory) : null, input.after ? JSON.stringify(input.after) : null,
      entry.actor, entry.createdAt, entry.undoOf ?? null,
    );
    this.exec(
      `DELETE FROM employee_runtime_memory_journal WHERE id NOT IN (
        SELECT id FROM employee_runtime_memory_journal ORDER BY created_at DESC,rowid DESC LIMIT 300
      )`,
    );
    return entry;
  }

  listMemoryJournal(input: { conversationId?: string; limit?: number } = {}): EmployeeRuntimeMemoryJournalEntry[] {
    const limit = Math.max(1, Math.min(200, Math.floor(input.limit ?? 100)));
    const rows = input.conversationId
      ? this.exec(
        `SELECT * FROM employee_runtime_memory_journal WHERE scope='employee' OR conversation_id=? ORDER BY created_at DESC,rowid DESC LIMIT ?`,
        cleanId(input.conversationId, "conversationId"), limit,
      )
      : this.exec(`SELECT * FROM employee_runtime_memory_journal WHERE scope='employee' ORDER BY created_at DESC,rowid DESC LIMIT ?`, limit);
    return rows.map(rowToMemoryJournal);
  }

  memoryReviewState(conversationId: string): { lastReviewedTurnCount: number; lastReviewAt: number } {
    const row = this.exec(`SELECT * FROM employee_runtime_memory_review_state WHERE conversation_id=?`, cleanId(conversationId, "conversationId"))[0];
    return row
      ? { lastReviewedTurnCount: Number(row.last_reviewed_turn_count), lastReviewAt: Number(row.last_review_at) }
      : { lastReviewedTurnCount: 0, lastReviewAt: 0 };
  }

  markMemoryReviewed(conversationId: string, turnCount: number, now = Date.now()): void {
    this.exec(
      `INSERT INTO employee_runtime_memory_review_state(conversation_id,last_reviewed_turn_count,last_review_at) VALUES(?,?,?)
       ON CONFLICT(conversation_id) DO UPDATE SET last_reviewed_turn_count=excluded.last_reviewed_turn_count,last_review_at=excluded.last_review_at`,
      cleanId(conversationId, "conversationId"), Math.max(0, Math.floor(turnCount)), now,
    );
  }

  countCompletedExecutions(conversationId: string): number {
    return Number(this.exec(
      `SELECT COUNT(*) AS n FROM employee_runtime_executions WHERE conversation_id=? AND status='completed'`,
      cleanId(conversationId, "conversationId"),
    )[0]?.n ?? 0);
  }

  undoLatestMemoryChange(input: { conversationId: string; now?: number; allowEmployee?: boolean }): {
    status: "undone" | "none" | "conflict" | "forbidden";
    journal?: EmployeeRuntimeMemoryJournalEntry;
    error?: string;
  } {
    const now = input.now ?? Date.now();
    const candidate = this.exec(
      `SELECT * FROM employee_runtime_memory_journal
       WHERE actor IN ('manual','automatic') AND undone_at IS NULL AND retired_at IS NULL AND (scope='employee' OR conversation_id=?)
       ORDER BY created_at DESC,rowid DESC LIMIT 1`,
      cleanId(input.conversationId, "conversationId"),
    ).map(rowToMemoryJournal)[0];
    if (!candidate) return { status: "none" };
    if (candidate.scope === "employee" && input.allowEmployee !== true) {
      return { status: "forbidden", journal: candidate, error: "Employee memory requires manage authority." };
    }
    const before = candidate.before;
    const after = candidate.after;
    const subjectId = candidate.memoryId;
    if (!subjectId) return { status: "conflict", journal: candidate, error: "Journal entry has no memory subject." };
    const current = this.getMemory(subjectId);
    if (candidate.action === "create") {
      if (!current || !after || !sameMemoryState(current, after)) {
        return { status: "conflict", journal: candidate, error: "The memory changed after it was created." };
      }
      this.deleteMemoryRaw(subjectId);
    } else if (candidate.action === "update") {
      if (!current || !before || !after || !sameMemoryState(current, after)) {
        return { status: "conflict", journal: candidate, error: "The memory changed after this edit." };
      }
      this.deleteMemoryRaw(subjectId);
      this.insertMemoryRaw(before);
    } else if (candidate.action === "delete") {
      if (current || !before) {
        return { status: "conflict", journal: candidate, error: "The deleted memory was already recreated." };
      }
      this.insertMemoryRaw(before);
    } else {
      return { status: "conflict", journal: candidate, error: "Undo entries cannot themselves be undone." };
    }
    this.exec(`UPDATE employee_runtime_memory_journal SET undone_at=? WHERE id=?`, now, candidate.id);
    const reverted = candidate.action === "create" ? null : before ?? null;
    this.appendMemoryJournal({ action: "undo", memory: current, after: reverted, actor: "undo", now, undoOf: candidate.id });
    return { status: "undone", journal: { ...candidate, undoneAt: now } };
  }

  createDelegation(input: {
    id: string; conversationId: string; parentExecutionId: string; childEmployeeId: string; childConversationId: string;
    task: string; lineage: EmployeeRuntimeDelegation["lineage"]; permissionCeiling: string[]; now?: number;
  }): EmployeeRuntimeDelegation {
    const now = input.now ?? Date.now();
    const delegation: EmployeeRuntimeDelegation = {
      id: cleanId(input.id, "delegationId"), conversationId: cleanId(input.conversationId, "conversationId"),
      parentExecutionId: cleanId(input.parentExecutionId, "parentExecutionId"), childEmployeeId: cleanId(input.childEmployeeId, "childEmployeeId"),
      childConversationId: cleanId(input.childConversationId, "childConversationId"), status: "pending", task: input.task.slice(0, 4000),
      lineage: input.lineage, permissionCeiling: input.permissionCeiling.slice(0, 64), createdAt: now, updatedAt: now,
    };
    this.exec(
      `INSERT INTO employee_runtime_delegations(id,conversation_id,parent_execution_id,child_employee_id,child_conversation_id,status,task,lineage_json,permission_ceiling_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      delegation.id, delegation.conversationId, delegation.parentExecutionId, delegation.childEmployeeId, delegation.childConversationId,
      delegation.status, delegation.task, JSON.stringify(delegation.lineage), JSON.stringify(delegation.permissionCeiling), now, now,
    );
    this.exec(
      `DELETE FROM employee_runtime_delegations WHERE id NOT IN (
        SELECT id FROM employee_runtime_delegations ORDER BY created_at DESC,rowid DESC,id DESC LIMIT ?
      )`, MAX_DELEGATIONS,
    );
    return delegation;
  }

  updateDelegation(delegationId: string, patch: {
    status?: EmployeeRuntimeDelegation["status"]; childExecutionId?: string; result?: string; error?: string;
    cancelledAt?: number; cancellationReason?: string; receipt?: EmployeeRuntimeDelegation["receipt"]; now?: number;
  }): EmployeeRuntimeDelegation | null {
    const current = this.getDelegation(delegationId);
    if (!current) return null;
    const now = patch.now ?? Date.now();
    this.exec(
      `UPDATE employee_runtime_delegations SET status=?,child_execution_id=COALESCE(?,child_execution_id),result=COALESCE(?,result),error=COALESCE(?,error),cancelled_at=COALESCE(?,cancelled_at),cancellation_reason=COALESCE(?,cancellation_reason),receipt_json=COALESCE(?,receipt_json),updated_at=? WHERE id=?`,
      patch.status ?? current.status, patch.childExecutionId ?? null, patch.result?.slice(0, 8000) ?? null, patch.error?.slice(0, 2000) ?? null,
      patch.cancelledAt ?? null, patch.cancellationReason?.slice(0, 500) ?? null, patch.receipt ? JSON.stringify(patch.receipt) : null,
      now, cleanId(delegationId, "delegationId"),
    );
    return this.getDelegation(delegationId);
  }

  updateDelegationIfPending(delegationId: string, patch: Parameters<EmployeeRuntimeStore["updateDelegation"]>[1]): EmployeeRuntimeDelegation | null {
    const current = this.getDelegation(delegationId);
    if (!current) return null;
    if (current.status !== "pending") return current;
    return this.updateDelegation(delegationId, patch);
  }

  cancelPendingDelegationsForExecution(parentExecutionId: string, reason: string, now = Date.now()): EmployeeRuntimeDelegation[] {
    const clean = cleanId(parentExecutionId, "parentExecutionId");
    const rows = this.exec(`SELECT * FROM employee_runtime_delegations WHERE parent_execution_id=? AND status='pending'`, clean);
    const cancelled: EmployeeRuntimeDelegation[] = [];
    for (const row of rows) {
      const updated = this.updateDelegation(String(row.id), {
        status: "cancelled", cancelledAt: now, cancellationReason: reason.slice(0, 500), error: reason.slice(0, 2000), now,
      });
      if (updated) cancelled.push(updated);
    }
    return cancelled;
  }

  cancelPendingDelegationsForConversation(conversationId: string, reason: string, now = Date.now(), rootDelegationId?: string): EmployeeRuntimeDelegation[] {
    const clean = cleanId(conversationId, "conversationId");
    const rows = this.exec(`SELECT * FROM employee_runtime_delegations WHERE conversation_id=? AND status='pending'`, clean);
    const cancelled: EmployeeRuntimeDelegation[] = [];
    for (const row of rows) {
      const current = rowToDelegation(row);
      if (rootDelegationId && current.lineage.rootDelegationId !== rootDelegationId) continue;
      const updated = this.updateDelegation(current.id, {
        status: "cancelled", cancelledAt: now, cancellationReason: reason.slice(0, 500), error: reason.slice(0, 2000), now,
      });
      if (updated) cancelled.push(updated);
    }
    return cancelled;
  }

  putDelegationCancellationFence(conversationId: string, rootDelegationId: string | undefined, reason: string, now = Date.now()): void {
    this.exec(
      `INSERT OR IGNORE INTO employee_runtime_delegation_cancellation_fences(conversation_id,root_delegation_id,reason,created_at) VALUES(?,?,?,?)`,
      cleanId(conversationId, "conversationId"), rootDelegationId?.trim() ?? "", reason.slice(0, 500), now,
    );
  }

  delegationCancellationFence(conversationId: string, rootDelegationId: string): { rootDelegationId?: string; reason: string; createdAt: number } | null {
    const row = this.exec(
      `SELECT * FROM employee_runtime_delegation_cancellation_fences
       WHERE conversation_id=? AND (root_delegation_id='' OR root_delegation_id=?)
       ORDER BY created_at ASC,rowid ASC LIMIT 1`,
      cleanId(conversationId, "conversationId"), rootDelegationId.trim(),
    )[0];
    if (!row) return null;
    const root = String(row.root_delegation_id);
    return {
      ...(root ? { rootDelegationId: root } : {}),
      reason: String(row.reason),
      createdAt: Number(row.created_at),
    };
  }

  getDelegation(delegationId: string): EmployeeRuntimeDelegation | null {
    const row = this.exec(`SELECT * FROM employee_runtime_delegations WHERE id=?`, cleanId(delegationId, "delegationId"))[0];
    return row ? rowToDelegation(row) : null;
  }

  listDelegations(conversationId?: string, limit = 100): EmployeeRuntimeDelegation[] {
    const boundedLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = conversationId
      ? this.exec(`SELECT * FROM employee_runtime_delegations WHERE conversation_id=? ORDER BY created_at DESC,rowid DESC,id DESC LIMIT ?`, cleanId(conversationId, "conversationId"), boundedLimit)
      : this.exec(`SELECT * FROM employee_runtime_delegations ORDER BY created_at DESC,rowid DESC,id DESC LIMIT ?`, boundedLimit);
    return rows.map(rowToDelegation);
  }

  executionStatusSummary(): { total: number; running: number; interrupted: number; failed: number; completed: number; cancelled: number; latestStatus?: string; latestUpdatedAt?: number } {
    const counts = Object.fromEntries(this.exec(`SELECT status,count(*) AS n FROM employee_runtime_executions GROUP BY status`).map((row) => [String(row.status), Number(row.n)]));
    const latest = this.exec(`SELECT status,updated_at FROM employee_runtime_executions ORDER BY updated_at DESC,rowid DESC LIMIT 1`)[0];
    return {
      total: Object.values(counts).reduce((sum: number, count) => sum + Number(count), 0),
      running: Number(counts.running ?? 0), interrupted: Number(counts.interrupted ?? 0), failed: Number(counts.failed ?? 0),
      completed: Number(counts.completed ?? 0), cancelled: Number(counts.cancelled ?? 0),
      ...(latest ? { latestStatus: String(latest.status), latestUpdatedAt: Number(latest.updated_at) } : {}),
    };
  }

  createExecution(input: { conversationId: string; mode: EmployeeRuntimeMode; inputJson: string; now?: number }): EmployeeRuntimeExecution {
    const now = input.now ?? Date.now();
    const execution: EmployeeRuntimeExecution = {
      id: id("run"), conversationId: cleanId(input.conversationId, "conversationId"), mode: input.mode,
      status: "running", checkpoint: "accepted", createdAt: now, updatedAt: now,
    };
    this.exec(
      `INSERT INTO employee_runtime_executions(id,conversation_id,mode,status,checkpoint,input_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`,
      execution.id, execution.conversationId, execution.mode, execution.status, execution.checkpoint,
      input.inputJson.slice(0, 16000), execution.createdAt, execution.updatedAt,
    );
    this.pruneExecutions();
    return execution;
  }

  updateExecution(executionId: string, patch: {
    status?: EmployeeRuntimeExecution["status"]; checkpoint?: string; resultJson?: string; error?: string; code?: EmployeeRuntimeErrorCode | null; now?: number;
  }): EmployeeRuntimeExecution | null {
    const current = this.getExecution(executionId);
    if (!current) return null;
    const next: EmployeeRuntimeExecution = {
      ...current,
      status: patch.status ?? current.status,
      checkpoint: (patch.checkpoint ?? current.checkpoint).slice(0, 200),
      updatedAt: patch.now ?? Date.now(),
      ...(patch.error !== undefined ? { error: patch.error.slice(0, 2000) } : {}),
      ...(patch.code !== undefined ? { code: patch.code ?? undefined } : {}),
    };
    this.exec(
      `UPDATE employee_runtime_executions SET status=?,checkpoint=?,result_json=COALESCE(?,result_json),error=?,error_code=?,updated_at=? WHERE id=?`,
      next.status, next.checkpoint, patch.resultJson?.slice(0, 16000) ?? null,
      next.error ?? null, next.code ?? null, next.updatedAt, executionId,
    );
    return next;
  }

  getExecution(executionId: string): EmployeeRuntimeExecution | null {
    const row = this.exec(`SELECT * FROM employee_runtime_executions WHERE id=?`, cleanId(executionId, "executionId"))[0];
    return row ? rowToExecution(row) : null;
  }

  listExecutions(conversationId: string, limit = 100): EmployeeRuntimeExecution[] {
    return this.exec(
      `SELECT * FROM employee_runtime_executions WHERE conversation_id=? ORDER BY created_at DESC, rowid DESC,id DESC LIMIT ?`,
      cleanId(conversationId, "conversationId"), Math.max(1, Math.min(500, Math.floor(limit))),
    ).map(rowToExecution);
  }

  listExecutionsByStatus(status: EmployeeRuntimeExecution["status"], limit = 100, conversationId?: string): EmployeeRuntimeExecution[] {
    const boundedLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    return (conversationId
      ? this.exec(
        `SELECT * FROM employee_runtime_executions WHERE status=? AND conversation_id=? ORDER BY created_at DESC, rowid DESC,id DESC LIMIT ?`,
        status, cleanId(conversationId, "conversationId"), boundedLimit,
      )
      : this.exec(
        `SELECT * FROM employee_runtime_executions WHERE status=? ORDER BY created_at DESC, rowid DESC,id DESC LIMIT ?`,
        status, boundedLimit,
      )).map(rowToExecution);
  }

  executionInputJson(executionId: string): string | null {
    const row = this.exec(`SELECT input_json FROM employee_runtime_executions WHERE id=?`, cleanId(executionId, "executionId"))[0];
    return row ? String(row.input_json) : null;
  }

  claimInterruptedExecution(executionId: string, claimToken: string, now = Date.now()): boolean {
    this.exec(
      `UPDATE employee_runtime_executions SET status='running',checkpoint='recovery_inference',error=?,updated_at=? WHERE id=? AND status='interrupted'`,
      claimToken, now, cleanId(executionId, "executionId"),
    );
    return this.getExecution(executionId)?.error === claimToken;
  }

  private pruneExecutions(): void {
    // A busy Slack channel, group chat or routine must not push out the turns that people see in the dashboard.
    const outside = "(conversation_id LIKE 'slack:%' OR conversation_id LIKE 'room:%' OR conversation_id LIKE 'routine:%')";
    for (const group of [outside, `NOT ${outside}`]) {
      this.exec(
        `DELETE FROM employee_runtime_executions WHERE ${group} AND id NOT IN (
          SELECT id FROM employee_runtime_executions WHERE ${group} ORDER BY created_at DESC, rowid DESC,id DESC LIMIT ?
        )`, MAX_EXECUTIONS,
      );
    }
    this.exec(`DELETE FROM employee_runtime_stream_events WHERE execution_id NOT IN (SELECT id FROM employee_runtime_executions)`);
  }

  appendStreamEvent(executionId: string, conversationId: string, event: unknown, now = Date.now()): number {
    const cleanExecutionId = cleanId(executionId, "executionId");
    const seq = Number(this.exec(`SELECT COALESCE(MAX(seq),0)+1 AS seq FROM employee_runtime_stream_events WHERE execution_id=?`, cleanExecutionId)[0]?.seq ?? 1);
    const encoded = JSON.stringify(event);
    if (!encoded || encoded.length > MAX_STREAM_EVENT_LENGTH) throw new InputError("Stream event is too large to persist.");
    this.exec(
      `INSERT INTO employee_runtime_stream_events(execution_id,conversation_id,seq,event_json,created_at) VALUES(?,?,?,?,?)`,
      cleanExecutionId, cleanId(conversationId, "conversationId"), seq, encoded, now,
    );
    return seq;
  }

  /** The text a turn streamed before it stopped, and when the last event arrived. */
  streamedText(executionId: string): { text: string; endedAt?: number } {
    const rows = this.exec(
      `SELECT event_json,created_at FROM employee_runtime_stream_events WHERE execution_id=? ORDER BY seq ASC`,
      cleanId(executionId, "executionId"),
    );
    let text = "";
    for (const row of rows) {
      try {
        const event = JSON.parse(String(row.event_json)) as { type?: unknown; text?: unknown };
        if (event.type === "delta" && typeof event.text === "string") text += event.text;
      } catch { /* A malformed row must not lose the rest of the text. */ }
    }
    const last = rows.at(-1);
    return { text, ...(last ? { endedAt: Number(last.created_at) } : {}) };
  }

  listStreamEvents(executionId: string, afterSeq = 0, limit = 500): Array<{ seq: number; event: unknown }> {
    const rows = this.exec(
      `SELECT seq,event_json FROM employee_runtime_stream_events WHERE execution_id=? AND seq>? ORDER BY seq ASC LIMIT ?`,
      cleanId(executionId, "executionId"), Math.max(0, Math.floor(afterSeq)), Math.max(1, Math.min(500, Math.floor(limit))),
    );
    const events: Array<{ seq: number; event: unknown }> = [];
    for (const row of rows) {
      try { events.push({ seq: Number(row.seq), event: JSON.parse(String(row.event_json)) }); } catch { /* Ignore malformed rows rather than blocking replay. */ }
    }
    return events;
  }
}

function rowToMessage(row: SqlRow): EmployeeRuntimeMessage {
  return {
    id: String(row.id), conversationId: String(row.conversation_id), role: row.role as EmployeeRuntimeMessage["role"],
    content: String(row.content), createdAt: Number(row.created_at),
    ...(row.execution_id != null ? { executionId: String(row.execution_id) } : {}),
    ...(row.origin === "routine" ? { origin: "routine" as const } : {}),
  };
}

function rowToMemory(row: SqlRow): EmployeeRuntimeMemory {
  return {
    id: String(row.id),
    ...(row.conversation_id != null ? { conversationId: String(row.conversation_id) } : {}),
    scope: row.scope as EmployeeRuntimeMemory["scope"], kind: row.kind as EmployeeRuntimeMemory["kind"],
    content: String(row.content), ...(row.topic != null ? { topic: String(row.topic) } : {}), essential: Number(row.essential) === 1,
    ...(row.origin === "automatic" ? { origin: "automatic" as const } : { origin: "manual" as const }),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  };
}

function parseDelegationReceipt(value: unknown): EmployeeRuntimeDelegation["receipt"] | undefined {
  if (value == null) return undefined;
  try {
    const parsed = JSON.parse(String(value)) as EmployeeRuntimeDelegation["receipt"];
    return parsed && typeof parsed === "object" ? parsed : undefined;
  } catch { return undefined; }
}

function rowToDelegation(row: SqlRow): EmployeeRuntimeDelegation {
  let lineage: EmployeeRuntimeDelegation["lineage"] = { delegationId: String(row.id), rootDelegationId: String(row.id), parentDelegationId: null, hop: 1, employeePath: [] };
  let permissionCeiling: string[] = [];
  try { lineage = JSON.parse(String(row.lineage_json)) as EmployeeRuntimeDelegation["lineage"]; } catch { /* malformed retained rows stay bounded by the fallback */ }
  try { permissionCeiling = JSON.parse(String(row.permission_ceiling_json)) as string[]; } catch { /* malformed retained rows mean no authority */ }
  return {
    id: String(row.id), conversationId: String(row.conversation_id), parentExecutionId: String(row.parent_execution_id),
    childEmployeeId: String(row.child_employee_id), childConversationId: String(row.child_conversation_id),
    ...(row.child_execution_id != null ? { childExecutionId: String(row.child_execution_id) } : {}),
    status: row.status as EmployeeRuntimeDelegation["status"], task: String(row.task), lineage, permissionCeiling,
    ...(row.result != null ? { result: String(row.result) } : {}), ...(row.error != null ? { error: String(row.error) } : {}),
    ...(row.cancelled_at != null ? { cancelledAt: Number(row.cancelled_at) } : {}),
    ...(row.cancellation_reason != null ? { cancellationReason: String(row.cancellation_reason) } : {}),
    ...(parseDelegationReceipt(row.receipt_json) ? { receipt: parseDelegationReceipt(row.receipt_json) } : {}),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  };
}

function rowToExecution(row: SqlRow): EmployeeRuntimeExecution {
  return {
    id: String(row.id), conversationId: String(row.conversation_id), mode: row.mode as EmployeeRuntimeExecution["mode"],
    status: row.status as EmployeeRuntimeExecution["status"], checkpoint: String(row.checkpoint),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
    ...(row.error != null ? { error: String(row.error) } : {}),
    ...(row.error_code != null ? { code: row.error_code as EmployeeRuntimeErrorCode } : {}),
  };
}


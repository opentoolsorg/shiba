import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const databases: DatabaseSync[] = [];

export function closeSqliteStorages(): void {
  for (const database of databases.splice(0)) database.close();
}

/** Durable Object storage backed by an in-memory SQLite database, with a Map-backed kv. */
export function sqliteStorage(): DurableObjectStorage & { kvMap: Map<string, unknown> } {
  const database = new DatabaseSync(":memory:");
  databases.push(database);
  const kvMap = new Map<string, unknown>();
  return {
    kvMap,
    kv: {
      get: (key: string) => (kvMap.has(key) ? structuredClone(kvMap.get(key)) : undefined),
      put: (key: string, value: unknown) => void kvMap.set(key, structuredClone(value)),
      delete: (key: string) => kvMap.delete(key),
    },
    sql: {
      exec(query: string, ...values: SQLInputValue[]) {
        const statement = database.prepare(query);
        if (statement.columns().length) return statement.all(...values);
        statement.run(...values);
        return [];
      },
    },
    transactionSync<T>(callback: () => T): T {
      database.exec("BEGIN");
      try {
        const result = callback();
        database.exec("COMMIT");
        return result;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as DurableObjectStorage & { kvMap: Map<string, unknown> };
}

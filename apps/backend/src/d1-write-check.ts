/**
 * Do not use meta.changes for tables with triggers: D1 counts trigger-written
 * rows, including writes carried into later statements in the same batch.
 * Check the scoped row that proves the write succeeded instead.
 */
export async function rowExists(
  db: D1Database,
  sql: string,
  binds: unknown[],
): Promise<boolean> {
  return (await db.prepare(sql).bind(...binds).first()) !== null;
}

/** True when the statement changed exactly one row. Not for tables whose triggers write rows; see `rowExists`. */
export const changed = (result: D1Result | undefined) => Number(result?.meta?.changes ?? 0) === 1;

export async function d1TableExists(db: D1Database, table: string): Promise<boolean> {
  const row = await db.prepare(
    `SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`,
  ).bind(table).first<{ ok: number }>();
  return row?.ok === 1;
}

export async function d1SchemaMarkerApplied(db: D1Database, markerId: string): Promise<boolean> {
  if (!(await d1TableExists(db, "shiba_schema_markers"))) return false;
  const marker = await db.prepare(
    `SELECT 1 AS ok FROM shiba_schema_markers WHERE marker_id = ? LIMIT 1`,
  ).bind(markerId).first<{ ok: number }>();
  return marker?.ok === 1;
}

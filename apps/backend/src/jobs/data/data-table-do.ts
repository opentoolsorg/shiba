/**
 * One private database for one version of one uploaded file. The caller checks file access before
 * every call. The copy goes away 30 days after its last use, and when the file is deleted.
 */
import { DurableObject } from "cloudflare:workers";
import type { Env } from "../../env.js";
import { type Cell, decodeCsv, readTable, TableError, type TableInfo } from "./read-table.js";
import {
  currenciesSql,
  FILE_TABLE,
  refuseMixedTotal,
  refuseQuery,
  RESULT_ROW_LIMIT,
  resultSql,
  type TableQuery,
  usedCountSql,
  usedSampleSql,
} from "./table-query.js";

const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const SAMPLE_ROWS = 20;
/** A Durable Object statement takes at most 100 values. */
const MAX_BOUND_VALUES = 100;
export const MAX_TEXT_CHARS = 500;
/** The answer is saved as one database row, and that row has a size limit. */
const MAX_RESULT_CHARS = 400_000;

export interface QueryResult {
  columns: string[];
  rows: Cell[][];
  moreRows: boolean;
  usedRowCount: number;
  usedRows: Cell[][];
}
export type DescribeReply = { table: TableInfo } | { unusable: string };
/** `refused` tells the model what to change. */
export type AskReply = { result: QueryResult } | { refused: string };

class RollBack extends Error {}

const cell = (value: unknown): Cell => {
  if (typeof value === "string") return value.slice(0, MAX_TEXT_CHARS);
  if (typeof value !== "number") return null;
  // A sum of decimals can end in ...0000001. Six places are more than any export has.
  return Number.isInteger(value) ? value : Number(value.toFixed(6));
};

/** The first rows that fit. */
function rowsThatFit(rows: Cell[][]): Cell[][] {
  let size = 0;
  const end = rows.findIndex((row) => {
    size += JSON.stringify(row).length;
    return size > MAX_RESULT_CHARS;
  });
  return end === -1 ? rows : rows.slice(0, end);
}

export class DataTable extends DurableObject<Env> {
  private loading: Promise<DescribeReply> | null = null;

  /** Loads the file on first use. */
  async describe(r2Key: string): Promise<DescribeReply> {
    await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
    const table = await this.ctx.storage.get<TableInfo>("table");
    if (table) return { table };
    this.loading ??= this.load(r2Key).finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  async ask(query: TableQuery): Promise<AskReply> {
    const table = await this.ctx.storage.get<TableInfo>("table");
    if (!table) return { refused: "The table is not loaded." };
    const refused = refuseQuery(query, table);
    if (refused) return { refused };
    let result: QueryResult | null = null;
    let mixed: string | null = null;
    try {
      // The query only reads. The roll back is a second lock on the same door.
      this.ctx.storage.transactionSync(() => {
        const several = table.columns.filter(
          (column) =>
            column.mixedCurrency &&
            Number(this.ctx.storage.sql.exec(currenciesSql(query.filter, column.name)).toArray()[0]?.n ?? 0) > 1,
        );
        mixed = refuseMixedTotal(query, table, new Set(several.map((column) => column.name)));
        if (mixed) throw new RollBack();
        const rows = this.ctx.storage.sql.exec(resultSql(query)).toArray();
        const used = this.ctx.storage.sql.exec(usedCountSql(query.filter)).toArray();
        const sample = this.ctx.storage.sql.exec(usedSampleSql(query.filter, SAMPLE_ROWS)).toArray();
        const shown = rowsThatFit(rows.slice(0, RESULT_ROW_LIMIT).map((row) => Object.values(row).map(cell)));
        result = {
          columns: Object.keys(rows[0] ?? {}),
          rows: shown,
          moreRows: rows.length > shown.length,
          usedRowCount: Number(used[0]?.n ?? 0),
          usedRows: sample.map((row) => Object.values(row).map(cell)),
        };
        throw new RollBack();
      });
    } catch (error) {
      if (!(error instanceof RollBack)) return { refused: error instanceof Error ? error.message : "The query failed." };
    }
    return result ? { result } : { refused: mixed ?? "The query failed." };
  }

  async forget(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  override async alarm(): Promise<void> {
    await this.forget();
  }

  private async load(r2Key: string): Promise<DescribeReply> {
    const object = await this.env.FILES?.get(r2Key);
    if (!object) return { unusable: "This file is no longer in storage. Upload it again." };
    let read: ReturnType<typeof readTable>;
    try {
      read = readTable(decodeCsv(await object.arrayBuffer()));
    } catch (error) {
      if (error instanceof TableError) return { unusable: error.message };
      throw error;
    }
    const { rows, ...table } = read;
    const names = table.columns.map((column) => `"${column.name}"`);
    const { sql } = this.ctx.storage;
    this.ctx.storage.transactionSync(() => {
      sql.exec(`DROP TABLE IF EXISTS ${FILE_TABLE}`);
      sql.exec(
        `CREATE TABLE ${FILE_TABLE} (${table.columns.map((column, index) => `${names[index]} ${column.type === "number" ? "REAL" : "TEXT"}`).join(", ")})`,
      );
      const batch = Math.max(1, Math.floor(MAX_BOUND_VALUES / names.length));
      const one = `(${names.map(() => "?").join(",")})`;
      for (let start = 0; start < rows.length; start += batch) {
        const part = rows.slice(start, start + batch);
        sql.exec(`INSERT INTO ${FILE_TABLE} VALUES ${part.map(() => one).join(",")}`, ...part.flat());
      }
    });
    await this.ctx.storage.put("table", table);
    return { table };
  }
}

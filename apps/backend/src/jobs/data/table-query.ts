/**
 * Checks a query that a model wrote before the database runs it. A query reads one view, `used`,
 * which holds the rows its filter keeps. So the person can always see which rows an answer used.
 */
import type { TableInfo } from "./read-table.js";

/** The table that holds the file. A query may not name it, because it must read `used`. */
export const FILE_TABLE = "_file";
export const RESULT_ROW_LIMIT = 200;
/** Comparing each row of a larger table with every other row can run for minutes. */
const ROW_PAIRS_LIMIT = 2_000;

export interface TableQuery {
  /** A condition on the rows, or empty for all rows. */
  filter: string;
  query: string;
}

const CALLS = new Set(
  // Words that SQL puts before a bracket.
  `and as by case distinct else except exists filter from group having in intersect join like limit not on or order over
   partition select then union using values when where with between is all
   abs avg cast ceil ceiling coalesce count cume_dist date dense_rank first_value floor group_concat ifnull iif instr
   julianday lag last_value lead length lower ltrim max min mod nth_value ntile nullif percent_rank rank replace round
   row_number rtrim sign strftime substr substring sum total trim upper used`.split(/\s+/),
);
const QUOTED = /'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]/g;

/** Why a piece of SQL is refused, in words that help the model write it again. */
function unsafe(sql: string): string | null {
  if (/--|\/\*/.test(sql)) return "Do not write comments.";
  if (/_file\b|sqlite_|_cf_|pragma/i.test(sql)) return "Read only from the table named used.";
  if (/["`\]]\s*\(/.test(sql)) return "Do not quote function names.";
  const bare = sql.replace(QUOTED, " ");
  if (/['"`[\]]/.test(bare)) return "A quote is not closed.";
  if (bare.includes(";")) return "Write one statement with no semicolon.";
  let depth = 0;
  for (const character of bare) {
    if (character === "(") depth++;
    if (character === ")" && --depth < 0) break;
  }
  if (depth) return "The brackets do not match.";
  if (/\brecursive\b/i.test(bare)) return "Do not use a recursive query.";
  for (const call of bare.matchAll(/([a-z_][a-z0-9_]*)\s*\(/gi)) {
    const name = call[1]!.toLowerCase();
    // A named subquery can list its columns: with t(a, b) as (...).
    if (!CALLS.has(name) && !new RegExp(`\\b${name}\\s*\\([^()]*\\)\\s*as\\s*\\(`, "i").test(bare))
      return `The function ${name} is not available.`;
  }
  return null;
}

const mentions = (sql: string, column: string) => new RegExp(`(?<![a-z0-9_])"?${column}"?(?![a-z0-9_])`, "i").test(sql);
const withoutText = (sql: string) => sql.replace(/'(?:[^']|'')*'/g, " ");

/** Whether a select that reads the rows also drops some of them, so the rows shown would be wrong. */
function dropsRows(bare: string): boolean {
  const open = [""];
  const parts: string[] = [];
  for (const character of bare) {
    if (character === "(") open.push("");
    else if (character === ")") parts.push(open.pop() ?? "");
    else open[open.length - 1] += character;
  }
  return [...parts, ...open]
    .flatMap((part) => part.split(/\b(?:union|intersect|except)\b/i))
    .some((part) => /\bfrom\b[\s\S]*\bused\b[\s\S]*\bwhere\b/i.test(part));
}

export function refuseQuery({ filter, query }: TableQuery, table: TableInfo): string | null {
  const problem = unsafe(filter) ?? unsafe(query);
  if (problem) return problem;
  if (/\bselect\b/i.test(filter)) return "The filter is a condition on one row. It cannot hold a select.";
  const bare = withoutText(query);
  if (!/^\s*(?:select|with)\b/i.test(bare)) return "Start the query with select.";
  if (!/\bused\b/i.test(bare)) return "Read from the table named used.";
  if (dropsRows(bare)) return "Put the condition on the rows in the filter, not in the query.";
  if (table.rowCount > ROW_PAIRS_LIMIT && /\bjoin\b|\bfrom\s+\w+(?:\s+(?:as\s+)?\w+)?\s*,/i.test(bare))
    return "This table is too large to join to itself. Use group by.";
  // A subquery that names a column of the outer query runs once for each row.
  if (table.rowCount > ROW_PAIRS_LIMIT && [...bare.matchAll(/\bfrom\s+used\b/gi)].length > 1 && /[a-z_]\w*\.[a-z_]/i.test(bare))
    return "This table is too large for a subquery on each row. Do not write table names before column names.";

  // SQLite adds words as zero, so a total of a text column looks right and is wrong.
  for (const column of table.columns)
    if (
      column.type === "text" &&
      new RegExp(`\\b(?:sum|avg|total)\\s*\\(\\s*(?:distinct\\s+)?(?:used\\.)?"?${column.name}"?\\s*\\)`, "i").test(bare)
    )
      return `The column ${column.name} holds text, so it has no total.`;

  return null;
}

/**
 * Refuses a total that adds two currencies. `several` names the currency columns that still hold
 * more than one currency in the rows that the filter keeps, so the check does not guess from the SQL.
 */
export function refuseMixedTotal({ query }: TableQuery, table: TableInfo, several: ReadonlySet<string>): string | null {
  const bare = withoutText(query);
  if (!/\b(?:sum|avg|total|min|max)\s*\(/i.test(bare)) return null;
  // With one select and no window, each total belongs to one group. A second step could add the groups.
  const oneStep = (bare.match(/\bselect\b/gi) ?? []).length === 1 && !/\bover\b/i.test(bare);
  const grouped = /\bgroup\s+by\b([\s\S]*?)(?=\bhaving\b|\border\s+by\b|\blimit\b|$)/i.exec(bare)?.[1] ?? "";
  const terms = new Set(grouped.split(",").map((term) => term.trim().replace(/^used\./i, "").replace(/"/g, "").toLowerCase()));
  const separated = ({ name }: { name: string }) => !several.has(name) || (oneStep && terms.has(name.toLowerCase()));

  const currencies = table.columns.filter((column) => column.mixedCurrency);
  const ofFile = currencies.filter((column) => !column.currencyOf);
  const missing = currencies.filter((column) => column.currencyOf && mentions(bare, column.currencyOf) && !separated(column));
  if (ofFile.length && !ofFile.some(separated)) missing.push(...ofFile);
  if (!missing.length) return null;
  const names = missing.map((column) => column.name).join(" and ");
  return `These rows have more than one currency. Write one select with no window and group by ${names}, or keep one currency in the filter. Never add two currencies.`;
}

const view = (filter: string) =>
  `WITH used AS (SELECT * FROM ${FILE_TABLE}${filter.trim() ? ` WHERE (${filter})` : ""})`;

export const resultSql = ({ filter, query }: TableQuery) =>
  `${view(filter)} SELECT * FROM (${query}) LIMIT ${RESULT_ROW_LIMIT + 1}`;
export const usedCountSql = (filter: string) => `${view(filter)} SELECT COUNT(*) AS n FROM used`;
export const currenciesSql = (filter: string, column: string) => `${view(filter)} SELECT COUNT(DISTINCT "${column}") AS n FROM used`;
export const usedSampleSql = (filter: string, limit: number) => `${view(filter)} SELECT * FROM used LIMIT ${limit}`;

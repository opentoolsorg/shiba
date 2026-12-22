/**
 * SEO, first step: an export from Google Search Console becomes a short list of pages to refresh.
 * Code and the database do all the work, so no AI model sees the file.
 */
import type { KnowledgeFile, SearchNumbers, SeoRefreshResult } from "@shiba/shared";
import type { Env } from "../../env.js";
import { openTable } from "../data/data-question.js";
import { MAX_TEXT_CHARS } from "../data/data-table-do.js";
import type { Cell, TableColumn, TableInfo } from "../data/read-table.js";
import { JobError } from "../job-model.js";

const PAGE_LIMIT = 25;
const METRICS = ["clicks", "impressions", "position"] as const;
type Metric = (typeof METRICS)[number];

const BEFORE = /previous|prior|before|last year|year ago|same period/i;
const NEED = "This file needs a page column and a clicks column. In Search Console, export the Performance report and use the file Pages.csv. The column names must be in English.";

/** The first day in a header, once with the month first and once with the day first. */
function firstDays(label: string): number[] {
  const [, a = "", b = "", c = ""] = /(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})/.exec(label) ?? [];
  if (!a) return [];
  const day = (year: string, month: string, date: string) =>
    Number(month) > 12 ? Number.NaN : Date.UTC(Number(year.length === 2 ? `20${year}` : year), Number(month) - 1, Number(date));
  return a.length === 4 ? [day(a, b, c)] : [day(c, a, b), day(c, b, a)];
}
/** Below zero when `a` is the newer period. Zero keeps the order of the file, where the newer one is first. */
function newerFirst(a: TableColumn, b: TableColumn): number {
  const words = Number(BEFORE.test(a.label)) - Number(BEFORE.test(b.label));
  if (words) return words;
  const [one, two] = [firstDays(a.label), firstDays(b.label)];
  const orders = new Set(one.flatMap((day, index) => { const gap = (two[index] ?? Number.NaN) - day; return Number.isNaN(gap) ? [] : [Math.sign(gap)]; }));
  return orders.size === 1 ? [...orders][0]! : 0;
}
/** The columns of one metric, with the newer period first. */
function periods(table: TableInfo, metric: Metric): TableColumn[] {
  return table.columns.filter(({ label, type }) => type === "number" && new RegExp(`(?:^|\\s)${metric}$`, "i").test(label.trim())).sort(newerFirst);
}

const periodOf = (column: TableColumn, metric: Metric) => column.label.trim().slice(0, -metric.length).trim();
const periodName = (column: TableColumn) => periodOf(column, "clicks") || "This period";

export async function runSeoRefresh({ env, file, r2Key }: { env: Env; file: KnowledgeFile; r2Key: string }): Promise<SeoRefreshResult> {
  const { store, table } = await openTable(env, file, r2Key);
  const page = table.columns.find(({ label, type }) => type === "text" && /^(?:top )?(?:pages?|urls?|landing pages?)$/i.test(label.trim()));
  if (!page && table.columns.some(({ label }) => /^(?:top )?quer(?:y|ies)$/i.test(label.trim())))
    throw new JobError("This file lists search phrases, not pages. Use the file Pages.csv from the same export.", 422);
  const columns = Object.fromEntries(METRICS.map((metric) => [metric, periods(table, metric)])) as Record<Metric, TableColumn[]>;
  if (!page || !columns.clicks.length) throw new JobError(NEED, 422);
  if (columns.clicks.length > 2) throw new JobError("This file has more than two periods. Export the report again with two.", 422);

  const compared = columns.clicks.length === 2;
  // A metric counts only when it has the same periods as the clicks.
  const used = METRICS.filter(
    (metric) =>
      columns[metric].length === columns.clicks.length &&
      columns[metric].every((column, at) => periodOf(column, metric) === periodOf(columns.clicks[at]!, "clicks")),
  );
  const name = (metric: Metric, at: 0 | 1) => columns[metric][at]!.name;
  const notes = [...table.notes];
  let filter: string;
  let order: string;
  if (compared) {
    filter = `COALESCE(${name("clicks", 1)}, 0) > COALESCE(${name("clicks", 0)}, 0)`;
    order = `COALESCE(${name("clicks", 1)}, 0) - COALESCE(${name("clicks", 0)}, 0) DESC`;
  } else {
    if (used.length < METRICS.length)
      throw new JobError("This file has one period, so it needs clicks, impressions and position. You can also export with Compare on.", 422);
    filter = `${name("position", 0)} >= 4 AND ${name("position", 0)} <= 20 AND ${name("impressions", 0)} > 0`;
    order = `${name("impressions", 0)} DESC`;
    notes.push("This export has one period, so Shiba cannot see which pages lost clicks. Turn on Compare in Search Console before you export.");
  }

  const wanted = ([0, ...(compared ? [1] : [])] as (0 | 1)[]).flatMap((at) =>
    used.map((metric) => ({ at, metric })),
  );
  // The table cuts a long text, and a cut address opens another page or none.
  const ask = async (length: string, query: string) => {
    const reply = await store.ask({
      filter: `(${filter}) AND LENGTH(${page.name}) ${length} ${MAX_TEXT_CHARS}`,
      query,
    });
    if ("refused" in reply) throw new Error(`Search export query refused: ${reply.refused}`);
    return reply.result;
  };
  const { rows, usedRowCount } = await ask(
    "<",
    `SELECT ${[page.name, ...wanted.map(({ at, metric }) => name(metric, at))].join(", ")} FROM used ORDER BY ${order} LIMIT ${PAGE_LIMIT + 1}`,
  );
  if ((await ask(">=", "SELECT COUNT(*) FROM used")).usedRowCount)
    notes.push(`Shiba left out pages with an address of ${MAX_TEXT_CHARS} characters or more.`);
  const numbers = (row: Cell[], at: 0 | 1): SearchNumbers => {
    const read = (metric: Metric) => {
      const index = wanted.findIndex((item) => item.at === at && item.metric === metric);
      const value = index === -1 ? null : row[index + 1];
      return typeof value === "number" ? value : null;
    };
    // A page that nobody saw has no position, and an export writes that as zero.
    return { clicks: read("clicks") ?? 0, impressions: read("impressions"), position: read("position") || null };
  };
  if (usedRowCount > PAGE_LIMIT) notes.push(`The list shows the first ${PAGE_LIMIT} of ${usedRowCount.toLocaleString("en-US")} pages.`);
  return {
    kind: "seo_refresh",
    file: { id: file.id, name: file.name, rowCount: table.rowCount, uploadedAt: file.updatedAt },
    periods: compared ? { now: periodName(columns.clicks[0]!), before: periodName(columns.clicks[1]!) } : null,
    pages: rows.slice(0, PAGE_LIMIT).map((row) => ({ url: String(row[0] ?? ""), now: numbers(row, 0), before: compared ? numbers(row, 1) : null })),
    notes,
  };
}

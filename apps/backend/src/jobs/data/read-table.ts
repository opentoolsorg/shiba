/**
 * Reads a CSV export into typed columns, so a database can do the maths. Exports differ a lot,
 * so each guess here is either safe or reported to the person as a note.
 */
import Papa from "papaparse";

export const MAX_TABLE_ROWS = 200_000;
/** A Durable Object table allows 100 columns, and a mixed-currency column needs a second one. */
export const MAX_TABLE_COLUMNS = 50;

export type Cell = string | number | null;
export type ColumnType = "text" | "number" | "date";
export interface TableColumn {
  /** Safe name for the query. */
  name: string;
  /** The header as it is in the file. */
  label: string;
  type: ColumnType;
  /** The one currency or percent sign that every value in the column has. */
  unit: string | null;
  empty: number;
  /** All values of a text column that has only a few, or null. */
  values: string[] | null;
  /** First and last day of a date column. */
  range: [string, string] | null;
  /** Holds a currency for each row, and there is more than one. */
  mixedCurrency: boolean;
  /** Set when Shiba took the currency out of this amount column. */
  currencyOf: string | null;
}
export interface TableInfo {
  columns: TableColumn[];
  rowCount: number;
  /** Plain words on what the file has that can change an answer. */
  notes: string[];
}
export interface ReadTable extends TableInfo {
  rows: Cell[][];
}

/** The file cannot be used. The message is for the person. */
export class TableError extends Error {}

const NO_VALUE = new Set(["", "-", "–", "—", "n/a", "na", "null", "none", "#n/a"]);
/** At least this share of the values must fit before a column gets a type. */
const TYPE_SHARE = 0.9;
const FEW_VALUES = 12;
const FEW_VALUES_MAX_CHARS = 40;
const TOTAL_ROW = /^(?:grand |sub)?totals?\s*(?::.*)?$/i;
/** Values in these columns are names, not amounts, even when they are digits. */
const NAME_COLUMN = /(?:^|_)(?:id|code|zip|postcode|pincode|phone|mobile|sku)$/;
const SQL_WORDS = new Set(
  "all and as asc between by case cast check current_date date default delete desc distinct else end exists false filter from full group having in index inner insert into is join key left like limit not null of offset on or order outer over partition primary references right row rows select set table then to true union unique update used using values when where window with".split(
    " ",
  ),
);

const CURRENCY_CODES = new Set(
  "AED AUD BRL CAD CHF CNY DKK EUR GBP HKD IDR ILS INR JPY KRW MXN MYR NOK NZD PHP PLN SAR SEK SGD THB TRY USD VND ZAR".split(
    " ",
  ),
);
const CURRENCY = "US\\$|A\\$|C\\$|R\\$|[$€£¥₹]|Rs\\.?|[A-Z]{3}";
const MONEY_BEFORE = new RegExp(`^(${CURRENCY})\\s*(.+)$`);
const MONEY_AFTER = new RegExp(`^(.+?)\\s*(${CURRENCY})$`);
const ENGLISH_NUMBER = /^(?:\d{1,3}(?:,\d{2,3})*,\d{3}|\d+)(?:\.\d+)?$|^\.\d+$/;
const EUROPEAN_NUMBER = /^(?:\d{1,3}(?:[.\s]\d{3})+|\d+)(?:,\d+)?$/;

interface Amount {
  value: number;
  unit: string | null;
}

function readAmount(cell: string, european: boolean): Amount | null {
  let text = cell.replace(/[\u00a0\u202f]/g, " ").replace(/[\u2212\u2013]/g, "-").trim();
  let negative = false;
  let unit: string | null = null;
  const takeSign = () => {
    const signed = /^([+-])\s*(.+)$/.exec(text);
    if (!signed) return;
    negative ||= signed[1] === "-";
    text = signed[2]!;
  };
  if (/^\(.+\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  takeSign();
  const before = MONEY_BEFORE.exec(text);
  const after = before ? null : MONEY_AFTER.exec(text);
  const sign = before?.[1] ?? after?.[2];
  if (sign) {
    if (/^[A-Z]{3}$/.test(sign) && !CURRENCY_CODES.has(sign)) return null;
    unit = sign.startsWith("Rs") ? "₹" : sign;
    text = (before?.[2] ?? after?.[1])!.trim();
    takeSign();
  } else if (text.endsWith("%")) {
    unit = "%";
    text = text.slice(0, -1).trim();
  }
  if (!(european ? EUROPEAN_NUMBER : ENGLISH_NUMBER).test(text)) return null;
  const plain = european ? text.replace(/[.\s]/g, "").replace(",", ".") : text.replaceAll(",", "");
  const value = Number(plain);
  // A longer run of digits is an account or card number, and a float would change it.
  if (!Number.isFinite(value) || plain.replace(/\D/g, "").length > 15) return null;
  return { value: negative ? -value : value, unit };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
type DateOrder = "dmy" | "mdy";
const NUMERIC_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:[ ,T]+\d{1,2}:\d{2}.*)?$/;

function isoDay(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day && year >= 1900 && year < 2200
    ? date.toISOString().slice(0, 10)
    : null;
}

function readDay(cell: string, order: DateOrder | null): string | null {
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(cell);
  if (iso) return isoDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const numeric = NUMERIC_DATE.exec(cell);
  if (numeric) {
    if (!order) return null;
    const year = Number(numeric[3]) + (numeric[3]!.length === 2 ? 2000 : 0);
    const [first, second] = [Number(numeric[1]), Number(numeric[2])];
    return order === "dmy" ? isoDay(year, second, first) : isoDay(year, first, second);
  }
  const named =
    /^(?<day>\d{1,2})(?:st|nd|rd|th)?[ -](?<month>[a-z]{3,9})\.?[ ,-]+(?<year>\d{4})\b/i.exec(cell) ??
    /^(?<month>[a-z]{3,9})\.? (?<day>\d{1,2})(?:st|nd|rd|th)?,? (?<year>\d{4})\b/i.exec(cell);
  if (!named?.groups) return null;
  const month = MONTHS.indexOf(named.groups.month!.slice(0, 3).toLowerCase()) + 1;
  return month ? isoDay(Number(named.groups.year), month, Number(named.groups.day)) : null;
}

/** Day or month first: one value above 12 settles it for the whole column. */
function dateOrder(cells: string[]): DateOrder | "unclear" | null {
  let first = 0;
  let second = 0;
  for (const cell of cells) {
    const numeric = NUMERIC_DATE.exec(cell);
    if (!numeric) continue;
    first = Math.max(first, Number(numeric[1]));
    second = Math.max(second, Number(numeric[2]));
  }
  if (!first) return null;
  if (first > 12 === second > 12) return "unclear";
  return first > 12 ? "dmy" : "mdy";
}

function columnName(label: string, index: number, taken: Set<string>): string {
  let base = label
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  if (!base) base = `column_${index + 1}`;
  if (/^\d/.test(base)) base = `c_${base}`;
  if (SQL_WORDS.has(base)) base = `${base}_value`;
  let name = base;
  for (let copy = 2; taken.has(name); copy++) name = `${base}_${copy}`;
  taken.add(name);
  return name;
}

const count = (many: number, one: string, more: string) => `${many.toLocaleString("en-US")} ${many === 1 ? one : more}`;

interface TypedColumn {
  type: ColumnType;
  cells: Cell[];
  units: (string | null)[];
  unread: number;
  note?: string;
}

function typeColumn(name: string, label: string, raw: string[]): TypedColumn {
  const text = (note?: string): TypedColumn => ({
    type: "text",
    cells: raw.map((cell) => cell || null),
    units: [],
    unread: 0,
    ...(note ? { note } : {}),
  });
  const filled = raw.filter((cell) => !NO_VALUE.has(cell.toLowerCase()));
  if (!filled.length) return text();
  const enough = (matches: number) => matches >= filled.length * TYPE_SHARE;

  const order = dateOrder(filled);
  if (order === "unclear" && enough(filled.filter((cell) => NUMERIC_DATE.test(cell)).length))
    return text(`The dates in “${label}” can be read day first or month first, so Shiba does not use them as dates.`);
  const days = raw.map((cell) => readDay(cell, order === "unclear" ? null : order));
  const dayCount = days.filter((day) => day !== null).length;
  if (enough(dayCount)) return { type: "date", cells: days, units: [], unread: filled.length - dayCount };

  // 007 and 0123 are names. Turning them into numbers would lose the zeros.
  if (NAME_COLUMN.test(name) || filled.some((cell) => /^0\d/.test(cell))) return text();
  const english = raw.map((cell) => readAmount(cell, false));
  const european = raw.map((cell) => readAmount(cell, true));
  const matches = (amounts: (Amount | null)[]) => amounts.filter((amount) => amount !== null).length;
  const amounts = matches(european) > matches(english) ? european : english;
  const unread = filled.length - matches(amounts);
  if (!enough(matches(amounts))) return text();
  // Whole numbers beside words are a list of names such as 1001, 1002, A12.
  if (unread && !filled.some((cell) => /[^\d]/.test(cell) && readAmount(cell, amounts === european))) return text();
  return {
    type: "number",
    cells: amounts.map((amount) => amount?.value ?? null),
    units: amounts.map((amount) => amount?.unit ?? null),
    unread,
  };
}

/** Title lines above the headers have one cell. The headers are the first line with more. */
function headerIndex(lines: string[][]): number {
  const filled = (line: string[]) => line.filter((cell) => cell.trim()).length;
  const wide = lines.slice(0, 15).findIndex((line) => filled(line) > 1);
  return wide === -1 ? 0 : wide;
}

export function readTable(csv: string): ReadTable {
  const parsed = Papa.parse<string[]>(csv, { delimiter: "", skipEmptyLines: "greedy" });
  const header = headerIndex(parsed.data);
  const labels = (parsed.data[header] ?? []).map((cell) => cell.trim());
  while (labels.length && !labels.at(-1)) labels.pop();
  const width = labels.length;
  if (!width) throw new TableError("This file has no table that Shiba can read.");
  if (width > MAX_TABLE_COLUMNS)
    throw new TableError(`This file has ${width} columns. The limit is ${MAX_TABLE_COLUMNS}.`);

  const notes: string[] = [];
  const lines: string[][] = [];
  let totals = 0;
  let uneven = 0;
  let copies = 0;
  const seen = new Set<string>();
  for (const line of parsed.data.slice(header + 1)) {
    const cells = line.map((cell) => cell.trim());
    if (TOTAL_ROW.test(cells.find(Boolean) ?? "")) {
      totals++;
      continue;
    }
    if (cells.length < width || cells.slice(width).some(Boolean)) uneven++;
    const row = Array.from({ length: width }, (_, index) => cells[index] ?? "");
    const key = JSON.stringify(row);
    if (seen.has(key)) copies++;
    seen.add(key);
    lines.push(row);
  }
  if (!lines.length) throw new TableError("This file has headers but no rows.");
  if (lines.length > MAX_TABLE_ROWS)
    throw new TableError(
      `This file has ${lines.length.toLocaleString("en-US")} rows. The limit is ${MAX_TABLE_ROWS.toLocaleString("en-US")}. Export a shorter period.`,
    );
  if (uneven || parsed.errors.some((error) => error.type === "Quotes"))
    notes.push(
      `The file may be incomplete: ${uneven ? `${count(uneven, "row does", "rows do")} not match the headers` : "a quote mark is not closed"}.`,
    );
  if (copies) notes.push(`${count(copies, "row is an exact copy", "rows are exact copies")} of another row. Shiba counts every row.`);
  if (totals) notes.push(`Shiba left out ${count(totals, "total row", "total rows")}, so nothing is counted twice.`);

  const columns: TableColumn[] = [];
  const data: Cell[][] = [];
  const taken = new Set<string>();
  const names = labels.map((label, index) => columnName(label, index, taken));
  labels.forEach((rawLabel, index) => {
    const label = rawLabel || `Column ${index + 1}`;
    const name = names[index]!;
    const typed = typeColumn(name, label, lines.map((line) => line[index]!));
    if (typed.note) notes.push(typed.note);
    if (typed.unread)
      notes.push(
        `${count(typed.unread, "value", "values")} in “${label}” ${typed.unread === 1 ? "is not a" : "are not"} ${typed.type}${typed.unread === 1 ? "" : "s"}, so Shiba left ${typed.unread === 1 ? "it" : "them"} out.`,
      );
    // A zero often has no sign beside signed amounts, and it changes no sum.
    const units = new Set(typed.units.filter((_, row) => typed.cells[row]));
    const mixed = units.size > 1 && [...units].some((unit) => unit && unit !== "%");
    const column: TableColumn = {
      name,
      label,
      type: typed.type,
      unit: units.size === 1 ? [...units][0]! : null,
      empty: typed.cells.filter((cell) => cell === null).length,
      values: null,
      range: null,
      mixedCurrency: false,
      currencyOf: null,
    };
    const distinct = new Set(typed.cells.filter((cell) => cell !== null));
    if (typed.type === "text") {
      const few = [...distinct] as string[];
      if (few.length <= FEW_VALUES && few.every((value) => value.length <= FEW_VALUES_MAX_CHARS)) {
        column.values = few.sort();
        column.mixedCurrency = few.length > 1 && few.every((value) => CURRENCY_CODES.has(value.toUpperCase()));
      }
    } else if (typed.type === "date") {
      const days = ([...distinct] as string[]).sort();
      column.range = [days[0]!, days.at(-1)!];
    }
    columns.push(column);
    data.push(typed.cells);
    if (mixed) {
      const cells = typed.units.map((unit, row) => (typed.cells[row] === null ? null : (unit ?? "not given")));
      columns.push({
        name: columnName(`${name}_currency`, index, taken),
        label: `${label}: currency`,
        type: "text",
        unit: null,
        empty: cells.filter((cell) => cell === null).length,
        values: [...new Set(cells.filter((cell) => cell !== null))].sort(),
        range: null,
        mixedCurrency: true,
        currencyOf: name,
      });
      data.push(cells);
    }
  });
  return {
    columns,
    rowCount: lines.length,
    notes,
    rows: lines.map((_, row) => data.map((cells) => cells[row]!)),
  };
}

/** Exports come as UTF-8, UTF-16 with a mark, or an older Windows code page. */
export function decodeCsv(bytes: ArrayBuffer): string {
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (head[0] === 0xff && head[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (head[0] === 0xfe && head[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

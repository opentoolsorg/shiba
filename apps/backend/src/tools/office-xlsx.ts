import { z } from "zod";
import {
  REL, XML_DECLARATION, appPropertiesXml, contentTypesXml, corePropertiesXml, relationshipsXml,
  rootRelationshipsXml, xmlText, zipPackage,
} from "./office-xml.js";

/** Minimal SpreadsheetML writer: typed cells, live formulas, per-column formats and widths, a styled header row. */

export const MAX_SHEETS = 12;
export const MAX_SHEET_ROWS = 5000;
export const MAX_SHEET_COLUMNS = 60;
export const MAX_SPREADSHEET_CELLS = 60_000;

const oneLine = (value: string) => ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
const noControl = (value: string) => ![...value].some((char) => { const code = char.charCodeAt(0); return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127; });

/**
 * Formulas run on the reader's machine, so anything that reaches outside the
 * workbook is refused: DDE (`|`), external workbook links (`[`), and functions
 * that fetch, link, or call code.
 */
const BLOCKED_FUNCTIONS = /\b(WEBSERVICE|FILTERXML|HYPERLINK|CALL|REGISTER(\.ID)?|EXEC|RTD|DDE|IMPORTDATA|IMPORTXML|IMPORTHTML|IMPORTRANGE|IMPORTFEED|IMAGE|INFO|CELL)\s*\(/i;
export function formulaProblem(formula: string): string | null {
  if (formula.includes("|") || formula.includes("[")) return "Formulas cannot link to other files or programs.";
  if (BLOCKED_FUNCTIONS.test(formula)) return "Formulas cannot use functions that fetch, link, or run outside the workbook.";
  return null;
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Write dates as YYYY-MM-DD.").refine((value) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) && date.getUTCFullYear() >= 1900;
}, "Use a real calendar date from 1900 on.");

export const cellSchema = z.union([
  z.string().max(32_767).refine(noControl, "Cells cannot contain control characters."),
  z.number().finite(),
  z.boolean(),
  z.null(),
  z.object({
    formula: z.string().trim().min(1).max(2000).refine(oneLine, "Write each formula on one line.")
      .transform((value) => value.replace(/^=+/, ""))
      .superRefine((value, context) => { const problem = formulaProblem(value); if (problem) context.addIssue({ code: "custom", message: problem }); })
      .describe("An Excel formula such as SUM(B2:B9) or B2*C2; the leading = is optional."),
  }).strict(),
  z.object({ date: isoDate }).strict(),
]);
export type SheetCell = z.infer<typeof cellSchema>;

export const CURRENCY_SYMBOLS = { USD: "$", EUR: "€", GBP: "£", INR: "₹", JPY: "¥" } as const;
const columnSchema = z.object({
  width: z.number().min(2).max(120).optional().describe("Width in characters; omitted widths fit the content."),
  format: z.enum(["general", "integer", "decimal", "percent", "currency", "date", "text"]).optional()
    .describe("Number format for the column's cells below the header. percent expects fractions: 0.25 shows as 25.00%."),
  currency: z.enum(Object.keys(CURRENCY_SYMBOLS) as [keyof typeof CURRENCY_SYMBOLS, ...Array<keyof typeof CURRENCY_SYMBOLS>]).optional()
    .describe("Currency symbol for format currency; USD when omitted."),
}).strict();

const sheetName = z.string().trim().min(1).max(31, "Sheet names have at most 31 characters.")
  .refine((value) => !/[[\]:*?/\\']/.test(value) && oneLine(value), "Sheet names cannot contain [ ] : * ? / \\ or '.")
  .refine((value) => value.toLowerCase() !== "history", "\"History\" is reserved by Excel.");

export const sheetSchema = z.object({
  name: sheetName,
  header: z.array(z.string().max(200).refine(oneLine, "Use one-line headers.")).max(MAX_SHEET_COLUMNS).optional()
    .describe("Column headings written as a styled, frozen row 1; data rows then start at row 2."),
  columns: z.array(columnSchema).max(MAX_SHEET_COLUMNS).optional().describe("Per-column settings, left to right."),
  rows: z.array(z.array(cellSchema).max(MAX_SHEET_COLUMNS)).max(MAX_SHEET_ROWS)
    .describe("Data rows, top to bottom. Cells: text, number, true/false, null for empty, {\"formula\":\"SUM(B2:B9)\"}, or {\"date\":\"2026-01-31\"}."),
}).strict();
export type SheetInput = z.infer<typeof sheetSchema>;

export function checkSheets(sheets: readonly SheetInput[], context: z.RefinementCtx) {
  const seen = new Set<string>();
  for (const sheet of sheets) {
    const key = sheet.name.toLowerCase();
    if (seen.has(key)) context.addIssue({ code: "custom", message: `Use a different name for each sheet ("${sheet.name}" repeats).` });
    seen.add(key);
  }
  const cells = sheets.reduce((sum, sheet) => sum + (sheet.header?.length ?? 0) + sheet.rows.reduce((rows, row) => rows + row.length, 0), 0);
  if (cells > MAX_SPREADSHEET_CELLS) context.addIssue({ code: "custom", message: `Keep the workbook under ${MAX_SPREADSHEET_CELLS.toLocaleString("en")} cells.` });
}

export function columnLetter(index: number): string {
  let name = "";
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
  return name;
}

/** Days since Excel's 1900 epoch (with its leap-year quirk folded into the 1899-12-30 base). */
export function excelDateSerial(iso: string): number {
  return Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

const CURRENCIES = Object.keys(CURRENCY_SYMBOLS) as Array<keyof typeof CURRENCY_SYMBOLS>;
/** cellXfs indexes; currency styles follow in CURRENCIES order. */
const STYLE = { general: 0, header: 1, date: 2, integer: 3, decimal: 4, percent: 5, text: 6, currency: 7 } as const;

function stylesXml(): string {
  const currencyFormats = CURRENCIES.map((code, index) => {
    const symbol = xmlText(`"${CURRENCY_SYMBOLS[code]}"`);
    return `<numFmt numFmtId="${164 + index}" formatCode="${symbol}#,##0${code === "JPY" ? "" : ".00"}"/>`;
  }).join("");
  const xf = (numFmtId: number, extra = "") => `<xf numFmtId="${numFmtId}" fontId="0" fillId="0" borderId="0" xfId="0"${numFmtId ? ` applyNumberFormat="1"` : ""}${extra}/>`;
  const cellXfs = [
    xf(0),
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>`,
    xf(14), xf(3), xf(4), xf(10), xf(49),
    ...CURRENCIES.map((_, index) => xf(164 + index)),
  ];
  return `${XML_DECLARATION}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="${CURRENCIES.length}">${currencyFormats}</numFmts>` +
    `<fonts count="2"><font><sz val="11"/><color rgb="FF0A0A0A"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font></fonts>` +
    `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF3B32E8"/><bgColor indexed="64"/></patternFill></fill></fills>` +
    `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF2A1AA8"/></bottom><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="${cellXfs.length}">${cellXfs.join("")}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    "</styleSheet>";
}

function columnStyle(column: z.infer<typeof columnSchema> | undefined): number {
  const format = column?.format ?? "general";
  return format === "currency" ? STYLE.currency + CURRENCIES.indexOf(column?.currency ?? "USD") : STYLE[format];
}

function displayLength(cell: SheetCell): number {
  if (cell === null) return 0;
  if (typeof cell === "string") return Math.max(...cell.split("\n").map((line) => line.length));
  if (typeof cell === "number") return String(cell).length + 3;
  if (typeof cell === "boolean") return 5;
  return 12;
}

function cellXml(reference: string, cell: SheetCell, style: number): string {
  const s = style ? ` s="${style}"` : "";
  if (cell === null) return "";
  if (typeof cell === "string") return `<c r="${reference}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlText(cell)}</t></is></c>`;
  if (typeof cell === "number") return `<c r="${reference}"${s}><v>${cell}</v></c>`;
  if (typeof cell === "boolean") return `<c r="${reference}"${s} t="b"><v>${cell ? 1 : 0}</v></c>`;
  if ("formula" in cell) return `<c r="${reference}"${s}><f>${xmlText(cell.formula)}</f></c>`;
  return `<c r="${reference}" s="${STYLE.date}"><v>${excelDateSerial(cell.date)}</v></c>`;
}

function worksheetXml(sheet: SheetInput, selected: boolean): string {
  const header = sheet.header?.length ? sheet.header : null;
  const offset = header ? 1 : 0;
  const width = Math.max(header?.length ?? 0, sheet.columns?.length ?? 0, ...sheet.rows.map((row) => row.length), 1);
  const rows: string[] = [];
  if (header) rows.push(`<row r="1">${header.map((value, index) => cellXml(`${columnLetter(index)}1`, value, STYLE.header)).join("")}</row>`);
  sheet.rows.forEach((row, rowIndex) => {
    const number = rowIndex + 1 + offset;
    const cells = row.map((cell, index) => cellXml(`${columnLetter(index)}${number}`, cell, columnStyle(sheet.columns?.[index]))).join("");
    if (cells) rows.push(`<row r="${number}">${cells}</row>`);
  });
  const lastRow = Math.max(sheet.rows.length + offset, 1);
  const cols = Array.from({ length: width }, (_, index) => {
    const fixed = sheet.columns?.[index]?.width;
    const measured = Math.max(displayLength(header?.[index] ?? null), ...sheet.rows.map((row) => displayLength(row[index] ?? null)));
    const chars = fixed ?? Math.min(60, Math.max(8, measured + 2));
    return `<col min="${index + 1}" max="${index + 1}" width="${chars}" customWidth="1"/>`;
  }).join("");
  const pane = header ? `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>` : "";
  return `${XML_DECLARATION}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<dimension ref="A1:${columnLetter(width - 1)}${lastRow}"/>` +
    `<sheetViews><sheetView${selected ? ` tabSelected="1"` : ""} workbookViewId="0">${pane}</sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols>` +
    (rows.length ? `<sheetData>${rows.join("")}</sheetData>` : "<sheetData/>") +
    `<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;
}

/** Builds the .xlsx bytes. Formulas carry no cached value and Excel recalculates every one on open. */
export function buildXlsx(input: { title: string; sheets: readonly SheetInput[] }, created = new Date()): Uint8Array<ArrayBuffer> {
  const sheets = input.sheets;
  const overrides: Record<string, string> = {
    "/xl/workbook.xml": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
    "/xl/styles.xml": "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml",
    "/docProps/core.xml": "application/vnd.openxmlformats-package.core-properties+xml",
    "/docProps/app.xml": "application/vnd.openxmlformats-officedocument.extended-properties+xml",
  };
  sheets.forEach((_, index) => { overrides[`/xl/worksheets/sheet${index + 1}.xml`] = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"; });
  const workbook = `${XML_DECLARATION}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<bookViews><workbookView activeTab="0"/></bookViews><sheets>` +
    sheets.map((sheet, index) => `<sheet name="${xmlText(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("") +
    `</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;
  const workbookRels = relationshipsXml([
    ...sheets.map((_, index) => ({ id: `rId${index + 1}`, type: REL.worksheet, target: `worksheets/sheet${index + 1}.xml` })),
    { id: `rId${sheets.length + 1}`, type: REL.styles, target: "styles.xml" },
  ]);
  return zipPackage([
    ["[Content_Types].xml", contentTypesXml({}, overrides)],
    ["_rels/.rels", rootRelationshipsXml("xl/workbook.xml")],
    ["docProps/core.xml", corePropertiesXml(input.title, created)],
    ["docProps/app.xml", appPropertiesXml()],
    ["xl/workbook.xml", workbook],
    ["xl/_rels/workbook.xml.rels", workbookRels],
    ["xl/styles.xml", stylesXml()],
    ...sheets.map((sheet, index) => [`xl/worksheets/sheet${index + 1}.xml`, worksheetXml(sheet, index === 0)] as const),
  ]);
}

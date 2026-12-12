import { z } from "zod";
import { buildXlsx, columnLetter } from "./office-xlsx.js";
import { xmlText } from "./office-xml.js";

/**
 * One chart data spec, drawn two ways: a static SVG (Outputs files and inline
 * in generated pages) and a native DrawingML chart with its data workbook
 * embedded, so slides and Word documents get an editable chart, not a picture.
 */

export const MAX_CHART_CATEGORIES = 50;
export const MAX_PIE_SLICES = 12;
export const CHART_PALETTE = ["3B32E8", "F0127F", "059669", "F59E0B", "2A1AA8", "0EA5E9", "B1A6FF", "A1480A"] as const;

const oneLine = (value: string) => ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
const label = (max: number) => z.string().trim().min(1).max(max).refine(oneLine, "Use one-line chart labels.");

const chartFields = {
  type: z.enum(["bar", "line", "pie"]).describe("bar and line compare series across categories; pie shows one series as shares of a whole."),
  title: label(120).optional().describe("Chart title shown above the plot."),
  categories: z.array(label(60)).min(1).max(MAX_CHART_CATEGORIES).describe("Category labels along the horizontal axis (pie: slice labels)."),
  series: z.array(z.object({
    name: label(60),
    values: z.array(z.number().finite()).min(1).max(MAX_CHART_CATEGORIES).describe("One number per category, in category order."),
  }).strict()).min(1).max(CHART_PALETTE.length),
};

type ChartFields = z.infer<z.ZodObject<typeof chartFields>>;

function checkChart(spec: ChartFields, context: z.RefinementCtx) {
  for (const series of spec.series) {
    if (series.values.length !== spec.categories.length) {
      context.addIssue({ code: "custom", message: `Series "${series.name}" needs exactly one value per category (${spec.categories.length}).` });
      return;
    }
  }
  if (spec.type !== "pie") return;
  const [only, ...rest] = spec.series;
  if (rest.length) context.addIssue({ code: "custom", message: "A pie chart takes exactly one series." });
  else if (spec.categories.length > MAX_PIE_SLICES) context.addIssue({ code: "custom", message: `Keep a pie chart to ${MAX_PIE_SLICES} slices.` });
  else if (only!.values.some((value) => value < 0) || only!.values.reduce((sum, value) => sum + value, 0) <= 0) {
    context.addIssue({ code: "custom", message: "Pie values must be zero or more, with a positive total." });
  }
}

export const chartSpecSchema = z.object(chartFields).strict().superRefine(checkChart);
export type ChartSpec = z.infer<typeof chartSpecSchema>;

/** A chart placed in a generated page with `{{chart:id}}`. */
export const pageChartSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,32}$/, "Chart ids use lowercase letters, digits and dashes."),
  ...chartFields,
}).strict().superRefine(checkChart);

// ---------- SVG ----------

const SVG_WIDTH = 720;
const SVG_HEIGHT = 420;
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const INK = "#0a0a0a";
const MUTED = "#4a4d60";
const GRID = "#dfe2ea";
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

const color = (index: number) => `#${CHART_PALETTE[index % CHART_PALETTE.length]!.toLowerCase()}`;
const round = (value: number) => Math.round(value * 10) / 10;
const truncate = (value: string, max: number) => value.length > max ? `${value.slice(0, max - 1)}…` : value;

function niceStep(span: number): number {
  const raw = span / 5;
  const power = 10 ** Math.floor(Math.log10(raw));
  const fraction = raw / power;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * power;
}

/** Tick values covering the data and zero, five-ish steps of 1, 2 or 5 × 10^n. */
export function chartTicks(values: readonly number[]): number[] {
  let low = Math.min(0, ...values);
  let high = Math.max(0, ...values);
  if (low === high) high = low + 1;
  const step = niceStep(high - low);
  low = Math.floor(low / step) * step;
  high = Math.ceil(high / step) * step;
  const ticks: number[] = [];
  for (let value = low; value <= high + step / 2; value += step) ticks.push(Number(value.toPrecision(12)));
  return ticks;
}

function text(x: number, y: number, body: string, attributes = ""): string {
  return `<text x="${round(x)}" y="${round(y)}"${attributes}>${xmlText(body)}</text>`;
}

function legend(names: readonly string[], y: number): string {
  const widths = names.map((name) => 22 + Math.min(name.length, 24) * 7 + 18);
  let x = (SVG_WIDTH - widths.reduce((sum, width) => sum + width, 0)) / 2;
  return names.map((name, index) => {
    const item = `<rect x="${round(x)}" y="${y - 9}" width="12" height="12" rx="2" fill="${color(index)}"/>` +
      text(x + 18, y + 1, truncate(name, 24), ` fill="${MUTED}" font-size="12"`);
    x += widths[index]!;
    return item;
  }).join("");
}

function pieSvg(spec: ChartSpec, top: number): string {
  const values = spec.series[0]!.values;
  const total = values.reduce((sum, value) => sum + value, 0);
  const radius = Math.min(SVG_WIDTH * 0.5, SVG_HEIGHT - top - 24) / 2;
  const cx = 32 + radius + 40;
  const cy = top + (SVG_HEIGHT - top) / 2 - 4;
  let angle = -Math.PI / 2;
  const slices: string[] = [];
  values.forEach((value, index) => {
    if (value <= 0) return;
    const sweep = (value / total) * Math.PI * 2;
    if (sweep >= Math.PI * 2 - 1e-9) {
      slices.push(`<circle cx="${round(cx)}" cy="${round(cy)}" r="${round(radius)}" fill="${color(index)}"/>`);
    } else {
      const start = [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
      const end = [cx + radius * Math.cos(angle + sweep), cy + radius * Math.sin(angle + sweep)];
      slices.push(`<path d="M${round(cx)} ${round(cy)} L${round(start[0]!)} ${round(start[1]!)} A${round(radius)} ${round(radius)} 0 ${sweep > Math.PI ? 1 : 0} 1 ${round(end[0]!)} ${round(end[1]!)} Z" fill="${color(index)}" stroke="#ffffff" stroke-width="1.5"/>`);
    }
    angle += sweep;
  });
  const legendX = cx + radius + 48;
  const rowHeight = Math.min(26, (SVG_HEIGHT - top - 24) / values.length);
  const legendTop = cy - (rowHeight * values.length) / 2 + rowHeight / 2;
  const rows = spec.categories.map((category, index) => {
    const y = legendTop + index * rowHeight;
    const share = `${Math.round((values[index]! / total) * 1000) / 10}%`;
    return `<rect x="${round(legendX)}" y="${round(y - 8)}" width="12" height="12" rx="2" fill="${color(index)}"/>` +
      text(legendX + 20, y + 2, `${truncate(category, 28)} · ${share}`, ` fill="${INK}" font-size="13"`);
  });
  return slices.join("") + rows.join("");
}

function axesSvg(spec: ChartSpec, top: number): string {
  const all = spec.series.flatMap((series) => series.values);
  const ticks = chartTicks(all);
  const low = ticks[0]!;
  const high = ticks.at(-1)!;
  const multi = spec.series.length > 1;
  const rotate = spec.categories.length > 8;
  const left = 64;
  const right = SVG_WIDTH - 24;
  const bottom = SVG_HEIGHT - (rotate ? 84 : 40) - (multi ? 28 : 0);
  const plotWidth = right - left;
  const y = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - top);
  const band = plotWidth / spec.categories.length;
  const parts: string[] = [];
  for (const tick of ticks) {
    parts.push(`<line x1="${left}" x2="${right}" y1="${round(y(tick))}" y2="${round(y(tick))}" stroke="${tick === 0 ? "#c7ccd9" : GRID}" stroke-width="1"/>`);
    parts.push(text(left - 8, y(tick) + 4, compact.format(tick), ` fill="${MUTED}" font-size="12" text-anchor="end"`));
  }
  spec.categories.forEach((category, index) => {
    const x = left + band * (index + 0.5);
    parts.push(rotate
      ? text(x, bottom + 14, truncate(category, 18), ` fill="${MUTED}" font-size="12" text-anchor="end" transform="rotate(-40 ${round(x)} ${round(bottom + 14)})"`)
      : text(x, bottom + 20, truncate(category, Math.max(4, Math.floor(band / 7))), ` fill="${MUTED}" font-size="12" text-anchor="middle"`));
  });
  if (spec.type === "bar") {
    const groupWidth = band * 0.76;
    const barWidth = groupWidth / spec.series.length;
    spec.series.forEach((series, seriesIndex) => {
      series.values.forEach((value, index) => {
        const x = left + band * index + (band - groupWidth) / 2 + barWidth * seriesIndex;
        const top0 = Math.min(y(value), y(0));
        const height = Math.abs(y(value) - y(0));
        parts.push(`<rect x="${round(x)}" y="${round(top0)}" width="${round(Math.max(1, barWidth - 2))}" height="${round(height)}" fill="${color(seriesIndex)}"><title>${xmlText(`${series.name}, ${spec.categories[index]}: ${value}`)}</title></rect>`);
      });
    });
  } else {
    spec.series.forEach((series, seriesIndex) => {
      const points = series.values.map((value, index) => [left + band * (index + 0.5), y(value)] as const);
      parts.push(`<polyline points="${points.map(([px, py]) => `${round(px)},${round(py)}`).join(" ")}" fill="none" stroke="${color(seriesIndex)}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`);
      for (const [index, [px, py]] of points.entries()) {
        parts.push(`<circle cx="${round(px)}" cy="${round(py)}" r="3.5" fill="${color(seriesIndex)}"><title>${xmlText(`${series.name}, ${spec.categories[index]}: ${series.values[index]}`)}</title></circle>`);
      }
    });
  }
  if (multi) parts.push(legend(spec.series.map((series) => series.name), SVG_HEIGHT - 16));
  return parts.join("");
}

/** A self-contained SVG with no scripts, links or external references. */
export function chartSvg(spec: ChartSpec): string {
  const top = spec.title ? 56 : 24;
  const name = spec.title ?? `${spec.type[0]!.toUpperCase()}${spec.type.slice(1)} chart`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SVG_WIDTH} ${SVG_HEIGHT}" width="${SVG_WIDTH}" height="${SVG_HEIGHT}" role="img" aria-label="${xmlText(name)}" font-family="${FONT}" style="max-width:100%;height:auto">` +
    `<rect width="${SVG_WIDTH}" height="${SVG_HEIGHT}" fill="#ffffff"/>` +
    (spec.title ? text(SVG_WIDTH / 2, 34, spec.title, ` fill="${INK}" font-size="18" font-weight="600" text-anchor="middle"`) : "") +
    (spec.type === "pie" ? pieSvg(spec, top) : axesSvg(spec, top)) +
    "</svg>";
}

// ---------- DrawingML ----------

/** The chart's data as an Excel workbook: categories in column A, one series per following column. */
export function chartDataWorkbook(spec: ChartSpec): Uint8Array<ArrayBuffer> {
  return buildXlsx({
    title: spec.title ?? "Chart data",
    sheets: [{
      name: "Sheet1",
      header: ["", ...spec.series.map((series) => series.name)],
      rows: spec.categories.map((category, index) => [category, ...spec.series.map((series) => series.values[index]!)]),
    }],
  });
}

const solid = (hex: string) => `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;
const strCache = (values: readonly string[]) =>
  `<c:strCache><c:ptCount val="${values.length}"/>${values.map((value, index) => `<c:pt idx="${index}"><c:v>${xmlText(value)}</c:v></c:pt>`).join("")}</c:strCache>`;
const numCache = (values: readonly number[]) =>
  `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${values.length}"/>${values.map((value, index) => `<c:pt idx="${index}"><c:v>${value}</c:v></c:pt>`).join("")}</c:numCache>`;

function seriesXml(spec: ChartSpec, index: number): string {
  const series = spec.series[index]!;
  const column = columnLetter(index + 1);
  const last = spec.categories.length + 1;
  const hex = CHART_PALETTE[index % CHART_PALETTE.length]!;
  const head = `<c:idx val="${index}"/><c:order val="${index}"/><c:tx><c:strRef><c:f>Sheet1!$${column}$1</c:f>${strCache([series.name])}</c:strRef></c:tx>`;
  const data = `<c:cat><c:strRef><c:f>Sheet1!$A$2:$A$${last}</c:f>${strCache(spec.categories)}</c:strRef></c:cat>` +
    `<c:val><c:numRef><c:f>Sheet1!$${column}$2:$${column}$${last}</c:f>${numCache(series.values)}</c:numRef></c:val>`;
  if (spec.type === "bar") return `<c:ser>${head}<c:spPr>${solid(hex)}</c:spPr><c:invertIfNegative val="0"/>${data}</c:ser>`;
  if (spec.type === "line") {
    return `<c:ser>${head}<c:spPr><a:ln w="28575" cap="rnd">${solid(hex)}<a:round/></a:ln></c:spPr>` +
      `<c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>${solid(hex)}<a:ln>${solid(hex)}</a:ln></c:spPr></c:marker>${data}<c:smooth val="0"/></c:ser>`;
  }
  const points = spec.categories.map((_, point) =>
    `<c:dPt><c:idx val="${point}"/><c:bubble3D val="0"/><c:spPr>${solid(CHART_PALETTE[point % CHART_PALETTE.length]!)}<a:ln w="19050">${solid("FFFFFF")}</a:ln></c:spPr></c:dPt>`).join("");
  return `<c:ser>${head}${points}${data}</c:ser>`;
}

const axisText = `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1100">${solid("4A4D60")}</a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;

/** Native chart part; `dataRelId` points at the embedded workbook from `chartDataWorkbook`. */
export function chartXml(spec: ChartSpec, dataRelId: string): string {
  const series = spec.series.map((_, index) => seriesXml(spec, index)).join("");
  const title = spec.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1400" b="1"/></a:pPr><a:r><a:rPr lang="en-US" sz="1400" b="1">${solid("0A0A0A")}</a:rPr><a:t>${xmlText(spec.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>`
    : `<c:autoTitleDeleted val="1"/>`;
  const axes = `<c:axId val="510001"/><c:axId val="510002"/>`;
  const plot = spec.type === "pie"
    ? `<c:pieChart><c:varyColors val="1"/>${series}<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/><c:showLeaderLines val="1"/></c:dLbls><c:firstSliceAng val="0"/></c:pieChart>`
    : (spec.type === "bar"
      ? `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="80"/>${axes}</c:barChart>`
      : `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/>${axes}</c:lineChart>`) +
      `<c:catAx><c:axId val="510001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr><a:ln w="9525">${solid("C7CCD9")}</a:ln></c:spPr>${axisText}<c:crossAx val="510002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>` +
      `<c:valAx><c:axId val="510002"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln w="9525">${solid("DFE2EA")}</a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${axisText}<c:crossAx val="510001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  const showLegend = spec.type === "pie" || spec.series.length > 1;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<c:date1904 val="0"/><c:roundedCorners val="0"/><c:chart>${title}<c:plotArea><c:layout/>${plot}</c:plotArea>` +
    (showLegend ? `<c:legend><c:legendPos val="${spec.type === "pie" ? "r" : "b"}"/><c:overlay val="0"/>${axisText}</c:legend>` : "") +
    `<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>` +
    `<c:externalData r:id="${dataRelId}"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`;
}

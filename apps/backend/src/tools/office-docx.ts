import { z } from "zod";
import { chartDataWorkbook, chartSpecSchema, chartXml } from "./office-chart.js";
import {
  CONTENT_TYPE, EMU_PER_INCH, OFFICE_MIME, REL, XML_DECLARATION, appPropertiesXml, contentTypesXml, corePropertiesXml,
  fitImage, relationshipsXml, rootRelationshipsXml, xmlText, zipPackage, type OfficeImage, type Relationship,
} from "./office-xml.js";
import { fileIdSchema } from "./office-pptx.js";

/** Minimal WordprocessingML writer: headings, paragraphs, lists, tables, native charts and images. */

export const MAX_DOCUMENT_BLOCKS = 400;
const noControl = (value: string) => ![...value].some((char) => { const code = char.charCodeAt(0); return (code < 32 && code !== 9 && code !== 10) || code === 127; });
const oneLine = (value: string) => ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
const prose = z.string().max(8000).refine(noControl, "Text cannot contain control characters.");
const line = (max: number) => z.string().trim().min(1).max(max).refine(oneLine, "Use one line here.");
const cellText = z.union([z.string().max(500).refine(noControl, "Table cells cannot contain control characters."), z.number().finite()]);

const runSchema = z.object({ text: prose.min(1), bold: z.boolean().optional(), italic: z.boolean().optional() }).strict();

export const blockSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("heading"), text: line(200), level: z.union([z.literal(1), z.literal(2), z.literal(3)]) }).strict(),
  z.object({
    kind: z.literal("paragraph"),
    text: prose.min(1).optional().describe("Plain paragraph text."),
    runs: z.array(runSchema).min(1).max(40).optional().describe("Use instead of text to mark bold or italic stretches."),
  }).strict().refine((block) => Boolean(block.text) !== Boolean(block.runs), "Give a paragraph either text or runs."),
  z.object({
    kind: z.literal("list"),
    ordered: z.boolean().optional().describe("true for a numbered list; bullets otherwise."),
    items: z.array(z.union([prose.min(1), z.object({ text: prose.min(1), level: z.number().int().min(0).max(2) }).strict()])).min(1).max(100),
  }).strict(),
  z.object({
    kind: z.literal("table"),
    header: z.array(cellText).min(1).max(12),
    rows: z.array(z.array(cellText).max(12)).min(1).max(500),
  }).strict(),
  z.object({ kind: z.literal("chart"), chart: chartSpecSchema }).strict(),
  z.object({ kind: z.literal("image"), imageFileId: fileIdSchema, caption: line(240).optional() }).strict(),
  z.object({ kind: z.literal("pageBreak") }).strict(),
]);
export type DocumentBlock = z.infer<typeof blockSchema>;

const W_NS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
const DRAWING_NS = `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`;
const TEXT_WIDTH_TWIPS = 9360;
const TEXT_WIDTH_EMU = 6.5 * EMU_PER_INCH;
const ACCENT = "3B32E8";

function textRuns(text: string, properties = ""): string {
  const rPr = properties ? `<w:rPr>${properties}</w:rPr>` : "";
  return text.split("\n").map((part, index) => `<w:r>${rPr}${index ? "<w:br/>" : ""}<w:t xml:space="preserve">${xmlText(part)}</w:t></w:r>`).join("");
}

function paragraph(body: string, properties = ""): string {
  return `<w:p>${properties ? `<w:pPr>${properties}</w:pPr>` : ""}${body}</w:p>`;
}

function stylesXml(): string {
  const heading = (level: number, size: number, color: string) =>
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${level === 1 ? 360 : 240}" w:after="120"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
    `<w:rPr><w:b/><w:color w:val="${color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
  return `${XML_DECLARATION}<w:styles ${W_NS}>` +
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:color w:val="0A0A0A"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>` +
    `<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="6" w:color="${ACCENT}"/></w:pBdr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>` +
    heading(1, 32, "2A1AA8") + heading(2, 26, ACCENT) + heading(3, 23, "0A0A0A") +
    `<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="34"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:contextualSpacing/></w:pPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:i/><w:color w:val="4A4D60"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>` +
    "</w:styles>";
}

const BULLETS = ["•", "◦", "▪"];
const ORDERED = [["decimal", "%1."], ["lowerLetter", "%2."], ["lowerRoman", "%3."]] as const;

function numberingXml(orderedLists: number): string {
  const level = (index: number, format: string, text: string) =>
    `<w:lvl w:ilvl="${index}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${xmlText(text)}"/><w:lvlJc w:val="left"/>` +
    `<w:pPr><w:ind w:left="${720 * (index + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
  const bullets = `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${BULLETS.map((char, index) => level(index, "bullet", char)).join("")}</w:abstractNum>`;
  const ordered = `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${ORDERED.map(([format, text], index) => level(index, format, text)).join("")}</w:abstractNum>`;
  // One num per ordered list so each list restarts at 1.
  const nums = [`<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`, ...Array.from({ length: orderedLists }, (_, index) =>
    `<w:num w:numId="${index + 2}"><w:abstractNumId w:val="1"/>${ORDERED.map((_, levelIndex) => `<w:lvlOverride w:ilvl="${levelIndex}"><w:startOverride w:val="1"/></w:lvlOverride>`).join("")}</w:num>`)];
  return `${XML_DECLARATION}<w:numbering ${W_NS}>${bullets}${ordered}${nums.join("")}</w:numbering>`;
}

function tableXml(header: ReadonlyArray<string | number>, rows: ReadonlyArray<ReadonlyArray<string | number>>): string {
  const columns = Math.max(header.length, ...rows.map((row) => row.length));
  const width = Math.floor(TEXT_WIDTH_TWIPS / columns);
  const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="C7CCD9"/>`;
  const cell = (value: string | number | undefined, header: boolean, shade: string | null) =>
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ""}</w:tcPr>` +
    paragraph(value === undefined || value === "" ? "" : textRuns(String(value), header ? `<w:b/><w:color w:val="FFFFFF"/>` : ""), `<w:spacing w:after="0"/>`) + "</w:tc>";
  const row = (values: ReadonlyArray<string | number>, isHeader: boolean, shade: string | null) =>
    `<w:tr>${isHeader ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${Array.from({ length: columns }, (_, index) => cell(values[index], isHeader, shade)).join("")}</w:tr>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders>` +
    `<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar>` +
    `<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>` +
    `<w:tblGrid>${Array.from({ length: columns }, () => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid>` +
    row(header, true, ACCENT) + rows.map((values, index) => row(values, false, index % 2 ? "F7F8FB" : null)).join("") +
    "</w:tbl>" + paragraph("", `<w:spacing w:after="0"/>`);
}

function inlineDrawing(id: number, name: string, description: string, size: { cx: number; cy: number }, graphic: string): string {
  return paragraph(`<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0" ${DRAWING_NS}>` +
    `<wp:extent cx="${size.cx}" cy="${size.cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${id}" name="${name}" descr="${xmlText(description)}"/><wp:cNvGraphicFramePr/>` +
    `<a:graphic>${graphic}</a:graphic></wp:inline></w:drawing></w:r>`, `<w:jc w:val="center"/>`);
}

/** Builds the .docx bytes; the title opens the document in the Title style. Every `imageFileId` must already be resolved. */
export function buildDocx(input: { title: string; blocks: readonly DocumentBlock[] }, images: ReadonlyMap<string, OfficeImage>, created = new Date()): Uint8Array<ArrayBuffer> {
  const relationships: Relationship[] = [
    { id: "rId1", type: REL.styles, target: "styles.xml" },
    { id: "rId2", type: REL.numbering, target: "numbering.xml" },
  ];
  const addRel = (type: string, target: string) => { const id = `rId${relationships.length + 1}`; relationships.push({ id, type, target }); return id; };
  const extra: Array<readonly [string, string | Uint8Array]> = [];
  const overrides: Record<string, string> = {
    "/word/document.xml": "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
    "/word/styles.xml": "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml",
    "/word/numbering.xml": "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml",
    "/docProps/core.xml": CONTENT_TYPE.core,
    "/docProps/app.xml": CONTENT_TYPE.app,
  };
  let orderedLists = 0;
  let drawings = 0;
  const body: string[] = [paragraph(textRuns(input.title), `<w:pStyle w:val="Title"/>`)];
  for (const block of input.blocks) {
    if (block.kind === "heading") body.push(paragraph(textRuns(block.text), `<w:pStyle w:val="Heading${block.level}"/>`));
    else if (block.kind === "paragraph") {
      body.push(paragraph(block.runs
        ? block.runs.map((item) => textRuns(item.text, `${item.bold ? "<w:b/>" : ""}${item.italic ? "<w:i/>" : ""}`)).join("")
        : textRuns(block.text!)));
    } else if (block.kind === "list") {
      const numId = block.ordered ? 2 + orderedLists++ : 1;
      for (const item of block.items) {
        const { text, level } = typeof item === "string" ? { text: item, level: 0 } : item;
        body.push(paragraph(textRuns(text), `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numId}"/></w:numPr>`));
      }
    } else if (block.kind === "table") body.push(tableXml(block.header, block.rows));
    else if (block.kind === "pageBreak") body.push(paragraph(`<w:r><w:br w:type="page"/></w:r>`));
    else if (block.kind === "chart") {
      const index = ++drawings;
      extra.push([`word/embeddings/chart-data-${index}.xlsx`, chartDataWorkbook(block.chart)]);
      extra.push([`word/charts/_rels/chart${index}.xml.rels`, relationshipsXml([{ id: "rId1", type: REL.package, target: `../embeddings/chart-data-${index}.xlsx` }])]);
      extra.push([`word/charts/chart${index}.xml`, chartXml(block.chart, "rId1")]);
      overrides[`/word/charts/chart${index}.xml`] = CONTENT_TYPE.chart;
      const relId = addRel(REL.chart, `charts/chart${index}.xml`);
      body.push(inlineDrawing(index, `Chart ${index}`, block.chart.title ?? "Chart", { cx: Math.round(TEXT_WIDTH_EMU), cy: Math.round(3.6 * EMU_PER_INCH) },
        `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${relId}"/></a:graphicData>`));
    } else {
      const index = ++drawings;
      const image = images.get(block.imageFileId)!;
      const target = `media/image${index}.${image.type === "png" ? "png" : "jpeg"}`;
      extra.push([`word/${target}`, image.bytes]);
      const relId = addRel(REL.image, target);
      const size = fitImage(image, { x: 0, y: 0, cx: Math.round(TEXT_WIDTH_EMU), cy: Math.round(7 * EMU_PER_INCH) });
      const description = block.caption ?? "Image";
      body.push(inlineDrawing(index, `Image ${index}`, description, size,
        `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${index}" name="Image ${index}"/><pic:cNvPicPr/></pic:nvPicPr>` +
        `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
        `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${size.cx}" cy="${size.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData>`));
      if (block.caption) body.push(paragraph(textRuns(block.caption), `<w:pStyle w:val="Caption"/>`));
    }
  }
  const document = `${XML_DECLARATION}<w:document ${W_NS}><w:body>${body.join("")}` +
    `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return zipPackage([
    ["[Content_Types].xml", contentTypesXml({ png: CONTENT_TYPE.png, jpeg: CONTENT_TYPE.jpeg, xlsx: OFFICE_MIME.xlsx }, overrides)],
    ["_rels/.rels", rootRelationshipsXml("word/document.xml")],
    ["docProps/core.xml", corePropertiesXml(input.title, created)],
    ["docProps/app.xml", appPropertiesXml()],
    ["word/document.xml", document],
    ["word/_rels/document.xml.rels", relationshipsXml(relationships)],
    ["word/styles.xml", stylesXml()],
    ["word/numbering.xml", numberingXml(orderedLists)],
    ...extra,
  ]);
}

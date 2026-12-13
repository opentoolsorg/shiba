import { z } from "zod";
import { chartDataWorkbook, chartSpecSchema, chartXml } from "./office-chart.js";
import {
  CONTENT_TYPE, OFFICE_MIME, REL, XML_DECLARATION, appPropertiesXml, contentTypesXml, corePropertiesXml, fitImage,
  relationshipsXml, rootRelationshipsXml, xmlText, zipPackage, type OfficeImage, type Relationship,
} from "./office-xml.js";

/** Minimal PresentationML writer: 16:9 slides from a structured outline in a plain Shiba theme. */

export const MAX_SLIDES = 40;
const oneLine = (value: string) => ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
const line = (max: number) => z.string().trim().min(1).max(max).refine(oneLine, "Use one line per slide text item.");
export const fileIdSchema = z.string().regex(/^file_[a-f0-9]{24}$/, "Use the id of an image file (file_…) from Outputs or Files.");

const bulletSchema = z.union([line(300), z.object({ text: line(300), level: z.number().int().min(0).max(2) }).strict()]);
const cellText = z.union([z.string().max(200).refine(oneLine, "Use one line per table cell."), z.number().finite()]);

export const slideSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("title"), title: line(160), subtitle: line(240).optional() }).strict(),
  z.object({ kind: z.literal("bullets"), title: line(160), bullets: z.array(bulletSchema).min(1).max(12) }).strict(),
  z.object({ kind: z.literal("image"), title: line(160).optional(), imageFileId: fileIdSchema, caption: line(240).optional() }).strict(),
  z.object({
    kind: z.literal("table"), title: line(160),
    header: z.array(cellText).min(1).max(8),
    rows: z.array(z.array(cellText).max(8)).min(1).max(12),
  }).strict(),
  z.object({ kind: z.literal("chart"), title: line(160).optional(), chart: chartSpecSchema }).strict(),
]);
export type SlideInput = z.infer<typeof slideSchema>;

const P_NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const SLIDE_W = 12_192_000;
const SLIDE_H = 6_858_000;
const MARGIN = 609_600;
const CONTENT = { x: MARGIN, y: 1_600_200, cx: SLIDE_W - MARGIN * 2, cy: 4_663_440 };
const COLOR = { ink: "0A0A0A", muted: "4A4D60", accent: "3B32E8", accentDeep: "2A1AA8", tint: "F3F4F8", line: "DFE2EA", white: "FFFFFF", band: "F7F8FB" };
const FONT = "Calibri";

const emptyTree = `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`;
const fill = (hex: string) => `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;
const xfrm = (box: { x: number; y: number; cx: number; cy: number }, tag = "a:xfrm") => `<${tag}><a:off x="${box.x}" y="${box.y}"/><a:ext cx="${box.cx}" cy="${box.cy}"/></${tag}>`;
const run = (text: string, size: number, color: string, bold = false) =>
  `<a:r><a:rPr lang="en-US" sz="${size}"${bold ? ` b="1"` : ""} dirty="0">${fill(color)}<a:latin typeface="${FONT}"/></a:rPr><a:t>${xmlText(text)}</a:t></a:r>`;

class SlideShapes {
  private nextId = 2;
  readonly shapes: string[] = [];
  readonly relationships: Relationship[] = [{ id: "rId1", type: REL.slideLayout, target: "../slideLayouts/slideLayout1.xml" }];

  id(): number { return this.nextId++; }
  rel(type: string, target: string): string {
    const id = `rId${this.relationships.length + 1}`;
    this.relationships.push({ id, type, target });
    return id;
  }

  rect(name: string, box: { x: number; y: number; cx: number; cy: number }, color: string) {
    this.shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${this.id()}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill(color)}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`);
  }

  text(name: string, box: { x: number; y: number; cx: number; cy: number }, paragraphs: string[], anchor: "t" | "ctr" | "b" = "t", autofit = false) {
    this.shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${this.id()}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr>${xfrm(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>` +
      `<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}">${autofit ? "<a:normAutofit/>" : "<a:noAutofit/>"}</a:bodyPr><a:lstStyle/>${paragraphs.join("")}</p:txBody></p:sp>`);
  }

  frame(name: string, box: { x: number; y: number; cx: number; cy: number }, graphic: string, locks = "") {
    this.shapes.push(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${this.id()}" name="${name}"/><p:cNvGraphicFramePr>${locks}</p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${xfrm(box, "p:xfrm")}<a:graphic>${graphic}</a:graphic></p:graphicFrame>`);
  }

  picture(name: string, description: string, box: { x: number; y: number; cx: number; cy: number }, relId: string) {
    this.shapes.push(`<p:pic><p:nvPicPr><p:cNvPr id="${this.id()}" name="${name}" descr="${xmlText(description)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
      `<p:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`);
  }

  xml(): string {
    return `${XML_DECLARATION}<p:sld ${P_NS}><p:cSld><p:spTree>${emptyTree}${this.shapes.join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  }
}

const paragraph = (body: string, align = "l") => `<a:p><a:pPr algn="${align}"/>${body}</a:p>`;

function slideTitle(shapes: SlideShapes, title: string) {
  shapes.text("Title", { x: MARGIN, y: 457_200, cx: CONTENT.cx, cy: 868_680 }, [paragraph(run(title, 3200, COLOR.ink, true))], "b", true);
  shapes.rect("Accent", { x: MARGIN, y: 1_371_600, cx: 731_520, cy: 54_864 }, COLOR.accent);
}

function tableGraphic(header: ReadonlyArray<string | number>, rows: ReadonlyArray<ReadonlyArray<string | number>>, width: number): { xml: string; height: number } {
  const columns = Math.max(header.length, ...rows.map((row) => row.length));
  const columnWidth = Math.floor(width / columns);
  const rowHeight = 411_480;
  const size = rows.length > 8 || columns > 5 ? 1200 : 1400;
  const cell = (value: string | number | undefined, color: string, background: string, bold: boolean) => {
    const text = value === undefined ? "" : String(value);
    const body = text ? `<a:p>${run(text, size, color, bold)}</a:p>` : `<a:p><a:endParaRPr lang="en-US" sz="${size}"/></a:p>`;
    return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${body}</a:txBody><a:tcPr marL="91440" marR="91440" marT="45720" marB="45720" anchor="ctr"><a:lnB w="9525">${fill(COLOR.line)}</a:lnB>${fill(background)}</a:tcPr></a:tc>`;
  };
  const row = (values: ReadonlyArray<string | number>, color: string, background: string, bold: boolean) =>
    `<a:tr h="${rowHeight}">${Array.from({ length: columns }, (_, index) => cell(values[index], color, background, bold)).join("")}</a:tr>`;
  const xml = `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/>` +
    `<a:tblGrid>${Array.from({ length: columns }, () => `<a:gridCol w="${columnWidth}"/>`).join("")}</a:tblGrid>` +
    row(header, COLOR.white, COLOR.accent, true) +
    rows.map((values, index) => row(values, COLOR.ink, index % 2 ? COLOR.band : COLOR.white, false)).join("") +
    "</a:tbl></a:graphicData>";
  return { xml, height: rowHeight * (rows.length + 1) };
}

interface PackagePart { path: string; body: string | Uint8Array; contentType?: string }

function slideXml(slide: SlideInput, number: number, total: number, images: ReadonlyMap<string, OfficeImage>, parts: PackagePart[]): { xml: string; rels: string } {
  const shapes = new SlideShapes();
  if (slide.kind === "title") {
    shapes.rect("Background", { x: 0, y: 0, cx: SLIDE_W, cy: SLIDE_H }, COLOR.tint);
    shapes.rect("Accent band", { x: 0, y: 0, cx: 274_320, cy: SLIDE_H }, COLOR.accent);
    shapes.text("Title", { x: 1_219_200, y: 1_828_800, cx: SLIDE_W - 2_438_400, cy: 1_828_800 }, [paragraph(run(slide.title, 4400, COLOR.ink, true))], "b", true);
    if (slide.subtitle) shapes.text("Subtitle", { x: 1_219_200, y: 3_840_480, cx: SLIDE_W - 2_438_400, cy: 1_097_280 }, [paragraph(run(slide.subtitle, 2400, COLOR.muted))], "t", true);
  } else {
    if (slide.title) slideTitle(shapes, slide.title);
    if (slide.kind === "bullets") {
      const items = slide.bullets.map((bullet) => typeof bullet === "string" ? { text: bullet, level: 0 } : bullet);
      shapes.text("Body", CONTENT, items.map(({ text, level }) => {
        const indent = 342_900 + level * 457_200;
        return `<a:p><a:pPr marL="${indent}" lvl="${level}" indent="-342900"><a:spcBef><a:spcPts val="${level ? 400 : 1000}"/></a:spcBef><a:buClr><a:srgbClr val="${level ? COLOR.muted : COLOR.accent}"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="${level ? "–" : "•"}"/></a:pPr>${run(text, level ? 2000 : 2400, level ? COLOR.muted : COLOR.ink)}</a:p>`;
      }), "t", true);
    } else if (slide.kind === "image") {
      const image = images.get(slide.imageFileId)!;
      const index = parts.filter((part) => part.path.startsWith("ppt/media/")).length + 1;
      const target = `image${index}.${image.type === "png" ? "png" : "jpeg"}`;
      parts.push({ path: `ppt/media/${target}`, body: image.bytes });
      const area = slide.title ? { ...CONTENT } : { x: MARGIN, y: MARGIN, cx: CONTENT.cx, cy: SLIDE_H - MARGIN * 2 };
      if (slide.caption) area.cy -= 548_640;
      const box = fitImage(image, area);
      shapes.picture("Image", slide.caption ?? slide.title ?? "Image", box, shapes.rel(REL.image, `../media/${target}`));
      if (slide.caption) shapes.text("Caption", { x: MARGIN, y: area.y + area.cy + 137_160, cx: CONTENT.cx, cy: 411_480 }, [paragraph(run(slide.caption, 1600, COLOR.muted), "ctr")]);
    } else if (slide.kind === "table") {
      const table = tableGraphic(slide.header, slide.rows, CONTENT.cx);
      shapes.frame("Table", { ...CONTENT, cy: table.height }, table.xml, `<a:graphicFrameLocks noGrp="1"/>`);
    } else {
      const index = parts.filter((part) => part.path.startsWith("ppt/charts/chart")).length + 1;
      parts.push({ path: `ppt/embeddings/chart-data-${index}.xlsx`, body: chartDataWorkbook(slide.chart) });
      parts.push({ path: `ppt/charts/_rels/chart${index}.xml.rels`, body: relationshipsXml([{ id: "rId1", type: REL.package, target: `../embeddings/chart-data-${index}.xlsx` }]) });
      parts.push({ path: `ppt/charts/chart${index}.xml`, body: chartXml(slide.chart, "rId1"), contentType: CONTENT_TYPE.chart });
      const relId = shapes.rel(REL.chart, `../charts/chart${index}.xml`);
      const area = slide.title ? CONTENT : { x: MARGIN, y: MARGIN, cx: CONTENT.cx, cy: SLIDE_H - MARGIN * 2 };
      shapes.frame("Chart", area, `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${relId}"/></a:graphicData>`);
    }
    shapes.text("Slide number", { x: SLIDE_W - MARGIN - 1_828_800, y: SLIDE_H - 457_200, cx: 1_828_800, cy: 228_600 }, [paragraph(run(`${number} / ${total}`, 1000, COLOR.muted), "r")]);
  }
  return { xml: shapes.xml(), rels: relationshipsXml(shapes.relationships) };
}

function themeXml(): string {
  const scheme = (name: string, hex: string) => `<a:${name}><a:srgbClr val="${hex}"/></a:${name}>`;
  const placeholder = `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>`;
  return `${XML_DECLARATION}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Shiba"><a:themeElements>` +
    `<a:clrScheme name="Shiba">${scheme("dk1", COLOR.ink)}${scheme("lt1", COLOR.white)}${scheme("dk2", COLOR.accentDeep)}${scheme("lt2", COLOR.tint)}` +
    `${scheme("accent1", COLOR.accent)}${scheme("accent2", "F0127F")}${scheme("accent3", "059669")}${scheme("accent4", "F59E0B")}${scheme("accent5", "0EA5E9")}${scheme("accent6", "B1A6FF")}` +
    `${scheme("hlink", COLOR.accent)}${scheme("folHlink", COLOR.accentDeep)}</a:clrScheme>` +
    `<a:fontScheme name="Shiba"><a:majorFont><a:latin typeface="${FONT}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${FONT}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>` +
    `<a:fmtScheme name="Shiba"><a:fillStyleLst>${placeholder.repeat(3)}</a:fillStyleLst>` +
    `<a:lnStyleLst>${[6350, 12700, 19050].map((width) => `<a:ln w="${width}">${placeholder}</a:ln>`).join("")}</a:lnStyleLst>` +
    `<a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst>` +
    `<a:bgFillStyleLst>${placeholder.repeat(3)}</a:bgFillStyleLst></a:fmtScheme>` +
    `</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}

function masterXml(): string {
  const level = (size: number) => `<a:lvl1pPr><a:defRPr sz="${size}"><a:latin typeface="${FONT}"/></a:defRPr></a:lvl1pPr>`;
  return `${XML_DECLARATION}<p:sldMaster ${P_NS}><p:cSld><p:bg><p:bgPr>${fill(COLOR.white)}<a:effectLst/></p:bgPr></p:bg><p:spTree>${emptyTree}</p:spTree></p:cSld>` +
    `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
    `<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>` +
    `<p:txStyles><p:titleStyle>${level(3200)}</p:titleStyle><p:bodyStyle>${level(2400)}</p:bodyStyle><p:otherStyle>${level(1800)}</p:otherStyle></p:txStyles></p:sldMaster>`;
}

/** Builds the .pptx bytes; every `imageFileId` must already be resolved in `images`. */
export function buildPptx(input: { title: string; slides: readonly SlideInput[] }, images: ReadonlyMap<string, OfficeImage>, created = new Date()): Uint8Array<ArrayBuffer> {
  const parts: PackagePart[] = [];
  const slides = input.slides.map((slide, index) => slideXml(slide, index + 1, input.slides.length, images, parts));
  const overrides: Record<string, string> = {
    "/ppt/presentation.xml": "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
    "/ppt/slideMasters/slideMaster1.xml": "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml",
    "/ppt/slideLayouts/slideLayout1.xml": "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml",
    "/ppt/theme/theme1.xml": CONTENT_TYPE.theme,
    "/ppt/presProps.xml": "application/vnd.openxmlformats-officedocument.presentationml.presProps+xml",
    "/ppt/viewProps.xml": "application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml",
    "/ppt/tableStyles.xml": "application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml",
    "/docProps/core.xml": CONTENT_TYPE.core,
    "/docProps/app.xml": CONTENT_TYPE.app,
  };
  slides.forEach((_, index) => { overrides[`/ppt/slides/slide${index + 1}.xml`] = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"; });
  for (const part of parts) if (part.contentType) overrides[`/${part.path}`] = part.contentType;
  const count = slides.length;
  const presentationRels = relationshipsXml([
    { id: "rId1", type: REL.slideMaster, target: "slideMasters/slideMaster1.xml" },
    ...slides.map((_, index) => ({ id: `rId${index + 2}`, type: REL.slide, target: `slides/slide${index + 1}.xml` })),
    { id: `rId${count + 2}`, type: REL.presProps, target: "presProps.xml" },
    { id: `rId${count + 3}`, type: REL.viewProps, target: "viewProps.xml" },
    { id: `rId${count + 4}`, type: REL.theme, target: "theme/theme1.xml" },
    { id: `rId${count + 5}`, type: REL.tableStyles, target: "tableStyles.xml" },
  ]);
  const presentation = `${XML_DECLARATION}<p:presentation ${P_NS} saveSubsetFonts="1">` +
    `<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
    `<p:sldIdLst>${slides.map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 2}"/>`).join("")}</p:sldIdLst>` +
    `<p:sldSz cx="${SLIDE_W}" cy="${SLIDE_H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  return zipPackage([
    ["[Content_Types].xml", contentTypesXml({ png: CONTENT_TYPE.png, jpeg: CONTENT_TYPE.jpeg, xlsx: OFFICE_MIME.xlsx }, overrides)],
    ["_rels/.rels", rootRelationshipsXml("ppt/presentation.xml")],
    ["docProps/core.xml", corePropertiesXml(input.title, created)],
    ["docProps/app.xml", appPropertiesXml()],
    ["ppt/presentation.xml", presentation],
    ["ppt/_rels/presentation.xml.rels", presentationRels],
    ["ppt/slideMasters/slideMaster1.xml", masterXml()],
    ["ppt/slideMasters/_rels/slideMaster1.xml.rels", relationshipsXml([
      { id: "rId1", type: REL.slideLayout, target: "../slideLayouts/slideLayout1.xml" },
      { id: "rId2", type: REL.theme, target: "../theme/theme1.xml" },
    ])],
    ["ppt/slideLayouts/slideLayout1.xml", `${XML_DECLARATION}<p:sldLayout ${P_NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${emptyTree}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`],
    ["ppt/slideLayouts/_rels/slideLayout1.xml.rels", relationshipsXml([{ id: "rId1", type: REL.slideMaster, target: "../slideMasters/slideMaster1.xml" }])],
    ["ppt/theme/theme1.xml", themeXml()],
    ["ppt/presProps.xml", `${XML_DECLARATION}<p:presentationPr ${P_NS}/>`],
    ["ppt/viewProps.xml", `${XML_DECLARATION}<p:viewPr ${P_NS}/>`],
    ["ppt/tableStyles.xml", `${XML_DECLARATION}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`],
    ...slides.flatMap((slide, index) => [
      [`ppt/slides/slide${index + 1}.xml`, slide.xml] as const,
      [`ppt/slides/_rels/slide${index + 1}.xml.rels`, slide.rels] as const,
    ]),
    ...parts.map((part) => [part.path, part.body] as const),
  ]);
}

import { zipSync, type Zippable } from "fflate";

/**
 * Shared OOXML plumbing for the spreadsheet, slide and Word writers. Office
 * files are ZIP packages of XML parts; fflate (already a Worker dependency)
 * does the deflate, so nothing here touches a filesystem.
 */

export const XML_DECLARATION = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;

export const OFFICE_MIME = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;

export const REL = {
  officeDocument: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
  coreProperties: "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
  extendedProperties: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties",
  worksheet: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet",
  styles: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles",
  theme: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme",
  slide: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide",
  slideLayout: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout",
  slideMaster: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster",
  presProps: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/presProps",
  viewProps: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/viewProps",
  tableStyles: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/tableStyles",
  image: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
  chart: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart",
  package: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/package",
  numbering: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering",
  settings: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings",
} as const;

export const CONTENT_TYPE = {
  rels: "application/vnd.openxmlformats-package.relationships+xml",
  xml: "application/xml",
  core: "application/vnd.openxmlformats-package.core-properties+xml",
  app: "application/vnd.openxmlformats-officedocument.extended-properties+xml",
  theme: "application/vnd.openxmlformats-officedocument.theme+xml",
  chart: "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
  png: "image/png",
  jpeg: "image/jpeg",
} as const;

/** Characters XML 1.0 cannot carry at all; they are dropped rather than escaped. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: Drops control bytes that XML 1.0 cannot represent.
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const XML_ESCAPES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&apos;" };

export function xmlText(value: string): string {
  return value.replace(INVALID_XML, "").replace(/[&<>"']/g, (char) => XML_ESCAPES[char] ?? char);
}

/** True when the text has no control character, so it stays on one line. */
export const oneLine = (value: string) => ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);

/** DrawingML solid fill for shapes, text and chart parts. */
export const solid = (hex: string) => `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;

export interface Relationship { id: string; type: string; target: string; external?: boolean }

export function relationshipsXml(relationships: readonly Relationship[]): string {
  const items = relationships.map((rel) =>
    `<Relationship Id="${rel.id}" Type="${rel.type}" Target="${xmlText(rel.target)}"${rel.external ? ` TargetMode="External"` : ""}/>`).join("");
  return `${XML_DECLARATION}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items}</Relationships>`;
}

export function contentTypesXml(defaults: Record<string, string>, overrides: Record<string, string>): string {
  const all = { rels: CONTENT_TYPE.rels, xml: CONTENT_TYPE.xml, ...defaults };
  return `${XML_DECLARATION}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    Object.entries(all).map(([extension, type]) => `<Default Extension="${extension}" ContentType="${type}"/>`).join("") +
    Object.entries(overrides).map(([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`).join("") +
    "</Types>";
}

export function corePropertiesXml(title: string, created: Date): string {
  const stamp = created.toISOString().replace(/\.\d{3}Z$/, "Z");
  return `${XML_DECLARATION}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<dc:title>${xmlText(title)}</dc:title><dc:creator>Shiba</dc:creator><cp:lastModifiedBy>Shiba</cp:lastModifiedBy>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified>` +
    "</cp:coreProperties>";
}

export function appPropertiesXml(): string {
  return `${XML_DECLARATION}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Shiba</Application></Properties>`;
}

/** Package root relationships shared by every format: main part plus document properties. */
export function rootRelationshipsXml(mainPart: string): string {
  return relationshipsXml([
    { id: "rId1", type: REL.officeDocument, target: mainPart },
    { id: "rId2", type: REL.coreProperties, target: "docProps/core.xml" },
    { id: "rId3", type: REL.extendedProperties, target: "docProps/app.xml" },
  ]);
}

/** Zips parts in insertion order; `[Content_Types].xml` must be passed first. Already-compressed media is stored. */
export function zipPackage(parts: ReadonlyArray<readonly [string, string | Uint8Array]>): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const files: Zippable = {};
  for (const [name, body] of parts) {
    files[name] = typeof body === "string" ? encoder.encode(body) : [body, { level: 0 }];
  }
  // fflate always allocates a plain ArrayBuffer for its output.
  return zipSync(files, { level: 6, mtime: new Date("2026-01-01T00:00:00Z") }) as Uint8Array<ArrayBuffer>;
}

/** English Metric Units: 914400 per inch. */
export const EMU_PER_INCH = 914_400;

export type OfficeImageType = "png" | "jpeg";
export interface OfficeImage { type: OfficeImageType; bytes: Uint8Array; width: number; height: number }

/** Reads pixel size from a PNG IHDR or a JPEG start-of-frame marker; null for anything else. */
export function imageSize(bytes: Uint8Array): { type: OfficeImageType; width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    return width > 0 && height > 0 ? { type: "png", width, height } : null;
  }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) { offset += 1; continue; }
    const length = view.getUint16(offset + 2);
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      const height = view.getUint16(offset + 5);
      const width = view.getUint16(offset + 7);
      return width > 0 && height > 0 ? { type: "jpeg", width, height } : null;
    }
    if (length < 2) return null;
    offset += 2 + length;
  }
  return null;
}

/** At most two EMU-pixels per image pixel at 96 dpi, so a small icon is not blown up to fill a slide. */
const MAX_EMU_PER_PIXEL = (EMU_PER_INCH / 96) * 2;

/** Largest box with the image's aspect ratio that fits inside the given frame, centered. */
export function fitImage(image: { width: number; height: number }, frame: { x: number; y: number; cx: number; cy: number }) {
  const scale = Math.min(frame.cx / image.width, frame.cy / image.height, MAX_EMU_PER_PIXEL);
  const cx = Math.round(image.width * scale);
  const cy = Math.round(image.height * scale);
  return { x: frame.x + Math.round((frame.cx - cx) / 2), y: frame.y + Math.round((frame.cy - cy) / 2), cx, cy };
}

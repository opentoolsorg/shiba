import { z } from "zod";
import type { Env } from "../env.js";
import { storeGeneratedFile } from "./document-gen.js";
import { chartSpecSchema, chartSvg } from "./office-chart.js";
import { blockSchema, buildDocx, MAX_DOCUMENT_BLOCKS } from "./office-docx.js";
import { buildPptx, MAX_SLIDES, slideSchema } from "./office-pptx.js";
import { buildXlsx, checkSheets, MAX_SHEETS, sheetSchema } from "./office-xlsx.js";
import { OFFICE_MIME, imageSize, type OfficeImage } from "./office-xml.js";

/**
 * Chat tools that save spreadsheets, slide decks, Word documents and charts
 * as private files of the requesting user, stored and listed exactly like
 * generated reports and pages. No provider call, no sandbox, no network.
 */

export type OfficeKind = "spreadsheet" | "presentation" | "document" | "chart";
export const MAX_OFFICE_FILE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGES = 12;

const oneLine = (value: string) => ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
const titleSchema = z.string().trim().min(1, "Give it a one-line title.").max(160, "Keep the title under 160 characters.").refine(oneLine, "Use a one-line title.");

export const spreadsheetInputSchema = z.object({
  title: titleSchema.describe("Workbook title; also the file name."),
  sheets: z.array(sheetSchema).min(1).max(MAX_SHEETS),
}).strict().superRefine((value, context) => checkSheets(value.sheets, context));

export const presentationInputSchema = z.object({
  title: titleSchema.describe("Deck title; also the file name. Start the deck with a title slide."),
  slides: z.array(slideSchema).min(1).max(MAX_SLIDES),
}).strict();

export const wordDocumentInputSchema = z.object({
  title: titleSchema.describe("Document title, shown at the top in the Title style and used as the file name. Do not repeat it as a heading."),
  blocks: z.array(blockSchema).min(1).max(MAX_DOCUMENT_BLOCKS),
}).strict();

export const chartInputSchema = z.object({
  title: titleSchema.describe("File name for the chart; the chart's own title goes in chart.title."),
  chart: chartSpecSchema,
}).strict();

const FORMATS = {
  spreadsheet: { schema: spreadsheetInputSchema, extension: "xlsx", mime: OFFICE_MIME.xlsx, noun: "spreadsheet" },
  presentation: { schema: presentationInputSchema, extension: "pptx", mime: OFFICE_MIME.pptx, noun: "presentation" },
  document: { schema: wordDocumentInputSchema, extension: "docx", mime: OFFICE_MIME.docx, noun: "document" },
  chart: { schema: chartInputSchema, extension: "svg", mime: "image/svg+xml", noun: "chart" },
} as const;

export type GeneratedOfficeResult =
  | { ok: true; kind: OfficeKind; title: string; artifactId: string; mime: string; bytes: number; downloadPath: string; sheets?: number; slides?: number }
  | { ok: false; error: string };

type OfficeContext = { runId: string; userId?: string; workspaceId?: string };

/**
 * Loads PNG or JPEG files the caller can already read (their own, or shared
 * with the workspace) so a deck or document can embed them.
 */
async function loadImages(env: Env, bucket: R2Bucket, ids: readonly string[], context: { userId: string; workspaceId: string }): Promise<Map<string, OfficeImage> | string> {
  const images = new Map<string, OfficeImage>();
  const unique = [...new Set(ids)];
  if (unique.length > MAX_IMAGES) return `Use at most ${MAX_IMAGES} different images.`;
  for (const id of unique) {
    const row = await env.AGENT_AUDIT!.prepare(
      `SELECT r2_key, size FROM files WHERE id=? AND workspace_id=? AND archived_at IS NULL AND (scope='workspace' OR created_by=?) AND mime IN ('image/png','image/jpeg')`,
    ).bind(id, context.workspaceId, context.userId).first<{ r2_key: string; size: number }>();
    if (!row) return `Image ${id} is not a PNG or JPEG file you can use.`;
    if (row.size > MAX_IMAGE_BYTES) return `Image ${id} is larger than 4 MB.`;
    const object = await bucket.get(row.r2_key);
    if (!object) return `Image ${id} could not be read.`;
    const bytes = new Uint8Array(await object.arrayBuffer());
    const size = imageSize(bytes);
    if (!size || bytes.byteLength > MAX_IMAGE_BYTES) return `Image ${id} is not a readable PNG or JPEG.`;
    images.set(id, { ...size, bytes });
  }
  return images;
}

export async function saveOfficeFile(env: Env, kind: OfficeKind, raw: unknown, context: OfficeContext): Promise<GeneratedOfficeResult> {
  const format = FORMATS[kind];
  const parsed = format.schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? ` (at ${issue.path.join(".")})` : "";
    return { ok: false, error: `${issue?.message ?? `Check the ${format.noun} input.`}${where}` };
  }
  const bucket = env.FILES ?? env.ARTIFACTS;
  if (!context.userId || !context.workspaceId || !env.AGENT_AUDIT || !bucket) return { ok: false, error: `Saving a ${format.noun} needs a signed-in user and file storage.` };
  const owner = { runId: context.runId, userId: context.userId, workspaceId: context.workspaceId };
  const data = parsed.data;
  let bytes: Uint8Array<ArrayBuffer>;
  let counts: { sheets?: number; slides?: number } = {};
  try {
    if ("sheets" in data) {
      bytes = buildXlsx(data);
      counts = { sheets: data.sheets.length };
    } else if ("slides" in data || "blocks" in data) {
      const ids = "slides" in data
        ? data.slides.flatMap((slide) => slide.kind === "image" ? [slide.imageFileId] : [])
        : data.blocks.flatMap((block) => block.kind === "image" ? [block.imageFileId] : []);
      const images = ids.length ? await loadImages(env, bucket, ids, owner) : new Map<string, OfficeImage>();
      if (typeof images === "string") return { ok: false, error: images };
      if ("slides" in data) {
        bytes = buildPptx(data, images);
        counts = { slides: data.slides.length };
      } else {
        bytes = buildDocx(data, images);
      }
    } else {
      bytes = new TextEncoder().encode(chartSvg(data.chart));
    }
  } catch {
    return { ok: false, error: `Your ${format.noun} could not be created. Please try again.` };
  }
  if (bytes.byteLength > MAX_OFFICE_FILE_BYTES) return { ok: false, error: `Keep the ${format.noun} under 5 MB.` };
  const stored = await storeGeneratedFile(env, bucket, {
    bytes, mime: format.mime, contentType: kind === "chart" ? "image/svg+xml; charset=utf-8" : format.mime,
    extension: format.extension, title: data.title, context: owner,
  });
  if (!stored) return { ok: false, error: `Your ${format.noun} could not be saved. Please try again.` };
  return { ok: true, kind, title: data.title, artifactId: stored.artifactId, mime: format.mime, bytes: bytes.byteLength, downloadPath: stored.downloadPath, ...counts };
}

import { z } from "zod";
import type { Env } from "../env.js";
import { insertFileRecord } from "../files/files-store.js";
import { chartSvg, pageChartSchema } from "./office-chart.js";
import { getBrandKit, type ResolvedBrandKit } from "../workspace-behaviour-store.js";

/** Storage prefix that marks a file as a Chat-generated report or page; Outputs and the preview route rely on it. */
export const GENERATED_DOCUMENT_PREFIX = "generated-documents/";
export const MAX_DOCUMENT_BYTES = 128 * 1024;

export type DocumentKind = "report" | "page";
export type GeneratedDocumentResult =
  | { ok: true; kind: DocumentKind; title: string; artifactId: string; mime: string; bytes: number; downloadPath: string; previewPath?: string; sourceCount?: number }
  | { ok: false; error: string };

const oneLine = (value: string) => ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
const titleSchema = z.string().trim().min(1, "Give it a one-line title.").max(160, "Keep the title under 160 characters.").refine(oneLine, "Use a one-line title.");
const sourceSchema = z.object({
  title: z.string().trim().min(1).max(200).refine(oneLine, "Use a one-line source title."),
  url: z.string().max(2048).refine((value) => {
    try {
      const url = new URL(value);
      return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
    } catch { return false; }
  }, "Source links must be http or https addresses.").optional(),
}).strict();

export const reportInputSchema = z.object({
  title: titleSchema.describe("Report title, one line."),
  markdown: z.string().min(1).max(MAX_DOCUMENT_BYTES).describe("The full report in Markdown, citing sources as [1], [2]."),
  sources: z.array(sourceSchema).max(32).optional().describe("Only the sources actually used, in citation order."),
}).strict();

export const pageInputSchema = z.object({
  title: titleSchema.describe("Page title, one line."),
  html: z.string().min(1).max(MAX_DOCUMENT_BYTES).describe("One self-contained static HTML document with inline CSS only. Place each chart with {{chart:id}}."),
  charts: z.array(pageChartSchema).max(8).optional().describe("Charts drawn as inline SVG where the HTML has {{chart:id}}."),
}).strict();

const CHART_PLACEHOLDER = /\{\{\s*chart:([a-z0-9-]{1,32})\s*\}\}/g;

/** Replaces each {{chart:id}} with that chart's SVG; every chart must be placed and every placeholder must name a chart. */
function withCharts(html: string, charts: ReadonlyArray<z.infer<typeof pageChartSchema>>): { html: string } | { error: string } {
  const byId = new Map<string, z.infer<typeof pageChartSchema>>();
  for (const chart of charts) {
    if (byId.has(chart.id)) return { error: `Use a different id for each chart ("${chart.id}" repeats).` };
    byId.set(chart.id, chart);
  }
  const placed = new Set<string>();
  const missing = new Set<string>();
  const result = html.replace(CHART_PLACEHOLDER, (_, id: string) => {
    const chart = byId.get(id);
    if (!chart) { missing.add(id); return ""; }
    placed.add(id);
    return chartSvg(chart);
  });
  if (missing.size) return { error: `No chart has the id ${[...missing].join(", ")}.` };
  const unplaced = [...byId.keys()].filter((id) => !placed.has(id));
  if (unplaced.length) return { error: `Place each chart in the HTML with {{chart:id}} (missing: ${unplaced.join(", ")}).` };
  return { html: result };
}

const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

const activeMarkup: Array<[RegExp, string]> = [
  [/<\s*\/?\s*(script|iframe|frame|frameset|object|embed|applet|portal|form|input|button|textarea|select|base|link|meta)\b/i, "script, embed, form, link, base and meta elements"],
  [/\son[a-z]+\s*=/i, "event handler attributes"],
  [/(javascript|vbscript)\s*:/i, "javascript: links"],
  [/@import\b/i, "@import"],
  [/url\(\s*(?!["']?\s*data:)/i, "url() references other than data: images"],
  [/\b(src|srcset|poster|data|action|formaction|xlink:href)\s*=\s*(?!["']?\s*data:)/i, "external sources (use data: images)"],
];

/** Static pages only: anything that could run code, load remote content or submit data is refused with a fixable message. */
export function unsafePageMarkup(html: string): string | null {
  const found = activeMarkup.filter(([pattern]) => pattern.test(html)).map(([, label]) => label);
  return found.length ? `Make the page static: remove ${found.join(", ")}.` : null;
}

function withPagePolicy(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}">`;
  const head = /<head\b[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + meta + html.slice(head.index + head[0].length);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  return doctype ? html.slice(0, doctype[0].length) + meta + html.slice(doctype[0].length) : meta + html;
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

/**
 * Workspace brand defaults for a generated page: colors and font as CSS the
 * page's own styles can override, and the logo inlined as a data: image (the
 * page policy allows nothing else). Values are re-checked before they reach CSS.
 */
export function withBrand(html: string, brand: ResolvedBrandKit, options: { logo?: boolean } = {}): string {
  const hex = (value?: string) => (value && /^#[0-9a-fA-F]{6}$/.test(value) ? value : null);
  const primary = hex(brand.primaryColor), accent = hex(brand.accentColor);
  const font = brand.fontFamily && /^[A-Za-z0-9][A-Za-z0-9 -]{0,79}$/.test(brand.fontFamily) ? brand.fontFamily : null;
  const rules = [
    primary || accent ? `:root{${primary ? `--brand-primary:${primary};` : ""}${accent ? `--brand-accent:${accent};` : ""}}` : "",
    font ? `body{font-family:"${font}",system-ui,sans-serif}` : "",
    primary ? "h1,h2,h3{color:var(--brand-primary)}" : "",
    accent ? "a{color:var(--brand-accent)}" : "",
    ".shiba-brand-logo{display:block;max-height:48px;max-width:240px;margin:0 0 16px}",
  ].join("");
  const logo = options.logo !== false && brand.logo
    ? `<img class="shiba-brand-logo" alt="" src="data:${brand.logo.mime};base64,${base64(brand.logo.bytes)}">`
    : "";
  const style = `<style data-shiba-brand>${rules}</style>`;
  // The brand style goes first in <head> so the page's own CSS wins any conflict.
  const policy = /<meta http-equiv="Content-Security-Policy"[^>]*>/i.exec(html);
  let branded = policy ? html.slice(0, policy.index + policy[0].length) + style + html.slice(policy.index + policy[0].length) : style + html;
  if (logo) {
    const body = /<body\b[^>]*>/i.exec(branded);
    if (body) branded = branded.slice(0, body.index + body[0].length) + logo + branded.slice(body.index + body[0].length);
    else {
      const headEnd = /<\/head\s*>/i.exec(branded);
      const at = headEnd ? headEnd.index + headEnd[0].length : (policy ? policy.index + policy[0].length : 0) + style.length;
      branded = branded.slice(0, at) + logo + branded.slice(at);
    }
  }
  return branded;
}

function withSources(markdown: string, sources: Array<z.infer<typeof sourceSchema>>): string {
  if (!sources.length) return markdown;
  const escape = (value: string) => value.replace(/[\\[\]()*_`<>]/g, (char) => `\\${char}`);
  const list = sources.map((source, index) => `${index + 1}. ${source.url ? `[${escape(source.title)}](${encodeURI(source.url)})` : escape(source.title)}`);
  return `${markdown.trimEnd()}\n\n## Sources\n\n${list.join("\n")}\n`;
}

function fileName(title: string, extension: string): string {
  const base = title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled";
  return `${base}.${extension}`;
}

/** Saves a model-written report or page as a private file of the requesting user; no provider call and no sandbox. */
export async function saveGeneratedDocument(
  env: Env,
  kind: DocumentKind,
  raw: unknown,
  context: { runId: string; userId?: string; workspaceId?: string },
): Promise<GeneratedDocumentResult> {
  const parsed = kind === "report" ? reportInputSchema.safeParse(raw) : pageInputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? `Use a one-line title and a ${kind} under 128 KB.` };
  const bucket = env.FILES ?? env.ARTIFACTS;
  if (!context.userId || !context.workspaceId || !env.AGENT_AUDIT || !bucket) return { ok: false, error: "Saving reports and pages needs a signed-in user and file storage." };
  const { title } = parsed.data;
  let text: string;
  let sourceCount: number | undefined;
  if ("markdown" in parsed.data) {
    if (!parsed.data.markdown.trim()) return { ok: false, error: "The report is empty." };
    const sources = parsed.data.sources ?? [];
    text = withSources(parsed.data.markdown, sources);
    sourceCount = sources.length;
  } else {
    const unsafe = unsafePageMarkup(parsed.data.html);
    if (unsafe) return { ok: false, error: unsafe };
    const charted = withCharts(parsed.data.html, parsed.data.charts ?? []);
    if ("error" in charted) return { ok: false, error: charted.error };
    text = withPagePolicy(charted.html);
    const brand = await getBrandKit(env, context.workspaceId, { includeLogo: true });
    if (brand) {
      // A large logo may not fit the page budget; keep the colors and font then.
      const fits = (value: string) => new TextEncoder().encode(value).byteLength <= MAX_DOCUMENT_BYTES;
      const withLogo = withBrand(text, brand);
      text = fits(withLogo) ? withLogo : withBrand(text, brand, { logo: false });
    }
  }
  if (text.includes("\u0000")) return { ok: false, error: `The ${kind} contains a null character.` };
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) return { ok: false, error: `Keep the ${kind} under 128 KB.` };
  const extension = kind === "report" ? "md" : "html";
  const mime = kind === "report" ? "text/markdown" : "text/html";
  const stored = await storeGeneratedFile(env, bucket, { bytes, mime, contentType: `${mime}; charset=utf-8`, extension, title, context: { ...context, userId: context.userId, workspaceId: context.workspaceId } });
  if (!stored) return { ok: false, error: `Your ${kind} could not be saved. Please try again.` };
  const { artifactId, downloadPath } = stored;
  return kind === "report"
    ? { ok: true, kind, title, artifactId, mime, bytes: bytes.byteLength, downloadPath, sourceCount }
    : { ok: true, kind, title, artifactId, mime, bytes: bytes.byteLength, downloadPath, previewPath: `/api/files/${artifactId}/preview` };
}

/**
 * Writes generated bytes under the generated-documents prefix and records them
 * as a private file of the requesting user. Returns null after undoing any
 * partial write, so callers phrase their own retry message.
 */
export async function storeGeneratedFile(
  env: Env,
  bucket: R2Bucket,
  input: { bytes: Uint8Array<ArrayBuffer>; mime: string; contentType: string; extension: string; title: string; context: { runId: string; userId: string; workspaceId: string } },
): Promise<{ artifactId: string; downloadPath: string } | null> {
  const { bytes, mime, extension, context } = input;
  const key = `${GENERATED_DOCUMENT_PREFIX}${encodeURIComponent(context.workspaceId)}/${crypto.randomUUID()}.${extension}`;
  try {
    await bucket.put(key, bytes, { httpMetadata: { contentType: input.contentType }, customMetadata: { kind: "output", runId: context.runId } });
  } catch {
    return null;
  }
  try {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const file = await insertFileRecord(env, {
      workspaceId: context.workspaceId, scope: "personal", name: fileName(input.title, extension), mime,
      size: bytes.byteLength, r2Key: key, sha256, createdBy: context.userId, ingestionState: "done",
    });
    return { artifactId: file.id, downloadPath: `/api/files/${file.id}/download` };
  } catch {
    await env.AGENT_AUDIT?.prepare("DELETE FROM files WHERE r2_key=? AND created_by=?").bind(key, context.userId).run().catch(() => {});
    await bucket.delete(key).catch(() => {});
    return null;
  }
}

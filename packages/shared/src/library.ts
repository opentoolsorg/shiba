import { z } from "zod";

export const libraryFileTypeSchema = z.enum(["images", "documents", "code", "spreadsheets", "audio-video", "notes", "pages", "results", "other"]);
export type LibraryFileType = z.infer<typeof libraryFileTypeSchema>;

const extension = (name: string) => {
  const lower = name.toLowerCase();
  if (!lower.includes(".") || (lower.startsWith(".") && lower.indexOf(".") === lower.lastIndexOf("."))) return "";
  return lower.split(".").pop() ?? "";
};

/** Type filter bucket derived only from the stored MIME type and file name. */
export function libraryFileTypeFor(mime: string, name: string): LibraryFileType {
  const type = mime.split(";")[0]!.trim().toLowerCase();
  const ext = extension(name);
  if (type.startsWith("image/") || ["png", "jpg", "jpeg", "webp", "gif", "avif"].includes(ext)) return "images";
  if (type.startsWith("audio/") || type.startsWith("video/") || ["mp3", "wav", "m4a", "aac", "ogg", "mp4", "mov", "webm", "mkv"].includes(ext)) return "audio-video";
  if (type === "text/csv" || type.includes("spreadsheet") || ["csv", "tsv", "xlsx", "xls", "ods"].includes(ext)) return "spreadsheets";
  if (type === "application/json" || type.includes("javascript") || ["js", "jsx", "ts", "tsx", "css", "py", "rb", "go", "rs", "java", "c", "cc", "cpp", "h", "hpp", "sh", "sql", "xml", "yaml", "yml", "toml", "json"].includes(ext)) return "code";
  if (type === "application/pdf" || type.startsWith("text/") || type.includes("wordprocessingml") || type.includes("presentationml") || ["md", "markdown", "txt", "pdf", "doc", "docx", "ppt", "pptx", "rtf", "html", "htm"].includes(ext)) return "documents";
  return "other";
}

export const librarySourceSchema = z.object({
  kind: z.enum(["knowledge-file", "run-attachment", "run-deliverable", "workspace-archive", "output-archive", "note", "page", "job", "run-preview", "saved-file"]),
  label: z.string(),
  runId: z.string().optional(),
  sessionId: z.string().optional(),
  agentId: z.string().optional(),
  agentName: z.string().optional(),
  workflowId: z.string().optional(),
  workflowName: z.string().optional(),
  agentDeleted: z.boolean().optional(),
});
export type LibrarySource = z.infer<typeof librarySourceSchema>;

export const libraryItemSchema = z.object({
  id: z.string(),
  type: libraryFileTypeSchema,
  title: z.string(),
  mime: z.string(),
  bytes: z.number().int().nonnegative().optional(),
  sha256: z.string().optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int().optional(),
  deletedAt: z.number().int().optional(),
  folderId: z.string().nullable().optional(),
  folderName: z.string().optional(),
  description: z.string(),
  /** An employee or a tool made this file. A person did not upload it. */
  generated: z.boolean().optional(),
  /** What the person asked for, when a tool made this image or video. */
  prompt: z.string().optional(),
  downloadPath: z.string().optional(),
  previewPath: z.string().optional(),
  /** What opens on its own page in the dashboard, in place of a download. */
  open: z.object({ view: z.enum(["notes", "pages", "jobs"]), id: z.string(), scope: z.enum(["personal", "workspace"]).optional() }).optional(),
  source: librarySourceSchema,
});
export type LibraryItem = z.infer<typeof libraryItemSchema>;

export const libraryGroupSchema = z.object({ id: z.string(), name: z.string(), count: z.number().int().nonnegative() });
export type LibraryGroup = z.infer<typeof libraryGroupSchema>;

export const libraryCountsSchema = z.object({
  all: z.number().int().nonnegative(),
  recent: z.number().int().nonnegative(),
  notInFolder: z.number().int().nonnegative(),
  deleted: z.number().int().nonnegative(),
  deletedAgents: z.number().int().nonnegative(),
  types: z.record(libraryFileTypeSchema, z.number().int().nonnegative()),
});
export type LibraryCounts = z.infer<typeof libraryCountsSchema>;

export const libraryResponseSchema = z.object({
  generatedAt: z.number().int(),
  counts: libraryCountsSchema,
  agents: z.array(libraryGroupSchema),
  workflows: z.array(libraryGroupSchema),
  items: z.array(libraryItemSchema),
  deletedItems: z.array(libraryItemSchema),
  truncated: z.boolean(),
  incomplete: z.boolean(),
  incompleteSources: z.array(z.enum(["files", "runs", "archives", "agents", "notes", "pages", "results", "saved files"])).optional(),
});
export type LibraryResponse = z.infer<typeof libraryResponseSchema>;

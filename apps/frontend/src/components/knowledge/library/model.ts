import type { LibraryFileType, LibraryItem, LibraryResponse } from "@shiba/shared";

export type Section = { kind: "all" } | { kind: "recent" } | { kind: "unfiled" } | { kind: "deleted" } | { kind: "deleted-agents" } | { kind: "agent"; id: string } | { kind: "workflow"; id: string };
export type TypeFilter = "all" | LibraryFileType;

export const TYPE_TABS: Array<[TypeFilter, string]> = [
  ["all", "All"], ["images", "Images"], ["documents", "Documents"], ["code", "Code"],
  ["spreadsheets", "Spreadsheets"], ["audio-video", "Audio and video"], ["notes", "Notes"], ["pages", "Pages"], ["results", "Results"], ["other", "Other"],
];

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function sectionKey(section: Section): string {
  return "id" in section ? `${section.kind}:${section.id}` : section.kind;
}

/** Who made or kept a file that the person did not add. */
export function madeBy(item: LibraryItem): string | null {
  if (item.source.kind === "saved-file") return item.source.label;
  if (!item.generated) return null;
  return item.source.agentName ? `Made by ${item.source.agentName}` : "Generated";
}

export function itemText(item: LibraryItem): string {
  return [item.title, madeBy(item), item.prompt, item.description, item.mime, item.source.label, item.source.agentName, item.source.workflowName, item.folderName].filter(Boolean).join(" ").toLowerCase();
}

export function inSection(item: LibraryItem, section: Section, now: number): boolean {
  if (section.kind === "all") return !item.deletedAt;
  if (section.kind === "recent") return !item.deletedAt && (item.updatedAt ?? item.createdAt) >= now - WEEK_MS;
  if (section.kind === "unfiled") return !item.deletedAt && item.source.kind === "knowledge-file" && !item.folderId;
  if (section.kind === "deleted") return Boolean(item.deletedAt);
  if (section.kind === "deleted-agents") return Boolean(item.source.agentDeleted);
  if (section.kind === "agent") return item.source.agentId === section.id;
  return item.source.workflowId === section.id;
}

export function inlineUrl(path: string): string {
  return `${path}${path.includes("?") ? "&" : "?"}inline=1`;
}

export function imagePreview(item: LibraryItem): string | null {
  // An SVG shows only when it is a chart that Shiba drew.
  if (!item.previewPath || (item.mime === "image/svg+xml" && !item.generated) || item.type !== "images") return null;
  return inlineUrl(item.previewPath);
}

export function videoPreview(item: LibraryItem): string | null {
  return item.previewPath && item.mime.startsWith("video/") ? inlineUrl(item.previewPath) : null;
}

const FALLBACK_LABEL: Record<LibraryFileType, string> = { images: "IMG", documents: "DOC", code: "CODE", spreadsheets: "SHEET", "audio-video": "AV", notes: "NOTE", pages: "PAGE", results: "WORK", other: "FILE" };

export function badgeLabel(item: LibraryItem): string {
  // The title of a note, a page or a result is a sentence, not a file name.
  if (item.open) return FALLBACK_LABEL[item.type];
  const name = item.title.toLowerCase();
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1) : "";
  if (/^[a-z0-9]{1,5}$/.test(ext)) return ext.toUpperCase();
  return FALLBACK_LABEL[item.type];
}

export type BadgeTone = "accent" | "danger" | "success" | "spot" | "neutral";

export function badgeTone(item: LibraryItem): BadgeTone {
  const label = badgeLabel(item);
  if (label === "PDF") return "danger";
  if (label === "MD" || label === "TS" || label === "TSX") return "accent";
  if (item.type === "spreadsheets") return "success";
  if (item.type === "audio-video") return "spot";
  return "neutral";
}


export function sectionTitle(section: Section, data: LibraryResponse | null): string {
  if (section.kind === "all") return "Library";
  if (section.kind === "recent") return "Recent";
  if (section.kind === "unfiled") return "Files not in a folder";
  if (section.kind === "deleted") return "Deleted files";
  if (section.kind === "deleted-agents") return "Deleted AI employees";
  if (section.kind === "agent") return data?.agents.find((agent) => agent.id === section.id)?.name ?? "AI employee";
  return data?.workflows.find((workflow) => workflow.id === section.id)?.name ?? "Workflow";
}

export type LibraryView = "masonry" | "grid" | "list";
export const VIEW_KEY = "shiba.library.view";

export function readView(): LibraryView {
  try {
    const value = localStorage.getItem(VIEW_KEY);
    return value === "grid" || value === "list" ? value : "masonry";
  } catch {
    return "masonry";
  }
}

export function writeView(view: LibraryView): void {
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // The view choice is a per-viewer convenience; storage may be unavailable.
  }
}

/** Bytes a browser can save directly: archives open in a new tab and deleted files carry no path. */
export function isDownloadable(item: LibraryItem): boolean {
  return Boolean(item.downloadPath) && item.source.kind !== "workspace-archive" && item.source.kind !== "output-archive";
}

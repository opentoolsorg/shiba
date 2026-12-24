import { BarChart3, BookOpen, Download, FileSpreadsheet, FileText, Maximize2, PanelsTopLeft, Presentation, X } from "lucide-react";
import { useEffect, useState } from "react";
import { MarkdownPreview } from "./TaskDetailSections";
import { Dialog, DialogBackdrop, DialogBody, DialogClose, DialogContent, DialogHeader, DialogTitle } from "./ui/Dialog";

export interface GeneratedDocument {
  kind: "report" | "page";
  artifactId: string;
  title: string;
}

export function isDocumentArtifactId(value: unknown): value is string {
  return typeof value === "string" && /^file_[a-f0-9]{24}$/.test(value);
}

/** A Chat image result rendered from its validated file id, never from a path the tool returned. */
export function GeneratedImageCard({ output, prompt }: { output: unknown; prompt?: unknown }) {
  const result = output && typeof output === "object" ? output as Record<string, unknown> : null;
  if (result?.ok === false && typeof result.error === "string") return <p className="wrap-break-word text-sm text-(--destructive)">{result.error}</p>;
  if (result?.ok !== true || !isDocumentArtifactId(result.artifactId)) return null;
  const href = `/api/files/${result.artifactId}/download`;
  return <figure className="flex min-w-0 w-full max-w-2xl flex-col gap-3 rounded-(--radius-card) border border-(--border-1) bg-(--card) p-4">
    <img src={href} alt={typeof prompt === "string" && prompt.trim() ? prompt : "Created in Chat"} loading="lazy" className="max-h-[60dvh] w-full object-contain" />
    <a className={`${action} self-start`} download href={href}><Download aria-hidden="true" size={14} />Download</a>
  </figure>;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

const action = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-(--border-1) px-3 text-xs font-medium hover:bg-(--secondary) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";

function PagePreview({ artifact, expanded = false }: { artifact: GeneratedDocument; expanded?: boolean }) {
  return <iframe
    title={`Page preview: ${artifact.title}`}
    src={`/api/files/${artifact.artifactId}/preview`}
    sandbox=""
    referrerPolicy="no-referrer"
    loading="lazy"
    className={`block w-full min-w-0 rounded-lg border border-(--border-1) ${expanded ? "h-[72dvh]" : "h-64 max-h-[40dvh]"}`}
  />;
}

function ReportBody({ artifactId }: { artifactId: string }) {
  const [body, setBody] = useState<string | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (error) return;
    const controller = new AbortController();
    void fetch(`/api/files/${artifactId}/download`, { credentials: "same-origin", redirect: "error", signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Report unavailable");
        return response.text();
      })
      .then((text) => { if (!controller.signal.aborted) setBody(text); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [artifactId, error]);
  if (error) return <div className="space-y-3">
    <p role="alert">Couldn’t load this report.</p>
    <button type="button" className={action} onClick={() => setError(false)}>Retry</button>
  </div>;
  if (body === null) return <p role="status">Loading report…</p>;
  return <MarkdownPreview source={body} allowMailto={false} />;
}

function DocumentViewer({ artifact, onClose }: { artifact: GeneratedDocument; onClose: () => void }) {
  return (
    <Dialog defaultOpen onOpenChange={(next) => { if (!next) onClose(); }} closeOnOutsidePress={false}>
      <DialogBackdrop />
      <DialogContent className={`max-h-[90dvh] w-[calc(100%-2rem)] overflow-hidden p-0 ${artifact.kind === "page" ? "max-w-5xl" : "max-w-2xl"}`}>
        <DialogHeader className="items-center px-4 py-2">
          <DialogTitle className="min-w-0 wrap-break-word text-base">{artifact.title}</DialogTitle>
          <DialogClose className={`${action} shrink-0`}><X aria-hidden="true" size={14} />Close</DialogClose>
        </DialogHeader>
        <DialogBody className="min-w-0 p-4 text-sm leading-relaxed">
          {artifact.kind === "page" ? <PagePreview artifact={artifact} expanded /> : <ReportBody artifactId={artifact.artifactId} />}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

export function DocumentActions({ document: artifact, compact = false }: { document: GeneratedDocument; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const report = artifact.kind === "report";
  const Icon = report ? BookOpen : Maximize2;
  return <div className="flex min-w-0 flex-wrap gap-2">
    <button type="button" className={action} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Icon aria-hidden="true" size={14} />
      {report ? compact ? "Read" : "Read report" : compact ? "Preview" : "Open preview"}
    </button>
    <a className={action} download href={`/api/files/${artifact.artifactId}/download`}><Download aria-hidden="true" size={14} />Download</a>
    {open && <DocumentViewer key={artifact.artifactId} artifact={artifact} onClose={() => setOpen(false)} />}
  </div>;
}

export function GeneratedDocumentCard({ kind, output }: { kind: GeneratedDocument["kind"]; output: unknown }) {
  if (!output || typeof output !== "object") return null;
  const result = output as Record<string, unknown>;
  if (result.ok === false && typeof result.error === "string") return <p className="wrap-break-word text-sm text-(--destructive)">{result.error}</p>;
  if (result.ok !== true || result.kind !== kind || !isDocumentArtifactId(result.artifactId) ||
      typeof result.title !== "string" || !result.title.trim() || typeof result.downloadPath !== "string" ||
      !isCount(result.bytes)) return null;
  const report = kind === "report";
  const sourceCount = report && isCount(result.sourceCount) ? result.sourceCount : null;
  if (report && (result.mime !== "text/markdown" || sourceCount === null)) return null;
  if (!report && (result.mime !== "text/html" || typeof result.previewPath !== "string")) return null;
  const artifact: GeneratedDocument = { kind, title: result.title, artifactId: result.artifactId };
  const Icon = report ? FileText : PanelsTopLeft;
  return <article className="flex min-w-0 w-full max-w-2xl flex-col gap-3 rounded-(--radius-card) border border-(--border-1) bg-(--card) p-4">
    <div className="flex items-center gap-2 text-xs text-(--muted-foreground-2)">
      <Icon aria-hidden="true" size={16} />
      <span>{report ? "Report" : "Web page"}</span>
      {sourceCount !== null && <span className="border-l border-(--border-1) pl-2">{sourceCount} {sourceCount === 1 ? "source" : "sources"}</span>}
    </div>
    <h3 className="wrap-break-word text-base font-semibold text-(--fg)">{artifact.title}</h3>
    {!report && <PagePreview artifact={artifact} />}
    <DocumentActions document={artifact} />
  </article>;
}

/** Office files and charts generated in Chat: downloadable, with an image preview for charts only. */
export type GeneratedFileKind = "spreadsheet" | "presentation" | "document" | "chart";

const GENERATED_FILES: Record<GeneratedFileKind, { label: string; mime: string; extension: string; Icon: typeof FileText }> = {
  spreadsheet: { label: "Spreadsheet", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", extension: "xlsx", Icon: FileSpreadsheet },
  presentation: { label: "Slide deck", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", extension: "pptx", Icon: Presentation },
  document: { label: "Word document", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", extension: "docx", Icon: FileText },
  chart: { label: "Chart", mime: "image/svg+xml", extension: "svg", Icon: BarChart3 },
};

export const GENERATED_FILE_TOOLS: Record<string, GeneratedFileKind> = {
  generate_spreadsheet: "spreadsheet", generate_presentation: "presentation", generate_document: "document", generate_chart: "chart",
};

export function generatedFileKind(value: unknown): GeneratedFileKind | null {
  return typeof value === "string" && Object.hasOwn(GENERATED_FILES, value) ? value as GeneratedFileKind : null;
}

/** True when a listed file's mime type is the one its generated kind is saved as. */
export function isGeneratedFileMime(kind: GeneratedFileKind, mime: unknown): boolean {
  return GENERATED_FILES[kind].mime === mime;
}

export function generatedFileLabel(kind: GeneratedFileKind): string {
  return GENERATED_FILES[kind].label;
}

export function GeneratedFileIcon({ kind, size }: { kind: GeneratedFileKind; size: number }) {
  const { Icon } = GENERATED_FILES[kind];
  return <Icon aria-hidden="true" size={size} className="text-(--muted-foreground-2)" />;
}

export function GeneratedFileCard({ kind, output }: { kind: GeneratedFileKind; output: unknown }) {
  if (!output || typeof output !== "object") return null;
  const result = output as Record<string, unknown>;
  if (result.ok === false && typeof result.error === "string") return <p className="wrap-break-word text-sm text-(--destructive)">{result.error}</p>;
  const format = GENERATED_FILES[kind];
  if (result.ok !== true || result.kind !== kind || result.mime !== format.mime || !isDocumentArtifactId(result.artifactId) ||
      typeof result.title !== "string" || !result.title.trim() || !isCount(result.bytes)) return null;
  const href = `/api/files/${result.artifactId}/download`;
  const count = kind === "spreadsheet" && isCount(result.sheets) ? `${result.sheets} ${result.sheets === 1 ? "sheet" : "sheets"}`
    : kind === "presentation" && isCount(result.slides) ? `${result.slides} ${result.slides === 1 ? "slide" : "slides"}` : null;
  return <article className="flex min-w-0 w-full max-w-2xl flex-col gap-3 rounded-(--radius-card) border border-(--border-1) bg-(--card) p-4">
    <div className="flex items-center gap-2 text-xs text-(--muted-foreground-2)">
      <format.Icon aria-hidden="true" size={16} />
      <span>{format.label}</span>
      {count && <span className="border-l border-(--border-1) pl-2">{count}</span>}
    </div>
    <h3 className="wrap-break-word text-base font-semibold text-(--fg)">{result.title}</h3>
    {kind === "chart" && <img src={href} alt={result.title} loading="lazy" className="max-h-[60dvh] w-full bg-white object-contain" />}
    <a className={`${action} self-start`} download={`${result.title}.${format.extension}`} href={href}><Download aria-hidden="true" size={14} />Download .{format.extension}</a>
  </article>;
}

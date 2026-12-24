import { useEffect, useReducer, useState, type JSX, type FormEvent } from "react";
import { Download, FileArchive, FileText, MessageSquare, PanelsTopLeft } from "lucide-react";
import type { AppNavView } from "../AppNavRail";
import { DocumentActions, GeneratedFileIcon, generatedFileKind, generatedFileLabel, isDocumentArtifactId, isGeneratedFileMime, type GeneratedDocument, type GeneratedFileKind } from "../GeneratedDocumentCard";
import { LoadErrorState } from "../LoadErrorState";
import { MainCard } from "../ui/ContextPanel";
import { VideoArtifactPlayer } from "../VideoArtifactPlayer";

interface OutputItem {
  id: string;
  kind: "run-deliverable" | "output";
  title: string;
  mime: string;
  downloadPath: string;
  createdAt: number;
  runId?: string;
  documentKind?: GeneratedDocument["kind"] | GeneratedFileKind;
  media?: { kind: "image" | "video"; mode: string; label: string; prompt: string; aspectRatio: string; durationSeconds?: number; width?: number; height?: number };
}

interface MediaOptions { imageModels: Array<{ id: string; label: string; supportsDimensions: boolean }>; imageAspectRatios: string[]; video?: { enabled: boolean; reason?: string | null; aspectRatios: string[] } }
const modeLabels: Record<string, string> = { "text-to-image": "Created from a description", "text-to-video": "Created from a description", "image-to-video": "Animated from an image", "reference-to-video": "Made with reference images", "motion-control": "Motion copied from a video", "video-editing": "Edited from a video" };
const shapeLabels: Record<string, string> = { "1:1": "Square", "16:9": "Wide", "9:16": "Tall", "4:3": "Landscape", "3:4": "Portrait" };

export function OutputsView({ onNavigate, onOpenEvidence }: { onNavigate?: (view: AppNavView) => void; onOpenEvidence?: (runId: string) => void } = {}): JSX.Element {
  const [items, setItems] = useState<OutputItem[] | null>(null);
  const [filter, setFilter] = useState<"" | "archive" | "image" | "video" | "document">("");
  const [revision, refresh] = useReducer((n: number) => n + 1, 0);
  const [error, setError] = useState<string | null>(null);
  const [options, setOptions] = useState<MediaOptions | null>(null);
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [videoShape, setVideoShape] = useState("16:9");
  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState("");
  const [aspectRatio, setAspectRatio] = useState("1:1");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    setError(null);
    setItems(null);
    const query = filter ? `?type=${filter}` : "";
    void fetch(`/api/outputs${query}`, { credentials: "same-origin", cache: "no-store" }).then(async (response) => {
      const body = await response.json() as { items?: OutputItem[]; error?: string };
      if (!response.ok || !Array.isArray(body.items)) throw new Error(body.error ?? `Outputs unavailable (${response.status}).`);
      if (active) setItems(body.items);
    }).catch((err: unknown) => {
      if (!active) return;
      setItems([]);
      setError(err instanceof Error ? err.message : "Outputs failed to load.");
    });
    return () => { active = false; };
  }, [filter, revision]);
  useEffect(() => {
    let active = true;
    void fetch("/api/outputs/media-options", { credentials: "same-origin", cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("Image creation options are unavailable.");
      const body = await response.json() as MediaOptions;
      if (active) setOptions(body);
    }).catch(() => { if (active) { setOptions(null); setOptionsFailed(true); } });
    return () => { active = false; };
  }, []);

  const videoEnabled = options?.video?.enabled === true;
  const videoShapes = options?.video?.aspectRatios.length ? options.video.aspectRatios : ["16:9"];
  const shape = videoShapes.includes(videoShape) ? videoShape : videoShapes[0];
  const videoReason = optionsFailed ? "Video options could not be loaded. Refresh the page to try again." : options?.video?.reason ?? "Video creation is not available in this workspace.";

  async function createImage(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/outputs/images", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt, ...(model ? { model } : {}), aspectRatio }) });
      const body = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !body.ok) throw new Error(body.error ?? "Your image could not be created. Please try again.");
      setPrompt("");
      setFilter((current) => current === filter && current ? "image" : current);
      refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Your image could not be created."); }
    finally { setBusy(false); }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
      <MainCard>
        <header className="mb-3">
          <h1 className="text-lg font-medium">Outputs</h1>
          <p className="text-sm text-(--muted-foreground-2)">Run deliverables, generated media, and documents from your workspace.</p>
          <p className="mt-1 text-xs text-(--muted-foreground-2)">
            A saved output is not proof that every check passed. Inspect the run result, commands, and exit status before approving publication.
            {onNavigate ? <>{" "}
              <button type="button" className="font-medium text-(--fg) underline underline-offset-2" onClick={() => onNavigate("approvals")}>Review approvals</button>
              {" · "}
              <button type="button" className="font-medium text-(--fg) underline underline-offset-2" onClick={() => onNavigate("diff")}>Open pull requests</button>
            </> : null}
          </p>
        </header>
        {!!options?.imageModels.length && <form onSubmit={(event) => void createImage(event)} className="mb-6 space-y-3 rounded-(--radius-card) border border-(--border-1) p-4">
          <h2 className="font-medium">Create an image</h2>
          <label className="block text-sm">Describe your image
            <textarea required maxLength={2000} value={prompt} onChange={(event) => setPrompt(event.target.value)} className="mt-1 block min-h-24 w-full rounded-(--radius-control) border border-(--border-1) bg-(--card) p-2" placeholder="A quiet coastal town at sunrise…" />
          </label>
          <div className="flex flex-wrap items-end gap-3">
            <label className="min-w-0 max-w-full text-sm">Style<select value={model} onChange={(event) => setModel(event.target.value)} className="mt-1 block min-h-11 max-w-full rounded-(--radius-control) border border-(--border-1) bg-(--card) px-3">
              <option value="">Choose for me</option>
              {options.imageModels.filter((item) => aspectRatio === "1:1" || item.supportsDimensions).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select></label>
            <label className="text-sm">Shape<select value={aspectRatio} onChange={(event) => { setAspectRatio(event.target.value); if (event.target.value !== "1:1" && options.imageModels.some((item) => item.id === model && !item.supportsDimensions)) setModel(""); }} className="mt-1 block min-h-11 rounded-(--radius-control) border border-(--border-1) bg-(--card) px-3">
              {options.imageAspectRatios.map((shape) => <option key={shape} value={shape}>{shapeLabels[shape] ?? "Custom"} · {shape}</option>)}
            </select></label>
            <button type="submit" disabled={busy || !prompt.trim()} className="min-h-11 rounded-full border border-(--border-1) bg-(--primary) px-4 text-sm text-(--primary-text) hover:bg-(--button-primary-hover) disabled:opacity-50">{busy ? "Creating your image…" : "Create image"}</button>
          </div>
        </form>}
        {(options || optionsFailed) && <section aria-labelledby="outputs-video-heading" className="mb-6 flex flex-col gap-3 rounded-(--radius-card) border border-(--border-1) p-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h2 id="outputs-video-heading" className="font-medium">Create a video</h2>
            {videoEnabled
              ? <p className="mt-1 text-sm text-(--muted-foreground-2)">Videos are made in Chat. You can edit the description there, and nothing is generated until you approve it.</p>
              : <p id="outputs-video-reason" className="mt-1 text-sm text-(--muted-foreground-2)">{videoReason}</p>}
          </div>
          {videoEnabled ? <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm">Video shape<select value={shape} onChange={(event) => setVideoShape(event.target.value)} className="mt-1 block min-h-11 rounded-(--radius-control) border border-(--border-1) bg-(--card) px-3">
              {videoShapes.map((shape) => <option key={shape} value={shape}>{shapeLabels[shape] ?? "Custom"} · {shape}</option>)}
            </select></label>
            <a href={`/threads/?${new URLSearchParams({ prompt: `Create a ${shape} video of `, create: "video" })}`} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-(--border-1) bg-(--primary) px-4 text-sm text-(--primary-text) hover:bg-(--button-primary-hover)">
              <MessageSquare aria-hidden="true" size={14} /> Create in Chat
            </a>
          </div> : <button type="button" disabled aria-describedby="outputs-video-reason" className="inline-flex min-h-11 shrink-0 items-center gap-2 self-start rounded-full border border-(--border-1) px-4 text-sm opacity-50 sm:self-auto">
            <MessageSquare aria-hidden="true" size={14} /> Create in Chat
          </button>}
        </section>}
        <nav aria-label="Output types" className="mb-4 flex flex-wrap gap-2">
          {([["", "All"], ["image", "Images"], ["video", "Videos"], ["document", "Documents"], ["archive", "Run deliverables"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className={`min-h-11 rounded-full border border-(--border-1) px-4 text-sm ${filter === value ? "bg-(--panel-2) font-medium" : "bg-(--card)"}`}>{label}</button>)}
        </nav>
        {error ? <LoadErrorState message={error} onRetry={refresh} /> : null}
        {items === null ? <p role="status" className="py-6 text-sm">Loading outputs…</p> : !items.length && !error ? <div className="rounded-lg border border-dashed border-(--border-1) px-4 py-12 text-center"><h2 className="font-medium">{filter === "document" ? "No documents yet" : "No outputs yet"}</h2><p className="mt-2 text-sm text-(--muted-foreground-2)">{filter === "document" ? "Create a report or a page in Chat to see it here." : "Create an image, generate a document in Chat, or finish a task to see your work here."}</p></div> : null}
        <ul className="grid gap-4 text-sm sm:grid-cols-2 xl:grid-cols-3">
          {items?.map((item) => <OutputTile key={item.id} item={item} documentsOnly={filter === "document"} onOpenEvidence={onOpenEvidence} />)}
        </ul>
      </MainCard>
    </div>
  );
}

function OutputTile({ item, documentsOnly, onOpenEvidence }: { item: OutputItem; documentsOnly: boolean; onOpenEvidence?: (runId: string) => void }): JSX.Element {
  const image = typeof item.mime === "string" && item.mime.startsWith("image/");
  const media = item.kind === "output" && (image || item.mime === "video/mp4");
  const archive = item.kind === "run-deliverable" && item.mime === "application/zip";
  const isDocument = documentsOnly || item.documentKind !== undefined || (!media && !archive);
  const date = new Date(item.createdAt);
  let preview: JSX.Element;
  let label: string;
  let actions: JSX.Element | null = null;

  if (isDocument) {
    const document: GeneratedDocument | null = item.kind === "output" && isDocumentArtifactId(item.id) && (
      (item.documentKind === "report" && item.mime === "text/markdown") ||
      (item.documentKind === "page" && item.mime === "text/html")
    ) ? { artifactId: item.id, kind: item.documentKind, title: item.title } : null;
    const listedKind = item.kind === "output" && isDocumentArtifactId(item.id) ? generatedFileKind(item.documentKind) : null;
    const fileKind = listedKind && isGeneratedFileMime(listedKind, item.mime) ? listedKind : null;
    if (fileKind) {
      const href = `/api/files/${item.id}/download`;
      preview = fileKind === "chart"
        ? <img src={href} alt={item.title} loading="lazy" className="aspect-video w-full bg-white object-contain" />
        : <GeneratedFileIcon kind={fileKind} size={32} />;
      label = generatedFileLabel(fileKind);
      actions = <a download className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-(--radius-control) border border-(--border-1) px-3 text-xs" href={href}><Download size={12} /> Download</a>;
    } else {
      const Icon = document?.kind === "page" ? PanelsTopLeft : FileText;
      preview = <Icon aria-hidden="true" size={32} className="text-(--muted-foreground-2)" />;
      label = document ? (document.kind === "page" ? "Web page" : "Report") : "Document unavailable";
      if (document) actions = <DocumentActions document={document} compact />;
    }
  } else {
    preview = image ? <img src={item.downloadPath} alt={item.media?.prompt ?? item.title} loading="lazy" className="aspect-video w-full object-contain" />
      : archive ? <FileArchive aria-hidden="true" size={32} className="text-(--muted-foreground-2)" />
      : <VideoArtifactPlayer src={item.downloadPath} title={item.title} />;
    label = item.media
      ? [`Made with ${item.media.label}`, item.media.aspectRatio, item.media.durationSeconds ? `${item.media.durationSeconds} sec` : null, modeLabels[item.media.mode]].filter(Boolean).join(" · ")
      : archive ? "Run deliverable" : image ? "Image" : "Video";
    actions = <a download className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-(--radius-control) border border-(--border-1) px-3 text-xs" href={item.downloadPath}><Download size={12} /> Download</a>;
  }

  return (
    <li className="flex min-w-0 flex-col rounded-lg border border-(--border-1) bg-(--card)">
      <div className="flex min-h-40 items-center justify-center border-b border-(--border-1) bg-(--panel-2)">{preview}</div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <p className="font-medium wrap-anywhere">{item.title}</p>
        <p className="text-xs text-(--muted-foreground-2) wrap-anywhere">{label}</p>
        {!isDocument && item.media?.prompt && <details><summary className="cursor-pointer truncate" title="Expand description">{item.media.prompt}</summary><p className="mt-2 whitespace-pre-wrap wrap-break-word">{item.media.prompt}</p></details>}
        <time dateTime={date.toISOString()} className="text-xs text-(--muted-foreground-2)">{date.toLocaleDateString()}</time>
        {item.runId && onOpenEvidence ? <button type="button" className="min-h-11 rounded-full border border-(--border-1) px-4 text-xs" onClick={() => onOpenEvidence(item.runId!)}>Inspect run evidence</button> : null}
        {actions && <div className="mt-auto">{actions}</div>}
      </div>
    </li>
  );
}

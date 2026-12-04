import { useEffect, useMemo, useReducer, useState, type JSX } from "react";
import { AlertCircle, Bot, Clock, Code, Download, FileArchive, FileSpreadsheet, FileText, Folder, Images, RefreshCw, Search, Trash2, Workflow } from "lucide-react";
import type { LibraryFileType, LibraryItem, LibraryResponse } from "@shiba/shared";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { LoadErrorState } from "../LoadErrorState";

type Section = { kind: "all" } | { kind: "recent" } | { kind: "unfiled" } | { kind: "deleted" } | { kind: "agent"; id: string } | { kind: "workflow"; id: string };
type TypeFilter = "all" | LibraryFileType;

const TYPE_TABS: Array<[TypeFilter, string]> = [
  ["all", "All"], ["images", "Images"], ["documents", "Documents"], ["code", "Code"],
  ["spreadsheets", "Spreadsheets"], ["audio-video", "Audio and video"], ["other", "Other"],
];

function inlineUrl(path: string): string {
  return `${path}${path.includes("?") ? "&" : "?"}inline=1`;
}
function imagePreview(item: LibraryItem): string | null {
  if (!item.previewPath || item.mime === "image/svg+xml" || item.type !== "images") return null;
  return inlineUrl(item.previewPath);
}
function TypeIcon({ item }: { item: LibraryItem }): JSX.Element {
  const cls = "text-[var(--muted-foreground-2)]";
  if (item.type === "images") return <Images aria-hidden="true" size={30} className={cls} />;
  if (item.type === "code") return <Code aria-hidden="true" size={30} className={cls} />;
  if (item.type === "spreadsheets") return <FileSpreadsheet aria-hidden="true" size={30} className={cls} />;
  if (item.type === "other" && item.mime.includes("zip")) return <FileArchive aria-hidden="true" size={30} className={cls} />;
  return <FileText aria-hidden="true" size={30} className={cls} />;
}
function formatBytes(bytes?: number): string {
  if (bytes === undefined) return "Unknown size";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
function itemText(item: LibraryItem): string {
  return [item.title, item.description, item.mime, item.source.label, item.source.agentName, item.source.workflowName, item.folderName].filter(Boolean).join(" ").toLowerCase();
}
function inSection(item: LibraryItem, section: Section, now: number): boolean {
  if (section.kind === "all") return !item.deletedAt;
  if (section.kind === "recent") return !item.deletedAt && (item.updatedAt ?? item.createdAt) >= now - 7 * 24 * 60 * 60 * 1000;
  if (section.kind === "unfiled") return !item.deletedAt && !item.folderId;
  if (section.kind === "deleted") return Boolean(item.deletedAt);
  if (section.kind === "agent") return item.source.agentId === section.id;
  if (section.kind === "workflow") return item.source.workflowId === section.id;
  return false;
}

function SidebarButton({ active, icon, label, count, onClick }: { active: boolean; icon: JSX.Element; label: string; count?: number; onClick: () => void }) {
  return <button type="button" aria-pressed={active} onClick={onClick} className={`flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm transition-colors ${active ? "bg-[var(--panel-2)] font-medium text-[var(--fg)]" : "text-[var(--muted-foreground-2)] hover:bg-[var(--card-hover)] hover:text-[var(--fg)]"}`}>
    {icon}<span className="min-w-0 flex-1 truncate">{label}</span>{count !== undefined ? <span className="text-xs tabular-nums text-[var(--muted-light)]">{count}</span> : null}
  </button>;
}

function Card({ item }: { item: LibraryItem }): JSX.Element {
  const preview = imagePreview(item);
  const date = new Date(item.deletedAt ?? item.updatedAt ?? item.createdAt);
  if (preview) {
    return <li className="min-w-0 overflow-hidden rounded-xl border border-[var(--border-1)] bg-[var(--card)] shadow-xs lg:col-span-2">
      <img src={preview} alt={item.title} loading="lazy" className="aspect-[16/9] h-full min-h-48 w-full object-cover" />
      <div className="flex items-center justify-between gap-3 border-t border-[var(--border-1)] px-3 py-2">
        <div className="min-w-0"><p className="truncate text-sm font-medium" title={item.title}>{item.title}</p><p className="truncate text-xs text-[var(--muted-foreground-2)]" title={item.description}>{item.description}</p></div>
        {item.downloadPath ? <a href={item.downloadPath} download aria-label={`Download ${item.title}`} title="Download" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-1)] text-[var(--muted-foreground-2)] hover:text-[var(--fg)]"><Download aria-hidden="true" size={14} /></a> : null}
      </div>
    </li>;
  }
  return <li className="flex min-w-0 items-center gap-3 rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-3 shadow-xs">
    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[var(--panel-2)]"><TypeIcon item={item} /></div>
    <div className="min-w-0 flex-1">
      <p className="truncate text-sm font-medium text-[var(--fg)]" title={item.title}>{item.title}</p>
      <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-[var(--muted-foreground-2)]" title={item.description}>{item.description}</p>
      <p className="mt-1 text-xs text-[var(--muted-light)]">{formatBytes(item.bytes)} · <time dateTime={date.toISOString()}>{date.toLocaleDateString()}</time></p>
    </div>
    {item.downloadPath ? <a href={item.downloadPath} download aria-label={`Download ${item.title}`} title="Download" className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--border-1)] text-[var(--muted-foreground-2)] transition-colors hover:bg-[var(--card-hover)] hover:text-[var(--fg)]"><Download aria-hidden="true" size={14} /></a> : null}
  </li>;
}

export function LibraryView({ workspaceId }: { workspaceId?: string | null } = {}): JSX.Element {
  const [data, setData] = useState<LibraryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [section, setSection] = useState<Section>({ kind: "all" });
  const [revision, refresh] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    let active = true;
    setData(null); setError(null);
    void fetch("/api/library", { credentials: "same-origin", cache: "no-store", headers: teamWorkspaceHeaders(workspaceId ?? undefined) }).then(async (response) => {
      const body = await response.json().catch(() => ({})) as LibraryResponse & { error?: string };
      if (!response.ok) throw new Error(body.error ?? `Library unavailable (${response.status}).`);
      if (active) setData(body);
    }).catch((err: unknown) => {
      if (!active) return;
      setData(null);
      setError(err instanceof Error ? err.message : "Library failed to load.");
    });
    return () => { active = false; };
  }, [workspaceId, revision]);

  const now = data?.generatedAt ?? Date.now();
  const allItems = useMemo(() => [...(data?.items ?? []), ...(data?.deletedItems ?? [])], [data]);
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return allItems.filter((item) => inSection(item, section, now))
      .filter((item) => typeFilter === "all" || item.type === typeFilter)
      .filter((item) => !needle || itemText(item).includes(needle))
      .sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt));
  }, [allItems, section, typeFilter, query, now]);
  const sectionItems = useMemo(() => allItems.filter((item) => inSection(item, section, now)), [allItems, section, now]);
  const typeCount = (type: TypeFilter) => type === "all" ? sectionItems.length : sectionItems.filter((item) => item.type === type).length;
  const emptyCopy = section.kind === "deleted" ? "No deleted items are available in this read-only library." : query.trim() ? "No files match this search and filter." : "No files in this section yet.";

  return <div className="flex min-h-0 flex-1 overflow-hidden bg-[var(--bg)] text-[var(--fg)]">
    <aside className="hidden w-72 shrink-0 overflow-y-auto border-r border-[var(--border-1)] bg-[var(--panel)] p-3 md:block" aria-label="Library sections">
      <label className="relative mb-4 block"><span className="sr-only">Search library</span><Search aria-hidden="true" size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-light)]" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search library" className="h-10 w-full rounded-lg border border-[var(--border-1)] bg-[var(--card)] pl-9 pr-3 text-sm outline-none placeholder:text-[var(--muted-light)] focus:border-[var(--border-3)]" /></label>
      <nav className="space-y-1">
        <SidebarButton active={section.kind === "all"} icon={<Folder size={16} />} label="All files" count={data?.counts.all} onClick={() => setSection({ kind: "all" })} />
        <SidebarButton active={section.kind === "recent"} icon={<Clock size={16} />} label="Recent" count={data?.counts.recent} onClick={() => setSection({ kind: "recent" })} />
        <SidebarButton active={section.kind === "unfiled"} icon={<FileText size={16} />} label="Not in a folder" count={data?.counts.notInFolder} onClick={() => setSection({ kind: "unfiled" })} />
      </nav>
      {data?.agents.length ? <section className="mt-5" aria-labelledby="library-agents"><h2 className="mb-1 px-3 text-xs font-medium uppercase tracking-wide text-[var(--muted-light)]">Agents</h2><div className="space-y-1">{data.agents.map((agent) => <SidebarButton key={agent.id} active={section.kind === "agent" && section.id === agent.id} icon={<Bot size={16} />} label={agent.name} count={agent.count} onClick={() => setSection({ kind: "agent", id: agent.id })} />)}</div></section> : null}
      {data?.workflows.length ? <section className="mt-5" aria-labelledby="library-workflows"><h2 className="mb-1 px-3 text-xs font-medium uppercase tracking-wide text-[var(--muted-light)]">Workflows</h2><div className="space-y-1">{data.workflows.map((workflow) => <SidebarButton key={workflow.id} active={section.kind === "workflow" && section.id === workflow.id} icon={<Workflow size={16} />} label={workflow.name} count={workflow.count} onClick={() => setSection({ kind: "workflow", id: workflow.id })} />)}</div></section> : null}
      <section className="mt-5" aria-labelledby="library-deleted"><h2 className="mb-1 px-3 text-xs font-medium uppercase tracking-wide text-[var(--muted-light)]">Deleted items</h2><SidebarButton active={section.kind === "deleted"} icon={<Trash2 size={16} />} label="Deleted" count={data?.counts.deleted} onClick={() => setSection({ kind: "deleted" })} /></section>
    </aside>
    <main className="min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-7xl p-4 sm:p-6">
        <header className="mb-4 flex items-center justify-between gap-3">
          <div><p className="text-xs text-[var(--muted-light)]">Knowledge / Library</p><h1 className="mt-0.5 text-lg font-semibold">{section.kind === "deleted" ? "Deleted items" : section.kind === "recent" ? "Recent" : section.kind === "unfiled" ? "Not in a folder" : "All files"}</h1></div>
          <button type="button" aria-label="Refresh library" title="Refresh library" onClick={refresh} className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border-1)] bg-[var(--card)] text-[var(--muted-foreground-2)] hover:text-[var(--fg)]"><RefreshCw size={15} /></button>
        </header>
        <label className="relative mb-4 block md:hidden"><span className="sr-only">Search library</span><Search aria-hidden="true" size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-light)]" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search library" className="h-10 w-full rounded-lg border border-[var(--border-1)] bg-[var(--card)] pl-9 pr-3 text-sm outline-none placeholder:text-[var(--muted-light)] focus:border-[var(--border-3)]" /></label>
        {data?.incomplete ? <p role="status" className="mb-4 flex items-center gap-2 rounded-lg border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--muted-foreground-2)]"><AlertCircle size={15} aria-hidden="true" />Some sources could not be loaded{data.incompleteSources?.length ? `: ${data.incompleteSources.join(", ")}` : ""}. Counts reflect the sources that answered.</p> : null}
        {data?.truncated ? <p role="status" className="mb-4 rounded-lg border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--muted-foreground-2)]">This library is large; the first 500 items are shown.</p> : null}
        <nav aria-label="File types" className="mb-5 flex flex-wrap gap-2">{TYPE_TABS.map(([type, label]) => <button key={type} type="button" aria-pressed={typeFilter === type} onClick={() => setTypeFilter(type)} className={`min-h-10 rounded-lg border px-3 text-sm transition-colors ${typeFilter === type ? "border-[var(--border-3)] bg-[var(--panel-2)] font-medium" : "border-[var(--border-1)] bg-[var(--card)] text-[var(--muted-foreground-2)] hover:text-[var(--fg)]"}`}>{label} <span className="ml-1 text-xs tabular-nums text-[var(--muted-light)]">{typeCount(type)}</span></button>)}</nav>
        {error ? <LoadErrorState message={error} onRetry={refresh} /> : data === null ? <p role="status" className="py-12 text-sm text-[var(--muted-foreground-2)]">Loading library…</p> : visible.length === 0 ? <div className="rounded-xl border border-dashed border-[var(--border-1)] px-4 py-16 text-center"><h2 className="font-medium">{emptyCopy}</h2><p className="mt-2 text-sm text-[var(--muted-foreground-2)]">Files uploaded to knowledge, run attachments, deliverables, generated outputs, and captured output archives appear here when they exist.</p></div> : <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{visible.map((item) => <Card key={item.id} item={item} />)}</ul>}
      </div>
    </main>
  </div>;
}

import { useEffect, useMemo, useReducer, useState, type JSX } from "react";
import { AlertCircle } from "lucide-react";
import type { LibraryResponse } from "@shiba/shared";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { LoadErrorState } from "../LoadErrorState";
import { LibraryCard, LibraryCardsSkeleton } from "./library/cards";
import { inSection, itemText, TYPE_TABS, type Section, type TypeFilter } from "./library/model";
import { LibrarySidebar, SearchInput, SectionSelect } from "./library/sidebar";

function emptyCopy(section: Section, searching: boolean): string {
  if (searching) return "No files match this search and filter.";
  if (section.kind === "deleted") return "No deleted items are available in this read-only library.";
  if (section.kind === "recent") return "No files changed in the last 7 days.";
  if (section.kind === "unfiled") return "Every file is in a folder.";
  if (section.kind === "agent") return "This agent has no files yet.";
  if (section.kind === "workflow") return "This workflow has no files yet.";
  return "No files in this section yet.";
}

const notice = "mb-4 flex items-center gap-2 rounded-xl bg-[var(--panel-2)] px-3 py-2 text-sm text-[var(--muted-foreground-2)]";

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
  const searching = query.trim().length > 0;
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return allItems.filter((item) => inSection(item, section, now))
      .filter((item) => typeFilter === "all" || item.type === typeFilter)
      .filter((item) => !needle || itemText(item).includes(needle))
      .sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt));
  }, [allItems, section, typeFilter, query, now]);
  const sectionItems = useMemo(() => allItems.filter((item) => inSection(item, section, now)), [allItems, section, now]);
  const typeCount = (type: TypeFilter) => type === "all" ? sectionItems.length : sectionItems.filter((item) => item.type === type).length;

  return <div className="flex min-h-0 flex-1 overflow-hidden bg-[var(--bg)] text-[var(--fg)]">
    <LibrarySidebar data={data} section={section} onSection={setSection} query={query} onQuery={setQuery} />
    <main className="min-w-0 flex-1 overflow-y-auto px-4 pb-6 pt-3 md:px-5">
      <div className="mb-3 space-y-2 md:hidden">
        <SectionSelect data={data} section={section} onSection={setSection} />
        <SearchInput query={query} onQuery={setQuery} />
      </div>
      <nav aria-label="File types" className="mb-4 flex gap-1 overflow-x-auto pb-1 [scrollbar-width:none]">
        {TYPE_TABS.map(([type, label]) => <button key={type} type="button" aria-pressed={typeFilter === type} onClick={() => setTypeFilter(type)} className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] touch:h-11 ${typeFilter === type ? "bg-[var(--surface-subtle)] text-[var(--fg)]" : "text-[var(--muted-foreground-2)] hover:text-[var(--fg)]"}`}>{label}{" "}<span className="tabular-nums">{data ? typeCount(type) : ""}</span></button>)}
      </nav>
      {data?.incomplete ? <p role="status" className={notice}><AlertCircle size={15} aria-hidden="true" />Some sources could not be loaded{data.incompleteSources?.length ? `: ${data.incompleteSources.join(", ")}` : ""}. Counts reflect the sources that answered.</p> : null}
      {data?.truncated ? <p role="status" className={notice}>This library is large; the first 500 items are shown.</p> : null}
      {error ? <LoadErrorState message={error} onRetry={refresh} />
        : data === null ? <><p role="status" className="sr-only">Loading library…</p><LibraryCardsSkeleton /></>
        : visible.length === 0 ? <div className="rounded-xl border border-dashed border-[var(--border-1)] px-4 py-16 text-center"><h2 className="font-medium">{emptyCopy(section, searching)}</h2><p className="mt-2 text-sm text-[var(--muted-foreground-2)]">Files uploaded to knowledge, run attachments, deliverables, generated outputs, and captured output archives appear here when they exist.</p></div>
        : <ul className="columns-1 gap-[14px] sm:columns-2 xl:columns-3">{visible.map((item) => <li key={item.id} className="mb-[14px] break-inside-avoid"><LibraryCard item={item} workspaceId={workspaceId} /></li>)}</ul>}
    </main>
  </div>;
}

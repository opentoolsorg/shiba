import { useEffect, useMemo, useReducer, useState, type JSX } from "react";
import { AlertCircle } from "lucide-react";
import type { LibraryResponse } from "@shiba/shared";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { LoadErrorState } from "../LoadErrorState";
import { LibraryCard, LibraryLoadingRows } from "./library/cards";
import { inSection, itemText, TYPE_TABS, type Section, type TypeFilter } from "./library/model";
import { LibrarySidebar, SearchInput, SectionSelect } from "./library/sidebar";

function emptyTitle(section: Section, searching: boolean): string {
  if (searching) return "No matching files";
  if (section.kind === "deleted") return "No deleted items";
  if (section.kind === "recent") return "No files in the last 7 days";
  return "No files here";
}

const notice = "mb-4 flex items-center gap-2 rounded-lg bg-[var(--surface-muted)] px-3 py-2 text-sm text-[var(--muted-foreground-2)]";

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

  const showTabs = data !== null && !error && (visible.length > 0 || typeFilter !== "all");

  return <div className="flex min-h-0 flex-1 overflow-hidden bg-[var(--bg)] text-[var(--fg)]">
    <LibrarySidebar data={data} section={section} onSection={setSection} query={query} onQuery={setQuery} />
    <main className="min-w-0 flex-1 overflow-y-auto p-3 md:p-4">
      <div className="mb-3 space-y-2 md:hidden">
        <SectionSelect data={data} section={section} onSection={setSection} />
        <SearchInput query={query} onQuery={setQuery} />
      </div>
      {showTabs ? <nav aria-label="File types" className="mb-3 flex gap-1 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {TYPE_TABS.map(([type, label]) => <button key={type} type="button" aria-pressed={typeFilter === type} onClick={() => setTypeFilter(type)} className={`inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-sm font-medium outline-none transition-colors focus-visible:ring-1 focus-visible:ring-[var(--border-3)] touch:h-11 touch:px-3 ${typeFilter === type ? "bg-[var(--surface-subtle)] text-[var(--fg)]" : "text-[var(--muted-foreground-2)] hover:bg-[var(--surface-muted)] hover:text-[var(--fg)]"}`}>{label}{" "}<span className={`tabular-nums ${typeFilter === type ? "text-[var(--muted-foreground-1)]" : ""}`}>{typeCount(type)}</span></button>)}
      </nav> : null}
      {data?.incomplete ? <p role="status" className={notice}><AlertCircle size={15} aria-hidden="true" />Some sources could not be loaded{data.incompleteSources?.length ? `: ${data.incompleteSources.join(", ")}` : ""}. Counts reflect the sources that answered.</p> : null}
      {data?.truncated ? <p role="status" className={notice}>This library is large; the first 500 items are shown.</p> : null}
      {error ? <LoadErrorState message={error} onRetry={refresh} />
        : data === null ? <LibraryLoadingRows />
        : visible.length === 0 ? <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
          <p className="text-[13px] font-medium text-[var(--fg)]">{emptyTitle(section, searching)}</p>
          {searching ? <button type="button" onClick={() => setQuery("")} className="inline-flex h-8 items-center rounded-lg bg-[var(--surface-muted)] px-3 text-[13px] text-[var(--fg)] outline-none transition-colors hover:bg-[var(--surface-subtle)] focus-visible:ring-1 focus-visible:ring-[var(--border-3)] touch:h-11">Clear search</button> : null}
        </div>
        : <ul className="columns-[240px] gap-2">{visible.map((item) => <li key={item.id} className="mb-2 break-inside-avoid"><LibraryCard item={item} workspaceId={workspaceId} /></li>)}</ul>}
    </main>
  </div>;
}

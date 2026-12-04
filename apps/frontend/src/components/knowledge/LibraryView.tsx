import { useEffect, useMemo, useReducer, useState, type JSX } from "react";
import { AlertCircle } from "lucide-react";
import type { LibraryResponse } from "@shiba/shared";
import { readPinned, writePinned } from "../../agent-pins";
import { employeeRole } from "../../employee-templates";
import type { CustomAgentWire } from "../CustomAgentsView";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { LoadErrorState } from "../LoadErrorState";
import { LibraryCard, LibraryLoadingRows } from "./library/cards";
import { inSection, isDownloadable, itemText, readView, sectionKey, sectionTitle, TYPE_TABS, writeView, type LibraryView as ViewMode, type Section, type TypeFilter } from "./library/model";
import { saveResource } from "./library-resource";
import { LibraryTopBar } from "./library/topbar";
import { LibrarySidebar, SearchInput, SectionSelect, type AgentLook } from "./library/sidebar";

function emptyTitle(section: Section, searching: boolean): string {
  if (searching) return "No matching files";
  if (section.kind === "deleted") return "No deleted files";
  if (section.kind === "deleted-agents") return "No files from deleted agents";
  if (section.kind === "recent") return "No files in the last 7 days";
  return "No files here";
}

const notice = "mb-4 flex items-center gap-2 rounded-lg bg-[var(--surface-muted)] px-3 py-2 text-sm text-[var(--muted-foreground-2)]";

const GRID_CLASS: Record<ViewMode, string> = {
  masonry: "columns-[220px] gap-2",
  grid: "grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-x-2 gap-y-3",
  list: "flex flex-col gap-2",
};

type LibraryViewProps = { workspaceId?: string | null; agents?: CustomAgentWire[]; onNewThread?: (agentId: string) => void; newThreadDisabledReason?: string };

export function LibraryView({ workspaceId, agents, onNewThread, newThreadDisabledReason }: LibraryViewProps = {}): JSX.Element {
  const [data, setData] = useState<LibraryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [history, setHistory] = useState<{ stack: Section[]; index: number }>({ stack: [{ kind: "all" }], index: 0 });
  const [view, setViewState] = useState<ViewMode>(readView);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saveError, setSaveError] = useState(false);
  const [pinned, setPinned] = useState<string[]>(readPinned);
  const agentLooks = useMemo(() => Object.fromEntries((agents ?? []).map((agent): [string, AgentLook] => [agent.id, {
    mascotPreset: agent.config.mascotPreset, avatar: agent.config.avatar, look: agent.config.look, role: employeeRole(agent.slug, agent.config.roleTemplateId),
  }])), [agents]);
  const togglePin = (id: string) => setPinned((current) => {
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
    writePinned(next);
    return next;
  });
  const section = history.stack[history.index]!;
  const setSection = (next: Section) => {
    if (sectionKey(next) === sectionKey(section)) return;
    setHistory(({ stack, index }) => ({ stack: [...stack.slice(0, index + 1), next], index: index + 1 }));
  };
  const setView = (next: ViewMode) => { setViewState(next); writeView(next); };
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

  const toggleSelected = (id: string) => setSelected((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const downloadable = allItems.filter((item) => selected.has(item.id) && isDownloadable(item));
  const downloadSelected = async () => {
    setSaveError(false);
    for (const item of downloadable) {
      try { await saveResource(item.downloadPath!, item.title, workspaceId); } catch { setSaveError(true); }
    }
  };

  const showTabs = data !== null && !error && (visible.length > 0 || typeFilter !== "all");

  return <div className="flex min-h-0 flex-1 overflow-hidden bg-[var(--bg)] text-[var(--fg)]">
    <LibrarySidebar data={data} section={section} onSection={setSection} query={query} onQuery={setQuery} agentLooks={agentLooks} pinned={pinned} onTogglePin={togglePin} onNewThread={onNewThread} newThreadDisabledReason={newThreadDisabledReason} />
    <div className="flex min-w-0 flex-1 flex-col">
    <LibraryTopBar title={sectionTitle(section, data)} canBack={history.index > 0} canForward={history.index < history.stack.length - 1} onBack={() => setHistory((h) => ({ ...h, index: h.index - 1 }))} onForward={() => setHistory((h) => ({ ...h, index: h.index + 1 }))} view={view} onView={setView} selectMode={selectMode} onSelectMode={() => { setSelectMode((on) => !on); setSelected(new Set()); setSaveError(false); }} />
    <main className="min-h-0 min-w-0 flex-1 overflow-y-auto p-3 md:p-4">
      {selectMode ? <div role="status" className="mb-3 flex flex-wrap items-center gap-2 text-[13px] text-[var(--muted-foreground-2)]">
        <span>{selected.size} selected</span>
        <button type="button" disabled={downloadable.length === 0} onClick={() => void downloadSelected()} className="inline-flex h-8 items-center rounded-lg bg-[var(--surface-subtle)] px-3 text-[13px] font-medium text-[var(--fg)] outline-none hover:bg-[var(--surface-muted)] focus-visible:ring-1 focus-visible:ring-[var(--border-3)] disabled:opacity-40 touch:h-11">Download {downloadable.length}</button>
        {downloadable.length < selected.size ? <span>Archives and files without stored bytes are skipped.</span> : null}
        {saveError ? <span role="alert" className="text-[var(--danger-fg)]">Some downloads failed.</span> : null}
      </div> : null}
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
        : <ul className={GRID_CLASS[view]}>{visible.map((item) => <li key={item.id} className={view === "masonry" ? "mb-2 break-inside-avoid" : ""}><LibraryCard item={item} workspaceId={workspaceId} view={view} selectMode={selectMode} selected={selected.has(item.id)} onToggle={() => toggleSelected(item.id)} /></li>)}</ul>}
    </main>
    </div>
  </div>;
}

/**
 * MemoryTab — Durable agent memory view (banked facts, recorded sessions, workspace sources).
 * Renders inside MainCard with a 48px header row, breadcrumb navigation, and search/sync actions.
 */

import { Brain, ChevronRight, History, RefreshCw, Search, X } from "lucide-react";
import { Fragment, type JSX, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MemoryFact, MemorySession } from "../types";
import { formatTimeAgo } from "../ui-helpers";
import type { AppNavView } from "./AppNavRail";
import { BrainView } from "./BrainView";
import { MemoriesLoadingState } from "./knowledge/MemoriesLoadingState";
import { MemorySourcesView } from "./MemorySourcesView";
import { MemoryWikiView } from "./MemoryWikiView";
import { EmptyState, type Scope } from "./ui/ContextPanel";

const FIELD =
  "w-full border border-(--border-1) bg-(--card) rounded-lg px-2.5 py-1.5 text-xs text-(--fg) placeholder:text-(--muted-foreground-3) focus:outline-hidden focus:ring-1 focus:ring-(--ring) font-sans touch:min-h-11";
const BUTTON =
  "border border-(--border-1) bg-(--card) px-3 py-1.5 text-xs font-medium text-(--fg) rounded-lg hover:bg-(--panel) disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-1.5 touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";
const PRIMARY =
  "bg-(--fg) text-(--bg) px-3 py-1.5 text-xs font-medium rounded-lg hover:bg-zinc-800 dark:hover:bg-zinc-200 disabled:opacity-50 transition-colors shadow-card inline-flex items-center justify-center gap-1.5 touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";
const DANGER =
  "border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 px-3 py-1.5 text-xs font-medium rounded-lg hover:bg-rose-100 dark:hover:bg-rose-900/60 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-1.5 touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    throw new Error(
      typeof body.error === "string" ? body.error : `Request failed: ${response.status}`,
    );
  }
  return body;
}

export function sourceChipClass(source: string): string {
  switch (source) {
    case "run":
      return "text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/50";
    case "email":
      return "text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/50";
    default:
      return "text-(--muted-foreground-1) border-(--border-1) bg-(--surface-subtle)";
  }
}

export function formatRecallScore(score?: number): string {
  if (typeof score !== "number" || Number.isNaN(score)) return "";
  return score.toFixed(2);
}

export function filterFactsBySource(facts: MemoryFact[], source: string): MemoryFact[] {
  if (!source || source === "all") return facts;
  return facts.filter((f) => f.source.toLowerCase() === source.toLowerCase());
}

export function filterFactsByAgent(facts: MemoryFact[], agent: string): MemoryFact[] {
  if (!agent || agent === "all") return facts;
  return facts.filter((f) => f.agent === agent);
}

export function filterFactsByText(facts: MemoryFact[], text: string): MemoryFact[] {
  const needle = text.trim().toLowerCase();
  if (needle === "") return facts;
  return facts.filter((fact) =>
    [fact.fact, fact.source].some((value) => value.toLowerCase().includes(needle)),
  );
}

function memoryDateLabel(timestamp: number): string {
  const date = new Date(timestamp);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return "Today";
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}

export type MemoryViewMode = "facts" | "sessions" | "sources" | "wiki" | "brain";

export interface MemoryTabProps {
  initialViewMode?: MemoryViewMode;
  activeView?: MemoryViewMode;
  onSelectView?: (view: MemoryViewMode) => void;
  sidebarCollapsed?: boolean;
  scope?: Scope;
  initialFacts?: MemoryFact[];
  initialSessions?: MemorySession[];
  onForgetFact?: (factId: string) => void;
  onCountsChange?: (counts: Partial<{ facts: number; sessions: number; sources: number }>) => void;
  onNavigate?: (view: AppNavView) => void;
  /** Selected team workspace; only the company brain view reads team data. */
  workspaceId?: string;
  className?: string;
}

export function MemoryTab(props: MemoryTabProps): JSX.Element {
  const {
    initialFacts,
    initialSessions,
    onForgetFact,
    activeView: externalView,
    onSelectView,
    sidebarCollapsed = false,
    scope = "personal",
    onCountsChange,
    onNavigate,
    className = "",
  } = props;

  const [facts, setFacts] = useState<MemoryFact[]>(initialFacts ?? []);
  const [sessions, setSessions] = useState<MemorySession[]>(initialSessions ?? []);
  const [query, setQuery] = useState("");
  const [searchActive, setSearchActive] = useState(false);
  const [showSearchInput, setShowSearchInput] = useState(false);
  const [lastRecallQuery, setLastRecallQuery] = useState("");
  const [loading, setLoading] = useState(
    !props.workspaceId && initialFacts === undefined && initialSessions === undefined,
  );
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedSession, setExpandedSession] = useState<string | null>(null);
  const [confirmForget, setConfirmForget] = useState<string | null>(null);
  const [forgetBusy, setForgetBusy] = useState<string | null>(null);
  const [newFact, setNewFact] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [editingFactId, setEditingFactId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editBusy, setEditBusy] = useState<string | null>(null);

  const [internalViewMode, setInternalViewMode] = useState<MemoryViewMode>(
    props.initialViewMode ?? "facts",
  );
  const viewMode = externalView ?? internalViewMode;

  const handleSelectView = (view: MemoryViewMode) => {
    setInternalViewMode(view);
    onSelectView?.(view);
  };

  const [sourceFilter, setSourceFilter] = useState("all");
  const [agentFilter, setAgentFilter] = useState("all");
  const [factTextFilter, setFactTextFilter] = useState("");

  const listRequestRef = useRef(0);
  const noticeTimerRef = useRef<number | null>(null);

  // In a team workspace only the company brain shows; personal memory is never read there.
  const teamScope = Boolean(props.workspaceId);
  const load = useCallback(async () => {
    if (teamScope) return;
    const request = ++listRequestRef.current;
    setLoading(true);
    setError(null);
    try {
      const [factsBody, sessionsBody] = await Promise.all([
        apiJson<{ facts?: MemoryFact[] }>("/api/memory/facts"),
        apiJson<{ sessions?: MemorySession[] }>("/api/memory/sessions"),
      ]);
      if (listRequestRef.current !== request) return;
      const fList = Array.isArray(factsBody.facts) ? factsBody.facts : [];
      const sList = Array.isArray(sessionsBody.sessions) ? sessionsBody.sessions : [];
      setFacts(fList);
      totalFactsRef.current = fList.length;
      setSessions(sList);
      onCountsChange?.({ facts: fList.length, sessions: sList.length });
      setSearchActive(false);
      setLastRecallQuery("");
    } catch (err) {
      if (listRequestRef.current === request) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (listRequestRef.current === request) setLoading(false);
    }
  }, [onCountsChange, teamScope]);

  useEffect(() => {
    if (!teamScope && initialFacts === undefined && initialSessions === undefined) {
      void load();
    }
  }, [load, initialFacts, initialSessions, teamScope]);

  const runRecall = useCallback(async () => {
    const q = query.trim();
    if (q === "") return;
    const request = ++listRequestRef.current;
    setSearching(true);
    setError(null);
    try {
      const body = await apiJson<{ facts?: MemoryFact[] }>(
        `/api/memory/facts?q=${encodeURIComponent(q)}`,
      );
      if (listRequestRef.current !== request) return;
      setFacts(Array.isArray(body.facts) ? body.facts : []);
      setSearchActive(true);
      setLastRecallQuery(q);
      handleSelectView("facts");
    } catch (err) {
      if (listRequestRef.current === request) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (listRequestRef.current === request) setSearching(false);
    }
  }, [query]);

  // Total stored facts (a recall search shows only hits, so facts.length is not the total).
  const totalFactsRef = useRef(initialFacts?.length ?? 0);

  const forgetFact = useCallback(
    async (factId: string) => {
      setForgetBusy(factId);
      setError(null);
      try {
        await apiJson(`/api/memory/facts/${encodeURIComponent(factId)}`, { method: "DELETE" });
        setFacts((prev) => prev.filter((fact) => fact.id !== factId));
        totalFactsRef.current = Math.max(0, totalFactsRef.current - 1);
        onCountsChange?.({ facts: totalFactsRef.current });
        setNotice("Fact forgotten from agent memory.");
        onForgetFact?.(factId);
        if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = window.setTimeout(() => {
          noticeTimerRef.current = null;
          setNotice(null);
        }, 4000);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setForgetBusy(null);
        setConfirmForget(null);
      }
    },
    [onForgetFact, onCountsChange],
  );

  const flashNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice(null);
    }, 4000);
  }, []);

  const addFact = useCallback(async () => {
    const factText = newFact.trim();
    if (factText === "") return;
    setAddBusy(true);
    setError(null);
    try {
      const body = await apiJson<{ fact?: MemoryFact }>("/api/memory/facts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fact: factText, source: "manual" }),
      });
      if (!body.fact) throw new Error("Memory write returned no fact.");
      setFacts((prev) => [body.fact as MemoryFact, ...prev]);
      totalFactsRef.current += 1;
      onCountsChange?.({ facts: totalFactsRef.current });
      setNewFact("");
      flashNotice("Memory saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAddBusy(false);
    }
  }, [flashNotice, newFact, onCountsChange]);

  const saveFactEdit = useCallback(
    async (factId: string) => {
      const factText = editText.trim();
      if (factText === "") return;
      setEditBusy(factId);
      setError(null);
      try {
        const body = await apiJson<{ fact?: MemoryFact }>(
          `/api/memory/facts/${encodeURIComponent(factId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fact: factText }),
          },
        );
        if (!body.fact) throw new Error("Memory edit returned no fact.");
        setFacts((prev) =>
          prev.map((fact) => (fact.id === factId ? (body.fact as MemoryFact) : fact)),
        );
        setEditingFactId(null);
        setEditText("");
        flashNotice("Memory updated.");
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setEditBusy(null);
      }
    },
    [editText, flashNotice],
  );

  const availableAgents = useMemo(() => {
    const agents = new Set<string>();
    for (const f of facts) if (f.agent) agents.add(f.agent);
    for (const s of sessions) if (s.agent) agents.add(s.agent);
    return Array.from(agents).sort();
  }, [facts, sessions]);

  const availableSources = useMemo(() => {
    const present = new Set(facts.map((fact) => fact.source.toLowerCase()));
    const preferred = ["run", "email"].filter((source) => present.has(source));
    const rest = Array.from(present)
      .filter((source) => source !== "run" && source !== "email")
      .sort();
    return [...preferred, ...rest];
  }, [facts]);

  const visibleFacts = useMemo(() => {
    let list = filterFactsByText(facts, factTextFilter);
    if (sourceFilter !== "all") {
      list = filterFactsBySource(list, sourceFilter);
    }
    if (agentFilter !== "all") {
      list = filterFactsByAgent(list, agentFilter);
    }
    return list;
  }, [facts, factTextFilter, sourceFilter, agentFilter]);

  const factFiltersActive =
    factTextFilter.trim() !== "" || sourceFilter !== "all" || agentFilter !== "all";

  const clearFactFilters = useCallback(() => {
    setFactTextFilter("");
    setSourceFilter("all");
    setAgentFilter("all");
  }, []);

  const visibleSessions = useMemo(() => {
    if (agentFilter === "all") return sessions;
    return sessions.filter((s) => s.agent === agentFilter);
  }, [sessions, agentFilter]);

  const scopeLabel = scope === "workspace" ? "Workspace" : "Personal";
  const viewTitle =
    viewMode === "facts"
      ? "Banked Facts"
      : viewMode === "sources"
        ? "Workspace Sources"
        : viewMode === "wiki"
          ? "Wiki"
          : viewMode === "brain"
            ? "Company brain"
            : "Recorded Sessions";
  const emptyFactsTitle = factFiltersActive
    ? "No facts match your filters"
    : searchActive
      ? `Nothing recalled for "${lastRecallQuery}"`
      : "No memories yet";
  const emptyFactsDescription = factFiltersActive
    ? "No banked facts match the current text, source, or agent filters. Clear the local filters to inspect everything currently visible."
    : searchActive
      ? "Try a different recall query or check your source filters. Saved sources and recorded sessions remain inspectable even when recall finds no match."
      : "Save a fact manually above, or let facts extracted during agent runs and sessions appear here.";

  return (
    <div className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${className}`.trim()}>
      {/* 48px Header row: Breadcrumb + Actions */}
      <div className="h-12 border-b border-(--border-1) px-4 flex items-center justify-between shrink-0">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 text-xs font-mono text-(--muted-foreground-1)"
        >
          <span>{scopeLabel}</span>
          <span className="text-(--muted-foreground-3)">/</span>
          <span>Memory</span>
          <span className="text-(--muted-foreground-3)">/</span>
          <span className="text-(--fg) font-medium">{viewTitle}</span>
        </nav>

        {/* Search and reload read personal memory, so a team workspace has neither. */}
        <div className="flex items-center gap-1.5" hidden={teamScope}>
          <button
            type="button"
            onClick={() => setShowSearchInput((prev) => !prev)}
            aria-label="Toggle search input"
            aria-expanded={showSearchInput}
            className="p-1.5 text-(--muted-foreground-1) hover:text-(--fg) rounded-md hover:bg-(--panel) transition-colors touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
          >
            <Search aria-hidden="true" className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            aria-label="Reload memory"
            title="Reload memory facts and sessions"
            className="p-1.5 text-(--muted-foreground-1) hover:text-(--fg) rounded-md hover:bg-(--panel) transition-colors disabled:opacity-50 touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
          >
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
        {/* Controlled views still need section access when their sidebar is hidden. */}
        <nav
          aria-label="Memory sections"
          className={`${externalView && !sidebarCollapsed ? "lg:hidden " : ""}flex flex-wrap items-center gap-1 bg-(--panel) p-1 rounded-lg border border-(--border-1)`}
        >
          <button
            type="button"
            onClick={() => handleSelectView("facts")}
            className={`flex-1 text-xs font-medium py-1 px-3 rounded-md transition touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) ${
              viewMode === "facts"
                ? "bg-(--card) text-(--fg) shadow-card font-semibold"
                : "text-(--muted-foreground-1) hover:text-(--fg)"
            }`}
          >
            Banked Facts ({facts.length})
          </button>
          <button
            type="button"
            onClick={() => handleSelectView("sessions")}
            className={`flex-1 text-xs font-medium py-1 px-3 rounded-md transition touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) ${
              viewMode === "sessions"
                ? "bg-(--card) text-(--fg) shadow-card font-semibold"
                : "text-(--muted-foreground-1) hover:text-(--fg)"
            }`}
          >
            Recorded Sessions ({sessions.length})
          </button>
          <button
            type="button"
            onClick={() => handleSelectView("wiki")}
            className={`flex-1 text-xs font-medium py-1 px-3 rounded-md transition touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) ${
              viewMode === "wiki"
                ? "bg-(--card) text-(--fg) shadow-card font-semibold"
                : "text-(--muted-foreground-1) hover:text-(--fg)"
            }`}
          >
            Wiki
          </button>
          <button
            type="button"
            onClick={() => handleSelectView("brain")}
            className={`flex-1 text-xs font-medium py-1 px-3 rounded-md transition touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) ${
              viewMode === "brain"
                ? "bg-(--card) text-(--fg) shadow-card font-semibold"
                : "text-(--muted-foreground-1) hover:text-(--fg)"
            }`}
          >
            Company brain
          </button>
          <button
            type="button"
            onClick={() => handleSelectView("sources")}
            className={`flex-1 text-xs font-medium py-1 px-3 rounded-md transition touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) ${
              viewMode === "sources"
                ? "bg-(--card) text-(--fg) shadow-card font-semibold"
                : "text-(--muted-foreground-1) hover:text-(--fg)"
            }`}
          >
            Workspace Memory
          </button>
        </nav>

        {/* Search / Recall Bar */}
        {viewMode !== "wiki" && viewMode !== "brain" && (showSearchInput || viewMode !== "sources") ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void runRecall();
            }}
            className="flex flex-col gap-2.5 border border-(--border-1) rounded-xl bg-(--surface-subtle) p-3 shadow-card"
          >
            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <input
                  type="search"
                  aria-label="Search memory"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Recall a fact (e.g. preferences, stack, conventions)…"
                  className={FIELD}
                />
                {query.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="Clear input text"
                    className="absolute inset-y-0 right-0 pr-2 flex items-center text-(--muted-foreground-1) hover:text-(--fg) touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>
              <button type="submit" disabled={searching} className={PRIMARY}>
                {searching ? "Recalling…" : "Recall"}
              </button>
              {searchActive ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    void load();
                  }}
                  className="text-xs text-(--muted-foreground-1) hover:text-(--fg) px-1 font-medium touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
                >
                  Clear
                </button>
              ) : null}
            </div>

            {viewMode === "facts" || (viewMode === "sessions" && availableAgents.length > 1) ? (
              <div className="flex items-center justify-between gap-2 flex-wrap text-xs text-(--muted-foreground-1)">
                {viewMode === "facts" ? (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[12px] font-mono">Source:</span>
                    {["all", ...availableSources].map((src) => (
                      <button
                        key={src}
                        type="button"
                        aria-pressed={sourceFilter === src}
                        onClick={() => setSourceFilter(src)}
                        className={`px-2 py-0.5 rounded-md border text-xs font-mono transition-colors  touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) ${
                          sourceFilter === src
                            ? "bg-(--card) text-(--fg) border-(--fg) font-semibold shadow-card"
                            : "bg-transparent border-transparent hover:border-(--border-1) text-(--muted-foreground-1)"
                        }`}
                      >
                        {src === "all" ? "All" : src.toUpperCase()}
                      </button>
                    ))}
                  </div>
                ) : null}

                {availableAgents.length > 1 ? (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[12px] font-mono">Employee:</span>
                    <select
                      value={agentFilter}
                      onChange={(e) => setAgentFilter(e.target.value)}
                      className="text-xs font-mono bg-(--card) border border-(--border-1) rounded-md px-2 py-0.5 text-(--fg) focus:outline-hidden touch:min-h-11 focus:ring-1 focus:ring-(--ring)"
                    >
                      <option value="all">All employees</option>
                      {availableAgents.map((ag) => (
                        <option key={ag} value={ag}>
                          @{ag}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>
            ) : null}
          </form>
        ) : null}

        {/* Notifications & Error Feedback */}
        {notice !== null ? (
          <div
            role="status"
            className="border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/60 p-3 rounded-xl text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-emerald-800 dark:text-emerald-300 hover:underline font-semibold touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {error !== null ? (
          <div
            role="alert"
            className="border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/60 p-3 rounded-xl text-xs text-rose-800 dark:text-rose-300 flex items-center justify-between gap-2"
          >
            <span className="flex-1">{error}</span>
            <button
              type="button"
              onClick={() => void load()}
              className="text-rose-800 dark:text-rose-300 underline font-semibold touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
            >
              Retry
            </button>
          </div>
        ) : null}

        {/* Active Recall Banner */}
        {searchActive ? (
          <div className="flex items-center justify-between gap-2 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 rounded-xl px-3.5 py-2 text-xs text-blue-800 dark:text-blue-300">
            <span>
              Recall query: <strong>"{lastRecallQuery}"</strong> ({visibleFacts.length} match
              {visibleFacts.length === 1 ? "" : "es"})
            </span>
            <button
              type="button"
              onClick={() => {
                setQuery("");
                void load();
              }}
              className="font-mono underline text-xs font-medium touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
            >
              Reset
            </button>
          </div>
        ) : null}

        {/* Wiki View */}
        {viewMode === "wiki" ? <MemoryWikiView /> : null}

        {/* Company brain */}
        {viewMode === "brain" ? (
          <BrainView key={props.workspaceId ?? "personal"} workspaceId={props.workspaceId} />
        ) : null}

        {/* Sources View */}
        {viewMode === "sources" ? (
          <MemorySourcesView onCountsChange={onCountsChange} onNavigate={onNavigate} />
        ) : null}

        {/* Facts View */}
        {viewMode === "facts" ? (
          <section
            aria-label="Banked Facts"
            data-testid="memories-list"
            className="mx-auto flex w-full max-w-3xl flex-col gap-3"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold font-mono text-(--muted-foreground-1)">
                {searchActive ? "Recall results" : "Banked Facts"}
              </h4>
              <span
                aria-live="polite"
                className="text-xs font-mono text-(--muted-foreground-1)"
              >
                {visibleFacts.length} {visibleFacts.length === 1 ? "fact" : "facts"}
              </span>
            </div>

            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-(--muted-foreground-1)"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Filter visible facts"
                value={factTextFilter}
                onChange={(event) => setFactTextFilter(event.target.value)}
                placeholder="Filter by text or source…"
                className={`${FIELD} pl-8 pr-8`}
              />
              {factTextFilter !== "" ? (
                <button
                  type="button"
                  onClick={() => setFactTextFilter("")}
                  aria-label="Clear fact filter"
                  className="absolute inset-y-0 right-0 flex w-8 items-center justify-center text-(--muted-foreground-1) hover:text-(--fg) touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <form
              aria-label="Add memory fact"
              className="flex flex-col gap-2 rounded-xl border border-(--border-1) bg-(--card) p-3"
              onSubmit={(event) => {
                event.preventDefault();
                void addFact();
              }}
            >
              <textarea
                aria-label="New memory fact"
                value={newFact}
                onChange={(event) => setNewFact(event.target.value)}
                placeholder="Save a preference, convention, or fact Shiba should remember…"
                rows={2}
                className={FIELD}
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  className={PRIMARY}
                  disabled={addBusy || newFact.trim() === ""}
                >
                  {addBusy ? "Saving…" : "Save memory"}
                </button>
              </div>
            </form>

            {loading ? (
              <MemoriesLoadingState />
            ) : visibleFacts.length === 0 ? (
              <div role="status" aria-live="polite">
                <EmptyState
                  icon={Brain}
                  title={emptyFactsTitle}
                  description={emptyFactsDescription}
                  action={
                    factFiltersActive ? (
                      <button type="button" onClick={clearFactFilters} className={BUTTON}>
                        Clear filters
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSelectView("sources")}
                        className={BUTTON}
                      >
                        Manage private sources
                      </button>
                    )
                  }
                />
              </div>
            ) : (
              <ol className="flex flex-col gap-2.5">
                {visibleFacts.map((fact, index) => {
                  const isConfirming = confirmForget === fact.id;
                  const scoreText = formatRecallScore(fact.score);

                  const previous = visibleFacts[index - 1];
                  const dateLabel = memoryDateLabel(fact.created_at);
                  return (
                    <Fragment key={fact.id}>
                      {!previous || memoryDateLabel(previous.created_at) !== dateLabel ? (
                        <li className="mt-3 text-[12px] font-medium text-(--muted-foreground-2)">
                          {dateLabel}
                        </li>
                      ) : null}
                      <li
                        data-testid="memory-row"
                        className="border border-(--border-1) rounded-xl bg-(--card) px-3 py-3 flex flex-col gap-2 transition-colors"
                      >
                        {editingFactId === fact.id ? (
                          <div className="flex flex-col gap-2">
                            <textarea
                              aria-label={`Edit fact ${fact.id}`}
                              value={editText}
                              onChange={(event) => setEditText(event.target.value)}
                              rows={3}
                              className={FIELD}
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                className={PRIMARY}
                                disabled={editBusy === fact.id || editText.trim() === ""}
                                onClick={() => void saveFactEdit(fact.id)}
                              >
                                {editBusy === fact.id ? "Saving…" : "Save"}
                              </button>
                              <button
                                type="button"
                                className={BUTTON}
                                onClick={() => {
                                  setEditingFactId(null);
                                  setEditText("");
                                }}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-sm text-(--fg) whitespace-pre-wrap wrap-break-word leading-relaxed">
                            {fact.fact}
                          </p>
                        )}

                        <div className="flex items-center gap-2 flex-wrap pt-0.5">
                          <span className="text-[12px] border border-(--border-1) bg-(--surface-subtle) text-(--muted-foreground-2) rounded-full px-2 py-0.5">
                            {fact.source}
                          </span>

                          <span className="text-[12px] text-(--muted-foreground-2) bg-(--surface-subtle) border border-(--border-1) px-2 py-0.5 rounded-full">
                            @{fact.agent}
                          </span>

                          <time
                            dateTime={new Date(fact.created_at).toISOString()}
                            title={new Date(fact.created_at).toLocaleString()}
                            className="text-[12px] font-mono text-(--muted-foreground-1)"
                          >
                            {formatTimeAgo(fact.created_at)}
                          </time>

                          {scoreText !== "" ? (
                            <span
                              className="text-[12px] font-mono text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 px-2 py-0.5 rounded-md font-semibold"
                              title={`Relevance score: ${scoreText}`}
                            >
                              Score {scoreText}
                            </span>
                          ) : null}

                          <span className="flex-1 min-w-[8px]" />

                          {!isConfirming && editingFactId !== fact.id ? (
                            <>
                              <button
                                type="button"
                                className={BUTTON}
                                onClick={() => {
                                  setEditingFactId(fact.id);
                                  setEditText(fact.fact);
                                }}
                                aria-label={`Edit fact ${fact.id}`}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                className={BUTTON}
                                onClick={() => setConfirmForget(fact.id)}
                                aria-label={`Forget fact ${fact.id}`}
                              >
                                Forget
                              </button>
                            </>
                          ) : null}
                        </div>

                        {/* Explicit Two-Step Confirmation Prompt */}
                        {isConfirming ? (
                          <div className="mt-1 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-lg p-2.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between text-xs text-rose-800 dark:text-rose-300">
                            <span>Permanently forget this fact? This cannot be undone.</span>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                className={DANGER}
                                disabled={forgetBusy === fact.id}
                                onClick={() => void forgetFact(fact.id)}
                              >
                                {forgetBusy === fact.id ? "Forgetting…" : "Confirm forget"}
                              </button>
                              <button
                                type="button"
                                className={BUTTON}
                                onClick={() => setConfirmForget(null)}
                              >
                                Keep
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </li>
                    </Fragment>
                  );
                })}
              </ol>
            )}
          </section>
        ) : null}

        {/* Sessions View */}
        {viewMode === "sessions" ? (
          <section aria-label="Recorded Sessions" className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold font-mono text-(--muted-foreground-1)">
                Recorded Sessions
              </h4>
              <span className="text-xs font-mono text-(--muted-foreground-1)">
                {visibleSessions.length} {visibleSessions.length === 1 ? "session" : "sessions"}
              </span>
            </div>

            {loading ? (
              <MemoriesLoadingState />
            ) : visibleSessions.length === 0 ? (
              <EmptyState
                icon={History}
                title="No sessions recorded yet"
                description={
                  agentFilter !== "all"
                    ? "No recorded sessions match the selected agent."
                    : "Interactive sessions will be summarized and banked here across turns. A connection alone does not create a saved session."
                }
                action={
                  onNavigate ? (
                    <button type="button" onClick={() => onNavigate("threads")} className={BUTTON}>
                      Open conversations
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <ol className="flex flex-col gap-2">
                {visibleSessions.map((session) => {
                  const expanded = expandedSession === session.id;
                  return (
                    <li
                      key={session.id}
                      className={`border rounded-xl bg-(--card) overflow-hidden transition-colors ${
                        expanded
                          ? "border-(--fg) shadow-card"
                          : "border-(--border-1) hover:border-(--border-3)"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedSession(expanded ? null : session.id)}
                        aria-expanded={expanded}
                        className="w-full text-left p-3 hover:bg-(--surface-subtle) transition-colors flex items-center gap-2 touch:min-h-11 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
                      >
                        <ChevronRight
                          className={`size-4 text-(--muted-foreground-1) transition-transform shrink-0 ${
                            expanded ? "rotate-90" : ""
                          }`}
                        />
                        <span className="text-[12px] font-mono text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 px-1.5 py-0.5 rounded-md font-semibold">
                          @{session.agent}
                        </span>
                        <span className="font-mono text-xs text-(--fg) truncate flex-1">
                          Session {session.id}
                        </span>
                        <time
                          dateTime={new Date(session.started_at).toISOString()}
                          title={new Date(session.started_at).toLocaleString()}
                          className="text-[12px] font-mono text-(--muted-foreground-1) shrink-0 ml-auto"
                        >
                          {formatTimeAgo(session.started_at)}
                        </time>
                      </button>
                      {expanded ? (
                        <div className="px-3 pb-3 pt-1 border-t border-(--border-1) flex flex-col gap-2">
                          <div className="flex items-center justify-between text-[12px] font-mono text-(--muted-foreground-1)">
                            <span>Started: {new Date(session.started_at).toLocaleString()}</span>
                            <span>ID: {session.id}</span>
                          </div>
                          <pre className="font-sans text-xs text-(--fg) bg-(--surface-subtle) p-2.5 rounded-lg border border-(--border-1) whitespace-pre-wrap wrap-break-word max-h-48 overflow-auto leading-relaxed">
                            {session.summary}
                          </pre>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        ) : null}
      </div>
    </div>
  );
}

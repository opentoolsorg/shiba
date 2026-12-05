/**
 * SessionsSidebar — Secondary Panel (~265px rounded-xl bordered card).
 *
 * Header row: title "Work" (14px/600) + search icon button.
 * Segmented control: Personal (selected: white pill) | Workspace.
 * Nav rows (34px tall, 14px, 16px icon, gap 12): List (active), Board, Timeline, Organization.
 * Collapsible groups (12px muted label + chevron):
 *   - Waiting on you → "Nothing waiting on you" (waiting-approval / needs-provider)
 *   - Running → "Nothing running" (running / live)
 *   - Recent → "No recent tasks" (everything else)
 */
import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import {
  ChevronDown,
  GanttChart,
  Kanban,
  List,
  Network,
  Plus,
  Search,
  X,
} from "lucide-react";
import type { AgentPrincipal } from "../types";
import { statusLabel } from "../ui-helpers";
import { Tooltip } from "./Tooltip";
import type { WorkHeaderViewMode } from "./WorkHeader";

export interface SessionItem {
  id: string; // runId, or "live" for the active chat session
  title: string; // task text (truncate display, not data)
  repoName: string; // parseRepoName(repoUrl)
  status: string; // pending|running|completed|error|aborted|cancelled|waiting-approval|live
  updatedAt: number;
  live?: boolean;
  webSession?: boolean;
  /** The bot this thread belongs to, so a flat thread list still shows ownership. */
  agent?: { id: string; name: string };
}

export interface SessionsSidebarProps {
  sessions: SessionItem[];
  /** Registered MCP-token principals, shown in their own group. */
  agents: AgentPrincipal[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNewTask: () => void;
  connectionLabel: string; // "Connected" | "Connecting" | error text
  connectionTone: "ok" | "pending" | "error";
  setupDone: number | null;
  setupTotal: number;
  onOpenSetup: () => void;
  onToggleCollapse?: () => void;
  isMobileDrawer?: boolean;

  /** Optional customization props */
  variant?: "work" | "sessions";
  title?: string;
  scope?: "personal" | "workspace";
  onScopeChange?: (scope: "personal" | "workspace") => void;
  activeNav?: WorkHeaderViewMode;
  onNavChange?: (nav: WorkHeaderViewMode) => void;
  onSearchClick?: () => void;
  className?: string;
}

export function statusDotClass(session: SessionItem): string {
  if (session.live || session.status === "live" || session.status === "running") {
    return "bg-[var(--primary)] animate-pulse-subtle";
  }
  if (session.status === "waiting-approval" || session.status === "pending") {
    return "bg-[var(--warning-fg)]";
  }
  if (session.status === "completed") {
    return "bg-[var(--success)]";
  }
  if (session.status === "unknown") {
    return "bg-[var(--attention)]";
  }
  if (
    session.status === "error" ||
    session.status === "aborted" ||
    session.status === "cancelled"
  ) {
    return "bg-[var(--destructive)]";
  }
  return "bg-[var(--muted-foreground-3)]";
}

function SessionRow({
  session,
  selected,
  onSelect,
}: {
  session: SessionItem;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const tooltipText = `${session.title || "Untitled session"} (${session.repoName} · ${statusLabel(session.status)})`;

  return (
    <Tooltip content={tooltipText} side="right" align="start" delayMs={400}>
      <button
        type="button"
        onClick={() => onSelect(session.id)}
        aria-current={selected ? "true" : undefined}
        className={`group w-full text-left rounded-lg px-2.5 py-1.5 flex items-center gap-2.5 transition-colors ${
          selected
            ? "bg-[var(--surface-elevated)] text-[var(--fg)] font-medium"
            : "hover:bg-[var(--surface-subtle)] text-[var(--muted-foreground-1)] hover:text-[var(--fg)]"
        }`}
      >
        <span
          className={`size-1.5 rounded-full shrink-0 ${statusDotClass(session)}`}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate text-[13px] leading-tight">
          {session.title || "Untitled session"}
        </span>
      </button>
    </Tooltip>
  );
}

function AgentRow({ agent }: { agent: AgentPrincipal }) {
  const scopeLabel = agent.scopes.length === 0 ? "no scopes" : agent.scopes.join(", ");
  const tooltipText = `${agent.principal} — ${agent.live ? "live" : "offline"} · ${scopeLabel}`;

  return (
    <Tooltip content={tooltipText} side="right" align="start" delayMs={400}>
      <div role="group" aria-label={tooltipText} className="w-full text-left rounded-lg px-2.5 py-1.5 flex items-center gap-2.5 text-[var(--muted-foreground-1)]">
        <span
          className={`size-1.5 rounded-full shrink-0 ${
            agent.live ? "bg-[var(--success)] animate-pulse-subtle" : "bg-[var(--muted-foreground-3)]"
          }`}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate text-[13px] leading-tight">
          {agent.principal}
        </span>
      </div>
    </Tooltip>
  );
}

const NAV_ITEMS = [
  { id: "list", label: "List", icon: List },
  { id: "board", label: "Board", icon: Kanban },
  { id: "timeline", label: "Timeline", icon: GanttChart },
  { id: "organization", label: "Organization", icon: Network },
] as const;

export function SessionsSidebar({
  sessions,
  agents,
  selectedId,
  onSelect,
  onNewTask,
  connectionLabel,
  connectionTone,
  setupDone,
  setupTotal,
  onOpenSetup,
  onToggleCollapse,
  isMobileDrawer = false,
  variant = "work",
  title: customTitle,
  activeNav: controlledNav,
  onNavChange,
  onSearchClick,
  className = "",
}: SessionsSidebarProps): JSX.Element {
  const title = customTitle ?? (variant === "sessions" ? "Sessions" : "Work");
  const [internalNav, setInternalNav] = useState<WorkHeaderViewMode>("list");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isSearchOpen && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [isSearchOpen]);

  const [openGroups, setOpenGroups] = useState({
    waiting: true,
    running: true,
    recent: true,
    agents: true,
  });

  const currentNav = controlledNav ?? internalNav;

  const handleNavChange = (nextNav: WorkHeaderViewMode) => {
    setInternalNav(nextNav);
    onNavChange?.(nextNav);
  };

  const handleSearchToggle = () => {
    if (onSearchClick) {
      onSearchClick();
      return;
    }
    setIsSearchOpen((prev) => !prev);
  };

  const toggleGroup = (group: keyof typeof openGroups) => {
    setOpenGroups((prev) => ({
      ...prev,
      [group]: !prev[group],
    }));
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.title.toLowerCase().includes(q) || s.repoName.toLowerCase().includes(q),
    );
  }, [sessions, query]);

  // Map groups onto Shiba session states; the synthetic "default" session is never listed.
  const groupable = filtered.filter((s) => s.id !== "default");
  const isWaiting = (s: SessionItem) => s.status === "waiting-approval" || s.status === "needs-provider";
  const isRunning = (s: SessionItem) => !isWaiting(s) && (s.live || s.status === "live" || s.status === "running");
  const groups = [
    { key: "waiting", label: "Waiting on you", empty: "Nothing waiting on you", items: groupable.filter(isWaiting) },
    { key: "running", label: "Running", empty: "Nothing running", items: groupable.filter(isRunning) },
    { key: "recent", label: "Recent", empty: query ? "No sessions match your search" : "No recent tasks", items: groupable.filter((s) => !isWaiting(s) && !isRunning(s)) },
  ] as const;

  const agentsSection = agents.length > 0 ? (
    <section aria-label="Employees" className="flex flex-col">
      <button
        type="button"
        onClick={() => toggleGroup("agents")}
        aria-expanded={openGroups.agents}
        className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--muted-foreground-1)] hover:text-[var(--fg)] py-0.5 select-none transition-colors w-fit focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)] rounded"
      >
        <span>Employees</span>
        <ChevronDown
          className={`size-3 text-[var(--muted-foreground-2)] transition-transform duration-150 ${openGroups.agents ? "" : "-rotate-90"}`}
          strokeWidth={2}
          aria-hidden="true"
        />
      </button>
      {openGroups.agents ? (
        <ul className="flex flex-col gap-0.5 pt-1">
          {agents.map((agent) => (
            <li key={agent.principal}>
              <AgentRow agent={agent} />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  ) : null;

  return (
    <aside
      className={`w-[265px] min-w-[265px] max-w-[265px] shrink-0 h-full flex flex-col bg-[var(--sidebar-surface)] border border-[var(--border-1)] rounded-xl shadow-none overflow-hidden select-none ${className}`.trim()}
      aria-label={title}
    >
      {/* Header row: title + search/new thread icon buttons */}
      <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between shrink-0">
        <h2 className="text-[14px] font-semibold text-[var(--fg)] tracking-tight">
          {title}
        </h2>
        <div className="flex items-center gap-1">
          <Tooltip content="Search sessions" side="bottom">
            <button
              type="button"
              onClick={handleSearchToggle}
              aria-label="Search sessions"
              aria-expanded={isSearchOpen}
              className="size-7 rounded-md flex items-center justify-center text-[var(--muted-foreground-1)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]"
            >
              <Search className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </Tooltip>

          {isMobileDrawer && onToggleCollapse ? (
            <Tooltip content="Close drawer" side="bottom">
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label="Close drawer"
                className="size-7 rounded-md flex items-center justify-center text-[var(--muted-foreground-1)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]"
              >
                <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </Tooltip>
          ) : null}
        </div>
      </div>

      {/* New thread button in sessions variant */}
      {variant === "sessions" ? (
        <div className="px-3 pb-2 shrink-0">
          <button
            type="button"
            onClick={onNewTask}
            aria-label="New thread"
            className="w-full h-8 px-3 rounded-lg bg-[var(--surface-subtle)] hover:bg-[var(--surface-elevated)] text-[var(--fg)] text-[13px] font-medium flex items-center justify-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]"
          >
            <Plus className="size-3.5" strokeWidth={2} aria-hidden="true" />
            <span>New thread</span>
          </button>
        </div>
      ) : null}

      {/* Inline search bar (revealed when search is active or query is typed, or in sessions variant) */}
      {isSearchOpen || query || variant === "sessions" ? (
        <div className="px-3 pb-2 pt-0.5 shrink-0">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-[var(--muted-foreground-2)] pointer-events-none"
              strokeWidth={1.75}
            />
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search sessions…"
              aria-label="Search sessions"
              className="w-full h-7 bg-[var(--surface-subtle)] rounded-md pl-7 pr-6 text-[12px] text-[var(--fg)] placeholder:text-[var(--muted-foreground-3)] focus:outline-none focus:ring-1 focus:ring-[var(--ring)]"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted-foreground-1)] hover:text-[var(--fg)] text-xs"
              >
                ✕
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Nav list rows: List, Board, Timeline, Organization (work variant only) */}
      {variant !== "sessions" ? (
        <nav className="px-3 flex flex-col gap-0.5 shrink-0" aria-label="Views">
          {NAV_ITEMS.map((item) => {
            const isActive = currentNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavChange(item.id)}
                aria-current={isActive ? "page" : undefined}
                className={`w-full h-[34px] px-2.5 rounded-lg flex items-center gap-3 text-[14px] transition-colors ${
                  isActive
                    ? "bg-[var(--surface-elevated)] text-[var(--fg)] font-medium"
                    : "text-[var(--muted-foreground-1)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] font-normal"
                }`}
              >
                <item.icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      ) : null}

      {/* Body: Full sessions list for sessions variant, or grouped collapsible sections for work variant */}
      {variant === "sessions" ? (
        <div className="flex-1 overflow-y-auto px-2 pb-2">
          {filtered.length === 0 ? (
            <p className="text-[12px] text-[var(--muted-foreground-2)] px-3 py-8 text-center text-pretty">
              {sessions.length === 0
                ? "No sessions yet — start a thread."
                : "No sessions match your search."}
            </p>
          ) : (
            <ul className="flex flex-col gap-0.5" aria-label="Sessions list">
              {filtered.map((session) => (
                <li key={session.id}>
                  <SessionRow
                    session={session}
                    selected={session.id === selectedId}
                    onSelect={onSelect}
                  />
                </li>
              ))}
            </ul>
          )}
          {agentsSection ? <div className="px-1 pt-3">{agentsSection}</div> : null}
        </div>
      ) : (
        <div className="mt-6 flex-1 overflow-y-auto px-4 pb-4 flex flex-col gap-4">
        {groups.map((group) => (
          <section key={group.key} aria-label={group.label} className="flex flex-col">
            <button
              type="button"
              onClick={() => toggleGroup(group.key)}
              aria-expanded={openGroups[group.key]}
              className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--muted-foreground-1)] hover:text-[var(--fg)] py-0.5 select-none transition-colors w-fit focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)] rounded"
            >
              <span>{group.label}</span>
              <ChevronDown
                className={`size-3 text-[var(--muted-foreground-2)] transition-transform duration-150 ${openGroups[group.key] ? "" : "-rotate-90"}`}
                strokeWidth={2}
                aria-hidden="true"
              />
            </button>
            {openGroups[group.key] ? (
              group.items.length === 0 ? (
                <p className="text-[12px] text-[var(--muted-foreground-2)] py-1 select-none">{group.empty}</p>
              ) : (
                <ul className="flex flex-col gap-0.5 pt-1">
                  {group.items.map((session) => (
                    <li key={session.id}>
                      <SessionRow session={session} selected={session.id === selectedId} onSelect={onSelect} />
                    </li>
                  ))}
                </ul>
              )
            ) : null}
          </section>
        ))}

        {agentsSection}
      </div>
      )}

      {/* Optional discrete status footer if setup is incomplete or connection has error */}
      {(setupDone !== null && setupDone < setupTotal) || connectionTone === "error" ? (
        <div className="border-t border-[var(--border-1)] px-3 py-2 flex items-center justify-between text-[12px] text-[var(--muted-foreground-1)] shrink-0 bg-[var(--surface-subtle)]">
          {setupDone !== null && setupDone < setupTotal ? (
            <button
              type="button"
              onClick={onOpenSetup}
              className="text-[var(--warning-fg)] hover:underline font-medium"
            >
              Setup {setupDone}/{setupTotal}
            </button>
          ) : (
            <span />
          )}
          {connectionTone === "error" ? (
            <span className="flex items-center gap-1.5 text-[var(--destructive-fg)]">
              <span className="size-1.5 rounded-full bg-[var(--destructive)]" />
              {connectionLabel}
            </span>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}

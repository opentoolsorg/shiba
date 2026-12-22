import { CheckSquare, ChevronRight, Command, MessageSquare, Network, Pin, Plus, Search, Sliders, Users, X } from "lucide-react";
import { type JSX, useId, useState } from "react";
import { readPinned, writePinned } from "../agent-pins";
import type { WebThread } from "../agent-threads";
import { threadAgentId } from "../agent-threads";
import { EMPLOYEE_TEMPLATES, employeeRole, employeeRoleLabel } from "../employee-templates";
import { summarizeAgentStatus } from "../agent-status";
import { AgentAvatar } from "./AgentAvatar";
import { AgentThreadList, agentRunState, type ThreadRunState } from "./AgentThreadList";
import type { CustomAgentWire } from "./CustomAgentsView";
import { statusLabel } from "../ui-helpers";
import type { SessionItem } from "./SessionsSidebar";
import { isViewListedForScope } from "../app-navigation";
import { useTeamWorkspaceSelected } from "../layouts/AppShell";
import { ContextPanel, PanelGroup, PanelIconButton, PanelNavItem, type Scope } from "./ui/ContextPanel";

const DEFAULT_AGENT_ID = "shiba";
const FOOTER_ITEMS = [
  ["employee-tools", "Tool policy", Sliders],
  ["swarm", "Swarm", Network],
  ["tasks", "Tasks", CheckSquare],
] as const;
export interface AgentsPanelProps {
  scope: Scope;
  onScopeChange: (scope: Scope) => void;
  active: string;
  onSelect: (id: string) => void;
  agents?: CustomAgentWire[];
  threads?: WebThread[];
  threadsLoading?: boolean;
  runs?: SessionItem[];
  onLoadMoreRuns?: () => void;
  /** Live run state per thread id (e.g. the streaming session); overrides session metadata. */
  threadStates?: Record<string, ThreadRunState>;
  onNewThread?: (agentId?: string) => void;
  /** Why no thread can be started yet; New thread buttons stay disabled until it clears. */
  newThreadDisabledReason?: string;
  onSelectThread?: (id: string) => void;
  onSelectRun?: (id: string) => void;
  onNewChat?: () => void;
  onSearchAll?: () => void;
  onSelectAgent?: (id: string) => void;
  /** Opens this bot's page with its own panel, instead of leaving for the roster. */
  onOpenAgent?: (id?: string) => void;
  onNewAgent?: () => void;
  /** Opens the roster page of every employee. Absent where the area links above already have Employees and Jobs. */
  onOpenRoster?: () => void;
  rosterActive?: boolean;
  /** False in a team: the built-in Shiba and its default session belong to one person. */
  showDefault?: boolean;
  ownerName?: string;
  workspaceName?: string;
  /** The bot registry is still loading; rows appear as placeholders rather than an empty Shiba row. */
  loading?: boolean;
  /** The bot registry failed, so an empty list is not the same as "no bots". */
  error?: string | null;
  className?: string;
}

interface AgentRow {
  id: string;
  name: string;
  subtitle: string;
  agent?: CustomAgentWire;
  threads: WebThread[];
}

const rowAction =
  "flex size-11 shrink-0 items-center justify-center rounded text-(--muted-foreground-2) hover:bg-(--card-hover) hover:text-(--fg) focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-(--ring) sm:size-8 touch:size-11";
/** Secondary actions stay out of the way on desktop until the row is hovered or focused. */
const hoverReveal =
  "transition-opacity sm:w-0 sm:overflow-hidden sm:opacity-0 sm:group-focus-within:w-8 sm:group-focus-within:opacity-100 sm:group-hover:w-8 sm:group-hover:opacity-100";

/** Secondary panel for Agents: the default chief of staff plus every custom agent, each with its threads. */
export function AgentsPanel({
  scope,
  onScopeChange,
  active,
  onSelect,
  agents = [],
  threads = [],
  threadsLoading = false,
  threadStates,
  onNewThread,
  runs = [],
  onSelectRun,
  onNewChat,
  onSearchAll,
  onLoadMoreRuns,
  newThreadDisabledReason,
  onSelectThread,
  onSelectAgent,
  onOpenAgent,
  onNewAgent,
  onOpenRoster,
  rosterActive = false,
  showDefault = true,
  ownerName,
  workspaceName,
  loading = false,
  error = null,
  className = "",
}: AgentsPanelProps): JSX.Element {
  const listId = useId();
  const teamSelected = useTeamWorkspaceSelected();
  const footerItems = FOOTER_ITEMS.filter(([id]) => isViewListedForScope(id, teamSelected));
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [pinned, setPinned] = useState<string[]>(readPinned);

  const togglePin = (agentId: string) => {
    setPinned((prev) => {
      const next = prev.includes(agentId)
        ? prev.filter((id) => id !== agentId)
        : [...prev, agentId];
      writePinned(next);
      return next;
    });
  };

  const knownAgentIds = new Set(agents.map((agent) => agent.id));
  const orphanThreads = loading ? [] : threads.filter((thread) => {
    const agentId = threadAgentId(thread);
    return agentId !== "" && !knownAgentIds.has(agentId);
  });
  const defaultThreads = threads.filter((thread) => !threadAgentId(thread));
  if (!threadsLoading && !defaultThreads.some((thread) => thread.id === "default")) {
    defaultThreads.push({ id: "default", name: "Default session", agentName: "", updatedAt: 0 });
  }
  const byRecent = (a: WebThread, b: WebThread) => b.updatedAt - a.updatedAt;

  const defaultRow: AgentRow = {
    id: DEFAULT_AGENT_ID,
    name: "Shiba",
    subtitle: "",
    threads: defaultThreads.sort(byRecent),
  };
  const customRows: AgentRow[] = agents
    .map((agent) => ({
      id: agent.id,
      name: agent.config.name,
      subtitle: "",
      agent,
      threads: threads
        .filter((thread) => thread.id !== "default" && threadAgentId(thread) === agent.id)
        .sort(byRecent),
    }))
    .sort((a, b) => {
      const roleOrder = (row: AgentRow) => {
        const role = employeeRole(row.agent?.slug, row.agent?.config.roleTemplateId);
        return role === "custom" ? EMPLOYEE_TEMPLATES.length : EMPLOYEE_TEMPLATES.findIndex((template) => template.id === role);
      };
      return roleOrder(a) - roleOrder(b);
    });

  const query = searchQuery.trim().toLowerCase();
  const matchesIdentity = (row: AgentRow) =>
    !query ||
    row.name.toLowerCase().includes(query) ||
    row.subtitle.toLowerCase().includes(query) ||
    (row.agent?.slug.toLowerCase().includes(query) ?? false);
  const matchingThreads = (row: AgentRow) =>
    query ? row.threads.filter((thread) => thread.name.toLowerCase().includes(query)) : row.threads;
  const unknownEmployeeIds = new Set(orphanThreads.map(threadAgentId).filter((id) => id !== ""));
  const unavailableRows: AgentRow[] = [...unknownEmployeeIds].map((id) => ({
    id: `unavailable:${id}`,
    name: "Unavailable employee",
    subtitle: "This employee is archived, deleted, or not available to your account",
    threads: orphanThreads.filter((thread) => threadAgentId(thread) === id).sort(byRecent),
  }));
  const matchingRows = [...(showDefault ? [defaultRow] : []), ...customRows, ...unavailableRows].filter((row) => matchesIdentity(row) || matchingThreads(row).length > 0);
  const rows = [
    ...matchingRows.filter((row) => row.id === DEFAULT_AGENT_ID),
    ...matchingRows.filter((row) => row.id.startsWith("unavailable:")),
    ...matchingRows.filter((row) => row.agent && pinned.includes(row.id)),
    ...matchingRows.filter((row) => row.id !== DEFAULT_AGENT_ID && !row.id.startsWith("unavailable:") && !(row.agent && pinned.includes(row.id))),
  ];
  const sortedRuns = [...runs].sort((a, b) => b.updatedAt - a.updatedAt);
  const recentRuns = sortedRuns.slice(0, 8);
  const selectedRun = sortedRuns.find((run) => run.id === active);
  const visibleRuns = selectedRun && !recentRuns.some((run) => run.id === selectedRun.id)
    ? [selectedRun, ...recentRuns.slice(0, 7)]
    : recentRuns;

  const openThread = (id: string) => {
    onSelectThread?.(id);
    onSelect(id);
  };

  const actions = (
    <>
      {onNewChat ? (
        <PanelIconButton label="New chat" onClick={onNewChat} quiet>
          <MessageSquare className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </PanelIconButton>
      ) : null}
      {onSearchAll ? (
        <PanelIconButton label="Search all" onClick={onSearchAll} quiet>
          <Command className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </PanelIconButton>
      ) : null}
      <PanelIconButton
        label={searchOpen ? "Close search" : "Search employees"}
        onClick={() => {
          setSearchOpen((prev) => !prev);
          if (searchOpen) setSearchQuery("");
        }}
      >
        {searchOpen ? (
          <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <Search className="size-4" strokeWidth={1.75} aria-hidden="true" />
        )}
      </PanelIconButton>
      {onNewAgent ? (
        <PanelIconButton label="New employee" onClick={onNewAgent}>
          <Plus className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </PanelIconButton>
      ) : null}
    </>
  );

  return (
    <ContextPanel
      title="Employees"
      actions={actions}
      scope={scope}
      onScopeChange={onScopeChange}
      className={className}
    >
      {searchOpen ? (
        <div className="mb-2 shrink-0 px-1">
          <div className="relative flex items-center">
            <Search
              className="absolute left-2 size-3.5 text-(--muted-foreground-2)"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search employees…"
              aria-label="Filter employees"
              // biome-ignore lint/a11y/noAutofocus: field is revealed by an explicit user action
              autoFocus
              className="h-9 w-full rounded-md border border-(--border-1) bg-(--input) pl-7 pr-2 text-[12px] text-(--fg) placeholder:text-(--muted-foreground-2) focus:border-(--ring) focus:outline-hidden"
            />
          </div>
        </div>
      ) : null}

      <div className="flex flex-1 flex-col overflow-y-auto">
        {threadsLoading ? <p role="status" aria-live="polite" className="px-2 py-2 text-xs text-(--muted-foreground-2)">Loading threads…</p> : null}
        {loading && agents.length === 0 ? (
          <ul aria-label="Loading employees" aria-busy="true" className="flex flex-col gap-1 px-2 py-1">
            {[0, 1, 2].map((row) => (
              <li key={row} className="flex items-center gap-2.5 py-1.5" aria-hidden="true">
                <span className="size-7 shrink-0 animate-pulse bg-(--border-1)" />
                <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="h-2.5 w-24 animate-pulse bg-(--border-1)" />
                  <span className="h-2 w-16 animate-pulse bg-(--panel)" />
                </span>
              </li>
            ))}
            <li className="sr-only">Loading employees…</li>
          </ul>
        ) : null}
        {error && agents.length === 0 ? (
          <p role="alert" className="px-2 py-2 text-[12px] text-[#b91c1c] dark:text-red-400">
            Employees couldn’t load: {error}
          </p>
        ) : null}
        {rows.length === 0 && !loading && !error ? (
          <p className="px-2 py-3 text-center text-[12px] text-(--muted-foreground-1)">
            {query ? "No matching employees" : "No employees yet"}
          </p>
        ) : null}
        {onOpenRoster ? <>
          <PanelNavItem icon={CheckSquare} label="Jobs" active={active === "jobs"} onClick={() => onSelect("jobs")} />
          <PanelNavItem icon={Users} label="All employees" active={rosterActive} onClick={onOpenRoster} />
        </> : null}
        <ul className="flex flex-col gap-0.5" aria-label="Employees">
          {rows.map((row) => {
            const isDefault = row.id === DEFAULT_AGENT_ID;
            const role = row.agent ? employeeRole(row.agent.slug, row.agent.config.roleTemplateId) : null;
            const isPinned = Boolean(row.agent && pinned.includes(row.id));
            const identityMatches = matchesIdentity(row);
            const threadMatches = matchingThreads(row);
            const revealMatches = Boolean(query) && threadMatches.length > 0;
            const isExpanded = revealMatches || (expanded[row.id] ?? (
              isDefault ||
              row.threads.some((thread) => thread.id === active) ||
              (Boolean(query) && row.threads.length > 0)
            ));
            const visibleThreads = query && !identityMatches ? threadMatches : row.threads;
            const status = agentRunState(row.threads, threadStates);
            const summary = summarizeAgentStatus(row.threads, threadStates);
            const progressLabel = row.id.startsWith("unavailable:") ? row.subtitle : (summary.headline?.label ?? "");
            const progressClass = summary.headline?.tone === "needs-you" ? "text-(--warning-fg)" : "text-(--muted-foreground-2)";
            const threadsId = `${listId}-${row.id}`;
            const toggleExpanded = () => setExpanded((prev) => ({ ...prev, [row.id]: !isExpanded }));

            if (isDefault) {
              return (
                <li key={row.id} className="flex flex-col pb-1">
                  <div className="flex justify-center px-2 pt-1">
                    <div className="group/chief relative w-28">
                      <button
                        type="button"
                        aria-label={`${isExpanded ? "Collapse" : "Expand"} ${row.name} threads`}
                        aria-expanded={isExpanded}
                        aria-controls={threadsId}
                        onClick={toggleExpanded}
                        className={`flex min-h-28 w-full flex-col items-center justify-center gap-2 rounded-2xl px-3 py-4 text-center transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) ${isExpanded ? "bg-(--surface-subtle)" : "hover:bg-(--card-hover)"}`}
                      >
                        <AgentAvatar
                          id={DEFAULT_AGENT_ID}
                          name={row.name}
                          size={44}
                          status={status}
                          decorative
                        />
                        <span className="max-w-full truncate text-xs font-medium text-(--fg)">{row.name}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`New thread with ${row.name}`}
                        title={newThreadDisabledReason ?? `New thread with ${row.name}`}
                        disabled={Boolean(newThreadDisabledReason)}
                        onClick={() => onNewThread?.(undefined)}
                        className="absolute right-1 top-1 flex size-11 items-center justify-center rounded-full text-(--muted-foreground-2) opacity-100 transition-opacity hover:bg-(--card-hover) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) disabled:cursor-not-allowed disabled:opacity-40 sm:size-8 sm:pointer-events-none sm:opacity-0 sm:group-focus-within/chief:pointer-events-auto sm:group-focus-within/chief:opacity-100 sm:group-hover/chief:pointer-events-auto sm:group-hover/chief:opacity-100"
                      >
                        <Plus className="size-3.5" strokeWidth={2} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  {isExpanded && !threadsLoading ? (
                    <AgentThreadList
                      id={threadsId}
                      agentName={row.name}
                      threads={visibleThreads}
                      activeId={active}
                      threadStates={threadStates}
                      onSelect={openThread}
                    />
                  ) : null}
                </li>
              );
            }

            const unavailable = row.id.startsWith("unavailable:");
            // Row body opens the agent (newest thread or its empty page); `>` is the only expander.
            const openHandler = onSelectAgent ?? onOpenAgent;
            const openAgent = row.agent && openHandler ? () => openHandler(row.id) : undefined;
            return (
              <li key={row.id} className="flex flex-col">
                <div className="group relative flex min-h-11 items-center rounded-lg px-1 transition-colors hover:bg-(--card-hover)">
                  <button
                    type="button"
                    disabled={!openAgent && revealMatches}
                    onClick={openAgent ?? toggleExpanded}
                    className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded px-1.5 py-1.5 text-left focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)"
                  >
                    <AgentAvatar
                      id={row.id}
                      name={row.name}
                      mascotPreset={row.agent?.config.mascotPreset}
                      avatar={row.agent?.config.avatar}
                      look={row.agent?.config.look}
                      role={role ?? undefined}
                      size={28}
                      status={status}
                      decorative
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-(--fg)">{row.name}</span>
                      {progressLabel ? <span className={`block truncate text-[12px] ${progressClass}`}>{progressLabel}</span> : null}
                    </span>
                  </button>
                  {row.agent ? (
                    <button
                      type="button"
                      aria-label={`${isPinned ? "Unpin" : "Pin"} ${row.name}`}
                      title={`${isPinned ? "Unpin" : "Pin"} ${row.name}`}
                      aria-pressed={isPinned}
                      onClick={() => togglePin(row.id)}
                      className={`${rowAction} ${hoverReveal} ${isPinned ? "sm:w-8 sm:opacity-100" : ""}`}
                    >
                      <Pin className={`size-3.5 ${isPinned ? "fill-current" : ""}`} strokeWidth={2} aria-hidden="true" />
                    </button>
                  ) : null}
                  {!unavailable ? (
                    <button
                      type="button"
                      aria-label={`New thread with ${row.name}`}
                      title={newThreadDisabledReason ?? `New thread with ${row.name}`}
                      disabled={Boolean(newThreadDisabledReason)}
                      onClick={() => onNewThread?.(row.agent?.id)}
                      className={`${rowAction} disabled:cursor-not-allowed disabled:opacity-40`}
                    >
                      <Plus className="size-3.5" strokeWidth={2} aria-hidden="true" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    aria-label={`Show ${row.name} threads`}
                    aria-expanded={isExpanded}
                    aria-controls={threadsId}
                    disabled={revealMatches}
                    onClick={toggleExpanded}
                    className={`${rowAction} disabled:cursor-default`}
                  >
                    <ChevronRight
                      className={`size-3.5 motion-safe:transition-transform motion-safe:duration-150 ${isExpanded ? "rotate-90" : ""}`}
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  </button>
                </div>
                {isExpanded && !threadsLoading ? (
                  <AgentThreadList
                    id={threadsId}
                    agentName={row.name}
                    threads={visibleThreads}
                    activeId={active}
                    threadStates={threadStates}
                    onSelect={openThread}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
        {visibleRuns.length > 0 ? (
          <PanelGroup label="Recent runs">
            {visibleRuns.map((run) => (
              <PanelNavItem
                key={run.id}
                icon={CheckSquare}
                label={run.title || "Untitled run"}
                active={active === run.id}
                onClick={() => onSelectRun?.(run.id)}
                trailing={<span className="shrink-0 text-[12px] text-(--muted-foreground-2)">{statusLabel(run.status)}</span>}
              />
            ))}
            {onLoadMoreRuns ? <button type="button" onClick={onLoadMoreRuns} className="min-h-9 px-2 text-left text-xs text-(--text-link) hover:underline">Open all runs →</button> : null}
          </PanelGroup>
        ) : null}
      </div>

      {footerItems.length > 0 ? <div className="mt-auto flex shrink-0 items-center border-t border-(--border-1) px-1 pt-1">
        {footerItems.map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            aria-current={active === id ? "page" : undefined}
            onClick={() => onSelect(id)}
            className={`flex min-h-9 min-w-0 flex-1 items-center justify-center gap-1 rounded-md px-1 text-[12px] transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) ${active === id ? "bg-(--secondary) font-medium text-(--fg)" : "text-(--muted-foreground-3) hover:bg-(--secondary-hover) hover:text-(--fg)"}`}
            aria-label={label}
          >
            <Icon className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate">{id === "employee-tools" ? "Policy" : label}</span>
          </button>
        ))}
      </div> : null}
    </ContextPanel>
  );
}

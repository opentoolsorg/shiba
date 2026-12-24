import { AlertCircle, CheckSquare, ChevronRight, MessageSquare, Pin, Plus, Search, X } from "lucide-react";
import { type JSX, useId, useState } from "react";
import { readPinned, writePinned } from "../agent-pins";
import type { WebThread } from "../agent-threads";
import { threadAgentId } from "../agent-threads";
import { employeeRole } from "../employee-roles";
import { employeeStatus, type EmployeeStatus } from "../agent-status";
import { employeeMatches, groupByDepartment } from "../employee-departments";
import { AgentAvatar } from "./AgentAvatar";
import { AgentThreadList, agentRunState, type ThreadRunState } from "./AgentThreadList";
import type { CustomAgentWire } from "./CustomAgentsView";
import { statusLabel } from "../ui-helpers";
import type { SessionItem } from "./SessionsSidebar";
import { EmployeeDepartments, EmployeeRowText } from "./employees/EmployeeDepartments";
import { ContextPanel, PanelGroup, PanelIconButton, PanelNavItem, type PanelPage, PanelPages } from "./ui/ContextPanel";

const DEFAULT_AGENT_ID = "shiba";
export interface AgentsPanelProps {
  active: string;
  /** The employee whose page is on screen. */
  activeAgentId?: string | null;
  agents?: CustomAgentWire[];
  /** Status from its one owner; without it the panel reads the threads that it has. */
  statusFor?: (employee: CustomAgentWire) => EmployeeStatus;
  /** Title of the employee's newest thread or task, when there is one. */
  latestWorkFor?: (employeeId: string) => string | null;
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
  /** Given on a person's own chat, where the same list holds the chats of each employee. */
  onNewChat?: () => void;
  /** Everything that waits for this person. The row shows only while something waits. */
  waiting?: { count: number; active: boolean; onOpen: () => void };
  /** The area's other pages, such as all agents and a team's group chats. */
  pages?: readonly PanelPage[];
  onSelectAgent?: (id: string) => void;
  /** Opens this bot's page with its own panel, instead of leaving for the roster. */
  onOpenAgent?: (id?: string) => void;
  onNewAgent?: () => void;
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

/** The one list of employees beside a page: the built-in Shiba of a person, then the active employees by department. */
export function AgentsPanel({
  active,
  activeAgentId = null,
  agents = [],
  statusFor,
  latestWorkFor,
  threads = [],
  threadsLoading = false,
  threadStates,
  onNewThread,
  runs = [],
  onSelectRun,
  onNewChat,
  waiting,
  pages = [],
  onLoadMoreRuns,
  newThreadDisabledReason,
  onSelectThread,
  onSelectAgent,
  onOpenAgent,
  onNewAgent,
  showDefault = true,
  ownerName,
  workspaceName,
  loading = false,
  error = null,
  className = "",
}: AgentsPanelProps): JSX.Element {
  const listId = useId();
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
  const customRows: AgentRow[] = agents.map((agent) => ({
    id: agent.id,
    name: agent.config.name,
    subtitle: "",
    agent,
    threads: threads
      .filter((thread) => thread.id !== "default" && threadAgentId(thread) === agent.id)
      .sort(byRecent),
  }));
  const statusOf = (agent: CustomAgentWire) =>
    statusFor?.(agent) ?? employeeStatus(agent, { threads: { state: "ready", items: threads }, threadStates, tasks: { state: "hidden" } });

  const query = searchQuery.trim().toLowerCase();
  const matchesIdentity = (row: AgentRow) =>
    !query ||
    row.name.toLowerCase().includes(query) ||
    row.subtitle.toLowerCase().includes(query) ||
    (row.agent ? employeeMatches(row.agent, query) : false);
  const matchingThreads = (row: AgentRow) =>
    query ? row.threads.filter((thread) => thread.name.toLowerCase().includes(query)) : row.threads;
  const unknownEmployeeIds = new Set(orphanThreads.map(threadAgentId).filter((id) => id !== ""));
  const unavailableRows: AgentRow[] = [...unknownEmployeeIds].map((id) => ({
    id: `unavailable:${id}`,
    name: "Unavailable agent",
    subtitle: "This agent is archived, deleted, or not available to your account",
    threads: orphanThreads.filter((thread) => threadAgentId(thread) === id).sort(byRecent),
  }));
  const matches = (row: AgentRow) => matchesIdentity(row) || matchingThreads(row).length > 0;
  // Rows without a department: the built-in Shiba, then threads whose employee is not listed.
  const looseRows = [...(showDefault ? [defaultRow] : []), ...unavailableRows].filter(matches);
  const rowById = new Map(customRows.filter(matches).map((row) => [row.id, row]));
  const departments = groupByDepartment(agents.filter((agent) => rowById.has(agent.id)), statusOf, pinned);
  const sortedRuns = [...runs].sort((a, b) => b.updatedAt - a.updatedAt);
  const recentRuns = sortedRuns.slice(0, 8);
  const selectedRun = sortedRuns.find((run) => run.id === active);
  const visibleRuns = selectedRun && !recentRuns.some((run) => run.id === selectedRun.id)
    ? [selectedRun, ...recentRuns.slice(0, 7)]
    : recentRuns;

  const openThread = (id: string) => onSelectThread?.(id);

  const renderRow = (row: AgentRow) => {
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
    const state = row.agent ? statusOf(row.agent) : undefined;
    const status = state?.kind === "needs-you" ? "waiting" : state?.kind === "working" ? "working" : agentRunState(row.threads, threadStates);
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
                aria-label={`New chat with ${row.name}`}
                title={newThreadDisabledReason ?? `New chat with ${row.name}`}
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
    // A team has no private threads, so its rows only open the employee.
    const hasThreads = showDefault || row.threads.length > 0;
    const current = row.id === activeAgentId;
    // Row body opens the agent (newest thread or its empty page); `>` is the only expander.
    const openHandler = onSelectAgent ?? onOpenAgent;
    const openAgent = row.agent && openHandler ? () => openHandler(row.id) : undefined;
    return (
      <li key={row.id} className="flex flex-col">
        <div className={`group relative flex min-h-11 items-center rounded-lg px-1 transition-colors ${current ? "bg-(--secondary-hover)" : "hover:bg-(--card-hover)"}`}>
          <button
            type="button"
            disabled={!openAgent && revealMatches}
            aria-current={current ? "page" : undefined}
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
            {row.agent ? <EmployeeRowText employee={row.agent} status={state} work={isExpanded ? null : latestWorkFor ? latestWorkFor(row.id) : row.threads[0]?.name} showTime={!hasThreads} /> : (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-(--fg)">{row.name}</span>
                <span className="block truncate text-[12px] text-(--muted-foreground-2)">{row.subtitle}</span>
              </span>
            )}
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
          {!unavailable && hasThreads ? (
            <button
              type="button"
              aria-label={`New chat with ${row.name}`}
              title={newThreadDisabledReason ?? `New chat with ${row.name}`}
              disabled={Boolean(newThreadDisabledReason)}
              onClick={() => onNewThread?.(row.agent?.id)}
              className={`${rowAction} disabled:cursor-not-allowed disabled:opacity-40`}
            >
              <Plus className="size-3.5" strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}
          {hasThreads ? (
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
          ) : null}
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
  };

  const actions = (
    <>
      {onNewChat ? (
        <PanelIconButton label="New chat" onClick={onNewChat}>
          <MessageSquare className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </PanelIconButton>
      ) : null}
      <PanelIconButton
        label={searchOpen ? "Close search" : "Search agents"}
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
        <PanelIconButton label="Add an agent" onClick={onNewAgent}>
          <Plus className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </PanelIconButton>
      ) : null}
    </>
  );

  return (
    <ContextPanel
      title="Agents"
      actions={actions}
      footer={pages.length > 0 ? <PanelPages label="Agents pages" pages={pages} /> : undefined}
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
              placeholder="Search agents…"
              aria-label="Filter agents"
              // biome-ignore lint/a11y/noAutofocus: field is revealed by an explicit user action
              autoFocus
              className="h-9 w-full rounded-md border border-(--border-1) bg-(--input) pl-7 pr-2 text-[12px] text-(--fg) placeholder:text-(--muted-foreground-2) focus:border-(--ring) focus:outline-hidden"
            />
          </div>
        </div>
      ) : null}

      {waiting ? (
        <button
          type="button"
          onClick={waiting.onOpen}
          aria-current={waiting.active ? "page" : undefined}
          className={`mb-2 flex min-h-11 w-full shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring) ${
            waiting.count > 0 ? "bg-(--warning-subtle) text-(--warning-fg) hover:underline" : "text-(--muted-foreground-1) hover:bg-(--shiba-hover) hover:text-(--fg) aria-[current=page]:bg-(--secondary-hover) aria-[current=page]:text-(--fg)"
          }`}
        >
          <AlertCircle className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">Needs you</span>
          {waiting.count > 0 ? <span className="tabular-nums">{waiting.count > 99 ? "99+" : waiting.count}</span> : null}
          <ChevronRight className="size-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
        </button>
      ) : null}
      <div className="flex flex-1 flex-col overflow-y-auto">
        {threadsLoading ? <p role="status" aria-live="polite" className="px-2 py-2 text-xs text-(--muted-foreground-2)">Loading chats…</p> : null}
        {loading && agents.length === 0 ? (
          <ul aria-label="Loading agents" aria-busy="true" className="flex flex-col gap-1 px-2 py-1">
            {[0, 1, 2].map((row) => (
              <li key={row} className="flex items-center gap-2.5 py-1.5" aria-hidden="true">
                <span className="size-7 shrink-0 animate-pulse bg-(--border-1)" />
                <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="h-2.5 w-24 animate-pulse bg-(--border-1)" />
                  <span className="h-2 w-16 animate-pulse bg-(--panel)" />
                </span>
              </li>
            ))}
            <li className="sr-only">Loading agents…</li>
          </ul>
        ) : null}
        {error && agents.length === 0 ? (
          <p role="alert" className="px-2 py-2 text-[12px] text-[#b91c1c] dark:text-red-400">
            Agents couldn’t load: {error}
          </p>
        ) : null}
        {looseRows.length === 0 && departments.length === 0 && !loading && !error ? (
          <p className="px-2 py-3 text-center text-[12px] text-(--muted-foreground-1)">
            {query ? "No matching agents" : "No agents yet"}
          </p>
        ) : null}
        <ul className="flex flex-col gap-0.5" aria-label="Agents">
          {looseRows.map(renderRow)}
          <EmployeeDepartments groups={departments} openAll={Boolean(query)}>
            {(agent) => renderRow(rowById.get(agent.id)!)}
          </EmployeeDepartments>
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
    </ContextPanel>
  );
}

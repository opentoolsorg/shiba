import type { ComponentProps, JSX, ReactNode } from "react";
import { Archive, Clock, Inbox, Layers, Plus, Search, Star, Workflow } from "lucide-react";
import type { LibraryResponse } from "@shiba/shared";
import { AgentAvatar } from "../../AgentAvatar";
import { sectionKey, type Section } from "./model";

type Props = { data: LibraryResponse | null; section: Section; onSection: (section: Section) => void; query: string; onQuery: (query: string) => void; /** Links to the other Library pages, at the end of the list. */ pages?: ReactNode };
export type AgentLook = Pick<ComponentProps<typeof AgentAvatar>, "mascotPreset" | "avatar" | "look" | "role">;
type AgentProps = { agentLooks?: Record<string, AgentLook>; pinned?: string[]; onTogglePin?: (agentId: string) => void; onNewThread?: (agentId: string) => void; newThreadDisabledReason?: string };

export function SearchInput({ query, onQuery, className = "" }: { query: string; onQuery: (query: string) => void; className?: string }): JSX.Element {
  return <label className={`relative block ${className}`}>
    <span className="sr-only">Search library</span>
    <Search aria-hidden="true" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-(--muted-foreground-2)" />
    <input type="search" value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Search library" className="h-9 w-full rounded-lg bg-(--surface-muted) pl-9 pr-3 text-[13px] text-(--fg) outline-hidden placeholder:text-(--muted-foreground-2) focus-visible:ring-1 focus-visible:ring-(--border-3) touch:h-11" />
  </label>;
}

const actionClass = "inline-flex size-6 items-center justify-center rounded-lg text-(--muted-foreground-2) outline-hidden hover:text-(--fg) focus-visible:text-(--fg) focus-visible:ring-1 focus-visible:ring-(--border-3) disabled:cursor-not-allowed disabled:opacity-40 touch:size-11";

function Row({ active, icon, label, count, onClick, actions }: { active: boolean; icon: ReactNode; label: string; count?: number; onClick: () => void; actions?: ReactNode }): JSX.Element {
  return <div className="group relative">
    <button type="button" aria-pressed={active} aria-current={active ? "true" : undefined} onClick={onClick} className={`relative flex h-[30px] w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] outline-hidden transition-colors focus-visible:ring-1 focus-visible:ring-(--border-3) touch:min-h-11 ${count !== undefined ? "pr-9" : ""} ${actions ? "group-focus-within:pr-[60px] group-hover:pr-[60px] [@media(hover:none)]:pr-[60px]" : ""} ${active ? "bg-(--surface-subtle) font-medium" : "hover:bg-(--surface-muted)"} text-(--fg)`}>
      <span className={`flex size-5 shrink-0 items-center justify-center ${active ? "text-(--fg)" : "text-(--muted-foreground-2) group-hover:text-(--fg)"}`}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined ? <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs tabular-nums text-(--muted-foreground-2)">{count}</span> : null}
    </button>
    {actions ? <span className="absolute right-1 top-1/2 flex -translate-y-1/2 gap-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">{actions}</span> : null}
  </div>;
}

function Heading({ children }: { children: ReactNode }): JSX.Element {
  return <h2 className="flex h-7 items-center px-2 text-xs font-medium text-(--muted-foreground-2)">{children}</h2>;
}

function AgentRows({ data, section, onSection, agentLooks = {}, pinned = [], onTogglePin, onNewThread, newThreadDisabledReason }: Pick<Props, "data" | "section" | "onSection"> & AgentProps): JSX.Element {
  return <div className="space-y-px">
    {data?.agents.map((group) => {
      const isPinned = pinned.includes(group.id);
      return <Row key={group.id} active={section.kind === "agent" && section.id === group.id}
        icon={<AgentAvatar id={group.id} name={group.name} {...agentLooks[group.id]} size={20} decorative live={false} />}
        label={group.name} onClick={() => onSection({ kind: "agent", id: group.id })}
        actions={<>
          <button type="button" aria-label={`Favorite ${group.name}`} title={`Favorite ${group.name}`} aria-pressed={isPinned} onClick={() => onTogglePin?.(group.id)} className={`${actionClass} ${isPinned ? "text-(--fg)!" : ""}`}><Star aria-hidden="true" size={14} className={isPinned ? "fill-current" : ""} /></button>
          {onNewThread ? <button type="button" aria-label={`New chat with ${group.name}`} title={newThreadDisabledReason ?? `New chat with ${group.name}`} disabled={Boolean(newThreadDisabledReason)} onClick={() => onNewThread(group.id)} className={actionClass}><Plus aria-hidden="true" size={14} /></button> : null}
        </>} />;
    })}
  </div>;
}

export function LibrarySidebar({ data, section, onSection, query, onQuery, pages, ...agentProps }: Props & AgentProps): JSX.Element {
  const is = (kind: Section["kind"], id?: string) => section.kind === kind && (!("id" in section) || section.id === id);
  return <aside aria-label="Library sections" className="hidden w-[280px] shrink-0 flex-col gap-4 overflow-y-auto border-r border-(--border-1) p-2 md:flex">
    <SearchInput query={query} onQuery={onQuery} />
    {data === null ? <div aria-hidden="true" className="space-y-px">{["a", "b", "c", "d", "e", "f", "g"].map((key) => <div key={key} className="h-[30px] rounded-lg bg-(--surface-muted) motion-safe:animate-pulse" />)}</div> : <>
      <nav aria-label="Library" className="space-y-px">
        <Row active={is("all")} icon={<Layers aria-hidden="true" size={16} />} label="Everything" count={data.counts.all} onClick={() => onSection({ kind: "all" })} />
        <Row active={is("recent")} icon={<Clock aria-hidden="true" size={16} />} label="Recent" count={data.counts.recent} onClick={() => onSection({ kind: "recent" })} />
        <Row active={is("unfiled")} icon={<Inbox aria-hidden="true" size={16} />} label="Files not in a folder" count={data.counts.notInFolder} onClick={() => onSection({ kind: "unfiled" })} />
      </nav>
      {data.agents.length ? <section aria-label="AI employees"><Heading>AI employees</Heading>
        <AgentRows data={data} section={section} onSection={onSection} {...agentProps} />
      </section> : null}
      {data.workflows.length ? <section aria-label="Workflows"><Heading>Workflows</Heading><div className="space-y-px">
        {data.workflows.map((workflow) => <Row key={workflow.id} active={is("workflow", workflow.id)} icon={<Workflow aria-hidden="true" size={16} />} label={workflow.name} count={workflow.count} onClick={() => onSection({ kind: "workflow", id: workflow.id })} />)}
      </div></section> : null}
      <div className="space-y-px">
        {data.counts.deletedAgents > 0 ? <Row active={is("deleted-agents")} icon={<Archive aria-hidden="true" size={16} />} label="Deleted AI employees" count={data.counts.deletedAgents} onClick={() => onSection({ kind: "deleted-agents" })} /> : null}
        {data.counts.deleted > 0 ? <Row active={is("deleted")} icon={<Archive aria-hidden="true" size={16} />} label="Deleted files" count={data.counts.deleted} onClick={() => onSection({ kind: "deleted" })} /> : null}
      </div>
    </>}
    {pages}
  </aside>;
}

export function SectionSelect({ data, section, onSection }: Omit<Props, "query" | "onQuery">): JSX.Element {
  const groups: Array<[string, Section, string, number | undefined]> = data ? [
    ["", { kind: "all" }, "Everything", data.counts.all],
    ["", { kind: "recent" }, "Recent", data.counts.recent],
    ["", { kind: "unfiled" }, "Files not in a folder", data.counts.notInFolder],
    ...data.agents.map((agent): [string, Section, string, undefined] => ["AI employees", { kind: "agent", id: agent.id }, agent.name, undefined]),
    ...data.workflows.map((workflow): [string, Section, string, number] => ["Workflows", { kind: "workflow", id: workflow.id }, workflow.name, workflow.count]),
    ...(data.counts.deletedAgents > 0 ? [["", { kind: "deleted-agents" }, "Deleted AI employees", data.counts.deletedAgents] as [string, Section, string, number]] : []),
    ...(data.counts.deleted > 0 ? [["", { kind: "deleted" }, "Deleted files", data.counts.deleted] as [string, Section, string, number]] : []),
  ] : [];
  const option = ([, value, label, count]: (typeof groups)[number]) => <option key={sectionKey(value)} value={sectionKey(value)}>{count === undefined ? label : `${label} (${count})`}</option>;
  return <label className="block md:hidden">
    <span className="sr-only">Library section</span>
    <select value={sectionKey(section)} disabled={!data} onChange={(event) => { const next = groups.find(([, value]) => sectionKey(value) === event.target.value); if (next) onSection(next[1]); }} className="h-11 w-full rounded-lg bg-(--surface-muted) px-3 text-sm text-(--fg) outline-hidden focus-visible:ring-1 focus-visible:ring-(--border-3)">
      {groups.filter(([group]) => !group).slice(0, 3).map(option)}
      {data?.agents.length ? <optgroup label="AI employees">{groups.filter(([group]) => group === "AI employees").map(option)}</optgroup> : null}
      {data?.workflows.length ? <optgroup label="Workflows">{groups.filter(([group]) => group === "Workflows").map(option)}</optgroup> : null}
      {groups.filter(([group]) => !group).slice(3).map(option)}
    </select>
  </label>;
}

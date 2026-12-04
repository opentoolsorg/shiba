import type { JSX, ReactNode } from "react";
import { Archive, Clock, Inbox, Layers, Search, Workflow } from "lucide-react";
import type { LibraryResponse } from "@shiba/shared";
import { AgentAvatar } from "../../AgentAvatar";
import { sectionKey, type Section } from "./model";

type Props = { data: LibraryResponse | null; section: Section; onSection: (section: Section) => void; query: string; onQuery: (query: string) => void };

export function SearchInput({ query, onQuery, className = "" }: { query: string; onQuery: (query: string) => void; className?: string }): JSX.Element {
  return <label className={`relative block ${className}`}>
    <span className="sr-only">Search library</span>
    <Search aria-hidden="true" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground-2)]" />
    <input type="search" value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Search library" className="h-9 w-full rounded-lg bg-[var(--surface-muted)] pl-9 pr-3 text-[13px] text-[var(--fg)] outline-none placeholder:text-[var(--muted-foreground-2)] focus-visible:ring-1 focus-visible:ring-[var(--border-3)] touch:h-11" />
  </label>;
}

function Row({ active, icon, label, count, onClick }: { active: boolean; icon: ReactNode; label: string; count?: number; onClick: () => void }): JSX.Element {
  return <button type="button" aria-pressed={active} aria-current={active ? "true" : undefined} onClick={onClick} className={`group flex h-[30px] w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] outline-none transition-colors focus-visible:ring-1 focus-visible:ring-[var(--border-3)] touch:min-h-11 ${active ? "bg-[var(--surface-subtle)] font-medium" : "hover:bg-[var(--surface-muted)]"} text-[var(--fg)]`}>
    <span className={`flex size-5 shrink-0 items-center justify-center ${active ? "text-[var(--fg)]" : "text-[var(--muted-foreground-2)] group-hover:text-[var(--fg)]"}`}>{icon}</span>
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {count !== undefined ? <span className="text-xs tabular-nums text-[var(--muted-foreground-2)]">{count}</span> : null}
  </button>;
}

function Heading({ children }: { children: ReactNode }): JSX.Element {
  return <h2 className="flex h-7 items-center px-2 text-xs font-medium text-[var(--muted-foreground-2)]">{children}</h2>;
}

export function LibrarySidebar({ data, section, onSection, query, onQuery }: Props): JSX.Element {
  const is = (kind: Section["kind"], id?: string) => section.kind === kind && (!("id" in section) || section.id === id);
  return <aside aria-label="Library sections" className="hidden w-[280px] shrink-0 flex-col gap-4 overflow-y-auto border-r border-[var(--border-1)] p-2 md:flex">
    <SearchInput query={query} onQuery={onQuery} />
    {data === null ? <div aria-hidden="true" className="space-y-px">{["a", "b", "c", "d", "e", "f", "g"].map((key) => <div key={key} className="h-[30px] rounded-lg bg-[var(--surface-muted)] motion-safe:animate-pulse" />)}</div> : <>
      <nav aria-label="Library" className="space-y-px">
        <Row active={is("all")} icon={<Layers aria-hidden="true" size={16} />} label="All files" count={data.counts.all} onClick={() => onSection({ kind: "all" })} />
        <Row active={is("recent")} icon={<Clock aria-hidden="true" size={16} />} label="Recent" count={data.counts.recent} onClick={() => onSection({ kind: "recent" })} />
        <Row active={is("unfiled")} icon={<Inbox aria-hidden="true" size={16} />} label="Not in a folder" count={data.counts.notInFolder} onClick={() => onSection({ kind: "unfiled" })} />
      </nav>
      {data.agents.length ? <section aria-label="Agents"><Heading>Agents</Heading><div className="space-y-px">
        {data.agents.map((agent) => <Row key={agent.id} active={is("agent", agent.id)} icon={<AgentAvatar id={agent.id} name={agent.name} size={20} decorative live={false} />} label={agent.name} count={agent.count} onClick={() => onSection({ kind: "agent", id: agent.id })} />)}
      </div></section> : null}
      {data.workflows.length ? <section aria-label="Workflows"><Heading>Workflows</Heading><div className="space-y-px">
        {data.workflows.map((workflow) => <Row key={workflow.id} active={is("workflow", workflow.id)} icon={<Workflow aria-hidden="true" size={16} />} label={workflow.name} count={workflow.count} onClick={() => onSection({ kind: "workflow", id: workflow.id })} />)}
      </div></section> : null}
      <Row active={is("deleted")} icon={<Archive aria-hidden="true" size={16} />} label="Deleted items" count={data.counts.deleted} onClick={() => onSection({ kind: "deleted" })} />
    </>}
  </aside>;
}

export function SectionSelect({ data, section, onSection }: Omit<Props, "query" | "onQuery">): JSX.Element {
  const groups: Array<[string, Section, string, number | undefined]> = data ? [
    ["", { kind: "all" }, "All files", data.counts.all],
    ["", { kind: "recent" }, "Recent", data.counts.recent],
    ["", { kind: "unfiled" }, "Not in a folder", data.counts.notInFolder],
    ...data.agents.map((agent): [string, Section, string, number] => ["Agents", { kind: "agent", id: agent.id }, agent.name, agent.count]),
    ...data.workflows.map((workflow): [string, Section, string, number] => ["Workflows", { kind: "workflow", id: workflow.id }, workflow.name, workflow.count]),
    ["", { kind: "deleted" }, "Deleted items", data.counts.deleted],
  ] : [];
  const option = ([, value, label, count]: (typeof groups)[number]) => <option key={sectionKey(value)} value={sectionKey(value)}>{count === undefined ? label : `${label} (${count})`}</option>;
  return <label className="block md:hidden">
    <span className="sr-only">Library section</span>
    <select value={sectionKey(section)} disabled={!data} onChange={(event) => { const next = groups.find(([, value]) => sectionKey(value) === event.target.value); if (next) onSection(next[1]); }} className="h-11 w-full rounded-lg bg-[var(--surface-muted)] px-3 text-sm text-[var(--fg)] outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-3)]">
      {groups.filter(([group]) => !group).slice(0, 3).map(option)}
      {data?.agents.length ? <optgroup label="Agents">{groups.filter(([group]) => group === "Agents").map(option)}</optgroup> : null}
      {data?.workflows.length ? <optgroup label="Workflows">{groups.filter(([group]) => group === "Workflows").map(option)}</optgroup> : null}
      {groups.filter(([group]) => !group).slice(3).map(option)}
    </select>
  </label>;
}

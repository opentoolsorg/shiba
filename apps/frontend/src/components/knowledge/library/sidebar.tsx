import type { JSX, ReactNode } from "react";
import { Archive, Clock, Inbox, Layers, Search, Workflow } from "lucide-react";
import type { LibraryResponse } from "@shiba/shared";
import { AgentAvatar } from "../../AgentAvatar";
import { sectionKey, type Section } from "./model";

type Props = { data: LibraryResponse | null; section: Section; onSection: (section: Section) => void; query: string; onQuery: (query: string) => void };

const iconClass = "shrink-0 text-[var(--muted-foreground-2)]";

export function SearchInput({ query, onQuery, className = "" }: { query: string; onQuery: (query: string) => void; className?: string }): JSX.Element {
  return <label className={`relative block ${className}`}>
    <span className="sr-only">Search library</span>
    <Search aria-hidden="true" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground-2)]" />
    <input type="search" value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Search library" className="h-10 w-full rounded-xl bg-[var(--surface-muted)] pl-9 pr-3 text-sm text-[var(--fg)] outline-none placeholder:text-[var(--muted-foreground-2)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] touch:h-11" />
  </label>;
}

function Row({ active, icon, label, count, onClick }: { active: boolean; icon: ReactNode; label: string; count?: number; onClick: () => void }): JSX.Element {
  return <button type="button" aria-pressed={active} aria-current={active ? "true" : undefined} onClick={onClick} className={`flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${active ? "bg-[var(--surface-subtle)] text-[var(--fg)]" : "text-[var(--fg)] hover:bg-[var(--surface-muted)]"}`}>
    <span className="flex size-5 shrink-0 items-center justify-center">{icon}</span>
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {count !== undefined ? <span className="text-xs tabular-nums text-[var(--muted-foreground-2)]">{count}</span> : null}
  </button>;
}

function Heading({ children }: { children: ReactNode }): JSX.Element {
  return <h2 className="mb-1 px-2.5 text-[13px] font-normal text-[var(--muted-foreground-2)]">{children}</h2>;
}

export function LibrarySidebar({ data, section, onSection, query, onQuery }: Props): JSX.Element {
  const is = (kind: Section["kind"], id?: string) => section.kind === kind && (!("id" in section) || section.id === id);
  return <aside aria-label="Library sections" className="hidden w-[290px] shrink-0 flex-col gap-5 overflow-y-auto p-3 md:flex">
    <SearchInput query={query} onQuery={onQuery} />
    {data === null ? <div aria-hidden="true" className="space-y-2 px-1">{[0, 1, 2, 3, 4, 5, 6].map((index) => <div key={index} className="h-7 rounded-lg bg-[var(--panel-2)] motion-safe:animate-pulse" />)}</div> : <>
      <nav aria-label="Library" className="space-y-0.5">
        <Row active={is("all")} icon={<Layers aria-hidden="true" size={17} className={iconClass} />} label="All files" count={data.counts.all} onClick={() => onSection({ kind: "all" })} />
        <Row active={is("recent")} icon={<Clock aria-hidden="true" size={17} className={iconClass} />} label="Recent" count={data.counts.recent} onClick={() => onSection({ kind: "recent" })} />
        <Row active={is("unfiled")} icon={<Inbox aria-hidden="true" size={17} className={iconClass} />} label="Not in a folder" count={data.counts.notInFolder} onClick={() => onSection({ kind: "unfiled" })} />
      </nav>
      {data.agents.length ? <section aria-label="Agents"><Heading>Agents</Heading><div className="space-y-0.5">
        {data.agents.map((agent) => <Row key={agent.id} active={is("agent", agent.id)} icon={<AgentAvatar id={agent.id} name={agent.name} size={20} decorative live={false} />} label={agent.name} count={agent.count} onClick={() => onSection({ kind: "agent", id: agent.id })} />)}
      </div></section> : null}
      {data.workflows.length ? <section aria-label="Workflows"><Heading>Workflows</Heading><div className="space-y-0.5">
        {data.workflows.map((workflow) => <Row key={workflow.id} active={is("workflow", workflow.id)} icon={<Workflow aria-hidden="true" size={17} className={iconClass} />} label={workflow.name} count={workflow.count} onClick={() => onSection({ kind: "workflow", id: workflow.id })} />)}
      </div></section> : null}
      <Row active={is("deleted")} icon={<Archive aria-hidden="true" size={17} className={iconClass} />} label="Deleted items" count={data.counts.deleted} onClick={() => onSection({ kind: "deleted" })} />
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
    <select value={sectionKey(section)} disabled={!data} onChange={(event) => { const next = groups.find(([, value]) => sectionKey(value) === event.target.value); if (next) onSection(next[1]); }} className="h-11 w-full rounded-xl bg-[var(--panel-2)] px-3 text-sm text-[var(--fg)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
      {groups.filter(([group]) => !group).slice(0, 3).map(option)}
      {data?.agents.length ? <optgroup label="Agents">{groups.filter(([group]) => group === "Agents").map(option)}</optgroup> : null}
      {data?.workflows.length ? <optgroup label="Workflows">{groups.filter(([group]) => group === "Workflows").map(option)}</optgroup> : null}
      {groups.filter(([group]) => !group).slice(3).map(option)}
    </select>
  </label>;
}

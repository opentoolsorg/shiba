/** The panel beside Memory. The app passes in the counts and projects; the panel never fetches. */
import type { JSX } from "react";
import { BookOpen, Brain, Database, FolderGit2, History, Network, RefreshCw, Search } from "lucide-react";
import {
  ContextPanel,
  PanelGroup,
  PanelIconButton,
  PanelNavItem,
} from "./ui/ContextPanel";

export interface MemoryCounts {
  facts: number;
  sources: number;
  sessions: number;
}

export interface MemoryPanelProject {
  id: string;
  name: string;
}

export interface MemoryPanelProps {
  active: string;
  onSelect: (id: string) => void;
  counts?: Partial<MemoryCounts>;
  projects?: MemoryPanelProject[];
  selectedProject?: string;
  onSelectProject?: (projectId: string) => void;
  onSearch?: () => void;
  onSync?: () => void;
  className?: string;
}

export function MemoryPanel({
  active,
  onSelect,
  counts: providedCounts,
  projects = [],
  selectedProject = "",
  onSelectProject,
  onSearch,
  onSync,
  className = "",
}: MemoryPanelProps): JSX.Element {
  const counts: MemoryCounts = {
    facts: providedCounts?.facts ?? 0,
    sources: providedCounts?.sources ?? 0,
    sessions: providedCounts?.sessions ?? 0,
  };

  const countBadge = (val: number) => (
    <span className="ml-auto font-mono text-[12px] px-1.5 py-0.5 rounded-md text-(--muted-foreground-1)">
      {val}
    </span>
  );

  return (
    <ContextPanel
      title="Memory"
      className={className}
      actions={
        <>
          {onSearch ? (
            <PanelIconButton label="Search memory" onClick={onSearch}>
              <Search className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </PanelIconButton>
          ) : null}
          {onSync ? (
            <PanelIconButton label="Sync memory" onClick={onSync}>
              <RefreshCw className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </PanelIconButton>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-0.5">
        <PanelNavItem
          icon={Brain}
          label="Banked Facts"
          active={active === "facts"}
          onClick={() => onSelect("facts")}
          trailing={countBadge(counts.facts)}
        />
        <PanelNavItem
          icon={Database}
          label="Sources"
          active={active === "sources"}
          onClick={() => onSelect("sources")}
          trailing={countBadge(counts.sources)}
        />
        <PanelNavItem
          icon={History}
          label="Recorded Sessions"
          active={active === "sessions"}
          onClick={() => onSelect("sessions")}
          trailing={countBadge(counts.sessions)}
        />
        <PanelNavItem
          icon={BookOpen}
          label="Wiki"
          active={active === "wiki"}
          onClick={() => onSelect("wiki")}
        />
        <PanelNavItem
          icon={Network}
          label="Company brain"
          active={active === "brain"}
          onClick={() => onSelect("brain")}
        />
      </div>

      {projects.length > 0 ? (
        <PanelGroup label="Projects" emptyText="No projects saved" defaultOpen={true}>
          {projects.map((proj) => {
            const isSelected = selectedProject === proj.id;
            return (
              <PanelNavItem
                key={proj.id}
                icon={FolderGit2}
                label={proj.name}
                active={isSelected}
                onClick={() => onSelectProject?.(isSelected ? "" : proj.id)}
              />
            );
          })}
        </PanelGroup>
      ) : null}
    </ContextPanel>
  );
}

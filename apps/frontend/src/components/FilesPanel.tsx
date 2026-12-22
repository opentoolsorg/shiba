import type { JSX } from "react";
import { BookOpen, FileText, Folder, Globe2, Images } from "lucide-react";
import { isViewListedForScope } from "../app-navigation";
import { useTeamWorkspaceSelected } from "../layouts/AppShell";
import { ContextPanel, PanelNavItem, type Scope } from "./ui/ContextPanel";

export interface FilesPanelProps {
  scope: Scope;
  onScopeChange: (scope: Scope) => void;
  active: string;
  onSelect: (id: string) => void;
  className?: string;
}

const FILES_NAV_ITEMS = [
  { id: "files", label: "Files", icon: FileText },
  { id: "notes", label: "Notes", icon: BookOpen },
  { id: "pages", label: "Pages", icon: Globe2 },
  { id: "projects", label: "Projects", icon: Folder },
  { id: "outputs", label: "Outputs", icon: Images },
] as const;

/** FilesPanel — side panel for the Files area: Files, Notes, Pages, Projects, Outputs. */
export function FilesPanel({
  scope,
  onScopeChange,
  active,
  onSelect,
  className = "",
}: FilesPanelProps): JSX.Element {
  const teamSelected = useTeamWorkspaceSelected();
  return (
    <ContextPanel
      title="Files"
      scope={scope}
      onScopeChange={onScopeChange}
      className={className}
      showAreaNavigation={false}
    >
      <nav aria-label="Files navigation" className="flex flex-col gap-0.5 pt-1">
        {FILES_NAV_ITEMS.filter((item) => isViewListedForScope(item.id, teamSelected)).map((item) => (
          <PanelNavItem
            key={item.id}
            icon={item.icon}
            label={item.label}
            active={active === item.id}
            onClick={() => onSelect(item.id)}
          />
        ))}
      </nav>
    </ContextPanel>
  );
}

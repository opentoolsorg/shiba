import { useMemo, useState, type JSX } from "react";
import { AppWindow, Inbox, Plug, Search, Server, Sparkles, X } from "lucide-react";
import { type AppNavView, isViewListedForScope } from "../app-navigation";
import { useTeamWorkspaceSelected } from "../layouts/AppShell";
import {
  ContextPanel,
  PanelIconButton,
  PanelNavItem,
  type Scope,
} from "./ui/ContextPanel";

export interface ExtensionsPanelProps {
  scope: Scope;
  onScopeChange: (scope: Scope) => void;
  active: string;
  onSelect: (id: string) => void;
  onSearchClick?: () => void;
  className?: string;
}

interface ExtensionNavItem {
  id: AppNavView;
  label: string;
  icon: typeof Plug;
  match: (active: string) => boolean;
}

const EXTENSION_NAV_ITEMS: ExtensionNavItem[] = [
  {
    id: "integrations",
    label: "Connectors",
    icon: Plug,
    match: (active) => active === "integrations" || active === "connectors",
  },
  {
    id: "skills",
    label: "Skills",
    icon: Sparkles,
    match: (active) => active === "skills",
  },
  {
    id: "agents",
    label: "MCP",
    icon: Server,
    match: (active) => active === "agents" || active === "mcp" || active === "mcps",
  },
  {
    id: "spaces",
    label: "Spaces",
    icon: AppWindow,
    match: (active) => active === "spaces" || active === "apps",
  },
  {
    id: "inbox",
    label: "Mailbox",
    icon: Inbox,
    match: (active) => active === "inbox",
  },
];

/**
 * ExtensionsPanel — secondary contextual panel for More > Extensions hub.
 * Provides scope switch (Personal | Workspace), search, and navigation between:
 * Connectors, Skills, MCP, Spaces, and Mailbox.
 */
export function ExtensionsPanel({
  scope,
  onScopeChange,
  active,
  onSelect,
  onSearchClick,
  className = "",
}: ExtensionsPanelProps): JSX.Element {
  const teamSelected = useTeamWorkspaceSelected();
  const [showSearch, setShowSearch] = useState(false);
  const [query, setQuery] = useState("");

  const handleToggleSearch = () => {
    if (onSearchClick) {
      onSearchClick();
    } else {
      setShowSearch((prev) => !prev);
      if (showSearch) setQuery("");
    }
  };

  const filteredItems = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    return EXTENSION_NAV_ITEMS.filter((item) =>
      isViewListedForScope(item.id, teamSelected) && item.label.toLowerCase().includes(trimmed)
    );
  }, [query, teamSelected]);

  return (
    <ContextPanel
      title="Extensions"
      scope={scope}
      onScopeChange={onScopeChange}
      actions={
        <PanelIconButton
          label="Search extensions"
          onClick={handleToggleSearch}
        >
          <Search className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </PanelIconButton>
      }
      className={className}
      showAreaNavigation={false}
    >
      <div className="flex flex-col gap-1 pt-1" data-testid="extensions-panel-nav">
        {showSearch ? (
          <div className="relative mb-2 px-0.5">
            <input
              type="search"
              aria-label="Filter extensions"
              placeholder="Filter…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              // biome-ignore lint/a11y/noAutofocus: field is revealed by an explicit user action
              autoFocus
              className="h-8 w-full rounded-md border border-(--border-1) bg-(--panel) px-2.5 text-xs text-(--fg) placeholder:text-(--muted-foreground-3) focus:border-(--border-3) focus:outline-hidden"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear filter"
                onClick={() => setQuery("")}
                className="absolute right-2 top-2 text-(--muted-foreground-1) hover:text-(--fg)"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>
        ) : null}

        {filteredItems.map((item) => {
          const isCurrent = item.match(active);
          return (
            <PanelNavItem
              key={item.id}
              icon={item.icon}
              label={item.label}
              active={isCurrent}
              onClick={() => onSelect(item.id)}
            />
          );
        })}

        {filteredItems.length === 0 ? (
          <p className="px-2 py-3 text-center text-xs text-(--muted-foreground-1)">
            No matching sections
          </p>
        ) : null}
      </div>
    </ContextPanel>
  );
}

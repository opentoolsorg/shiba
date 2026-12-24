import { useSyncExternalStore, type JSX } from "react";
import { ArrowLeft, Search } from "lucide-react";
import { SidebarToggle } from "./ui/ViewChrome";
import { WorkspaceHeaderSwitcher } from "./WorkspaceSwitcher";

// Older browsers have no Navigation API. They cannot say where the history ends, so both steps stay on.
const navigation = (): Navigation | undefined => window.navigation;
const onHistoryChange = (notify: () => void) => {
  const history = navigation();
  history?.addEventListener("currententrychange", notify);
  return () => history?.removeEventListener("currententrychange", notify);
};

/** The row above the list and the page on a computer: the list's switch, Back, Forward, the workspace and Search. */
export function ShellStrip({ panel, scope, onOpenSearch }: {
  /** The list beside the page. Left out on a page that has none. */
  panel?: { id: string; collapsed: boolean; onToggle: () => void };
  scope: "personal" | "workspace";
  onOpenSearch: () => void;
}): JSX.Element {
  const canGoBack = useSyncExternalStore(onHistoryChange, () => navigation()?.canGoBack ?? true, () => true);
  const canGoForward = useSyncExternalStore(onHistoryChange, () => navigation()?.canGoForward ?? true, () => true);
  return (
    <div className="shiba-app-strip hidden items-center gap-1 lg:flex">
      {/* The empty place keeps Back where it is when a page has no list. */}
      <span className="grid size-8 shrink-0 place-items-center touch:size-11">
        {panel ? <SidebarToggle collapsed={panel.collapsed} onToggle={panel.onToggle} controls={panel.id} /> : null}
      </span>
      <button type="button" className="shiba-shell-icon" aria-label="Back" disabled={!canGoBack} onClick={() => window.history.back()}>
        <ArrowLeft className="size-4" aria-hidden="true" />
      </button>
      <button type="button" className="shiba-shell-icon" aria-label="Forward" disabled={!canGoForward} onClick={() => window.history.forward()}>
        <ArrowLeft className="size-4 rotate-180" aria-hidden="true" />
      </button>
      <WorkspaceHeaderSwitcher scope={scope} className="ml-1 max-w-64" />
      <button type="button" className="shiba-shell-icon ml-auto gap-2 px-2 text-[13px]" onClick={onOpenSearch}>
        <Search className="size-4" aria-hidden="true" />
        Search
        <span className="font-mono text-[12px] text-(--muted-foreground-3)" aria-hidden="true">⌘K</span>
      </button>
    </div>
  );
}

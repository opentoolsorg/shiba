import { PanelLeft } from "lucide-react";
import type { JSX } from "react";
import { type AppNavView, navigationLabel } from "../app-navigation";
import { Tooltip } from "./Tooltip";

/** The bar above a page below `lg`: the workspace, the page, all chats and the command menu. */
export function PhoneTopBar({
  mainView,
  teamWorkspaceId,
  teamWorkspace,
  privateData,
  mobileSessionsOpen,
  onOpenChats,
  onOpenCommandMenu,
}: {
  mainView: AppNavView;
  teamWorkspaceId: string;
  teamWorkspace: { name: string } | undefined;
  privateData: boolean;
  mobileSessionsOpen: boolean;
  onOpenChats: () => void;
  onOpenCommandMenu: () => void;
}): JSX.Element {
  return (
    <header className="shiba-app-topbar pt-[env(safe-area-inset-top)] shrink-0 text-(--fg) flex items-center gap-2.5 px-3 lg:hidden z-20">
      {mainView === "threads" && !teamWorkspaceId && privateData ? (
        <button
          type="button"
          onClick={onOpenChats}
          aria-label="All chats"
          aria-expanded={mobileSessionsOpen}
          className="size-11 -my-1 shrink-0 rounded-(--radius-button) flex items-center justify-center text-(--muted-foreground-1) hover:text-(--fg) hover:bg-(--secondary) transition-colors"
        >
          <PanelLeft className="size-5" aria-hidden="true" />
        </button>
      ) : null}
      <div className="flex min-w-0 items-center gap-2 text-[13px]">
        <span className="shiba-workspace-indicator" aria-hidden="true">
          {(teamWorkspaceId ? (teamWorkspace?.name ?? "Team") : "Personal").slice(0, 1).toUpperCase()}
        </span>
        <span
          className="truncate font-medium"
          title={
            teamWorkspaceId ? (teamWorkspace?.name ?? "Team workspace") : "Personal workspace"
          }
        >
          {teamWorkspaceId ? (teamWorkspace?.name ?? "Team workspace") : "Personal workspace"}
        </span>
        <span className="hidden text-(--muted-foreground-3) sm:inline" aria-hidden="true">
          /
        </span>
        <span className="hidden truncate text-(--muted-foreground-2) sm:inline">
          {navigationLabel(mainView)}
        </span>
      </div>
      <div className="ml-auto flex items-center gap-1.5">
        <Tooltip content="Command menu" shortcut="⌘K" side="bottom">
          <button
            type="button"
            onClick={onOpenCommandMenu}
            aria-label="Open command menu"
            className="shiba-command-trigger min-h-11 sm:min-h-9 touch:min-h-11 justify-center rounded-(--radius-button) border border-(--border-1) bg-(--card) text-(--muted-foreground-1) hover:text-(--fg) hover:bg-(--secondary) flex items-center gap-2 px-3 text-xs transition-colors"
          >
            <svg
              aria-hidden="true"
              className="size-3.5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M21 21l-4.35-4.35M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z"
              />
            </svg>
            <span className="hidden sm:inline">Search and commands</span>
            <kbd className="hidden rounded border border-(--border-1) px-1 py-0.5 font-mono text-[12px] text-(--muted-foreground-2) sm:inline">
              ⌘K
            </kbd>
          </button>
        </Tooltip>
      </div>
    </header>
  );
}

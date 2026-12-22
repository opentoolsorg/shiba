import { createContext, type ReactNode, useContext } from "react";
import type { TeamWorkspaceSummary } from "@shiba/shared";

/** The same workspace choices the account menu offers, for the switcher at the top of the menu. */
export interface ShellWorkspaceMenu {
  workspaces: TeamWorkspaceSummary[];
  selectedWorkspaceId: string;
  /** False while first-run seeding and membership verification are still deciding the scope. */
  authorityReady?: boolean;
  /** False for an invited account that has a team: it has no personal workspace to choose. */
  personalAllowed?: boolean;
  onSelect: (workspaceId: string) => void;
  onCreate: () => void;
}

const ShellWorkspaceContext = createContext<ShellWorkspaceMenu | undefined>(undefined);

export function useShellWorkspaceMenu(): ShellWorkspaceMenu | undefined {
  return useContext(ShellWorkspaceContext);
}

/** The app frame. Gives the menu and the pages inside it the selected workspace. */
export function AppShell({ children, workspaceMenu }: { workspaceMenu?: ShellWorkspaceMenu; children: ReactNode }) {
  return (
    <ShellWorkspaceContext.Provider value={workspaceMenu}>
      {/* `relative` makes the shell the containing block for absolutely positioned descendants without a
          closer positioned ancestor (sr-only text, for one). Otherwise they extend the document, which then
          scrolls under scrollIntoView/focus and shifts the whole app up. Only content areas scroll. */}
      <div className="shiba-app-shell relative h-dvh overflow-hidden bg-(--bg) text-(--fg) font-sans selection:bg-(--primary) selection:text-(--primary-text) flex pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
        {children}
      </div>
    </ShellWorkspaceContext.Provider>
  );
}

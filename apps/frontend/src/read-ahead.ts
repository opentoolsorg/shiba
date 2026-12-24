import { readAppsAhead } from "./components/apps/useAppsData";
import { readChatsAhead } from "./components/CollaborationView";
import { readSkillsAhead } from "./components/ExtensionSkillsView";
import { readFilesAhead } from "./components/knowledge/FilesView";
import { readLibraryAhead } from "./components/knowledge/LibraryView";
import { readBehaviourAhead } from "./components/settings/WorkspaceBehaviour";
import { readWorkspaceAhead } from "./components/settings/WorkspaceSettings";
import { preloadSettingsSections } from "./components/SettingsPage";
import { readTeamSkillsAhead } from "./components/SkillsView";
import { readWorkspaceAiAhead } from "./components/WorkspaceAiPanel";

/**
 * Reads what the pages in the menu show first, so the first visit opens at once
 * too. One read at a time, slowest page first, and it stops when `signal` ends or the tab is hidden.
 * A read that fails changes nothing: the page asks again and says what is wrong.
 */
export async function readPagesAhead({ actorId, workspaceId, signal }: { actorId: string; workspaceId?: string; signal: AbortSignal }): Promise<void> {
  const reads: Array<() => Promise<unknown>> = [
    () => readAppsAhead(actorId, workspaceId, signal),
    ...(workspaceId ? [
      () => readChatsAhead(actorId, workspaceId, signal),
      () => readWorkspaceAhead(workspaceId, signal),
      () => readWorkspaceAiAhead(workspaceId, signal),
      () => readTeamSkillsAhead(actorId, workspaceId, signal),
    ] : [() => readSkillsAhead(signal)]),
    () => readLibraryAhead(workspaceId, signal),
    () => readFilesAhead(workspaceId, signal),
    () => readBehaviourAhead(workspaceId, signal),
    preloadSettingsSections,
  ];
  for (const read of reads) {
    if (signal.aborted || document.visibilityState === "hidden") return;
    await read().catch(() => undefined);
  }
}

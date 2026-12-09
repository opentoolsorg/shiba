/**
 * The way into team chat from the personal workspace: switch straight to the only team
 * workspace, choose among several on the Team page, or create the first one.
 */
export function teamWorkspaceChoice(
  workspaces: ReadonlyArray<{ workspaceId: string; name: string }>,
  onSwitch: (workspaceId: string) => void,
  onChoose: () => void,
  onCreate: () => void,
): { label: string; onSelect: () => void } {
  const [only] = workspaces;
  if (workspaces.length === 1 && only) return { label: `Switch to ${only.name}`, onSelect: () => onSwitch(only.workspaceId) };
  if (workspaces.length > 1) return { label: "Choose a team workspace", onSelect: onChoose };
  return { label: "Create a team workspace", onSelect: onCreate };
}

/** What this browser remembers about the setup card on Home, for each workspace and person. */
export const teamStartKey = (workspaceId: string, actorId: string) => `shiba:team-start:${workspaceId}:${encodeURIComponent(actorId)}`;

/** Sent on `window` when a person asks for the setup card again. An open card then reads its choices again. */
export const TEAM_START_SHOWN = "shiba:team-start-shown";

/** Brings back a card that the person hid. The other choices stay. */
export function showTeamStart(workspaceId: string, actorId: string): void {
  const key = teamStartKey(workspaceId, actorId);
  try {
    const { hidden: _hidden, ...saved } = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
    localStorage.setItem(key, JSON.stringify(saved));
  } catch {
    // Without storage nothing was hidden for longer than this visit.
  }
  window.dispatchEvent(new Event(TEAM_START_SHOWN));
}

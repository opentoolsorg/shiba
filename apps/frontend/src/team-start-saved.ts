/** What this browser remembers about the setup card on Home, for each workspace and person. */
export const teamStartKey = (workspaceId: string, actorId: string) => `shiba:team-start:${workspaceId}:${encodeURIComponent(actorId)}`;

/** Sent on `window` when a person asks for the setup card again. An open card then reads its choices again. */
export const TEAM_START_SHOWN = "shiba:team-start-shown";

/** The card that a person asked for on this visit. Home can open after that, and a finished card shows only for this. */
let askedKey: string | undefined;
export const isTeamStartAsked = (key: string): boolean => askedKey === key;

/** Brings back a card that the person hid, or that is finished. The other choices stay. */
export function showTeamStart(workspaceId: string, actorId: string): void {
  const key = teamStartKey(workspaceId, actorId);
  askedKey = key;
  try {
    const { hidden: _hidden, ...saved } = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
    localStorage.setItem(key, JSON.stringify(saved));
  } catch {
    // Without storage nothing was hidden for longer than this visit.
  }
  window.dispatchEvent(new Event(TEAM_START_SHOWN));
}

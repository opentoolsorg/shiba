/**
 * After a result, an owner or admin sees which step of the setup is next.
 * The card on Home (`TeamStartCard`) does the steps. This only names the first open one, by its title there.
 */
import type { TeamStartStatus } from "@shiba/shared";
import { createContext, type JSX, useContext, useEffect, useState } from "react";
import { teamStartKey } from "../team-start-saved";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "../team-workspaces-client";

/** The setup that the viewer may do. Null for a member and in a personal workspace. */
export interface TeamSetup {
  workspaceId: string;
  actorId: string;
  onOpenHome: () => void;
}
const TeamSetupContext = createContext<TeamSetup | null>(null);
export const TeamSetupProvider = TeamSetupContext.Provider;
export const useTeamSetup = (): TeamSetup | null => useContext(TeamSetupContext);

/** What the person chose on the card. */
interface SavedChoices { first?: string; hidden?: boolean; later?: boolean; skipped?: string[] }
function readChoices(workspaceId: string, actorId: string): SavedChoices {
  try {
    return (JSON.parse(localStorage.getItem(teamStartKey(workspaceId, actorId)) ?? "{}") as SavedChoices | null) ?? {};
  } catch {
    return {};
  }
}

/** The title of the first open step, in the order of the card. Undefined when the card is finished. */
export function nextSetupStep(status: TeamStartStatus, { first, later, skipped = [] }: SavedChoices): string | undefined {
  const chatFirst = (first ?? status.business?.firstWork) === "chat";
  const steps: [title: string, done: boolean][] = [
    ["Connect your company's AI key", status.aiReady],
    ["Get your first result", status.firstResult || (chatFirst && status.employeeAnswered)],
    ["Connect one app", status.appConnected || skipped.includes("app")],
    ["Test an AI employee", chatFirst || (status.hasEmployee && status.employeeAnswered)],
    ["Invite your team", status.invited || skipped.includes("invite")],
  ];
  const next = steps.find(([, done]) => !done)?.[0];
  // The question about the business comes first, but alone it does not keep the card open.
  return next && status.business === null && !later ? "Tell Shiba about your business" : next;
}

/** One quiet line below a result. It asks the server once, when it appears. */
export function NextSetupStep(): JSX.Element | null {
  const setup = useTeamSetup();
  const { workspaceId, actorId } = setup ?? {};
  const [step, setStep] = useState<string>();
  useEffect(() => {
    if (!workspaceId || !actorId) return;
    const choices = readChoices(workspaceId, actorId);
    if (choices.hidden) return;
    const abort = new AbortController();
    void teamWorkspaceRequest<{ start: TeamStartStatus }>(`/api/workspaces/${workspaceId}/start`, {
      signal: abort.signal,
      headers: teamWorkspaceHeaders(workspaceId),
    }).then(({ start }) => {
      if (!abort.signal.aborted) setStep(nextSetupStep(start, choices));
    }).catch(() => {
      // The result is complete without this line, so a failed read shows nothing.
    });
    return () => abort.abort();
  }, [workspaceId, actorId]);
  if (!setup || !step) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-3 px-1 text-[13px] text-(--muted-foreground-1)">
      <span>Next step: {step}</span>
      <button type="button" onClick={setup.onOpenHome}
        className="min-h-11 font-medium text-(--text-link) hover:underline focus-visible:outline-2 focus-visible:outline-(--ring)">
        Go on at Home
      </button>
    </p>
  );
}

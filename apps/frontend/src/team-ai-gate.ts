/** Whether a team's AI key can answer now. The company's own key pays, so this never asks for a member's models. */
import type { TeamWorkspaceMember, WorkspaceAiStatus } from "@shiba/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ComposerModelGateValue } from "./components/ComposerModelGate";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "./team-workspaces-client";

const OPEN: ComposerModelGateValue = { blocked: false };
const CHECKING: ComposerModelGateValue = { blocked: false, checking: true };

/** Why the composer waits. Only the server's answer blocks it: while the status is unknown, the send itself reports a failure. */
function aiGate(status: WorkspaceAiStatus | null, members: readonly TeamWorkspaceMember[], onOpenAiSettings: (() => void) | undefined, purpose: string): ComposerModelGateValue {
  if (!status) return OPEN;
  // The server lists saved keys only for owners and admins, so the list says who may change the setting.
  const manager = status.keys !== undefined;
  const onConnect = manager ? onOpenAiSettings : undefined;
  if (!status.provider || !status.model) {
    // The server knows who invited this person, so the chat and Home name the same one.
    const asked = status.managers?.[0];
    const name = members.find((member) => member.userId === asked)?.displayName ?? asked;
    const notice = manager
      ? `Connect an AI key to ${purpose}.`
      : `Ask ${name ?? "an owner or admin of your workspace"} to connect an AI key.`;
    return { blocked: true, notice, action: "Connect an AI key", onConnect };
  }
  if (status.repliesToday >= status.dailyReplyLimit) {
    return { blocked: true, dailyLimit: true, notice: "Your company reached its daily limit of AI replies. An owner or admin can change it.", action: "Change the limit", onConnect };
  }
  return OPEN;
}

/** `purpose` ends the sentence "Connect an AI key to …". Without a workspace it reads nothing. */
export function useTeamAiGate({ workspaceId, members, onOpenAiSettings, purpose }: {
  workspaceId: string | null;
  members: readonly TeamWorkspaceMember[];
  /** Opens "AI for this workspace". Shown only to an owner or admin. */
  onOpenAiSettings?: () => void;
  purpose: string;
}): { gate: ComposerModelGateValue; refresh: () => Promise<void> } {
  const [status, setStatus] = useState<WorkspaceAiStatus | null>(null);
  const [checked, setChecked] = useState(false);
  const refresh = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const { settings } = await teamWorkspaceRequest<{ settings: WorkspaceAiStatus }>("/api/org/model-keys/settings", { headers: teamWorkspaceHeaders(workspaceId) });
      setStatus(settings);
    } catch {
      setStatus(null);
    } finally {
      setChecked(true);
    }
  }, [workspaceId]);
  useEffect(() => {
    void refresh();
    // An owner may connect the key in another tab or on another computer.
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);
  const gate = useMemo(() => checked ? aiGate(status, members, onOpenAiSettings, purpose) : CHECKING, [checked, status, members, onOpenAiSettings, purpose]);
  return { gate, refresh };
}

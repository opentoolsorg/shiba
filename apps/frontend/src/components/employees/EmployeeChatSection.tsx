/** One member's private chat with a team employee. The company's own AI key pays, so this asks for the key, never for the member's models. */
import { type JSX, useCallback, useEffect, useMemo, useState } from "react";
import type { TeamWorkspaceMember, WorkspaceAiStatus } from "@shiba/shared";
import { employeeRole } from "../../employee-roles";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "../../team-workspaces-client";
import { BotRuntimeChat } from "../bot/BotRuntimeChat";
import { ComposerModelGateProvider, type ComposerModelGateValue } from "../ComposerModelGate";
import type { CustomAgentWire } from "../CustomAgentsView";
import { MUTED } from "./employee-styles";

const OPEN: ComposerModelGateValue = { blocked: false };
const CHECKING: ComposerModelGateValue = { blocked: false, checking: true };

/** Why the composer waits. Only the server's answer blocks it: while the status is unknown, the send itself reports a failure. */
function aiGate(status: WorkspaceAiStatus | null, members: readonly TeamWorkspaceMember[], onOpenAiSettings?: () => void): ComposerModelGateValue {
  if (!status) return OPEN;
  // The server lists saved keys only for owners and admins, so the list says who may change the setting.
  const manager = status.keys !== undefined;
  const onConnect = manager ? onOpenAiSettings : undefined;
  if (!status.provider || !status.model) {
    const person = members.find((member) => member.role === "owner") ?? members.find((member) => member.role === "admin");
    const notice = manager
      ? "Connect an AI key to chat with employees."
      : `Ask ${person ? (person.displayName ?? person.userId) : "a workspace owner"} to connect an AI key.`;
    return { blocked: true, notice, action: "Connect an AI key", onConnect };
  }
  if (status.repliesToday >= status.dailyReplyLimit) {
    return { blocked: true, notice: "Your company reached its daily limit of AI replies. An owner or admin can change it.", action: "Change the limit", onConnect };
  }
  return OPEN;
}

export function EmployeeChatSection({ employee, employees = [], workspaceId, workspaceMembers = [], onOpenAiSettings }: {
  employee: CustomAgentWire;
  employees?: readonly CustomAgentWire[];
  workspaceId: string;
  workspaceMembers?: readonly TeamWorkspaceMember[];
  /** Opens "AI for this workspace". Shown only to an owner or admin. */
  onOpenAiSettings?: () => void;
}): JSX.Element {
  const [status, setStatus] = useState<WorkspaceAiStatus | null>(null);
  const [checked, setChecked] = useState(false);
  const refresh = useCallback(async () => {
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
  const gate = useMemo(() => checked ? aiGate(status, workspaceMembers, onOpenAiSettings) : CHECKING, [checked, status, workspaceMembers, onOpenAiSettings]);
  const names = useMemo(() => Object.fromEntries(employees.map((item) => [item.id, item.config.name])), [employees]);
  const { config, slug, id } = employee;
  return (
    <ComposerModelGateProvider value={gate}>
      <p className={`mb-1 shrink-0 px-1 text-xs ${MUTED}`}>This chat is for questions and drafts. Only you can see it, and your company's AI key pays for the replies.</p>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <BotRuntimeChat
          agentId={id}
          workspaceId={workspaceId}
          conversationId="default"
          variant="main"
          foldSteps
          employeeNames={names}
          employee={{ id, slug, name: config.name, role: employeeRole(slug, config.roleTemplateId), mascotPreset: config.mascotPreset, look: config.look, avatar: config.avatar }}
          onTurnEnd={() => void refresh()}
        />
      </div>
    </ComposerModelGateProvider>
  );
}

/** One member's private chat with a team employee. The company's own AI key pays, so this asks for the key, never for the member's models. */
import { type JSX, useMemo } from "react";
import type { TeamWorkspaceMember } from "@shiba/shared";
import { employeeRole } from "../../employee-roles";
import { useTeamAiGate } from "../../team-ai-gate";
import { BotRuntimeChat } from "../bot/BotRuntimeChat";
import { ComposerModelGateProvider } from "../ComposerModelGate";
import type { CustomAgentWire } from "../CustomAgentsView";
import { MUTED } from "./employee-styles";

const NOBODY: readonly TeamWorkspaceMember[] = [];

export function EmployeeChatSection({ employee, employees = [], workspaceId, workspaceMembers = NOBODY, onOpenAiSettings }: {
  employee: CustomAgentWire;
  employees?: readonly CustomAgentWire[];
  workspaceId: string;
  workspaceMembers?: readonly TeamWorkspaceMember[];
  /** Opens "AI for this workspace". Shown only to an owner or admin. */
  onOpenAiSettings?: () => void;
}): JSX.Element {
  const { gate, refresh } = useTeamAiGate({ workspaceId, members: workspaceMembers, onOpenAiSettings, purpose: "chat with employees" });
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
          employee={{ id, slug, name: config.name, role: employeeRole(slug, config.roleTemplateId), mascotPreset: config.mascotPreset, look: config.look, avatar: config.avatar, starterMessages: config.starterMessages }}
          onTurnEnd={() => void refresh()}
        />
      </div>
    </ComposerModelGateProvider>
  );
}

/** One member's private chat with a team employee. The company's own AI key pays, so this asks for the key, never for the member's models. */
import { type JSX, useMemo, useRef, useState } from "react";
import type { EmployeeRuntimeState, TeamWorkspaceMember } from "@shiba/shared";
import { employeeRole } from "../../employee-roles";
import { useTeamAiGate } from "../../team-ai-gate";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "../../team-workspaces-client";
import { BotRuntimeChat } from "../bot/BotRuntimeChat";
import { ComposerModelGateProvider } from "../ComposerModelGate";
import type { CustomAgentWire } from "../CustomAgentsView";
import { NextSetupStep, useTeamSetup } from "../NextSetupStep";
import { MUTED } from "./employee-styles";

const NOBODY: readonly TeamWorkspaceMember[] = [];
const CONVERSATION = "default";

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
  const setup = useTeamSetup();
  const [answered, setAnswered] = useState(false);
  const asked = useRef("");
  const endTurn = async () => {
    void refresh();
    if (!setup || answered) return;
    // A refused message also ends a turn, but the server does not keep it. So its newest turn says whether this message got an answer.
    const state = await teamWorkspaceRequest<EmployeeRuntimeState>(
      `/api/custom-agents/${encodeURIComponent(id)}/runtime/state?conversationId=${CONVERSATION}`,
      { headers: teamWorkspaceHeaders(workspaceId) },
    ).catch(() => null);
    const question = state?.messages.filter((message) => message.role === "user").at(-1);
    if (question?.content === asked.current && state?.executions[0]?.status === "completed") setAnswered(true);
  };
  return (
    <ComposerModelGateProvider value={gate}>
      <p className={`mb-1 shrink-0 px-1 text-xs ${MUTED}`}>This chat is for questions and drafts. Only you can see it, and your company's AI key pays for the replies.</p>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <BotRuntimeChat
          agentId={id}
          workspaceId={workspaceId}
          conversationId={CONVERSATION}
          variant="main"
          foldSteps
          employeeNames={names}
          employee={{ id, slug, name: config.name, role: employeeRole(slug, config.roleTemplateId), mascotPreset: config.mascotPreset, look: config.look, avatar: config.avatar, starterMessages: config.starterMessages }}
          onSent={(text) => { asked.current = text; }}
          beforeComposer={answered ? <NextSetupStep /> : undefined}
          onTurnEnd={() => void endTurn()}
          onOpenAiSettings={setup ? onOpenAiSettings : undefined}
        />
      </div>
    </ComposerModelGateProvider>
  );
}

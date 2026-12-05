import type { JSX } from "react";
import type { AgentAvatarChoice, AgentMascotLook, CustomAgentMascotPreset } from "@shiba/shared";
import { EMPLOYEE_TEMPLATES, employeeRole, type EmployeeRole } from "../employee-templates";
import { AgentAvatar } from "./AgentAvatar";

/** Empty employee conversation: identity and guidance without card chrome. */
export function AgentChatEmptyState({ agent, onOpenToolPolicy }: { agent: { id: string; name: string; role?: EmployeeRole; slug?: string; roleTemplateId?: EmployeeRole; mascotPreset?: CustomAgentMascotPreset; look?: AgentMascotLook; avatar?: AgentAvatarChoice }; onOpenToolPolicy?: () => void }): JSX.Element {
  const role = employeeRole(agent.slug, agent.roleTemplateId as never ?? agent.role as never);
  const template = EMPLOYEE_TEMPLATES.find((item) => item.id === role);
  return (
    <section aria-label={`Conversation with ${agent.name}`} className="flex flex-1 flex-col items-center justify-center px-6 py-8 text-center">
      <AgentAvatar id={agent.id} name={agent.name} mascotPreset={agent.mascotPreset} look={agent.look} avatar={agent.avatar} role={role} size={92} decorative />
      <h2 className="shiba-agent-display mt-6 max-w-xl text-balance text-[clamp(30px,4vw,42px)] leading-[1.12] text-[var(--fg)]">{agent.name}</h2>
      <p className="mt-3 max-w-md text-sm leading-6 text-[var(--muted-foreground-1)]">{template?.description ?? "This is the beginning of your conversation. Messages are visible only to its participants."}</p>
      <p className="mt-5 max-w-md text-xs leading-5 text-[var(--muted-foreground-2)]">No sandbox work starts until you approve the exact request.</p>
      {onOpenToolPolicy ? <button type="button" onClick={onOpenToolPolicy} className="mt-1 inline-flex min-h-9 touch:min-h-11 items-center rounded-full px-2 text-[12px] font-medium text-[var(--muted-foreground-3)] hover:text-[var(--fg)] hover:bg-[var(--secondary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">Review tool policy</button> : null}
    </section>
  );
}

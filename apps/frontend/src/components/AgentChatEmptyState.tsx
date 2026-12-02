import type { JSX } from "react";
import type { AgentAvatarChoice, AgentMascotLook, CustomAgentMascotPreset } from "@shiba/shared";
import { EMPLOYEE_TEMPLATES, employeeRole, type EmployeeRole } from "../employee-templates";
import { employeeExamples } from "./AgentExperience";
import { AgentAvatar } from "./AgentAvatar";

/** Empty employee conversation: identity and guidance without card chrome. */
export function AgentChatEmptyState({ agent, onOpenToolPolicy }: { agent: { id: string; name: string; role?: EmployeeRole; slug?: string; roleTemplateId?: EmployeeRole; mascotPreset?: CustomAgentMascotPreset; look?: AgentMascotLook; avatar?: AgentAvatarChoice }; onOpenToolPolicy?: () => void }): JSX.Element {
  const role = employeeRole(agent.slug, agent.roleTemplateId as never ?? agent.role as never);
  const template = EMPLOYEE_TEMPLATES.find((item) => item.id === role);
  const examples = employeeExamples({ id: agent.id, slug: agent.slug, config: { roleTemplateId: role === "custom" ? undefined : role } } as never);
  return (
    <section aria-label={`Conversation with ${agent.name}`} className="flex min-h-[420px] flex-1 flex-col items-center justify-center px-6 py-14 text-center">
      <AgentAvatar id={agent.id} name={agent.name} mascotPreset={agent.mascotPreset} look={agent.look} avatar={agent.avatar} role={role} size={92} decorative />
      <h2 className="shiba-agent-display mt-6 max-w-xl text-balance text-[clamp(30px,4vw,42px)] leading-[1.12] text-[var(--fg)]">{agent.name}</h2>
      <p className="mt-3 max-w-md text-sm leading-6 text-[var(--muted-foreground-1)]">{template?.description ?? "This is the beginning of your conversation. Messages are visible only to its participants."}</p>
      <p className="mt-7 max-w-md text-xs leading-5 text-[var(--muted-foreground-2)]">No sandbox work starts until you approve the exact request.</p>
      {onOpenToolPolicy ? <button type="button" onClick={onOpenToolPolicy} className="mt-2 inline-flex min-h-11 items-center rounded-full px-3 text-xs font-medium text-[var(--text-link)] hover:bg-[var(--secondary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">Review tool policy</button> : null}
      {examples.length ? (
        <div className="mt-6 flex max-w-xl flex-col items-center gap-1.5 text-xs leading-5 text-[var(--muted-foreground-2)]">
          {examples.map((example) => <span key={example}>{example}</span>)}
        </div>
      ) : null}
    </section>
  );
}

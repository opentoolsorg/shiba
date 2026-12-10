import type { JSX } from "react";
import { ShieldCheck } from "lucide-react";
import { departmentForRoleTemplate } from "@shiba/shared";
import { EMPLOYEE_TEMPLATES, employeeRole } from "../../employee-templates";
import type { CustomAgentWire } from "../CustomAgentsView";
import { AUTOMATION_APPROVAL, INTERACTIVE_APPROVAL, MUTED } from "./employee-styles";
import { EmployeeInstructions } from "./EmployeeInstructions";

export interface EmployeeProfileSectionProps {
  employee: CustomAgentWire;
  /** Saved employees of the same scope, only used to name who this employee reports to. */
  employees?: readonly CustomAgentWire[];
  actorId?: string;
  workspaceId?: string;
  onOpenToolPolicy?: (employeeId: string) => void;
  onEditInstructions?: () => void;
}

function ToolPolicyNote({ employeeId, workspaceId, onOpenToolPolicy }: { employeeId: string; workspaceId?: string; onOpenToolPolicy?: (employeeId: string) => void }): JSX.Element {
  if (workspaceId) return <p>Employee tool policy is currently available for personal employee profiles only.</p>;
  if (!onOpenToolPolicy) return <p>Tool grants are managed in a personal workspace.</p>;
  return <button type="button" onClick={() => onOpenToolPolicy(employeeId)} className="inline-flex min-h-11 items-center text-[var(--text-link)] underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">Review employee tool policy</button>;
}

export function EmployeeProfileSection({ employee, employees = [], actorId, workspaceId, onOpenToolPolicy, onEditInstructions }: EmployeeProfileSectionProps): JSX.Element {
  const { config } = employee;
  const role = employeeRole(employee.slug, config.roleTemplateId);
  const template = EMPLOYEE_TEMPLATES.find((item) => item.id === role);
  const department = config.department ?? departmentForRoleTemplate(config.roleTemplateId);
  const manager = config.reportsTo?.kind === "agent" ? employees.find((item) => item.id === (config.reportsTo as { agentId: string }).agentId)?.config.name
    : config.reportsTo?.kind === "user" ? (config.reportsTo.userId === actorId ? "You" : config.reportsTo.userId) : undefined;
  const channels = Object.entries(config.channelIdentities ?? {}).filter(([, value]) => value);
  return <div className="flex flex-col gap-5 text-sm">
    <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-5">
        <dl className="grid gap-3 text-xs sm:grid-cols-2">
          <div><dt className={MUTED}>Slug</dt><dd className="break-all font-mono">{employee.slug}</dd></div>
          <div><dt className={MUTED}>Department</dt><dd className="capitalize">{department}</dd></div>
          <div><dt className={MUTED}>Coding harness</dt><dd className="break-words font-mono">{config.harness || "Workspace default"}</dd></div>
          <div><dt className={MUTED}>Model</dt><dd className="break-words font-mono">{config.codingModel || "Workspace default"}</dd></div>
          <div><dt className={MUTED}>Sandbox</dt><dd>{config.sandboxProvider || "Organization default"}</dd></div>
          <div><dt className={MUTED}>Repository</dt><dd className="break-all">{config.defaultRepoUrl || "Choose when starting work"}</dd></div>
          <div><dt className={MUTED}>Reports to</dt><dd className="break-words">{manager ?? "Not set"}</dd></div>
          {channels.length ? <div><dt className={MUTED}>Channels</dt><dd className="break-all">{channels.map(([channel, value]) => `${channel}: ${value}`).join(" · ")}</dd></div> : null}
          <div className="sm:col-span-2"><dt className={MUTED}>Expected deliverables</dt><dd className="break-all font-mono">{config.expectedDeliverables?.length ? config.expectedDeliverables.join(", ") : "None required"}</dd></div>
        </dl>
        <EmployeeInstructions instructions={config.instructions} version={employee.version} savedAt={employee.updatedAt} onEdit={onEditInstructions} />
        <div>
          <h3 className="text-xs font-medium">How this employee works</h3>
          <dl className={`mt-2 grid gap-2 text-xs leading-relaxed ${MUTED}`}>
            <div><dt className="font-medium text-[var(--fg)]">Input</dt><dd>Task brief and context explicitly supplied for the approved request.</dd></div>
            <div><dt className="font-medium text-[var(--fg)]">Deliverable</dt><dd>{template?.config.expectedDeliverables?.length ? template.config.expectedDeliverables.join(", ") : template?.description ?? "Editable work and a handoff for review."}</dd></div>
            <div><dt className="font-medium text-[var(--fg)]">Review</dt><dd>{INTERACTIVE_APPROVAL} {AUTOMATION_APPROVAL}</dd></div>
          </dl>
        </div>
        <div>
          <h3 className="text-xs font-medium">How work runs</h3>
          <ol className={`mt-2 flex list-decimal flex-col gap-1.5 pl-5 text-xs leading-relaxed ${MUTED}`}>
            <li>Describe the task in a dedicated thread.</li>
            <li>{INTERACTIVE_APPROVAL}</li>
            <li>The employee runs approved work inside the approved repository scope.</li>
            <li>Results and any required deliverables return to the thread.</li>
          </ol>
        </div>
      </div>
      <aside aria-label="Boundaries" className={`flex h-fit flex-col gap-2 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--panel)] p-4 text-xs leading-relaxed ${MUTED}`}>
        <h3 className="flex items-center gap-1.5 text-xs font-medium text-[var(--fg)]"><ShieldCheck className="size-4" aria-hidden="true" />Boundaries</h3>
        <p>Saving a profile grants no tool or app access. A model connection only provides model access; it does not grant tool permissions or spending authority.</p>
        <ToolPolicyNote employeeId={employee.id} workspaceId={workspaceId} onOpenToolPolicy={onOpenToolPolicy} />
      </aside>
    </div>
  </div>;
}

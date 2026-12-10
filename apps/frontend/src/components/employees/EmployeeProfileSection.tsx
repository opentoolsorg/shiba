import type { JSX } from "react";
import { ShieldCheck } from "lucide-react";
import { departmentForRoleTemplate, type EmployeeAccessGrant, type TeamWorkspaceMember } from "@shiba/shared";
import { employeeLinkHref } from "../../employee-links";
import { isPlainClick } from "../../employee-tool-policy-link";
import { EMPLOYEE_TEMPLATES, employeeRole } from "../../employee-templates";
import { memberIdentityLabel, teamMemberIdentity } from "../../team-workspaces-client";
import type { CustomAgentWire } from "../CustomAgentsView";
import { AUTOMATION_APPROVAL, INTERACTIVE_APPROVAL, MUTED } from "./employee-styles";
import { EmployeeInstructions } from "./EmployeeInstructions";

export interface EmployeeProfileSectionProps {
  employee: CustomAgentWire;
  employees?: readonly CustomAgentWire[];
  actorId?: string;
  workspaceId?: string;
  workspaceName?: string;
  workspaceMembers?: readonly TeamWorkspaceMember[];
  manageGrants?: readonly EmployeeAccessGrant[];
  onOpenEmployee?: (employeeId: string) => void;
  onOpenToolPolicy?: (employeeId: string) => void;
  onEditInstructions?: () => void;
}

function ToolPolicyNote({ employeeId, workspaceId, onOpenToolPolicy }: { employeeId: string; workspaceId?: string; onOpenToolPolicy?: (employeeId: string) => void }): JSX.Element {
  if (workspaceId) return <p>Employee tool policy is currently available for personal employee profiles only.</p>;
  if (!onOpenToolPolicy) return <p>Tool grants are managed in a personal workspace.</p>;
  return <button type="button" onClick={() => onOpenToolPolicy(employeeId)} className="inline-flex min-h-11 items-center text-[var(--text-link)] underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">Review employee tool policy</button>;
}

function RelatedEmployee({ employee, workspaceId, onOpenEmployee }: { employee: CustomAgentWire; workspaceId?: string; onOpenEmployee?: (id: string) => void }) {
  const href = employeeLinkHref({ employeeId: employee.id, workspaceId: workspaceId ?? null });
  if (!href) return employee.config.name;
  return <a href={href} className="inline-flex min-h-11 max-w-full items-center break-words text-[var(--text-link)] underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]" onClick={(event) => {
    if (!onOpenEmployee || !isPlainClick(event)) return;
    event.preventDefault();
    onOpenEmployee(employee.id);
  }}><span className="min-w-0">{employee.config.name}</span></a>;
}

export function EmployeeProfileSection({
  employee, employees = [], actorId, workspaceId, workspaceName, workspaceMembers = [], manageGrants = [], onOpenEmployee, onOpenToolPolicy, onEditInstructions,
}: EmployeeProfileSectionProps): JSX.Element {
  const { config } = employee;
  const role = employeeRole(employee.slug, config.roleTemplateId);
  const template = EMPLOYEE_TEMPLATES.find((item) => item.id === role);
  const department = config.department ?? departmentForRoleTemplate(config.roleTemplateId);
  const reportingEdge = config.reportsTo;
  const activePeers = employees.filter((item) => item.id !== employee.id && item.archivedAt === undefined);
  const manager = reportingEdge?.kind === "agent" ? activePeers.find((item) => item.id === reportingEdge.agentId) : undefined;
  const humanManager = reportingEdge?.kind === "user"
    ? reportingEdge.userId === actorId?.trim().toLowerCase() ? "You"
      : teamMemberIdentity(workspaceMembers, reportingEdge.userId) ?? "A workspace member"
    : null;
  const reports = activePeers.filter(({ config }) => config.reportsTo?.kind === "agent" && config.reportsTo.agentId === employee.id)
    .sort((a, b) => a.config.name.localeCompare(b.config.name));
  const manageLabels = [...new Set(manageGrants.filter((grant) => grant.level === "manage").flatMap((grant) => {
    if (grant.principalKind === "everyone") return ["Everyone in this workspace"];
    if (grant.principalKind === "group") return grant.name.trim() ? [grant.name] : [];
    const member = workspaceMembers.find((item) => item.userId === grant.principalId);
    return member ? [memberIdentityLabel(member.displayName, member.userId)] : [];
  }))];
  const channels = Object.entries(config.channelIdentities ?? {}).filter(([, value]) => value);
  return <div className="flex flex-col gap-5 text-sm">
    <div className="grid gap-3 sm:grid-cols-2">
      <section aria-label="Reporting" className="min-w-0 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--panel)] p-4">
        <h3 className="text-sm font-medium">Reporting</h3>
        <dl className="mt-3 grid gap-1 text-xs">
          <dt className={MUTED}>Reports to</dt>
          <dd className="break-words">{manager ? <RelatedEmployee employee={manager} workspaceId={workspaceId} onOpenEmployee={onOpenEmployee} />
            : humanManager ?? (reportingEdge ? "Manager unavailable" : "Not set")}</dd>
        </dl>
        <h4 className={`mt-3 text-xs ${MUTED}`}>Direct reports</h4>
        {reports.length ? <ul aria-label="Direct reports" className="divide-y divide-[var(--border-1)] text-xs">
          {reports.map((report) => <li key={report.id}><RelatedEmployee employee={report} workspaceId={workspaceId} onOpenEmployee={onOpenEmployee} /></li>)}
        </ul> : <p className="mt-1 text-xs">No visible direct reports.</p>}
        <p className={`mt-3 text-xs ${MUTED}`}>Reporting lines are labels. They grant no access, credentials or approval.</p>
      </section>
      <section aria-label="Ownership" className="min-w-0 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--panel)] p-4">
        <h3 className="text-sm font-medium">Ownership</h3>
        <dl className="mt-3 grid gap-3 text-xs">
          <div><dt className={MUTED}>Workspace</dt><dd className="break-words">{workspaceId ? workspaceName ?? "Team workspace" : "Personal"}</dd></div>
          <div><dt className={MUTED}>Managed by</dt><dd>{workspaceId ? "Workspace admins and granted managers" : "You"}</dd></div>
          {manageLabels.length ? <div><dt className={MUTED}>Explicit manage grants</dt><dd className="break-words">{manageLabels.join(", ")}</dd></div> : null}
          <div><dt className={MUTED}>Acts as</dt><dd>The invoking member</dd></div>
        </dl>
      </section>
    </div>
    <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-5">
        <dl className="grid gap-3 text-xs sm:grid-cols-2">
          <div><dt className={MUTED}>Slug</dt><dd className="break-all font-mono">{employee.slug}</dd></div>
          <div><dt className={MUTED}>Department</dt><dd className="capitalize">{department}</dd></div>
          <div><dt className={MUTED}>Coding harness</dt><dd className="break-words font-mono">{config.harness || "Workspace default"}</dd></div>
          <div><dt className={MUTED}>Model</dt><dd className="break-words font-mono">{config.codingModel || "Workspace default"}</dd></div>
          <div><dt className={MUTED}>Sandbox</dt><dd>{config.sandboxProvider || "Organization default"}</dd></div>
          <div><dt className={MUTED}>Repository</dt><dd className="break-all">{config.defaultRepoUrl || "Choose when starting work"}</dd></div>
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

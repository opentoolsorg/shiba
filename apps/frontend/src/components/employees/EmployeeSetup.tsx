import { useEffect, useId, useState, type JSX, type ReactNode } from "react";
import { ChevronDown, ShieldCheck } from "lucide-react";
import type { CustomAgentDepartment, EmployeeAccessGrant, EmployeeAccessLevel, TeamWorkspaceMember } from "@shiba/shared";
import { saveBotConfig } from "../../bot-library";
import { DEPARTMENTS, departmentLabel, departmentOf } from "../../employee-departments";
import { employeeLinkHref, type EmployeeSection } from "../../employee-links";
import { isPlainClick } from "../../employee-tool-policy-link";
import { memberIdentityLabel, teamMemberIdentity } from "../../team-workspaces-client";
import { EmployeeBrowserPanel } from "../BrowserPanel";
import type { CustomAgentWire } from "../CustomAgentsView";
import { EmployeeAccessSection } from "./EmployeeAccessSection";
import { EmployeeInstructions } from "./EmployeeInstructions";
import { EmployeeSlackSection } from "./EmployeeSlackSection";
import { EmployeeToolsSection } from "./EmployeeToolsSection";
import { EmployeeVersions } from "./EmployeeVersions";
import { ACTION, AUTOMATION_APPROVAL, FIELD, INTERACTIVE_APPROVAL, MUTED } from "./employee-styles";
import type { EmployeeToolPolicyState } from "./useEmployeeToolPolicy";

/** One line of a list that opens in place. The page decides which one is open, so an address can open it. */
export function FoldRow({ label, detail, open, onToggle, children }: { label: string; detail?: string; open: boolean; onToggle: () => void; children: ReactNode }): JSX.Element {
  const id = useId();
  return <div className="border-b border-(--border-1) last:border-b-0">
    <h3>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle}
        className="flex min-h-11 w-full items-center gap-2 text-left text-[13px] font-medium text-(--fg) hover:text-(--text-link) focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)">
        <span className="shrink-0">{label}</span>
        <span className={`min-w-0 flex-1 truncate text-right text-[12px] font-normal ${MUTED}`}>{open ? null : detail}</span>
        <ChevronDown className={`size-3.5 shrink-0 motion-safe:transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
    </h3>
    <section id={id} aria-label={label} hidden={!open} className="min-w-0 pb-5">{open ? children : null}</section>
  </div>;
}

/** Why an employee's tools cannot be changed here, or the way to change them. */
function ToolPolicyNote({ employeeId, workspaceId, onOpenToolPolicy }: { employeeId: string; workspaceId?: string; onOpenToolPolicy?: (employeeId: string) => void }): JSX.Element {
  if (workspaceId) return <p>A team can change only the app actions of an employee. Open Apps on its page.</p>;
  if (!onOpenToolPolicy) return <p>You cannot change what it may do from here.</p>;
  return <button type="button" onClick={() => onOpenToolPolicy(employeeId)} className="inline-flex min-h-11 items-center text-(--text-link) underline-offset-2 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)">See what it may do</button>;
}

function RelatedEmployee({ employee, workspaceId, onOpenEmployee }: { employee: CustomAgentWire; workspaceId?: string; onOpenEmployee?: (id: string) => void }) {
  const href = employeeLinkHref({ employeeId: employee.id, workspaceId: workspaceId ?? null });
  if (!href) return employee.config.name;
  return <a href={href} className="inline-flex min-h-11 max-w-full items-center wrap-break-word text-(--text-link) underline-offset-2 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)" onClick={(event) => {
    if (!onOpenEmployee || !isPlainClick(event)) return;
    event.preventDefault();
    onOpenEmployee(employee.id);
  }}><span className="min-w-0">{employee.config.name}</span></a>;
}

/** The department is a label for the list. A change saves at once and grants nothing. */
function DepartmentField({ employee, workspaceId, onChanged }: { employee: CustomAgentWire; workspaceId?: string; onChanged?: (employee: CustomAgentWire) => void }): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (department: CustomAgentDepartment) => {
    if (!onChanged || busy) return;
    setBusy(true);
    setError(null);
    try { onChanged(await saveBotConfig(employee, { department }, workspaceId)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The department could not be saved."); }
    finally { setBusy(false); }
  };
  return <div>
    <label className="flex flex-col gap-1 text-xs font-medium">Department
      <select value={departmentOf(employee)} disabled={busy || !onChanged} onChange={(event) => void save(event.target.value as CustomAgentDepartment)} className={`${FIELD} min-h-11`}>
        {DEPARTMENTS.map((department) => <option key={department} value={department}>{departmentLabel(department)}</option>)}
      </select>
    </label>
    {error ? <p role="alert" className="mt-1 text-xs text-(--danger-fg)">{error}</p> : null}
  </div>;
}

function Reporting({ employee, employees = [], actorId, workspaceId, workspaceMembers = [], onOpenEmployee }: Pick<EmployeeSetupProps, "employee" | "employees" | "actorId" | "workspaceId" | "workspaceMembers" | "onOpenEmployee">): JSX.Element {
  const reportingEdge = employee.config.reportsTo;
  const activePeers = employees.filter((item) => item.id !== employee.id && item.archivedAt === undefined);
  const manager = reportingEdge?.kind === "agent" ? activePeers.find((item) => item.id === reportingEdge.agentId) : undefined;
  const humanManager = reportingEdge?.kind === "user"
    ? reportingEdge.userId === actorId?.trim().toLowerCase() ? "You"
      : teamMemberIdentity(workspaceMembers, reportingEdge.userId) ?? "A workspace member"
    : null;
  const reports = activePeers.filter(({ config }) => config.reportsTo?.kind === "agent" && config.reportsTo.agentId === employee.id)
    .sort((a, b) => a.config.name.localeCompare(b.config.name));
  return <section aria-label="Reporting" className="min-w-0 text-xs">
    <dl className="grid gap-1">
      <dt className={MUTED}>Reports to</dt>
      <dd className="wrap-break-word">{manager ? <RelatedEmployee employee={manager} workspaceId={workspaceId} onOpenEmployee={onOpenEmployee} />
        : humanManager ?? (reportingEdge ? "Manager unavailable" : "Not set")}</dd>
    </dl>
    {reports.length ? <>
      <h4 className={`mt-3 ${MUTED}`}>Direct reports</h4>
      <ul aria-label="Direct reports" className="divide-y divide-(--border-1)">
        {reports.map((report) => <li key={report.id}><RelatedEmployee employee={report} workspaceId={workspaceId} onOpenEmployee={onOpenEmployee} /></li>)}
      </ul>
    </> : null}
    <p className={`mt-3 ${MUTED}`}>Departments and reporting lines are labels. They grant no access, credentials or approval.</p>
  </section>;
}

function Ownership({ workspaceId, workspaceName, workspaceMembers = [], manageGrants = [] }: Pick<EmployeeSetupProps, "workspaceId" | "workspaceName" | "workspaceMembers" | "manageGrants">): JSX.Element {
  const manageLabels = [...new Set(manageGrants.filter((grant) => grant.level === "manage").flatMap((grant) => {
    if (grant.principalKind === "everyone") return ["Everyone in this workspace"];
    if (grant.principalKind === "group") return grant.name.trim() ? [grant.name] : [];
    const member = workspaceMembers.find((item) => item.userId === grant.principalId);
    return member ? [memberIdentityLabel(member.displayName, member.userId)] : [];
  }))];
  return <section aria-label="Ownership" className="min-w-0">
    <dl className="grid gap-3 text-xs">
      <div><dt className={MUTED}>Workspace</dt><dd className="wrap-break-word">{workspaceId ? workspaceName ?? "Team workspace" : "Personal"}</dd></div>
      <div><dt className={MUTED}>Managed by</dt><dd>{workspaceId ? "Workspace admins and granted managers" : "You"}</dd></div>
      {manageLabels.length ? <div><dt className={MUTED}>Explicit manage grants</dt><dd className="wrap-break-word">{manageLabels.join(", ")}</dd></div> : null}
    </dl>
  </section>;
}

/** Values that only a person who runs coding work needs. */
function Advanced({ employee, workspaceId, onOpenToolPolicy, onEdit }: Pick<EmployeeSetupProps, "employee" | "workspaceId" | "onOpenToolPolicy" | "onEdit">): JSX.Element {
  const { config } = employee;
  const channels = Object.entries(config.channelIdentities ?? {}).filter(([, value]) => value);
  return <div className="flex flex-col gap-4">
    <dl className="grid gap-3 text-xs">
      <div><dt className={MUTED}>Slug</dt><dd className="break-all font-mono">{employee.slug}</dd></div>
      <div><dt className={MUTED}>Version</dt><dd>v{employee.version}</dd></div>
      <div><dt className={MUTED}>Coding harness</dt><dd className="wrap-break-word font-mono">{config.harness || "Workspace default"}</dd></div>
      <div><dt className={MUTED}>Coding model</dt><dd className="wrap-break-word font-mono">{config.codingModel || "Workspace default"}</dd></div>
      <div><dt className={MUTED}>Sandbox</dt><dd>{config.sandboxProvider || "Organization default"}</dd></div>
      <div><dt className={MUTED}>Repository</dt><dd className="break-all">{config.defaultRepoUrl || "Choose when starting work"}</dd></div>
      {channels.length ? <div><dt className={MUTED}>Channels</dt><dd className="break-all">{channels.map(([channel, value]) => `${channel}: ${value}`).join(" · ")}</dd></div> : null}
      <div><dt className={MUTED}>Expected deliverables</dt><dd className="break-all font-mono">{config.expectedDeliverables?.length ? config.expectedDeliverables.join(", ") : "None required"}</dd></div>
    </dl>
    {onEdit ? <div><button type="button" className={ACTION} onClick={onEdit}>Change these settings</button></div> : null}
    <aside aria-label="Boundaries" className={`flex flex-col gap-2 text-xs leading-relaxed ${MUTED}`}>
      <h4 className="flex items-center gap-1.5 font-medium text-(--fg)"><ShieldCheck className="size-4" aria-hidden="true" />Boundaries</h4>
      <p>Saving a profile grants no tool or app access. {INTERACTIVE_APPROVAL} {AUTOMATION_APPROVAL}</p>
      <ToolPolicyNote employeeId={employee.id} workspaceId={workspaceId} onOpenToolPolicy={onOpenToolPolicy} />
    </aside>
  </div>;
}

export interface EmployeeSetupProps {
  employee: CustomAgentWire;
  employees?: readonly CustomAgentWire[];
  /** The row that the address opens. */
  section: EmployeeSection;
  onSelectSection: (section: EmployeeSection) => void;
  /** The viewer's level; null while it loads. Personal scope has none and may manage. */
  level: EmployeeAccessLevel | null;
  policy: EmployeeToolPolicyState;
  actorId?: string;
  workspaceId?: string;
  workspaceName?: string;
  workspaceMembers?: readonly TeamWorkspaceMember[];
  manageGrants?: readonly EmployeeAccessGrant[];
  onAccessChange: (level: EmployeeAccessLevel) => void;
  onOpenEmployee?: (employeeId: string) => void;
  onOpenToolPolicy?: (employeeId: string) => void;
  /** Absent when the viewer may not change this employee. */
  onEdit?: () => void;
  /** Absent when the viewer may not change this employee. */
  onChanged?: (employee: CustomAgentWire) => void;
}

type Row = "profile" | "tools" | "browser" | "slack" | "access" | "department" | "advanced";

/** How the employee is set up: one row for each thing, and one row open at a time. */
export function EmployeeSetup(props: EmployeeSetupProps): JSX.Element {
  const { employee, section, onSelectSection, level, policy, workspaceId, onAccessChange, onOpenToolPolicy, onEdit, onChanged } = props;
  const { config } = employee;
  const archived = employee.archivedAt !== undefined;
  const canManage = !workspaceId || level === "manage";
  // Department and Advanced have no address of their own, and a click can also close every row.
  const [local, setLocal] = useState<Row | "none" | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new address wins over the last click.
  useEffect(() => setLocal(null), [section]);
  const addressed: Row = section === "tools" || section === "browser" || section === "slack" || section === "access" ? section : "profile";
  const open = local ?? addressed;
  const row = (id: Row) => ({
    open: open === id,
    onToggle: () => {
      if (open === id) setLocal("none");
      else if (id === "department" || id === "advanced" || id === addressed) setLocal(id);
      else onSelectSection(id);
    },
  });
  return <div className="flex min-w-0 flex-col text-sm">
    <FoldRow label="Instructions" {...row("profile")}>
      <EmployeeInstructions instructions={config.instructions} version={employee.version} savedAt={employee.updatedAt} onEdit={onEdit} />
      {onChanged ? <EmployeeVersions employee={employee} workspaceId={workspaceId} onChanged={onChanged} /> : null}
    </FoldRow>
    <FoldRow label="Apps" {...row("tools")}>
      <EmployeeToolsSection employeeId={employee.id} workspaceId={workspaceId} policy={policy} onOpenToolPolicy={onOpenToolPolicy}
        canManage={archived || level === null || level === "none" ? undefined : canManage} />
    </FoldRow>
    {archived ? null : <FoldRow label="Browser" {...row("browser")}>
      {workspaceId && level === null ? <p role="status" className={`text-xs ${MUTED}`}>Loading the browser…</p>
        : canManage ? <div className="flex flex-col gap-2">
          <p className={`text-xs leading-relaxed ${MUTED}`}>The browser shows here while {config.name} uses it. Select Take over to sign in or to help, then Hand back.</p>
          <EmployeeBrowserPanel employeeId={employee.id} name={config.name} workspaceId={workspaceId} />
        </div>
          : <p className={`text-xs ${MUTED}`}>Only a person with manage access can see and control the browser of {config.name}.</p>}
    </FoldRow>}
    {archived && !canManage ? null : <FoldRow label="Slack" {...row("slack")}>
      {workspaceId && level === null ? <p role="status" className={`text-xs ${MUTED}`}>Loading Slack settings…</p>
        : canManage ? <EmployeeSlackSection employeeId={employee.id} employeeName={config.name} workspaceId={workspaceId} archived={archived} />
          : <p className={`text-xs ${MUTED}`}>Only a person with manage access can connect {config.name} to Slack.</p>}
    </FoldRow>}
    <FoldRow label="Who can use it" {...row("access")}>
      <Ownership {...props} />
      <div className="mt-3"><EmployeeAccessSection employeeId={employee.id} workspaceId={workspaceId} policy={policy} onOpenToolPolicy={onOpenToolPolicy} onAccessChange={onAccessChange} /></div>
    </FoldRow>
    <FoldRow label="Department" detail={departmentLabel(departmentOf(employee))} {...row("department")}>
      <div className="flex flex-col gap-4">
        <DepartmentField employee={employee} workspaceId={workspaceId} onChanged={onChanged} />
        <Reporting {...props} />
      </div>
    </FoldRow>
    <FoldRow label="Advanced" {...row("advanced")}>
      <Advanced employee={employee} workspaceId={workspaceId} onOpenToolPolicy={onOpenToolPolicy} onEdit={onEdit} />
    </FoldRow>
  </div>;
}

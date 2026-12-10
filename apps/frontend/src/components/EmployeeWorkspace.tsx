import { useEffect, useState, type JSX } from "react";
import { departmentForRoleTemplate } from "@shiba/shared";
import { employeeRole, employeeRoleLabel } from "../employee-templates";
import { AgentAvatar } from "./AgentAvatar";
import { EmployeeGoalsPanel } from "./EmployeeGoalsPanel";
import type { CustomAgentWire } from "./CustomAgentsView";
import type { TeamWorkItem } from "../team-work-items";
import type { RetainedRun } from "../types";
import { formatTimeAgo, statusLabel } from "../ui-helpers";
import { PersonalEmployeeApps, TeamEmployeeApps } from "./employees/EmployeeAppAssignments";
import { EmployeeMcpAssignments } from "./employees/EmployeeMcpAssignments";
import { isEmployeeMcpGrant, type McpPolicySnapshot } from "../employee-mcp-assignments";
import { Tabs, TabsList, TabsPanel, TabsTab } from "./ui/Tabs";

export interface EmployeeWorkspaceProps {
  employee: CustomAgentWire;
  /** Saved employees of the same scope, only used to name who this employee reports to. */
  employees?: readonly CustomAgentWire[];
  actorId?: string;
  /** Tool policy is personal-only, so a team workspace passes its id and the policy is never fetched. */
  workspaceId?: string;
  onOpenConversation?: (employeeId: string) => void;
  /** Absent in team scope: the grant surface is not reachable there. */
  onOpenToolPolicy?: (employeeId: string) => void;
  onOpenOutputs?: (employeeId: string) => void;
  onOpenMemory?: (employeeId: string) => void;
  onInspectRun?: (runId: string) => void;
  sharedTasks?: readonly TeamWorkItem[];
  runs?: readonly RetainedRun[];
}

const TABS = [["conversation", "Conversation"], ["goals", "Goals"], ["role", "Role & workflow"], ["work", "Recent work"], ["memory", "Memory"], ["tools", "Tools"], ["access", "Access"], ["runs", "Runs"], ["outputs", "Outputs"]] as const;
type TabId = (typeof TABS)[number][0];

const MUTED = "text-[var(--muted-foreground-2)]";
const ACTION = "inline-flex min-h-11 items-center justify-center rounded-button border border-[var(--border-1)] bg-[var(--card)] px-4 text-xs font-medium text-[var(--fg)] hover:bg-[var(--card-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]";
const PRIMARY = "inline-flex min-h-11 items-center justify-center rounded-button border border-[var(--accent-border)] bg-[var(--primary)] px-4 text-xs font-medium text-[var(--primary-text)] hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";

type PolicyState = { status: "loading" } | { status: "failed" } | { status: "ready"; tools: string[]; granted: number; mcp: McpPolicySnapshot };

function useActiveTools(employeeId: string, enabled: boolean): PolicyState {
  // Keyed by employee id so a result for a previous employee is never shown under a new one.
  const [result, setResult] = useState<{ employeeId: string; state: PolicyState } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setResult(null);
    void fetch(`/api/employee-tools/${encodeURIComponent(employeeId)}/policy`, { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => ({})) as Partial<McpPolicySnapshot>;
        if (controller.signal.aborted) return;
        if (response.ok && Array.isArray(body.toolScopes) && Array.isArray(body.grants)) {
          const { toolScopes, grants } = body;
          const active = grants.filter((grant) => grant.lifecycle === "active" && toolScopes.includes(grant.capabilityId));
          const native = active.filter((grant) => !isEmployeeMcpGrant(grant.capabilityId) && !grant.capabilityId.startsWith("mcp:shiba:integrations."));
          setResult({ employeeId, state: { status: "ready", mcp: { ...body, toolScopes, grants }, granted: new Set(active.map((grant) => grant.capabilityId)).size,
            tools: [...new Set(native.map((grant) => `${grant.capabilityId.replace(/^mcp:shiba:/, "")} · ${grant.resourceId}${body.levels?.some((item) => item.capabilityId === grant.capabilityId && item.level === "off") ? " · Off" : ""}`))] } });
        } else setResult({ employeeId, state: { status: "failed" } });
      }).catch(() => { if (!controller.signal.aborted) setResult({ employeeId, state: { status: "failed" } }); });
    return () => controller.abort();
  }, [employeeId, enabled]);
  return result?.employeeId === employeeId ? result.state : { status: "loading" };
}

/** An opened employee belongs to the scope it was opened in. After a workspace switch it is never read or shown under the new scope, so no request pairs its id with another workspace. */
export function EmployeeWorkspace(props: EmployeeWorkspaceProps): JSX.Element {
  const [openedIn] = useState(props.workspaceId ?? null);
  if ((props.workspaceId ?? null) !== openedIn) {
    return <p role="status" className={`m-4 text-xs ${MUTED}`}>The workspace changed. Go back to employees and open this employee again.</p>;
  }
  return <EmployeeWorkspaceBody {...props} />;
}

function EmployeeWorkspaceBody({ employee, employees = [], actorId, workspaceId, onOpenConversation, onOpenToolPolicy, onOpenOutputs, onOpenMemory, onInspectRun, sharedTasks = [], runs = [] }: EmployeeWorkspaceProps): JSX.Element {
  const [tab, setTab] = useState<TabId>("conversation");
  const { config } = employee;
  const role = employeeRole(employee.slug, config.roleTemplateId);
  const department = config.department ?? departmentForRoleTemplate(config.roleTemplateId);
  const policy = useActiveTools(employee.id, !workspaceId);
  const manager = config.reportsTo?.kind === "agent" ? employees.find((item) => item.id === (config.reportsTo as { agentId: string }).agentId)?.config.name
    : config.reportsTo?.kind === "user" ? (config.reportsTo.userId === actorId ? "You" : config.reportsTo.userId) : undefined;
  const actorKey = `agent:${employee.id}`;
  const recentWork = sharedTasks
    .filter((task) => task.assigneeActorId === actorKey || task.ownerId === actorKey || task.assigneeName === config.name)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 5);
  const employeeRuns = runs
    .filter((run) => run.customAgentId === employee.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 5);
  const toolAuthority = workspaceId
    ? "managed in a personal workspace; no access implied"
    : policy.status === "loading"
      ? "loading"
      : policy.status === "failed"
        ? "unavailable; no access implied"
        : `${policy.granted} granted, ungranted tools require approval`;

  return <section aria-label={`${config.name} workspace`} className="flex flex-col gap-5 p-4 lg:p-8">
    <header className="flex items-center gap-4">
      <AgentAvatar id={employee.slug} name={config.name} mascotPreset={config.mascotPreset} look={config.look} avatar={config.avatar} role={role} size={56} decorative />
      <div className="min-w-0">
        <h2 className="break-words font-[family-name:var(--font-display)] text-xl font-semibold text-[var(--fg)]">{config.name}</h2>
        <p className={`text-xs ${MUTED}`}>{[config.title, employeeRoleLabel(role)].filter(Boolean).join(" · ")}</p>
        {department && department.toLowerCase() !== employeeRoleLabel(role).toLowerCase() ? <p className={`text-xs capitalize ${MUTED}`}>{department} department</p> : null}
        <p className={`mt-1 text-xs ${MUTED}`}>acts as: {actorId ?? "the invoking member"} · tools: {toolAuthority}</p>
      </div>
    </header>
    <Tabs value={tab} onValueChange={(next) => { if (next) setTab(next as TabId); }}>
    <TabsList aria-label={`${config.name} workspace sections`} className="-mx-1 gap-1 overflow-x-auto px-1">
      {TABS.map(([id, label]) => <TabsTab key={id} value={id} className="min-h-11 shrink-0 px-3 text-xs font-medium">{label}</TabsTab>)}
    </TabsList>
    <TabsPanel key={tab} value={tab} className="flex flex-col gap-3 text-sm">
      {tab === "conversation" ? <>
        <p className={MUTED}>Each task starts in a dedicated thread and needs your approval of the exact task before anything runs.</p>
        {onOpenConversation ? <div><button type="button" className={PRIMARY} onClick={() => onOpenConversation(employee.id)}>Open conversation</button></div> : <p className={`text-xs ${MUTED}`}>Conversations are not available from here.</p>}
      </> : null}
      {tab === "goals" ? <EmployeeGoalsPanel employee={employee} workspaceId={workspaceId} /> : null}
      {tab === "role" ? <dl className="grid gap-3 text-xs sm:grid-cols-2">
        <div className="sm:col-span-2"><dt className={MUTED}>Instructions</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--fg)]">{config.instructions}</dd></div>
        <div className="sm:col-span-2"><dt className={MUTED}>Expected deliverables</dt><dd className="break-all font-mono">{config.expectedDeliverables?.length ? config.expectedDeliverables.join(", ") : "None required"}</dd></div>
        <div><dt className={MUTED}>Model</dt><dd className="break-words font-mono">{config.codingModel || "Workspace default"}</dd></div>
        <div><dt className={MUTED}>Reports to</dt><dd>{manager ?? "Not set"}</dd></div>
      </dl> : null}
      {tab === "work" ? <>
        {recentWork.length === 0 ? <p className={`text-xs ${MUTED}`}>No recent assigned work is visible in this scope.</p> : <ul aria-label="Recent work" className="flex flex-col gap-2">{recentWork.map((task) => <li key={task.id} className="rounded-button border border-[var(--border-1)] p-3"><p className="break-words text-sm font-medium text-[var(--fg)]">{task.title}</p><p className={`mt-1 text-xs ${MUTED}`}>{task.status} · updated {formatTimeAgo(task.updatedAt)}</p></li>)}</ul>}
      </> : null}
      {tab === "memory" ? <>
        <p className={`text-xs ${MUTED}`}>Memory is scoped. This page never widens personal, employee, or team memory access.</p>
        {onOpenMemory ? <div><button type="button" className={ACTION} onClick={() => onOpenMemory(employee.id)}>Open employee memory</button></div> : <p className={`text-xs ${MUTED}`}>Memory is available in Knowledge for scopes you may read.</p>}
      </> : null}
      {tab === "tools" ? <>
        <p className={`text-xs ${MUTED}`}>Hiring or connecting an employee never grants tool access.</p>
        {workspaceId ? <>
          <p className={`text-xs ${MUTED}`}>Tool grants are managed in a personal workspace.</p>
          <TeamEmployeeApps employeeId={employee.id} workspaceId={workspaceId} />
        </>
          : policy.status === "loading" ? <p className={`text-xs ${MUTED}`}>Loading tool policy…</p>
          : policy.status === "failed" ? <p className={`text-xs ${MUTED}`}>Tool policy is unavailable; no tool access is implied.</p>
          : <>
            {policy.tools.length ? <ul aria-label="Active tools" className="flex flex-col gap-1 font-mono text-xs">{policy.tools.map((tool) => <li key={tool} className="break-all">{tool}</li>)}</ul>
              : policy.granted === 0 ? <p className={`text-xs ${MUTED}`}>No active tool grants are configured.</p> : null}
            <PersonalEmployeeApps employeeId={employee.id} policy={policy.mcp} onOpenToolPolicy={onOpenToolPolicy} />
            <EmployeeMcpAssignments employeeId={employee.id} policy={policy.mcp} onOpenToolPolicy={onOpenToolPolicy} />
          </>}
        {onOpenToolPolicy && !workspaceId ? <div><button type="button" className={ACTION} onClick={() => onOpenToolPolicy(employee.id)}>Manage in Tool policy</button></div>
          : !workspaceId ? <p className={`text-xs ${MUTED}`}>Tool grants are managed in a personal workspace.</p> : null}
      </> : null}
      {tab === "access" ? <>
        <dl className="grid gap-3 text-xs sm:grid-cols-2">
          <div><dt className={MUTED}>Acts as</dt><dd className="break-all">{actorId ?? "the invoking member"}</dd></div>
          <div><dt className={MUTED}>Tool authority</dt><dd>{toolAuthority}</dd></div>
        </dl>
        {onOpenToolPolicy && !workspaceId ? <div><button type="button" className={ACTION} onClick={() => onOpenToolPolicy(employee.id)}>Manage access</button></div> : null}
      </> : null}
      {tab === "runs" ? <>
        {employeeRuns.length === 0 ? <p className={`text-xs ${MUTED}`}>No runs are visible for this employee in the current scope.</p> : <ul aria-label="Employee runs" className="flex flex-col gap-2">{employeeRuns.map((run) => <li key={run.runId} className="rounded-button border border-[var(--border-1)] p-3"><p className="break-words text-sm font-medium text-[var(--fg)]">{run.task}</p><p className={`mt-1 text-xs ${MUTED}`}>{statusLabel(run.status)} · updated {formatTimeAgo(run.updatedAt)}</p>{onInspectRun ? <button type="button" className={`mt-2 ${ACTION}`} onClick={() => onInspectRun(run.runId)}>Open evidence bundle</button> : null}</li>)}</ul>}
      </> : null}
      {tab === "outputs" ? <>
        <p className={`text-xs ${MUTED}`}>Outputs and handoffs are listed in the Outputs page.</p>
        {onOpenOutputs ? <div><button type="button" className={ACTION} onClick={() => onOpenOutputs(employee.id)}>Open outputs</button></div> : null}
      </> : null}
    </TabsPanel>
    </Tabs>
  </section>;
}

import type { JSX, MouseEvent } from "react";
import { employeeMcpAssignments, isNotOffered, MCP_STATE_COPY, type McpAssignmentState, type McpPolicySnapshot } from "../../employee-mcp-assignments";
import { employeeToolPolicyHref, isPlainClick } from "../../employee-tool-policy-link";

const MUTED = "text-[var(--muted-foreground-2)]";
const ACTION = "inline-flex min-h-11 items-center justify-center rounded-button border border-[var(--border-1)] bg-[var(--card)] px-4 text-xs font-medium text-[var(--fg)] hover:bg-[var(--card-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]";
const STATE_LABEL: Record<McpAssignmentState, string> = { ready: "Ready", inactive: "Not in profile", stale: "Needs review", unavailable: "Unavailable", server_unhealthy: "Server unhealthy", tool_unreviewed: "Tool unreviewed", off: "Off" };
const STATE_TONE: Record<McpAssignmentState, string> = { ready: "text-[var(--success-fg)]", inactive: "text-[var(--warning-fg)]", stale: "text-[var(--warning-fg)]", unavailable: "text-[var(--danger-fg)]", server_unhealthy: "text-[var(--danger-fg)]", tool_unreviewed: "text-[var(--warning-fg)]", off: "text-[var(--muted-foreground-2)]" };

export interface EmployeeMcpAssignmentsProps {
  employeeId: string;
  policy: McpPolicySnapshot;
  /** Same-page navigation to the Tool policy editor; the link itself carries the intent for a new tab or reload. */
  onOpenToolPolicy?: (employeeId: string) => void;
}

export function EmployeeMcpAssignments({ employeeId, policy, onOpenToolPolicy }: EmployeeMcpAssignmentsProps): JSX.Element {
  const { assignments, assignableCount } = employeeMcpAssignments(policy);
  const href = employeeToolPolicyHref(employeeId);
  const open = onOpenToolPolicy ? (event: MouseEvent<HTMLAnchorElement>) => { if (!isPlainClick(event)) return; event.preventDefault(); onOpenToolPolicy(employeeId); } : undefined;
  return <section aria-labelledby={`mcp-assignments-${employeeId}`} className="flex flex-col gap-3">
    <div>
      <h3 id={`mcp-assignments-${employeeId}`} className="text-sm font-semibold text-[var(--fg)]">MCP tools</h3>
      <p className={`mt-1 text-xs ${MUTED}`}>Reviewed external tools granted to this employee, each bound to exact resource values. Revoke a grant in Tool policy. A connected server is not a permission: only a grant listed here can be used.</p>
    </div>
    {assignments.length === 0
      ? <p className={`text-xs ${MUTED}`}>No MCP tools are granted to this employee.</p>
      : <ul aria-label="MCP tool assignments" className="flex flex-col gap-2">{assignments.map((assignment) => <li key={assignment.capabilityId} className="rounded-button border border-[var(--border-1)] p-3 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="min-w-0 break-words text-sm font-medium text-[var(--fg)]">{assignment.label}</p>
          <span className={`font-medium ${STATE_TONE[assignment.state]}`}>{STATE_LABEL[assignment.state]}</span>
        </div>
        <dl className="mt-2 grid gap-2 sm:grid-cols-3">
          <div><dt className={MUTED}>Level</dt><dd>{assignment.level ? assignment.level === "Ask" ? "Ask · each call waits for exact-payload approval" : "Read · reads only" : "Unknown while unavailable"}</dd></div>
          <div><dt className={MUTED}>Resource field</dt><dd className="break-all font-mono">{assignment.resourceArgument ?? (isNotOffered(assignment.state) ? "Unknown while unavailable" : "Not bound to the current schema")}</dd></div>
          <div><dt className={MUTED}>Resources</dt><dd className="break-all font-mono">{assignment.resources.join(", ")}</dd></div>
        </dl>
        <p className={`mt-2 ${MUTED}`}>{MCP_STATE_COPY[assignment.state]}</p>
      </li>)}</ul>}
    <p className={`text-xs ${MUTED}`}>{assignableCount
      ? `${assignableCount} reviewed, enabled, healthy ${assignableCount === 1 ? "tool" : "tools"} with a bounded resource field can be assigned.`
      : "No tool can be assigned yet: review and enable a healthy MCP server with a bounded resource field first."}</p>
    <div className="flex flex-wrap gap-2">
      <a className={ACTION} href={href} onClick={open}>Assign MCP tools</a>
    </div>
  </section>;
}

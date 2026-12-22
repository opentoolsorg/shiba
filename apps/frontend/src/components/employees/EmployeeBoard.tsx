import type { JSX } from "react";
import type { EmployeeSurfacesOverview, EmployeeSurfaceSummary } from "@shiba/shared";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { employeeRole } from "../../employee-templates";
import { formatTimeAgo } from "../../ui-helpers";
import { AgentAvatar } from "../AgentAvatar";
import type { OrganizationEmployee } from "../WorkOrganizationView";
import { CardSkeleton } from "../surface";
import { ACTION, MUTED, PRIMARY } from "./employee-styles";
import { SlackBadge } from "./SlackBadge";

/** An employee with the number of its open tasks. */
export interface EmployeeBoardRow {
  employee: OrganizationEmployee;
  open: number;
  needsViewer: number;
  working: number;
}

export interface EmployeeBoardProps {
  rows: readonly EmployeeBoardRow[];
  loading?: boolean;
  /** The list of employees did not load. */
  failed?: boolean;
  onRetry?: () => void;
  /** False for a team member: only an owner or admin creates an employee. */
  canCreate?: boolean;
  surfaces: { data: EmployeeSurfacesOverview | null; failed: boolean; refresh: () => void };
  onOpen: (employeeId: string) => void;
  onOpenRoster: () => void;
  onChat?: (employeeId: string) => void;
  onOpenSlack?: (employeeId: string) => void;
}

const SHOWN = 6;
const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3";
const CARD = "flex min-w-0 flex-col gap-3 rounded-(--radius-card) border border-(--border-1) bg-(--card) p-4";
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const problemOf = (surface: EmployeeSurfaceSummary | undefined) => surface?.places.find((place) => place.problem)?.problem ?? null;

function workText({ open, needsViewer, working }: EmployeeBoardRow): string | null {
  if (working) return `${working} working`;
  if (needsViewer) return `${needsViewer} review`;
  return open ? `${open} open` : null;
}

function lastAnswer(surface: EmployeeSurfaceSummary, days: number): string {
  const threads = surface.recentThreads ? ` · ${plural(surface.recentThreads, "thread")} in ${days} days` : "";
  return `${surface.lastAnswerAt === null ? "No answer in Slack yet" : `Last answer ${formatTimeAgo(surface.lastAnswerAt)}`}${threads}`;
}

function EmployeeCard({ row, surface, days, onOpen, onChat, onOpenSlack }: { row: EmployeeBoardRow; surface: EmployeeSurfaceSummary | undefined; days: number } & Pick<EmployeeBoardProps, "onOpen" | "onChat" | "onOpenSlack">): JSX.Element {
  const { employee, needsViewer, working } = row;
  const problem = problemOf(surface);
  const work = workText(row);
  const inSlack = Boolean(surface?.places.length);
  const canChat = !surface || surface.access === "chat" || surface.access === "manage";
  const canConnect = surface?.access === "manage" && !inSlack;
  return <li className={CARD}>
    <button type="button" onClick={() => onOpen(employee.id)} className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-(--radius-button) text-left">
      <AgentAvatar id={employee.id} role={employeeRole(employee.slug, employee.config?.roleTemplateId)} decorative name={employee.name} size={40} status={working ? "working" : needsViewer ? "needs-approval" : "idle"} mascotPreset={employee.config?.mascotPreset} look={employee.config?.look} avatar={employee.config?.avatar} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-(--fg)">{employee.name}</span>
        <span className={`block truncate text-[12px] ${MUTED}`}>{employee.config?.title?.trim() || employee.role}</span>
      </span>
      {work ? <span className={`shrink-0 text-[12px] ${MUTED}`}>{work}</span> : null}
    </button>
    {surface && inSlack ? <div className="flex min-w-0 flex-col items-start gap-1.5">
      <SlackBadge places={surface.places} />
      <p className={`text-[12px] ${MUTED}`}>{lastAnswer(surface, days)}</p>
    </div> : null}
    {problem ? <p className="flex items-start gap-2 text-[12px] leading-5 text-(--warning-fg)">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 wrap-break-word"><span className="font-medium">Problem in Slack: </span>{problem}</span>
    </p> : null}
    <div className="mt-auto flex flex-wrap gap-2">
      {onChat && canChat ? <button type="button" onClick={() => onChat(employee.id)} className={PRIMARY}>Chat<span className="sr-only"> with {employee.name}</span></button> : null}
      {onOpenSlack && canConnect ? <button type="button" onClick={() => onOpenSlack(employee.id)} aria-label={`Put in Slack: ${employee.name}`} className={ACTION}>Put in Slack</button> : null}
      {onOpenSlack && problem ? <button type="button" onClick={() => onOpenSlack(employee.id)} className={ACTION}>Check Slack<span className="sr-only"> for {employee.name}</span></button> : null}
    </div>
  </li>;
}

/** The AI employees of the workspace: who they are, where they work, and what needs a person. */
export function EmployeeBoard({ rows, loading = false, failed = false, onRetry, canCreate = true, surfaces, onOpen, onOpenRoster, onChat, onOpenSlack }: EmployeeBoardProps): JSX.Element {
  const byId = new Map(surfaces.data?.employees.map((surface) => [surface.employeeId, surface]));
  const working = rows.filter((row) => row.working > 0).length;
  const inSlack = rows.filter(({ employee }) => byId.get(employee.id)?.places.length).length;
  // A problem comes first, then work, then the latest answer. The rest keeps the order of the list.
  const rank = (row: EmployeeBoardRow) => problemOf(byId.get(row.employee.id)) ? 2 : row.working || row.needsViewer ? 1 : 0;
  const answered = (row: EmployeeBoardRow) => byId.get(row.employee.id)?.lastAnswerAt ?? 0;
  const shown = [...rows].sort((a, b) => rank(b) - rank(a) || answered(b) - answered(a)).slice(0, SHOWN);
  return <section aria-labelledby="dashboard-agents-title" className="flex min-w-0 flex-col gap-3">
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <h2 id="dashboard-agents-title" className="text-base font-semibold text-(--fg)">Your AI employees</h2>
        {rows.length ? <p className={`mt-0.5 text-[12px] ${MUTED}`}>
          {[plural(rows.length, "employee"), working ? `${working} working now` : null, inSlack ? `${inSlack} in Slack` : null].filter(Boolean).join(" · ")}
        </p> : null}
      </div>
      {rows.length ? <button type="button" onClick={onOpenRoster} className="shiba-overview-link">
        {rows.length > SHOWN ? `See all ${rows.length}` : "Open employees"} <ArrowRight className="size-3.5" aria-hidden="true" />
      </button> : null}
    </header>
    {rows.length && surfaces.failed && !surfaces.data ? <p role="status" className={`flex flex-wrap items-center gap-x-3 text-[12px] ${MUTED}`}>
      Shiba could not check Slack.
      <button type="button" onClick={surfaces.refresh} className="shiba-overview-link">Try again</button>
    </p> : null}
    {rows.length ? <ul className={GRID}>
      {shown.map((row) => <EmployeeCard key={row.employee.id} row={row} surface={byId.get(row.employee.id)} days={surfaces.data?.days ?? 7} onOpen={onOpen} onChat={onChat} onOpenSlack={onOpenSlack} />)}
    </ul> : failed ? <div role="alert" className={`${CARD} items-start text-sm`}>
      <p>Your employees did not load.</p>
      {onRetry ? <button type="button" onClick={onRetry} className={ACTION}>Try again</button> : null}
    </div> : loading ? <div className={GRID}>
      <div className={CARD}><CardSkeleton label="Loading employees" /></div>
    </div> : <div className={`${CARD} items-start text-sm`}>
      <p>No employees yet.<span className={`mt-1 block text-[12px] ${MUTED}`}>{canCreate ? "Create one from a role. Then chat with it here, or put it in Slack for your team." : "An owner or admin of this workspace can create one."}</span></p>
      {canCreate ? <button type="button" onClick={onOpenRoster} className={PRIMARY}>Create employee</button> : null}
    </div>}
  </section>;
}

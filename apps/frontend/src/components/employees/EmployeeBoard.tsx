import type { JSX } from "react";
import type { EmployeeSurfacesOverview, EmployeeSurfaceSummary } from "@shiba/shared";
import { AlertTriangle, Plus } from "lucide-react";
import type { EmployeeStatus } from "../../agent-status";
import { surfacePlacesText } from "../../employee-surfaces";
import { employeeRole } from "../../employee-templates";
import { AgentAvatar } from "../AgentAvatar";
import { menuStatusWord } from "../AppNavRail";
import { CardSkeleton } from "../surface";
import { ListGroup, ListRow } from "../ui/ListRow";
import type { OrganizationEmployee } from "../WorkOrganizationView";
import { ACTION, MUTED } from "./employee-styles";

export interface EmployeeBoardProps {
  employees: readonly OrganizationEmployee[];
  /** The same readers as the menu, so both say the same about an employee. */
  statusFor?: (employee: { id: string }) => EmployeeStatus;
  latestWorkFor?: (employeeId: string) => string | null;
  loading?: boolean;
  /** The list of employees did not load. */
  failed?: boolean;
  onRetry?: () => void;
  /** Absent for a team member: only an owner or admin hires. */
  onHire?: () => void;
  surfaces: { data: EmployeeSurfacesOverview | null; failed: boolean; refresh: () => void };
  onOpen: (employeeId: string) => void;
  onOpenRoster: () => void;
  onChat?: (employeeId: string) => void;
  onOpenSlack?: (employeeId: string) => void;
}

const SHOWN = 8;
const QUIET = "inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-[13px] font-medium text-(--muted-foreground-1) hover:text-(--fg) hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)";
const problemOf = (surface: EmployeeSurfaceSummary | undefined) => surface?.places.find((place) => place.problem)?.problem ?? null;

/** False only when the server says that this person may look at the employee and not write to it. */
export function canChatWith(surface: EmployeeSurfaceSummary | undefined): boolean {
  return !surface || surface.access === "chat" || surface.access === "manage";
}

function EmployeeRow({ employee, word, work, surface, onOpen, onChat, onOpenSlack }: { employee: OrganizationEmployee; word: string | null; work: string | null; surface: EmployeeSurfaceSummary | undefined } & Pick<EmployeeBoardProps, "onOpen" | "onChat" | "onOpenSlack">): JSX.Element {
  const problem = problemOf(surface);
  const detail = work ?? surfacePlacesText(surface?.places ?? [])?.full;
  return <ListRow
    onClick={() => onOpen(employee.id)}
    media={<AgentAvatar id={employee.id} role={employeeRole(employee.slug, employee.config?.roleTemplateId)} decorative name={employee.name} size={32} mascotPreset={employee.config?.mascotPreset} look={employee.config?.look} avatar={employee.config?.avatar} />}
    title={<>{employee.name} <span className={`font-normal ${MUTED}`}>· {employee.config?.title?.trim() || employee.role}</span></>}
    description={word || problem || detail ? <>
      {word ? <span className={word === "Needs you" ? "text-(--warning-fg)" : "text-(--success-fg)"}>{word}</span> : null}
      {word && (problem || detail) ? " · " : null}
      {problem ? <span title={problem} className="text-(--warning-fg)"><AlertTriangle className="mr-1 inline size-3.5 align-[-2px]" aria-hidden="true" />Problem in Slack: {problem}</span> : detail}
    </> : null}
    // A phone has room for one action: the warning wins, and the row itself opens the chat.
    actions={<>
      {onOpenSlack && problem ? <button type="button" onClick={() => onOpenSlack(employee.id)} className={QUIET}>Check Slack<span className="sr-only"> for {employee.name}</span></button> : null}
      {onChat && canChatWith(surface) ? <button type="button" onClick={() => onChat(employee.id)} className={problem ? `${QUIET} max-sm:hidden` : QUIET}>Chat<span className="sr-only"> with {employee.name}</span></button> : null}
    </>}
  />;
}

/** The AI employees on Home, one short row for each. With no employee it shows nothing: the message box says what to do. */
export function EmployeeBoard({ employees, statusFor, latestWorkFor, loading = false, failed = false, onRetry, onHire, surfaces, onOpen, onOpenRoster, onChat, onOpenSlack }: EmployeeBoardProps): JSX.Element | null {
  if (!employees.length && !failed && !loading) return null;
  const byId = new Map(surfaces.data?.employees.map((surface) => [surface.employeeId, surface]));
  const rows = employees.map((employee) => {
    const surface = byId.get(employee.id);
    const word = menuStatusWord(statusFor?.(employee));
    return { employee, surface, word, rank: problemOf(surface) ? 0 : word ? 1 : 2 };
  });
  // A problem comes first, then work. The rest keeps the order of the menu.
  const shown = [...rows].sort((a, b) => a.rank - b.rank).slice(0, SHOWN);
  return <section aria-labelledby="dashboard-agents-title" className="flex min-w-0 flex-col gap-2">
    <header className="flex min-h-11 items-center justify-between gap-4">
      <h2 id="dashboard-agents-title" className="text-sm font-semibold text-(--fg)">AI employees</h2>
      {onHire && rows.length ? <button type="button" onClick={onHire} className={QUIET}><Plus className="size-4" aria-hidden="true" />Hire</button> : null}
    </header>
    {rows.length && surfaces.failed && !surfaces.data ? <p role="status" className={`flex flex-wrap items-center gap-x-2 text-[12px] ${MUTED}`}>
      Shiba could not check Slack.
      <button type="button" onClick={surfaces.refresh} className={QUIET}>Try again</button>
    </p> : null}
    {rows.length ? <ListGroup aria-label="AI employees">
      {shown.map(({ employee, surface, word }) => <EmployeeRow key={employee.id} employee={employee} word={word} work={latestWorkFor?.(employee.id) ?? null} surface={surface} onOpen={onOpen} onChat={onChat} onOpenSlack={onOpenSlack} />)}
    </ListGroup> : failed ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
      <p>Your employees did not load.</p>
      {onRetry ? <button type="button" onClick={onRetry} className={ACTION}>Try again</button> : null}
    </div> : <CardSkeleton label="Loading employees" />}
    {rows.length > SHOWN ? <button type="button" onClick={onOpenRoster} className={`${QUIET} self-start`}>See all {rows.length}</button> : null}
  </section>;
}

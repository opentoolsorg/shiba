/** Home: what needs the viewer, the next setup step, one message box, first jobs and the AI employees. An empty block does not show. */
import type { AgentJobKind, BusinessType } from "@shiba/shared";
import { AlertTriangle } from "lucide-react";
import { type JSX, type ReactNode, useState } from "react";
import type { EmployeeStatus } from "../agent-status";
import { useEmployeeSurfaces } from "../employee-surfaces";
import { countOpen, type NeedsYouItem } from "../state/needs-you";
import type { AppNavView } from "./AppNavRail";
import { AskEmployee } from "./AskEmployee";
import { AppRequestsNotice } from "./apps/AppRequestsNotice";
import { canChatWith, EmployeeBoard } from "./employees/EmployeeBoard";
import { RoutineResults } from "./employees/RoutineResults";
import { FIRST_WORK, starterJobs } from "./first-work";
import { type NeedsYouActions, NeedsYouEntry, useNeedsYouRows } from "./NeedsYouEntry";
import { SkeletonLines } from "./surface";
import { NOTHING_SHOWN, TeamStartCard, type TeamStartCardProps } from "./TeamStartCard";
import { primaryButtonClass, viewButtonClass } from "./ui/button-classes";
import { MainCard } from "./ui/ContextPanel";
import { ListGroup } from "./ui/ListRow";
import type { OrganizationEmployee } from "./WorkOrganizationView";

export interface DashboardViewProps {
  workspaceId?: string;
  /** The same list and actions as the Needs you page. */
  needsYou: { items: readonly NeedsYouItem[]; failed?: boolean; actions: NeedsYouActions };
  /** The first steps of a team workspace. */
  teamStart?: Omit<TeamStartCardProps, "quiet" | "onShown" | "onReady" | "onBusiness">;
  /** Requests for access, on the personal Home of the first account. */
  start?: ReactNode;
  /** Why the personal connection does not work now. */
  connectionError?: string | null;
  /** No AI provider is connected in the personal workspace. */
  launchBlocked?: boolean;
  onNavigate: (view: AppNavView) => void;
  employees?: readonly OrganizationEmployee[];
  employeesLoading?: boolean;
  employeesError?: string | null;
  onRetryEmployees?: () => void;
  employeeStatusFor?: (employee: { id: string }) => EmployeeStatus;
  latestWorkFor?: (employeeId: string) => string | null;
  /** Opens the hire form. Absent for a person who may not hire. */
  onHireEmployee?: () => void;
  onOpenEmployee: (employeeId: string) => void;
  onChatWithEmployee?: (employeeId: string) => void;
  /** Opens the Slack section of one employee. */
  onOpenEmployeeSlack?: (employeeId: string) => void;
  /** Opens the tasks and routines of one employee. */
  onOpenEmployeeTasks?: (employeeId: string) => void;
  /** Opens the employee's chat with the text in its message box. It sends nothing. */
  onAskEmployee: (employeeId: string, text: string) => Promise<void> | void;
  onStartJob: (kind: AgentJobKind) => void;
}

const NEEDS_YOU_SHOWN = 3;

/** From the clock of the device. */
function greeting(hour: number): string {
  if (hour >= 5 && hour < 12) return "Good morning";
  return hour >= 12 && hour < 18 ? "Good afternoon" : "Good evening";
}

function NeedsYouBlock({ items, failed = false, actions, onOpenAll }: DashboardViewProps["needsYou"] & { onOpenAll: () => void }): JSX.Element | null {
  const { rows, kept, keep } = useNeedsYouRows(items);
  // A question that is open here stays, also when newer requests come in.
  const shown = rows.filter((item, index) => index < NEEDS_YOU_SHOWN || kept.some(({ key }) => key === item.key));
  const more = countOpen(items) - countOpen(items.filter((item) => shown.some(({ key }) => key === item.key)));
  if (!shown.length && !failed) return null;
  return (
    <section aria-labelledby="home-needs-you" className="flex min-w-0 flex-col gap-2">
      <h2 id="home-needs-you" className="text-sm font-semibold text-(--fg)">Needs you</h2>
      {shown.length ? (
        <ListGroup aria-label="Needs you">
          {shown.map((item) => <li key={item.key}><NeedsYouEntry item={item} defaultOpen={false} onKeep={keep} {...actions} /></li>)}
        </ListGroup>
      ) : null}
      {failed ? <p role="status" className="text-[13px] text-(--muted-foreground-1)">Some requests did not load.</p> : null}
      {more > 0 || failed ? (
        <button type="button" onClick={onOpenAll} className="shiba-overview-link self-start">{more > 0 ? `${more} more in Needs you` : "Open Needs you"}</button>
      ) : null}
    </section>
  );
}

export function DashboardView({
  workspaceId,
  needsYou,
  teamStart,
  start,
  connectionError,
  launchBlocked = false,
  onNavigate,
  employees = [],
  employeesLoading = false,
  employeesError = null,
  onRetryEmployees,
  employeeStatusFor,
  latestWorkFor,
  onHireEmployee,
  onOpenEmployee,
  onChatWithEmployee,
  onOpenEmployeeSlack,
  onOpenEmployeeTasks,
  onAskEmployee,
  onStartJob,
}: DashboardViewProps): JSX.Element {
  const surfaces = useEmployeeSurfaces(workspaceId);
  const [setup, setSetup] = useState(NOTHING_SHOWN);
  const [startReady, setStartReady] = useState(false);
  const [business, setBusiness] = useState<BusinessType>();
  const [drafting, setDrafting] = useState(false);
  const access = new Map(surfaces.data?.employees.map((surface) => [surface.employeeId, surface]));
  const chatable = employees.filter(({ id }) => canChatWith(access.get(id)));
  // The setup question adds the first employees, so Home does not also ask to hire one.
  // One main button: the open setup step, until the message box has text.
  const setupIsMain = setup.main && !drafting;
  return (
    <MainCard>
      <div className="shiba-dashboard-scroll">
        <div className="shiba-dashboard-body">
          <h1 id="dashboard-title" tabIndex={-1} className="outline-hidden text-2xl font-semibold leading-tight text-(--fg)">{greeting(new Date().getHours())}</h1>

          {connectionError || launchBlocked ? (
            <p role="status" className="flex flex-wrap items-center gap-x-2 text-[13px] text-(--warning-fg)">
              <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 wrap-anywhere">{connectionError || "No AI provider is connected yet."}</span>
              {connectionError ? null : <button type="button" onClick={() => onNavigate("providers")} className="shiba-overview-link">Connect a provider</button>}
            </p>
          ) : null}

          <NeedsYouBlock {...needsYou} onOpenAll={() => onNavigate("operations")} />
          {workspaceId ? <AppRequestsNotice workspaceId={workspaceId} onReview={() => onNavigate("marketplace")} /> : null}

          {teamStart ? (
            <TeamStartCard key={`${teamStart.workspaceId}:${teamStart.actorId}`} {...teamStart} quiet={drafting} onShown={setSetup} onReady={setStartReady} onBusiness={setBusiness} />
          ) : start}

          {teamStart && !startReady ? (
            <div role="status" aria-busy="true" aria-label="Loading Home"><SkeletonLines rows={4} /></div>
          ) : <>
            {chatable.length || (employeesLoading && !employees.length) ? (
              <AskEmployee workspaceId={workspaceId} employees={chatable} quiet={setupIsMain} onAsk={onAskEmployee} onDraft={setDrafting} />
            ) : employeesError || ((setup.jobs || setup.hires) && !employees.length) ? null : (
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-(--fg)">
                {employees.length ? <p>You can see the AI employees here, but not chat with them. Ask an owner or admin for access.</p>
                  : onHireEmployee ? <><p>Hire your first AI employee. Then tell it here what you need done.</p><button type="button" onClick={onHireEmployee} className={setupIsMain ? viewButtonClass : primaryButtonClass}>Hire an employee</button></>
                    : <p>No AI employee works here yet. Ask an owner or admin of this workspace to hire one.</p>}
              </div>
            )}

            {setup.jobs || setup.hires ? null : (
              <section aria-label="Ready-made jobs">
                <ul className="flex flex-wrap gap-2">
                  {starterJobs(business).map((kind) => (
                    <li key={kind}><button type="button" className={viewButtonClass} onClick={() => onStartJob(kind)}>{FIRST_WORK[kind].starter}</button></li>
                  ))}
                </ul>
              </section>
            )}

            {workspaceId ? <RoutineResults workspaceId={workspaceId} onOpen={onOpenEmployeeTasks ?? onOpenEmployee} /> : null}

            <EmployeeBoard
              employees={employees}
              statusFor={employeeStatusFor}
              latestWorkFor={latestWorkFor}
              loading={employeesLoading}
              failed={Boolean(employeesError)}
              onRetry={onRetryEmployees}
              onHire={onHireEmployee}
              surfaces={surfaces}
              onOpen={onOpenEmployee}
              onOpenRoster={() => onNavigate("custom-agents")}
              onChat={onChatWithEmployee}
              onOpenSlack={onOpenEmployeeSlack}
            />
          </>}
        </div>
      </div>
    </MainCard>
  );
}

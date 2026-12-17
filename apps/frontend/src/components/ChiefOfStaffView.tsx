import { Lock } from "lucide-react";
import type { JSX } from "react";
import { employeeRole, employeeRoleLabel } from "../employee-templates";
import type { OrganizationEmployee, OrganizationUser } from "./WorkOrganizationView";
import { AgentAvatar } from "./AgentAvatar";
import { SHIBA_BRAND_LOOK } from "./ShibaMark";

export interface ChiefOfStaffViewProps {
  employees?: readonly OrganizationEmployee[];
  user?: OrganizationUser;
  /** Name of the workspace chief of staff; defaults to "Shiba". */
  chiefName?: string;
  onOpenChief?: () => void;
  /** Hidden where the approvals queue is unavailable (team scope). */
  onOpenApprovals?: () => void;
  onOpenOutputs?: () => void;
  onOpenEmployee?: (id: string) => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

const MUTED = "text-(--muted-foreground-2)";
const CARD = "rounded-card border border-(--border-1) bg-(--card) shadow-card";
const PRIMARY = "inline-flex min-h-11 items-center justify-center rounded-button border border-(--accent-border) bg-(--primary) px-4 text-xs font-medium text-(--primary-text) hover:opacity-90 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";
const ACTION = "inline-flex min-h-11 items-center justify-center rounded-button border border-(--border-1) bg-(--card) px-4 text-xs font-medium text-(--fg) hover:bg-(--card-hover) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)";

export function ChiefOfStaffView({ employees = [], user, chiefName = "Shiba", onOpenChief, onOpenApprovals, onOpenOutputs, onOpenEmployee, loading = false, error = null, onRetry }: ChiefOfStaffViewProps): JSX.Element {
  const userName = user?.name?.trim();
  const memberLabel = userName ? `${userName}’s Shiba` : "Your Shiba";
  return <section aria-label="Chief of staff" className="mx-auto flex w-full max-w-5xl flex-col gap-7 px-4 py-8 sm:px-8">
    <header className="flex flex-col items-center gap-3 text-center">
      <div className={`${CARD} flex flex-col items-center gap-2 px-8 py-5`}>
        <AgentAvatar id="workspace-chief" name={chiefName} look={SHIBA_BRAND_LOOK} size={64} />
        <div>
          <h1 className="font-(family-name:--font-display) text-2xl font-semibold text-(--fg)">{chiefName}</h1>
          <p className={`mt-1 max-w-md text-sm ${MUTED}`}>Workspace chief of staff. Hands work to your employees; humans decide what runs.</p>
        </div>
      </div>
      {onOpenChief || onOpenApprovals || onOpenOutputs ? <div className="flex flex-wrap justify-center gap-2">
        {onOpenChief ? <button type="button" className={PRIMARY} onClick={onOpenChief}>Open conversation</button> : null}
        {onOpenApprovals ? <button type="button" className={ACTION} onClick={onOpenApprovals}>Review human decisions</button> : null}
        {onOpenOutputs ? <button type="button" className={ACTION} onClick={onOpenOutputs}>Outputs &amp; handoffs</button> : null}
      </div> : null}
    </header>

    <section aria-labelledby="chief-employees-heading" className="flex flex-col gap-3">
      <div className="flex justify-center">
        <h2 id="chief-employees-heading" className={`text-[12px] font-semibold uppercase tracking-wide ${MUTED}`}>Workspace employees{employees.length ? ` (${employees.length})` : ""}</h2>
      </div>
      {loading ? <p role="status" className={`text-xs ${MUTED}`}>Loading employees…</p>
        : error ? <div role="alert" className="flex flex-wrap items-center gap-3 text-xs text-(--fg)"><p>{error}</p>{onRetry ? <button type="button" className={ACTION} onClick={onRetry}>Retry</button> : null}</div>
        : employees.length === 0 ? <p className={`text-xs ${MUTED}`}>No workspace employees yet.</p> : <>
          <div className="flex flex-col">
            <div aria-hidden="true" className="mx-auto h-6 w-px bg-(--border-2)" />
            <div className="overflow-x-auto pb-2">
              <ol aria-label="Workspace employee organization" className="mx-auto flex w-max">
                {employees.map((employee, index) => {
                  const name = employee.name || employee.config?.name || employee.slug || employee.id;
                  const role = employeeRole(employee.slug, employee.config?.roleTemplateId);
                  const body = <>
                    <AgentAvatar id={employee.slug ?? employee.id} name={name} mascotPreset={employee.config?.mascotPreset} look={employee.config?.look} role={role} size={40} decorative />
                    <span className="w-full min-w-0"><span className="block truncate text-sm font-semibold text-(--fg)">{name}</span><span className={`block truncate text-xs ${MUTED}`}>{employee.role || employeeRoleLabel(role)}</span></span>
                  </>;
                  return <li key={employee.id} className="relative w-56 shrink-0 px-3 pt-4">
                    <span aria-hidden="true" className="absolute left-1/2 top-0 h-4 w-px bg-(--border-2)" />
                    {employees.length > 1 && index > 0 ? <span aria-hidden="true" className="absolute left-0 top-0 h-px w-1/2 bg-(--border-2)" /> : null}
                    {employees.length > 1 && index < employees.length - 1 ? <span aria-hidden="true" className="absolute right-0 top-0 h-px w-1/2 bg-(--border-2)" /> : null}
                    {onOpenEmployee
                      ? <button type="button" onClick={() => onOpenEmployee(employee.id)} className={`${CARD} flex min-h-11 w-full flex-col items-center gap-2 p-3 text-center hover:bg-(--card-hover) focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-(--ring)`}>{body}</button>
                      : <div className={`${CARD} flex min-h-11 flex-col items-center gap-2 p-3 text-center`}>{body}</div>}</li>;
                })}
              </ol>
            </div>
          </div>
        </>}
    </section>

    <section aria-labelledby="chief-members-heading" className="flex flex-col gap-2 border-t border-(--border-1) pt-5">
      <h2 id="chief-members-heading" className={`text-[12px] font-semibold uppercase tracking-wide ${MUTED}`}>Member chiefs of staff</h2>
      <div data-testid="chief-member-card" className={`${CARD} flex items-center gap-3 p-4`}>
        <AgentAvatar id={`member-${user?.id ?? userName ?? "you"}`} name={memberLabel} look={SHIBA_BRAND_LOOK} size={40} decorative />
        <div className="min-w-0"><p className="truncate text-sm font-semibold text-(--fg)">{memberLabel}</p><p className={`flex items-center gap-1.5 text-xs ${MUTED}`}><Lock className="size-3 shrink-0" aria-hidden="true" />Personal agents are private</p></div>
      </div>
    </section>
  </section>;
}

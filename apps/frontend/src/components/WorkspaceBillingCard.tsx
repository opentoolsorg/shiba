/**
 * Workspace credits — prepaid USD bought through Stripe Checkout. Stripe
 * keys and customer ids stay in the Worker; this card only sees balances
 * and the Stripe-hosted URLs it is sent to.
 */
import { useState, type JSX } from "react";
import { WORKSPACE_PLANS, WORKSPACE_TRIAL_DAYS, type PaidWorkspacePlanId, type WorkspaceBilling, type WorkspacePlan, type WorkspaceTopUp } from "@shiba/shared";
import { LoadErrorState } from "./LoadErrorState";
import { ToneChip, type ChipTone } from "./ToneChip";
import { viewButtonClass } from "./ui/ViewChrome";
import { openWorkspaceBillingPortal, startWorkspacePlanCheckout, startWorkspacePlanTrial, startWorkspaceTopUp, useWorkspaceBilling } from "../live-status";

const PRESETS = [10, 25, 100] as const;
const TOP_UP_TONE: Record<WorkspaceTopUp["status"], ChipTone> = { succeeded: "ok", pending: "pending", failed: "danger", expired: "neutral" };
const TOP_UP_LABEL: Record<WorkspaceTopUp["status"], string> = { succeeded: "Paid", pending: "Waiting for Stripe", failed: "Failed", expired: "Expired" };

const PAID_PLANS: readonly PaidWorkspacePlanId[] = ["starter", "business", "scale"];
const PLAN_STATUS_TONE: Record<WorkspacePlan["status"], ChipTone> = { trialing: "pending", active: "ok", past_due: "danger", canceled: "neutral", expired: "neutral" };
const PLAN_STATUS_LABEL: Record<WorkspacePlan["status"], string> = { trialing: "Trial", active: "Active", past_due: "Payment overdue", canceled: "Cancelled", expired: "Trial ended" };
const PLAN_PERIOD_LABEL: Record<WorkspacePlan["status"], string> = { trialing: "Trial ends", active: "Renews", past_due: "Renews", canceled: "Ended", expired: "Trial ended" };

const usd = (n: number): string => `${n < 0 ? "−" : ""}$${Math.abs(n).toFixed(2)}`;
const day = (ms: number): string => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

function returnNotice(): string | null {
  if (typeof window === "undefined") return null;
  const status = new URLSearchParams(window.location.search).get("billing");
  if (status === "success") return "Payment received. Credits appear here as soon as Stripe confirms it.";
  if (status === "cancelled") return "Checkout was cancelled. Nothing was charged.";
  return null;
}

/** No plan, no credits, no payment and no run that cost something. */
const neverUsed = (billing: WorkspaceBilling): boolean =>
  !billing.plan && !billing.hasCustomer && billing.topUps.length === 0 && billing.creditedUsd === 0 && billing.spentUsd === 0 && billing.pendingUsd === 0;

export function WorkspaceBillingCard({ sessionId, sessionApiAvailable, workspaceId = null, canManage = true, hideUntilUsed = false }: {
  sessionId: string;
  sessionApiAvailable: boolean;
  workspaceId?: string | null;
  canManage?: boolean;
  /** For the page of the AI key: a second kind of money there confuses a team that never bought credits. */
  hideUntilUsed?: boolean;
}): JSX.Element | null {
  const billing = useWorkspaceBilling(sessionId, sessionApiAvailable, workspaceId);
  if (billing.state.kind === "loading") return null;
  if (billing.state.kind === "error") {
    return (
      <BillingShell>
        <div className="px-4 py-3"><LoadErrorState message={billing.state.message} onRetry={billing.reload} /></div>
      </BillingShell>
    );
  }
  const data = billing.state.data.billing;
  if (data === undefined || (hideUntilUsed && neverUsed(data) && returnNotice() === null)) return null;
  return <BillingShell mode={data.mode}>{data.enabled ? <BillingBody billing={data} sessionId={sessionId} sessionApiAvailable={sessionApiAvailable} workspaceId={workspaceId} canManage={canManage} onChanged={billing.reload} /> : <BillingOff missing={data.missing} />}</BillingShell>;
}

function BillingShell({ mode, children }: { mode?: WorkspaceBilling["mode"]; children: JSX.Element }): JSX.Element {
  return (
    <section aria-labelledby="workspace-credits-title" className="rounded-xl border border-(--border-1) bg-(--card) overflow-hidden">
      <header className="flex items-center justify-between gap-3 border-b border-(--border-1) px-4 py-3">
        <div>
          <h3 id="workspace-credits-title" className="text-xs font-semibold text-(--fg)">Workspace credits</h3>
          <p className="text-[12px] text-(--muted-foreground-1)">Prepaid balance that funds runs. Paid securely through Stripe.</p>
        </div>
        {mode === "test" ? <ToneChip tone="pending" label="Stripe test mode" /> : null}
      </header>
      {children}
    </section>
  );
}

function BillingOff({ missing }: { missing: string[] }): JSX.Element {
  return (
    <div className="px-4 py-4">
      <p className="text-xs text-(--fg)">Billing is off on this deployment, so runs are limited only by your spending limits.</p>
      <details className="mt-2 text-[12px] text-(--muted-foreground-1)">
        <summary className="flex min-h-11 cursor-pointer items-center font-medium text-(--text-link)">Setup details for admins</summary>
        <p className="border-l-2 border-(--border-1) py-1 pl-3">
          Set these Worker secrets to turn on prepaid credits: <span className="font-mono text-(--fg)">{missing.join(", ")}</span>.
          Point a Stripe webhook for checkout.session events at <span className="font-mono">/api/billing/stripe/webhook</span>.
        </p>
      </details>
    </div>
  );
}

function BillingBody({ billing, sessionId, sessionApiAvailable, workspaceId, canManage, onChanged }: { billing: WorkspaceBilling; sessionId: string; sessionApiAvailable: boolean; workspaceId: string | null; canManage: boolean; onChanged: () => void }): JSX.Element {
  const [amount, setAmount] = useState<string>("25");
  const [busy, setBusy] = useState<"checkout" | "portal" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice] = useState(returnNotice);
  const parsed = Number(amount);
  const amountValid = Number.isInteger(parsed) && parsed >= billing.limits.minUsd && parsed <= billing.limits.maxUsd;

  const go = (action: "checkout" | "portal"): void => {
    setBusy(action);
    setError(null);
    const request = action === "checkout"
      ? startWorkspaceTopUp(parsed, sessionId, sessionApiAvailable, workspaceId)
      : openWorkspaceBillingPortal(sessionId, sessionApiAvailable, workspaceId);
    void request
      .then((url) => window.location.assign(url))
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
        setBusy(null);
      });
  };

  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      {notice !== null ? <p role="status" className="rounded-md bg-(--panel) px-3 py-2 text-[12px] text-(--fg)">{notice}</p> : null}
      {billing.exhausted ? (
        <p role="alert" className="rounded-md bg-rose-500/10 px-3 py-2 text-[12px] font-medium text-rose-700 dark:text-rose-300">
          Out of credits. New runs won&apos;t start, and running ones stop, until you add credits.
        </p>
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[12px] text-(--muted-foreground-1)">Balance</div>
          <div className={`text-2xl font-semibold tabular-nums ${billing.exhausted ? "text-rose-600 dark:text-rose-400" : "text-(--fg)"}`}>{usd(billing.balanceUsd)}</div>
          <div className="text-[12px] tabular-nums text-(--muted-foreground-1)">
            {usd(billing.creditedUsd)} added · {usd(billing.spentUsd)} used{billing.since !== null ? ` since ${day(billing.since)}` : ""}
            {billing.pendingUsd > 0 ? ` · ${usd(billing.pendingUsd)} in flight` : ""}
          </div>
        </div>
        {canManage ? <button type="button" className={viewButtonClass} disabled={!billing.hasCustomer || busy !== null} onClick={() => go("portal")}
          title={billing.hasCustomer ? undefined : "Available after your first top-up"}>
          {busy === "portal" ? "Opening Stripe…" : "Manage billing"}
        </button> : null}
      </div>

      {billing.plan !== undefined ? (
        <PlanSection plan={billing.plan} canManage={canManage} paths={{ sessionId, sessionApiAvailable, workspaceId }} onChanged={onChanged} />
      ) : null}

      {canManage ? <fieldset className="flex flex-col gap-2 border-t border-(--border-1) pt-3">
        <legend className="text-xs font-semibold text-(--fg)">Add credits</legend>
        <div className="flex flex-wrap items-center gap-2">
          {PRESETS.map((preset) => (
            <button key={preset} type="button" aria-pressed={amount === String(preset)} onClick={() => setAmount(String(preset))}
              className={`${viewButtonClass} min-w-16 tabular-nums ${amount === String(preset) ? "border-zinc-900 dark:border-zinc-100" : ""}`}>
              ${preset}
            </button>
          ))}
          <label className="flex min-h-11 items-center gap-1.5 rounded-lg border border-(--border-1) px-3 text-[13px] text-(--muted-foreground-1) focus-within:border-(--border-3)">
            $
            <input aria-label="Custom amount in dollars" inputMode="numeric" value={amount} onChange={(event) => setAmount(event.target.value.replace(/[^0-9]/g, ""))}
              className="w-16 bg-transparent tabular-nums text-(--fg) focus:outline-hidden focus:ring-1 focus:ring-(--ring)" />
          </label>
          <button type="button" className={`${viewButtonClass} bg-(--primary) text-(--primary-text) hover:bg-(--button-primary-hover)`} disabled={!amountValid || busy !== null} onClick={() => go("checkout")}>
            {busy === "checkout" ? "Opening checkout…" : amountValid ? `Add $${parsed}` : "Add credits"}
          </button>
        </div>
        <p className="text-[12px] text-(--muted-foreground-1)">
          Whole dollars from {usd(billing.limits.minUsd)} to {usd(billing.limits.maxUsd)}. Credits cover computer time and models this deployment pays for; your own provider keys and plan subscriptions aren&apos;t charged.
        </p>
        {error !== null ? <p className="text-[12px] text-rose-600 dark:text-rose-400">Couldn&apos;t open Stripe: {error}</p> : null}
      </fieldset> : <p className="border-t border-(--border-1) pt-3 text-[12px] text-(--muted-foreground-1)">Only workspace owners and admins can add credits or manage billing.</p>}

      {billing.topUps.length > 0 ? (
        <div className="border-t border-(--border-1) pt-3">
          <p className="text-xs font-medium text-(--muted-foreground-1)">Recent top-ups</p>
          <ul className="mt-2 flex flex-col">
            {billing.topUps.map((topUp) => (
              <li key={topUp.id} className="flex items-center justify-between gap-3 border-b border-(--border-1) py-2 last:border-b-0">
                <span className="text-[12px] tabular-nums text-(--fg)">{usd(topUp.amountUsd)} · {day(topUp.createdAt)}</span>
                <ToneChip tone={TOP_UP_TONE[topUp.status]} label={TOP_UP_LABEL[topUp.status]} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

interface BillingPaths { sessionId: string; sessionApiAvailable: boolean; workspaceId: string | null }

function PlanSection({ plan, canManage, paths, onChanged }: { plan: WorkspacePlan | null; canManage: boolean; paths: BillingPaths; onChanged: () => void }): JSX.Element {
  const [busy, setBusy] = useState<"trial" | PaidWorkspacePlanId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const livePaid = plan !== null && plan.plan !== "trial" && (plan.status === "active" || plan.status === "past_due");

  const fail = (reason: unknown): void => {
    setError(reason instanceof Error ? reason.message : String(reason));
    setBusy(null);
  };
  const startTrial = (): void => {
    setBusy("trial");
    setError(null);
    void startWorkspacePlanTrial(paths.sessionId, paths.sessionApiAvailable, paths.workspaceId)
      .then(() => {
        setBusy(null);
        onChanged();
      })
      .catch(fail);
  };
  const choose = (id: PaidWorkspacePlanId): void => {
    setBusy(id);
    setError(null);
    void startWorkspacePlanCheckout(id, paths.sessionId, paths.sessionApiAvailable, paths.workspaceId)
      .then((url) => window.location.assign(url))
      .catch(fail);
  };

  return (
    <div className="flex flex-col gap-2 border-t border-(--border-1) pt-3">
      <p className="text-xs font-semibold text-(--fg)">Plan</p>
      {plan === null ? (
        <p className="text-[12px] text-(--muted-foreground-1)">This workspace has no plan yet. Plans are per organization, not per person.</p>
      ) : (
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-(--fg)">{WORKSPACE_PLANS[plan.plan].name}</span>
            <ToneChip tone={PLAN_STATUS_TONE[plan.status]} label={PLAN_STATUS_LABEL[plan.status]} />
          </div>
          <p className="text-[12px] tabular-nums text-(--muted-foreground-1)">
            Up to {plan.maxPeople} people · {usd(plan.monthlyCreditUsd)} credits {plan.plan === "trial" ? "included" : "each month"}
            {plan.periodEnd !== null ? ` · ${PLAN_PERIOD_LABEL[plan.status]} ${day(plan.periodEnd)}` : ""}
          </p>
        </div>
      )}

      {canManage && plan === null ? (
        <div>
          <button type="button" className={viewButtonClass} disabled={busy !== null} onClick={startTrial}>
            {busy === "trial" ? "Starting trial…" : `Start ${WORKSPACE_TRIAL_DAYS}-day trial`}
          </button>
        </div>
      ) : null}

      {canManage && !livePaid ? (
        <ul className="grid gap-2 sm:grid-cols-3">
          {PAID_PLANS.map((id) => {
            const option = WORKSPACE_PLANS[id];
            return (
              <li key={id} className="flex flex-col gap-2 rounded-lg border border-(--border-1) p-3">
                <div>
                  <div className="text-xs font-semibold text-(--fg)">{option.name}</div>
                  <div className="text-[12px] tabular-nums text-(--fg)">${option.priceUsd}/month</div>
                  <div className="text-[12px] tabular-nums text-(--muted-foreground-1)">${option.creditUsd} credits each month · up to {option.maxPeople} people</div>
                </div>
                <button type="button" className={viewButtonClass} disabled={busy !== null} onClick={() => choose(id)}>
                  {busy === id ? "Opening checkout…" : `Choose ${option.name}`}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {canManage && livePaid ? <p className="text-[12px] text-(--muted-foreground-1)">To change or cancel your plan, use Manage billing.</p> : null}
      {error !== null ? <p className="text-[12px] text-rose-600 dark:text-rose-400">Couldn&apos;t update the plan: {error}</p> : null}
    </div>
  );
}

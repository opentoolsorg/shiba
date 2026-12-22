/**
 * Spend breakdown — where a workspace's money went over the last 7, 30 or
 * 90 days, by person, employee, thread, automation and model. Amounts come
 * from the credit ledger when prepaid credits are on, otherwise from the
 * viewer's own retained runs. The Worker decides who may see whose spend.
 */
import { useState, type JSX } from "react";
import { USAGE_BREAKDOWN_DEFAULT_PERIOD, USAGE_BREAKDOWN_PERIODS, type UsageBreakdown, type UsageBreakdownPeriod, type UsageBreakdownRow } from "@shiba/shared";
import { LoadErrorState } from "./LoadErrorState";
import { ViewEmpty, viewButtonClass } from "./ui/ViewChrome";
import { useUsageBreakdown } from "../live-status";

const usd = (n: number): string => (n > 0 && n < 0.01 ? "<$0.01" : `$${n.toFixed(2)}`);

const DIMENSIONS: { key: keyof Pick<UsageBreakdown, "byPerson" | "byEmployee" | "byThread" | "byAutomation" | "byModel">; title: string }[] = [
  { key: "byPerson", title: "By person" },
  { key: "byEmployee", title: "By employee" },
  { key: "byThread", title: "By thread" },
  { key: "byAutomation", title: "By automation" },
  { key: "byModel", title: "By model" },
];

export function UsageBreakdownCard({ sessionId, sessionApiAvailable, workspaceId = null }: { sessionId: string; sessionApiAvailable: boolean; workspaceId?: string | null }): JSX.Element | null {
  const [days, setDays] = useState<UsageBreakdownPeriod>(USAGE_BREAKDOWN_DEFAULT_PERIOD);
  const result = useUsageBreakdown(sessionId, sessionApiAvailable, days, workspaceId);
  return (
    <section aria-labelledby="usage-breakdown-title" className="rounded-xl border border-(--border-1) bg-(--card) overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-(--border-1) px-4 py-3">
        <div>
          <h3 id="usage-breakdown-title" className="text-xs font-semibold text-(--fg)">Spend breakdown</h3>
          <p className="text-[12px] text-(--muted-foreground-1)">Where the money went, by who and what used it.</p>
        </div>
        <fieldset aria-label="Period" className="m-0 flex items-center gap-1.5 border-0 p-0">
          {USAGE_BREAKDOWN_PERIODS.map((period) => (
            <button key={period} type="button" aria-pressed={days === period} onClick={() => setDays(period)}
              className={`${viewButtonClass} tabular-nums ${days === period ? "border-zinc-900 dark:border-zinc-100" : ""}`}>
              {period} days
            </button>
          ))}
        </fieldset>
      </header>
      {result.state.kind === "loading" ? (
        <p className="px-4 py-4 text-[12px] text-(--muted-foreground-1)">Loading spend…</p>
      ) : result.state.kind === "error" ? (
        <div className="px-4 py-3"><LoadErrorState message="The spend did not load." onRetry={result.reload} /></div>
      ) : result.state.data.breakdown ? (
        <BreakdownBody breakdown={result.state.data.breakdown} />
      ) : (
        <p className="px-4 py-4 text-[12px] text-(--muted-foreground-1)">{result.state.data.reason ?? "Spend isn't available here."}</p>
      )}
    </section>
  );
}

function BreakdownBody({ breakdown }: { breakdown: UsageBreakdown }): JSX.Element {
  const note = breakdown.source === "runs"
    ? "From your retained runs: reported model cost plus computer time. Prepaid credits are off."
    : breakdown.visibility === "self" && breakdown.scope === "team"
      ? "Only your own spend is shown. Workspace owners and admins see everyone's."
      : "From the credit ledger, so it matches what was taken from the balance.";
  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      <div>
        <div className="text-[12px] text-(--muted-foreground-1)">Last {breakdown.periodDays} days</div>
        <div className="text-2xl font-semibold tabular-nums text-(--fg)">{usd(breakdown.totalUsd)}</div>
        <div className="text-[12px] tabular-nums text-(--muted-foreground-1)">
          {breakdown.runs} charge{breakdown.runs === 1 ? "" : "s"} · {note}
        </div>
      </div>
      {breakdown.runs === 0 ? (
        <ViewEmpty>No spend in this period</ViewEmpty>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {DIMENSIONS.map(({ key, title }) => <DimensionTable key={key} title={title} rows={breakdown[key]} />)}
        </div>
      )}
    </div>
  );
}

function DimensionTable({ title, rows }: { title: string; rows: UsageBreakdownRow[] }): JSX.Element {
  const max = Math.max(0.000001, ...rows.map((row) => row.costUsd));
  return (
    <div className="border-t border-(--border-1) pt-3">
      <h4 className="text-xs font-medium text-(--muted-foreground-1)">{title}</h4>
      <ul className="mt-2 flex flex-col">
        {rows.map((row) => (
          <li key={`${row.key ?? "none"}:${row.label}`} className="flex min-h-10 items-center gap-3 border-b border-(--border-1) py-1 last:border-b-0">
            <span className="w-40 shrink-0 truncate text-[12px] text-(--fg)" title={row.key ?? row.label}>{row.label}</span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-(--panel)" aria-hidden="true">
              <div className="h-full rounded-full bg-(--fg)" style={{ width: `${Math.round((row.costUsd / max) * 100)}%` }} />
            </div>
            <span className="w-20 shrink-0 text-right font-mono text-[12px] tabular-nums text-(--fg)">{usd(row.costUsd)}</span>
            <span className="w-12 shrink-0 text-right font-mono text-[12px] tabular-nums text-(--muted-foreground-1)">{row.runs}×</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

import type { JSX } from "react";
import type { UsageDayWire, UsageReportWire } from "../../live-status";
import { ToneChip } from "../ToneChip";
import { UsageBreakdownCard } from "../UsageBreakdownCard";
import { ReadBoundary, SettingsCard, SettingsFacts, SettingsNote, SettingsPageFrame } from "./SettingsPageChrome";
import { readSettingsJson, useSettingsRead } from "./settings-read";
import { formatUsd } from "./BillingSettings";

const NOT_REPORTED = "Not reported";
const RECENT_DAYS = 14;

async function readUsage(signal: AbortSignal): Promise<UsageReportWire> {
  const body = (await readSettingsJson("/api/usage", undefined, signal)) as Partial<UsageReportWire> | null;
  return { generatedAt: 0, timezone: "UTC", budgetUsd: null, ...body, days: Array.isArray(body?.days) ? body.days : [] };
}

function reportedSum(days: readonly UsageDayWire[], pick: (day: UsageDayWire) => number | undefined): number | null {
  const values = days.map(pick).filter((value): value is number => typeof value === "number");
  return values.length === 0 ? null : values.reduce((total, value) => total + value, 0);
}

const count = (value: number | undefined | null): string => (typeof value === "number" ? value.toLocaleString() : NOT_REPORTED);
const cost = (value: number | undefined | null): string => (typeof value === "number" ? formatUsd(value) : NOT_REPORTED);

function PersonalUsage(): JSX.Element {
  const { state, reload } = useSettingsRead(readUsage, "personal", "settings-usage");
  return (
    <ReadBoundary state={state} onRetry={reload} what="Usage">
      {(report) => {
        const days = [...report.days].sort((a, b) => b.date.localeCompare(a.date));
        const recent = days.slice(0, RECENT_DAYS);
        const budget = report.budget;
        return (
          <>
            <SettingsCard title={recent.length === 0 ? "Totals" : `Totals, last ${recent.length} ${recent.length === 1 ? "day" : "days"}`}>
              {recent.length === 0 ? (
                <p className="px-4 py-4 text-xs text-(--muted-foreground-1)">No runs have been recorded.</p>
              ) : (
                <SettingsFacts
                  facts={[
                    { label: "Runs", value: recent.reduce((total, day) => total + day.runs, 0).toLocaleString() },
                    { label: "Input tokens", value: count(reportedSum(recent, (day) => day.inputTokens)) },
                    { label: "Output tokens", value: count(reportedSum(recent, (day) => day.outputTokens)) },
                    { label: "Model cost", value: cost(reportedSum(recent, (day) => day.costUsd)) },
                  ]}
                />
              )}
            </SettingsCard>
            {recent.length > 0 ? (
              <SettingsCard title="By day">
                <ul className="m-0 flex list-none flex-col p-0">
                  {recent.map((day) => (
                    <li key={day.date} className="grid grid-cols-2 gap-x-4 gap-y-1 border-b border-(--border-1) px-4 py-3 text-xs last:border-b-0 sm:grid-cols-5">
                      <span className="font-medium tabular-nums text-(--fg)">{day.date}</span>
                      <span className="tabular-nums text-(--muted-foreground-1)">{day.runs.toLocaleString()} {day.runs === 1 ? "run" : "runs"}</span>
                      <span className="tabular-nums text-(--muted-foreground-1)">In {count(day.inputTokens)}</span>
                      <span className="tabular-nums text-(--muted-foreground-1)">Out {count(day.outputTokens)}</span>
                      <span className="tabular-nums text-(--muted-foreground-1)">{cost(day.costUsd)}</span>
                    </li>
                  ))}
                </ul>
              </SettingsCard>
            ) : null}
            {budget ? (
              <SettingsCard title="Spending limits" aside={budget.blocked ? <ToneChip tone="danger" label="Limit reached" /> : <ToneChip tone="ok" label="Within limits" />}>
                <SettingsFacts
                  facts={[
                    { label: "Today", value: `${formatUsd(budget.today.totalUsd)} of ${budget.today.limitUsd === null ? "no limit" : formatUsd(budget.today.limitUsd)}` },
                    { label: "This month", value: `${formatUsd(budget.month.totalUsd)} of ${budget.month.limitUsd === null ? "no limit" : formatUsd(budget.month.limitUsd)}` },
                    { label: "Per run", value: budget.policy.perRunLimitUsd === null ? "No limit" : formatUsd(budget.policy.perRunLimitUsd) },
                    { label: "When a limit is reached", value: budget.policy.onExceed === "stop" ? "Stop new runs" : "Ask first" },
                  ]}
                />
              </SettingsCard>
            ) : null}
            <SettingsNote>A figure a run did not report shows as {NOT_REPORTED.toLowerCase()}, never as zero. Totals add only the days that reported the figure.</SettingsNote>
          </>
        );
      }}
    </ReadBoundary>
  );
}

export function UsageSettings({ workspaceId }: { workspaceId?: string }): JSX.Element {
  return (
    <SettingsPageFrame title="Usage" description="Runs, tokens and model cost the deployment recorded.">
      {workspaceId ? (
        <>
          <h2 className="sr-only">Credit spend</h2>
          <UsageBreakdownCard sessionId="" sessionApiAvailable={false} workspaceId={workspaceId} />
          <SettingsNote>Daily token counts are kept per person, so a team workspace shows its credit spend here and its balance on the Billing page.</SettingsNote>
        </>
      ) : (
        <>
          <PersonalUsage />
          <h2 className="sr-only">Credit spend</h2>
          <UsageBreakdownCard sessionId="" sessionApiAvailable={false} />
        </>
      )}
    </SettingsPageFrame>
  );
}

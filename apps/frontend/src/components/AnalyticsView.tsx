/**
 * AnalyticsView — Costs-style usage page over the retained run registry
 * (`GET /api/runs` → DelegatedRun[]). Every metric is computed from fields
 * that actually exist on the run record; anything the backend does not
 * track (token counts, USD cost) is an honest empty state, never fabricated.
 *
 * Restyled into main card: 48px header with breadcrumb "Scope > Insights > Usage",
 * neutral cards, and preserved details/empty states.
 */
import { useCallback, useMemo, useState, type JSX } from "react";
import { ChevronRight, PanelLeft, Plus } from "lucide-react";
import { ViewEmpty, ViewGroup, viewButtonClass } from "./ui/ViewChrome";
import type { AppNavView } from "./AppNavRail";
import { LoadErrorState } from "./LoadErrorState";
import { ToneChip } from "./ToneChip";
import {
  putUsageBudgetPolicy,
  useUsageReport,
  type UsageBudgetWire,
  type UsageDayWire,
  type UsageGroupWire,
  type UsageReportWire,
} from "../live-status";
import { formatRunUsageLine } from "./RunUsageSummary";
import { WorkspaceBillingCard } from "./WorkspaceBillingCard";
import type { RetainedRun } from "../types";
import {
  ERROR_FAMILY_STATUSES,
  formatTimeAgo,
  parseRepoName,
  statusChipClass,
  statusLabel,
} from "../ui-helpers";
import { MainCard, type Scope } from "./ui/ContextPanel";

type TableRun = Pick<RetainedRun, "runId" | "task" | "repoUrl" | "status" | "route" | "runtime" | "createdAt" | "updatedAt" | "usage" | "pullUrl">;
const MAX_TABLE_RUNS = 50;

function isTerminal(status: string): boolean {
  return status === "completed" || ERROR_FAMILY_STATUSES.has(status);
}

function runDurationMs(run: TableRun): number | null {
  if (!isTerminal(run.status) || run.createdAt <= 0 || run.updatedAt <= run.createdAt) return null;
  return run.updatedAt - run.createdAt;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return "<1s";
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

function MetricCard({ label, value, sub }: { label: string; value: string; sub: string }): JSX.Element {
  return (
    <div className="rounded-xl border border-[#e4e4e7] bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
      <p className="text-[11px] font-medium uppercase tracking-wider text-[#71717a] dark:text-zinc-400">{label}</p>
      <p className="mt-1.5 text-2xl font-semibold tabular-nums text-[#0a0a0a] dark:text-zinc-100">{value}</p>
      <p className="mt-1 text-[12px] text-[#71717a] dark:text-zinc-400">{sub}</p>
    </div>
  );
}

/** Count breakdown rendered as labeled meter rows (no chart lib in this repo). */
function BreakdownCard({
  title,
  hint,
  rows,
  empty,
}: {
  title: string;
  hint: string;
  rows: { label: string; count: number }[];
  empty: string;
}): JSX.Element {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return (
    <section className="rounded-xl border border-[#e4e4e7] bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/40">
      <ViewGroup title={title} count={rows.reduce((sum, row) => sum + row.count, 0)}>
        <p className="px-3 pb-3 text-xs text-[#71717a] dark:text-zinc-400">{hint}</p>
        {rows.length === 0 ? (
          <ViewEmpty>{empty}</ViewEmpty>
        ) : (
          <div className="flex flex-col gap-2 px-3 py-2">
            {rows.map((row) => (
              <div key={row.label} className="flex min-h-10 items-center gap-3 border-b border-[#e4e4e7] dark:border-zinc-800/80 last:border-b-0 py-1">
                <span className="w-36 shrink-0 truncate font-mono text-[11px] text-[#0a0a0a] dark:text-zinc-200" title={row.label}>
                  {row.label}
                </span>
                <div className="h-2 flex-1 rounded-full bg-[#f4f4f5] dark:bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-zinc-900 dark:bg-zinc-100"
                    style={{ width: `${Math.round((row.count / max) * 100)}%` }}
                  />
                </div>
                <span className="w-10 shrink-0 text-right font-mono text-[11px] text-[#71717a] dark:text-zinc-400">{row.count}</span>
              </div>
            ))}
          </div>
        )}
      </ViewGroup>
    </section>
  );
}

function countsBy(runs: RetainedRun[], key: (run: RetainedRun) => string): { label: string; count: number }[] {
  const map = new Map<string, number>();
  for (const run of runs) {
    const label = key(run);
    map.set(label, (map.get(label) ?? 0) + 1);
  }
  return [...map.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
}

export function AnalyticsView({
  runs,
  selectedRun,
  error,
  onNavigate,
  onOpenSettings,
  sessionId,
  sessionApiAvailable,
  scope = "personal",
  sidebarCollapsed = false,
  onToggleSidebar,
  className = "",
}: {
  runs: RetainedRun[];
  selectedRun?: TableRun;
  error?: string | null;
  onNavigate?: (view: AppNavView) => void;
  onOpenSettings?: (section: "deployment") => void;
  sessionId: string;
  sessionApiAvailable: boolean;
  scope?: Scope;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  className?: string;
}): JSX.Element {
  const scopeLabel = scope === "workspace" ? "Workspace" : "Personal";

  const stats = useMemo(() => {
    const terminal = runs.filter((run) => isTerminal(run.status));
    const completed = runs.filter((run) => run.status === "completed");
    const failed = runs.filter((run) => ERROR_FAMILY_STATUSES.has(run.status));
    const active = runs.filter((run) => run.status === "pending" || run.status === "running");
    const durations = runs.map(runDurationMs).filter((ms): ms is number => ms !== null);
    const avg = durations.length > 0 ? durations.reduce((sum, ms) => sum + ms, 0) / durations.length : null;
    const prs = runs.filter((run) => typeof run.pullUrl === "string" && run.pullUrl !== "");
    return {
      total: runs.length,
      terminal: terminal.length,
      completed: completed.length,
      failed: failed.length,
      active: active.length,
      avgDurationMs: avg,
      prs: prs.length,
    };
  }, [runs]);

  const byHarness = useMemo(
    () => countsBy(runs, (run) => run.route?.harness ?? "not recorded"),
    [runs],
  );
  const byModel = useMemo(
    () => countsBy(runs, (run) => run.route?.modelId ?? "not recorded"),
    [runs],
  );
  const byRuntime = useMemo(
    () => countsBy(runs, (run) => run.runtime ?? "sandbox"),
    [runs],
  );
  const byRepo = useMemo(
    () => countsBy(runs, (run) => parseRepoName(run.repoUrl)).slice(0, 6),
    [runs],
  );

  const { tableRuns, tableRunCount } = useMemo(() => {
    const recent = [...runs].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_TABLE_RUNS);
    if (!selectedRun || recent.some((run) => run.runId === selectedRun.runId)) {
      return { tableRuns: recent, tableRunCount: runs.length };
    }
    const retained = runs.some((run) => run.runId === selectedRun.runId);
    return {
      tableRuns: [selectedRun, ...recent.slice(0, MAX_TABLE_RUNS - 1)],
      tableRunCount: retained ? runs.length : runs.length + 1,
    };
  }, [runs, selectedRun]);
  const focusSelectedRun = useCallback((row: HTMLTableRowElement | null) => {
    row?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: "nearest" });
  }, []);

  return (
    <MainCard className={className}>
      {/* 48px Header */}
      <header className="flex h-12 min-h-[48px] shrink-0 items-center justify-between border-b border-[#e4e4e7] px-4 select-none dark:border-zinc-800">
        <div className="flex items-center gap-2.5 min-w-0">
          {onToggleSidebar ? (
            <button
              type="button"
              onClick={onToggleSidebar}
              aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!sidebarCollapsed}
              className="flex size-7 items-center justify-center rounded-md text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#0a0a0a] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <PanelLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}

          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 min-w-0">
            <ol className="flex items-center gap-1.5 min-w-0">
              <li className="flex items-center gap-1.5 min-w-0">
                <span className="text-[14px] text-[#71717a] dark:text-zinc-400 truncate">{scopeLabel}</span>
              </li>
              <li className="flex items-center gap-1.5 min-w-0">
                <ChevronRight className="size-3.5 text-[#71717a] dark:text-zinc-500 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                <span className="text-[14px] text-[#71717a] dark:text-zinc-400 truncate">Insights</span>
              </li>
              <li className="flex items-center gap-1.5 min-w-0">
                <ChevronRight className="size-3.5 text-[#71717a] dark:text-zinc-500 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                <h1 className="text-[14px] font-medium text-[#0a0a0a] dark:text-zinc-100 truncate" aria-current="page">
                  Usage
                </h1>
              </li>
            </ol>
            <span className="ml-2 rounded-full bg-[#f4f4f5] dark:bg-zinc-800 px-2 py-0.5 text-xs text-[#71717a] dark:text-zinc-400 tabular-nums">
              {runs.length} runs
            </span>
          </nav>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onNavigate ? (
            <button
              type="button"
              onClick={() => onNavigate("tasks")}
              aria-label="New task"
              className="flex h-8 items-center gap-1.5 rounded-lg bg-[#e4e4e7] px-2.5 text-[13px] font-medium text-[#0a0a0a] transition-colors hover:bg-[#d4d4d8] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
            >
              <Plus className="size-3.5" strokeWidth={2} aria-hidden="true" />
              <span>New task</span>
            </button>
          ) : null}
        </div>
      </header>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 lg:p-6 min-h-0 text-[#0a0a0a] dark:text-zinc-100">
        <div className="max-w-6xl mx-auto flex flex-col gap-6">
          {error ? <LoadErrorState message={error} onRetry={() => window.location.reload()} /> : null}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <MetricCard label="Total runs" value={String(stats.total)} sub="Retained runs" />
            <MetricCard
              label="Completed"
              value={String(stats.completed)}
              sub={stats.terminal > 0 ? `${Math.round((stats.completed / stats.terminal) * 100)}% of terminal runs` : "No terminal runs yet"}
            />
            <MetricCard
              label="Error family"
              value={String(stats.failed)}
              sub={stats.terminal > 0 ? `${Math.round((stats.failed / stats.terminal) * 100)}% of terminal runs` : "error · aborted · cancelled · unknown"}
            />
            <MetricCard label="Active now" value={String(stats.active)} sub="Pending + running" />
            <MetricCard
              label="Avg duration"
              value={stats.avgDurationMs !== null ? formatDuration(stats.avgDurationMs) : "—"}
              sub="Finished runs only"
            />
            <MetricCard label="PRs opened" value={String(stats.prs)} sub="Runs with a PR link" />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <BreakdownCard
              title="Runs by harness"
              hint="Recorded harness; older runs may not include one"
              rows={byHarness}
              empty="No runs yet"
            />
            <BreakdownCard
              title="Runs by model"
              hint="Model selected at approval"
              rows={byModel}
              empty="No runs yet"
            />
            <BreakdownCard
              title="Runtime"
              hint="Sandbox and local runs"
              rows={byRuntime}
              empty="No runs yet"
            />
            <BreakdownCard
              title="Top repositories"
              hint="By run count across the registry"
              rows={byRepo}
              empty="No runs yet"
            />
          </div>

          <UsageSection sessionId={sessionId} sessionApiAvailable={sessionApiAvailable} onOpenSettings={onOpenSettings} />

          <WorkspaceBillingCard sessionId={sessionId} sessionApiAvailable={sessionApiAvailable} />

          <section className="rounded-xl border border-[#e4e4e7] bg-white overflow-hidden dark:border-zinc-800 dark:bg-zinc-900/40">
            <header className="flex items-center justify-between gap-3 border-b border-[#e4e4e7] px-4 py-3 dark:border-zinc-800">
              <div>
                <h3 className="text-xs font-semibold text-[#0a0a0a] dark:text-zinc-100">Runs</h3>
                <p className="text-[11px] text-[#71717a] dark:text-zinc-400">
                  {tableRuns.length === tableRunCount
                    ? `${tableRunCount} run${tableRunCount === 1 ? "" : "s"}`
                    : `Showing ${tableRuns.length} of ${tableRunCount}`}
                </p>
              </div>
            </header>
            {tableRuns.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <ViewEmpty>No runs yet</ViewEmpty>
                {onNavigate ? (
                  <button
                    type="button"
                    onClick={() => onNavigate("tasks")}
                    className={viewButtonClass}
                  >
                    New task
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#e4e4e7] text-xs font-medium text-[#71717a] dark:border-zinc-800 dark:text-zinc-400">
                      <th className="px-4 py-2 font-semibold">Run</th>
                      <th className="px-4 py-2 font-semibold">Repository</th>
                      <th className="px-4 py-2 font-semibold">Status</th>
                      <th className="px-4 py-2 font-semibold">Harness</th>
                      <th className="px-4 py-2 font-semibold">Runtime</th>
                      <th className="px-4 py-2 font-semibold">Duration</th>
                      <th className="px-4 py-2 font-semibold">Usage</th>
                      <th className="px-4 py-2 font-semibold">Created</th>
                      <th className="px-4 py-2 font-semibold">PR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tableRuns.map((run) => {
                      const duration = runDurationMs(run);
                      const selected = run.runId === selectedRun?.runId;
                      return (
                        <tr
                          key={run.runId}
                          ref={selected ? focusSelectedRun : undefined}
                          tabIndex={selected ? -1 : undefined}
                          aria-current={selected ? "true" : undefined}
                          className="h-11 border-b border-[#e4e4e7] last:border-b-0 hover:bg-[#f4f4f5] dark:border-zinc-800 dark:hover:bg-zinc-800/40 aria-[current=true]:bg-[var(--surface-muted)] focus:outline-2 focus:-outline-offset-2 focus:outline-[var(--ring)]"
                        >
                          <td className="px-4 py-2">
                            <div className="font-mono text-[11px] text-[#0a0a0a] dark:text-zinc-100">{run.runId.slice(0, 8)}</div>
                            <div className="max-w-56 truncate text-[11px] text-[#71717a] dark:text-zinc-400" title={run.task}>
                              {run.task}
                            </div>
                          </td>
                          <td className="px-4 py-2 font-mono text-[11px] text-[#71717a] dark:text-zinc-400">{parseRepoName(run.repoUrl)}</td>
                          <td className="px-4 py-2">
                            <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium ${statusChipClass(run.status)}`}>
                              {statusLabel(run.status)}
                            </span>
                          </td>
                          <td className="px-4 py-2 font-mono text-[11px] text-[#71717a] dark:text-zinc-400">{run.route?.harness ?? "—"}</td>
                          <td className="px-4 py-2 font-mono text-[11px] text-[#71717a] dark:text-zinc-400">{run.runtime ?? "sandbox"}</td>
                          <td className="px-4 py-2 font-mono text-[11px] text-[#71717a] dark:text-zinc-400">
                            {duration !== null ? formatDuration(duration) : run.status === "running" || run.status === "pending" ? "in flight" : "—"}
                          </td>
                          <td className="px-4 py-2 font-mono text-[11px] text-[#71717a] dark:text-zinc-400" data-testid="run-usage-cell">
                            {formatRunUsageLine(run) ?? "—"}
                          </td>
                          <td className="px-4 py-2 font-mono text-[11px] text-[#71717a] dark:text-zinc-400">{formatTimeAgo(run.createdAt)}</td>
                          <td className="px-4 py-2">
                            {run.pullUrl ? (
                              <a
                                href={run.pullUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex min-h-8 items-center rounded px-2 text-xs font-medium text-[#0a0a0a] dark:text-zinc-100 underline underline-offset-4"
                              >
                                Open PR
                              </a>
                            ) : (
                              <span className="font-mono text-[11px] text-[#71717a] dark:text-zinc-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <p className="text-[11px] text-[#71717a] dark:text-zinc-400">
            Statuses roll up the registry vocabulary — <ToneChip tone="ok" label="completed" /> counts toward the
            success rate; error, aborted, cancelled, and unknown count toward the error family.
          </p>
        </div>
      </div>
    </MainCard>
  );
}

/** Compact token count — an absent field renders "—", never a fabricated zero. */
function tokenCount(n: number | undefined): string {
  return n === undefined
    ? "—"
    : new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

function usdCost(n: number | undefined): string {
  if (n === undefined) return "—";
  return `$${n > 0 && n < 0.01 ? n.toFixed(4) : n.toFixed(2)}`;
}

function tokenTotalLabel(input: number | undefined, output: number | undefined): string {
  const parts: string[] = [];
  if (input !== undefined) parts.push(`${tokenCount(input)} in`);
  if (output !== undefined) parts.push(`${tokenCount(output)} out`);
  return parts.length > 0 ? parts.join(" / ") : "—";
}

/** Sum a day's worth of reports; a field appears only if some day carried it. */
function usageTotals(days: UsageDayWire[]): { inputTokens?: number; outputTokens?: number; costUsd?: number } {
  const totals: { inputTokens?: number; outputTokens?: number; costUsd?: number } = {};
  for (const day of days) {
    if (day.inputTokens !== undefined) totals.inputTokens = (totals.inputTokens ?? 0) + day.inputTokens;
    if (day.outputTokens !== undefined) totals.outputTokens = (totals.outputTokens ?? 0) + day.outputTokens;
    if (day.costUsd !== undefined) totals.costUsd = (totals.costUsd ?? 0) + day.costUsd;
  }
  return totals;
}

/** Merge per-day groups across the window into one row per harness/provider/role. */
function mergeUsageGroups(days: UsageDayWire[]): UsageGroupWire[] {
  const merged = new Map<string, UsageGroupWire>();
  for (const day of days) {
    for (const group of day.groups) {
      const key = `${group.harness ?? ""}${group.provider ?? ""}${group.role ?? ""}`;
      const row = merged.get(key) ?? {
        harness: group.harness,
        provider: group.provider,
        role: group.role,
        runs: 0,
      };
      row.runs += group.runs;
      if (group.inputTokens !== undefined) row.inputTokens = (row.inputTokens ?? 0) + group.inputTokens;
      if (group.outputTokens !== undefined) row.outputTokens = (row.outputTokens ?? 0) + group.outputTokens;
      if (group.costUsd !== undefined) row.costUsd = (row.costUsd ?? 0) + group.costUsd;
      merged.set(key, row);
    }
  }
  return [...merged.values()].sort((a, b) => (b.inputTokens ?? 0) - (a.inputTokens ?? 0));
}

/**
 * Token usage & budget — the daily aggregates `GET /api/usage` computes over
 * the retained run store. Buckets are UTC days (the wire says so); every
 * number is only what a harness stream reported, so a run that never emits
 * usage contributes nothing and a field that no run reported stays "—".
 */
function UsageSection({
  sessionId,
  sessionApiAvailable,
  onOpenSettings,
}: {
  sessionId: string;
  sessionApiAvailable: boolean;
  onOpenSettings?: (section: "deployment") => void;
}): JSX.Element {
  const usage = useUsageReport(sessionId, sessionApiAvailable);
  return (
    <section className="rounded-xl border border-[#e4e4e7] bg-white overflow-hidden dark:border-zinc-800 dark:bg-zinc-900/40">
      <header className="flex items-center justify-between gap-3 border-b border-[#e4e4e7] px-4 py-3 dark:border-zinc-800">
        <div>
          <h3 className="text-xs font-semibold text-[#0a0a0a] dark:text-zinc-100">Token usage &amp; budget</h3>
          <p className="text-[11px] text-[#71717a] dark:text-zinc-400">
            Harness-reported usage by day, in UTC. Missing usage is not zero cost.
          </p>
        </div>
        {usage.state.kind === "data" || usage.state.kind === "error" ? (
          <button
            type="button"
            onClick={usage.reload}
            className={viewButtonClass}
          >
            Refresh
          </button>
        ) : null}
      </header>
      {usage.state.kind === "loading" ? (
        <div className="px-4 py-6 text-center text-xs text-[#71717a] dark:text-zinc-400">Loading usage…</div>
      ) : usage.state.kind === "error" ? (
        <div className="px-4 py-3">
          <LoadErrorState message={usage.state.message} onRetry={usage.reload} />
        </div>
      ) : (
        <UsageReportBody
          report={usage.state.data}
          sessionId={sessionId}
          sessionApiAvailable={sessionApiAvailable}
          onUsageSaved={usage.reload}
          onOpenSettings={onOpenSettings}
        />
      )}
    </section>
  );
}

function UsageReportBody({ report, sessionId, sessionApiAvailable, onUsageSaved, onOpenSettings }: { report: UsageReportWire; sessionId: string; sessionApiAvailable: boolean; onUsageSaved: () => void; onOpenSettings?: (section: "deployment") => void }): JSX.Element {
  const todayKey = new Date().toISOString().slice(0, 10);
  const weekStartKey = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const weekDays = report.days.filter((day) => day.date >= weekStartKey);
  const today = report.days.find((day) => day.date === todayKey);
  const week = usageTotals(weekDays);
  const groups = mergeUsageGroups(weekDays);
  const spentToday = today?.costUsd;
  const budget = report.budgetUsd;
  const spentPct =
    budget !== null && budget > 0 && spentToday !== undefined
      ? Math.min(100, (spentToday / budget) * 100)
      : 0;
  const weekComputeUsd = weekDays.reduce((sum, day) => sum + (day.computeCostUsd ?? 0), 0);

  if (report.days.length === 0 && report.budget === undefined) {
    return (
      <ViewEmpty>No token usage reported yet</ViewEmpty>
    );
  }

  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard
          label="Tokens · today"
          value={tokenTotalLabel(today?.inputTokens, today?.outputTokens)}
          sub={today !== undefined ? `${today.runs} run${today.runs === 1 ? "" : "s"} reported` : "Nothing reported today"}
        />
        <MetricCard
          label="Tokens · 7 days"
          value={tokenTotalLabel(week.inputTokens, week.outputTokens)}
          sub={`${weekDays.reduce((sum, day) => sum + day.runs, 0)} run${weekDays.reduce((sum, day) => sum + day.runs, 0) === 1 ? "" : "s"} reported`}
        />
        <MetricCard
          label="Cost · today"
          value={usdCost(today?.costUsd)}
          sub="Reported by the harness, not estimated"
        />
        <MetricCard
          label="Cost · 7 days"
          value={usdCost(week.costUsd)}
          sub="Reported by the harness, not estimated"
        />
      </div>

      {weekComputeUsd > 0 ? (
        <div className="rounded-xl border border-[#e4e4e7] bg-[#f4f4f5]/50 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-800/30">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-xs font-semibold text-[#0a0a0a] dark:text-zinc-100">Computer time · 7 days</span>
            <span className="font-mono text-[11px] text-[#71717a] dark:text-zinc-400">{usdCost(weekComputeUsd)}</span>
          </div>
          <p className="mt-1.5 text-[11px] text-[#71717a] dark:text-zinc-400">
            The cost of the cloud computers your runs used — an estimate based on machine size, reported while each machine runs.
          </p>
        </div>
      ) : null}

      {report.budget !== undefined ? <BudgetLimitsCard budget={report.budget} sessionId={sessionId} sessionApiAvailable={sessionApiAvailable} onSaved={onUsageSaved} /> : null}

      {budget !== null && report.budget === undefined ? (
        <div className="rounded-xl border border-[#e4e4e7] bg-[#f4f4f5]/50 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-800/30">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-xs font-semibold text-[#0a0a0a] dark:text-zinc-100">Daily budget</span>
            <span className="font-mono text-[11px] text-[#71717a] dark:text-zinc-400">
              {spentToday === undefined ? "no spend reported" : usdCost(spentToday)} of {usdCost(budget)}
            </span>
          </div>
          <div className="mt-2 h-2 rounded-full overflow-hidden bg-[#e4e4e7] dark:bg-zinc-700">
            <div
              className={`h-full rounded-full ${spentToday !== undefined && spentToday > budget ? "bg-rose-500" : "bg-zinc-900 dark:bg-zinc-100"}`}
              style={{ width: `${spentPct}%` }}
            />
          </div>
          <p className="mt-1.5 text-[11px] text-[#71717a] dark:text-zinc-400">
            USAGE_BUDGET_USD — today&apos;s reported cost against the configured daily budget.
            {onOpenSettings ? <>{" "}
              <button type="button" onClick={() => onOpenSettings("deployment")} className="font-medium text-[#0a0a0a] underline underline-offset-2 dark:text-zinc-100">Deployment settings</button>
            </> : null}
          </p>
        </div>
      ) : null}

      <div>
        <p className="text-xs font-medium text-[#71717a] dark:text-zinc-400">
          Per harness · last 7 days
        </p>
        <div className="mt-2 flex flex-col gap-2">
          {groups.length === 0 ? (
            <p className="text-xs text-[#71717a] dark:text-zinc-400">No usage in the last 7 days.</p>
          ) : (
            groups.map((group) => (
              <div
                key={`${group.harness ?? ""}/${group.provider ?? ""}/${group.role ?? ""}`}
                className="flex items-baseline justify-between gap-3 border-b border-[#e4e4e7] dark:border-zinc-800 pb-2 last:border-b-0"
              >
                <span className="font-mono text-[11px] text-[#0a0a0a] dark:text-zinc-200">
                  {group.harness ?? "not recorded"}
                  {group.provider !== null ? <span className="text-[#71717a] dark:text-zinc-400"> · {group.provider}</span> : null}
                  {group.role !== null ? <span className="text-[#71717a] dark:text-zinc-400"> · {group.role}</span> : null}
                </span>
                <span className="text-right font-mono text-[11px] text-[#71717a] dark:text-zinc-400">
                  {tokenTotalLabel(group.inputTokens, group.outputTokens)}
                  {group.costUsd !== undefined ? ` · ${usdCost(group.costUsd)}` : ""}
                  {` · ${group.runs} run${group.runs === 1 ? "" : "s"}`}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function budgetLimitLabel(limitUsd: number | null): string {
  return limitUsd === null ? "no limit" : usdCost(limitUsd);
}

function BudgetPeriodBar({
  label,
  spentUsd,
  limitUsd,
}: { label: string; spentUsd: number; limitUsd: number | null }): JSX.Element {
  const pct = limitUsd !== null && limitUsd > 0 ? Math.min(100, (spentUsd / limitUsd) * 100) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[11px] text-[#71717a] dark:text-zinc-400">{label}</span>
        <span className="font-mono text-[11px] text-[#71717a] dark:text-zinc-400">
          {usdCost(spentUsd)} of {budgetLimitLabel(limitUsd)}
        </span>
      </div>
      <div className="mt-1 h-2 rounded-full overflow-hidden bg-[#e4e4e7] dark:bg-zinc-700">
        <div
          className={`h-full rounded-full ${limitUsd !== null && spentUsd > limitUsd ? "bg-rose-500" : "bg-zinc-900 dark:bg-zinc-100"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

const budgetInputClass =
  "w-full rounded-md border border-[#e4e4e7] bg-transparent px-2 py-1.5 text-xs text-[#0a0a0a] placeholder:text-[#a1a1aa] focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:text-zinc-100 dark:placeholder:text-zinc-500";

/** Spending limits card: what was spent, what the limits are, and a form to change them. */
function BudgetLimitsCard({ budget, sessionId, sessionApiAvailable, onSaved }: { budget: UsageBudgetWire; sessionId: string; sessionApiAvailable: boolean; onSaved: () => void }): JSX.Element {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [daily, setDaily] = useState("");
  const [monthly, setMonthly] = useState("");
  const [perRun, setPerRun] = useState("");
  const [onExceed, setOnExceed] = useState<"stop" | "ask">("stop");

  const policy = budget.policy;
  const parseLimit = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (trimmed === "") return null;
    const n = Number(trimmed);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  const startEditing = (): void => {
    setDaily(policy.dailyLimitUsd?.toString() ?? "");
    setMonthly(policy.monthlyLimitUsd?.toString() ?? "");
    setPerRun(policy.perRunLimitUsd?.toString() ?? "");
    setOnExceed(policy.onExceed);
    setSaveError(null);
    setSaved(false);
    setEditing(true);
  };

  const save = (): void => {
    setSaving(true);
    setSaveError(null);
    void putUsageBudgetPolicy({
      dailyLimitUsd: parseLimit(daily),
      monthlyLimitUsd: parseLimit(monthly),
      perRunLimitUsd: parseLimit(perRun),
      onExceed,
    }, sessionId, sessionApiAvailable)
      .then(() => {
        setSaved(true);
        setEditing(false);
        onSaved();
      })
      .catch((error: unknown) => {
        setSaveError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => setSaving(false));
  };

  return (
    <div className="rounded-xl border border-[#e4e4e7] bg-[#f4f4f5]/50 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-800/30">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs font-semibold text-[#0a0a0a] dark:text-zinc-100">Spending limits</span>
        <button type="button" className={viewButtonClass} onClick={() => (editing ? setEditing(false) : startEditing())}>
          {editing ? "Cancel" : "Change"}
        </button>
      </div>

      {budget.blocked ? (
        <p className="mt-2 rounded-md bg-rose-500/10 px-3 py-2 text-[11px] font-medium text-rose-700 dark:text-rose-300">
          Spending limit reached — new runs are paused until tomorrow or until you raise the limit.
        </p>
      ) : null}

      <div className="mt-3 flex flex-col gap-3">
        <BudgetPeriodBar label="Today" spentUsd={budget.today.totalUsd} limitUsd={policy.dailyLimitUsd} />
        <BudgetPeriodBar label="This month" spentUsd={budget.month.totalUsd} limitUsd={policy.monthlyLimitUsd} />
        {policy.perRunLimitUsd !== null ? (
          <p className="text-[11px] text-[#71717a] dark:text-zinc-400">
            A single run may not cost more than {usdCost(policy.perRunLimitUsd)}.
          </p>
        ) : null}
        <p className="text-[11px] text-[#71717a] dark:text-zinc-400">
          When a run would go over a limit it {policy.onExceed === "stop" ? "stops" : "pauses and asks for your approval"} — this limit is enforced, not just shown.
        </p>
      </div>

      {editing ? (
        <div className="mt-3 flex flex-col gap-2 border-t border-[#e4e4e7] pt-3 dark:border-zinc-800">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="text-[11px] text-[#71717a] dark:text-zinc-400">
              Most to spend per day ($)
              <input className={budgetInputClass} inputMode="decimal" placeholder="No limit" value={daily} onChange={(e) => setDaily(e.target.value)} />
            </label>
            <label className="text-[11px] text-[#71717a] dark:text-zinc-400">
              Most to spend per month ($)
              <input className={budgetInputClass} inputMode="decimal" placeholder="No limit" value={monthly} onChange={(e) => setMonthly(e.target.value)} />
            </label>
            <label className="text-[11px] text-[#71717a] dark:text-zinc-400">
              Most for one run ($)
              <input className={budgetInputClass} inputMode="decimal" placeholder="No limit" value={perRun} onChange={(e) => setPerRun(e.target.value)} />
            </label>
          </div>
          <fieldset className="flex flex-wrap items-center gap-3">
            <legend className="sr-only">When a run would go over a limit</legend>
            <label className="flex items-center gap-1.5 text-[11px] text-[#0a0a0a] dark:text-zinc-200">
              <input type="radio" name="onExceed" checked={onExceed === "stop"} onChange={() => setOnExceed("stop")} />
              Stop it
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-[#0a0a0a] dark:text-zinc-200">
              <input type="radio" name="onExceed" checked={onExceed === "ask"} onChange={() => setOnExceed("ask")} />
              Pause it and ask me first
            </label>
          </fieldset>
          {saveError !== null ? (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">Couldn&apos;t save: {saveError}</p>
          ) : null}
          <div>
            <button type="button" className={viewButtonClass} disabled={saving} onClick={save}>
              {saving ? "Saving…" : "Save limits"}
            </button>
          </div>
        </div>
      ) : saved ? (
        <p className="mt-2 text-[11px] text-emerald-600 dark:text-emerald-400">Limits saved.</p>
      ) : null}
    </div>
  );
}

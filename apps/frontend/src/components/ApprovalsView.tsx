import { CheckCheck, ChevronRight, PanelLeft, Search } from "lucide-react";
import { type JSX, useMemo, useState } from "react";
import type { StoredApprovalDecisions } from "../state/approvals";
import type { StoredApproval } from "../types";
import type { PendingApproval } from "../ui-helpers";
import { ApprovalCard } from "./ApprovalCard";
import { AuditPanel } from "./AuditPanel";
import { HarnessSessionPanel } from "./HarnessSessionPanel";
import { LoadErrorState } from "./LoadErrorState";
import { DecidedApprovalRow, StoredApprovalCard } from "./WorkspacePanel";
import { MainCard, type Scope } from "./ui/ContextPanel";

export interface ApprovalsViewProps {
  pendingApprovals: PendingApproval[];
  decisions: Record<string, boolean>;
  onDecideApproval: (id: string, ok: boolean) => void;
  storedApprovals: StoredApproval[];
  /** The approvals owner's decision state; cards decide through it. */
  storedApprovalDecisions: StoredApprovalDecisions;
  decidedStoredApprovals: StoredApproval[];
  storedApprovalsError: string | null;
  orchestratorName?: string | null;
  onRefresh?: () => void;
  reviewAfterPublishById?: Record<string, boolean>;
  /** Exact Work receipt URL for this approval; the queue itself has no selection key. */
  onOpenInWork?: (approval: StoredApproval) => void;
  /** Open a run's diff or evidence from a publication snapshot; links hide when absent. */
  onInspectRunDiff?: (runId: string) => void;
  onOpenRunEvidence?: (runId: string) => void;
  /** Poll the live session only when this page is active. */
  liveHarness?: boolean;
  scope?: Scope;
  /** The approval queue has not answered yet; shows a structural skeleton instead of the empty state. */
  storedApprovalsLoading?: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  className?: string;
}

type OutcomeFilter = "all" | "approved" | "rejected" | "executed";

const workLinkClass =
  "min-h-11 rounded px-2 text-xs text-[var(--muted-foreground-2)] underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]  hover:text-[var(--fg)]";

export function ApprovalsView({
  pendingApprovals,
  decisions,
  onDecideApproval,
  storedApprovals,
  storedApprovalDecisions,
  decidedStoredApprovals,
  storedApprovalsError,
  orchestratorName,
  onRefresh,
  reviewAfterPublishById,
  onOpenInWork,
  onInspectRunDiff,
  onOpenRunEvidence,
  liveHarness = false,
  scope = "personal",
  storedApprovalsLoading = false,
  sidebarCollapsed = false,
  onToggleSidebar,
  className = "",
}: ApprovalsViewProps): JSX.Element {
  const {
    decisions: storedDecisions,
    decide: onDecideStoredApproval,
    conflicts: claimConflicts,
  } = storedApprovalDecisions;
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilter>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");

  const totalPending =
    pendingApprovals.filter((a) => decisions[a.approvalId] === undefined).length +
    storedApprovals.filter((a) => storedDecisions[a.approvalId] === undefined).length;

  const matches = (value: unknown) =>
    JSON.stringify(value).toLowerCase().includes(query.toLowerCase());

  const filteredDecided = useMemo(
    () =>
      decidedStoredApprovals.filter((a) => {
        if (outcomeFilter === "rejected") return a.status === "rejected";
        if (outcomeFilter === "executed") return a.execution?.status === "executed";
        if (outcomeFilter === "approved")
          return a.status === "approved" && a.execution?.status !== "failed";
        return true;
      }),
    [decidedStoredApprovals, outcomeFilter],
  );

  const visiblePending = pendingApprovals.filter(matches);
  const visibleStored = storedApprovals.filter(matches);
  // Publication snapshots get their own section below, so the main queue skips them.
  const queueStored = visibleStored.filter((approval) => approval.kind !== "pr_publish");
  const publicationStored = visibleStored.filter((approval) => approval.kind === "pr_publish");
  const scopeLabel = scope === "workspace" ? "Workspace" : "Personal";

  return (
    <MainCard className={className}>
      {/* 48px Header */}
      <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-[var(--border-1)] px-4 py-2 select-none  sm:py-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {onToggleSidebar ? (
            <button
              type="button"
              onClick={onToggleSidebar}
              aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!sidebarCollapsed}
              className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-[var(--muted-foreground-2)] hover:bg-[var(--secondary)] hover:text-[var(--fg)] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              <PanelLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}

          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 min-w-0">
            <ol className="flex items-center gap-1.5 min-w-0">
              <li className="hidden min-w-0 items-center gap-1.5 sm:flex">
                <span className="text-[14px] text-[var(--muted-foreground-2)] truncate">{scopeLabel}</span>
              </li>
              <li className="hidden min-w-0 items-center gap-1.5 sm:flex">
                <ChevronRight className="size-3.5 text-[var(--muted-foreground-2)]  shrink-0" strokeWidth={1.5} aria-hidden="true" />
                <span className="text-[14px] text-[var(--muted-foreground-2)] truncate">Insights</span>
              </li>
              <li className="flex items-center gap-1.5 min-w-0">
                <ChevronRight className="hidden size-3.5 shrink-0 text-[var(--muted-foreground-2)]  sm:block" strokeWidth={1.5} aria-hidden="true" />
                <h1 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--fg)]" aria-current="page">
                  Approvals
                </h1>
              </li>
            </ol>
            <span className="ml-2 whitespace-nowrap rounded-full bg-[var(--secondary)]  px-2 py-0.5 text-xs text-[var(--muted-foreground-2)] tabular-nums">
              {totalPending} open
            </span>
          </nav>
        </div>

        <div className={`ml-auto flex min-w-0 items-center gap-2 ${searchOpen ? "max-sm:w-full" : ""}`}>
          {searchOpen ? (
            <input
              type="search"
              aria-label="Search approvals"
              placeholder="Search approvals…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              // biome-ignore lint/a11y/noAutofocus: field is revealed by an explicit user action
              autoFocus
              className="min-h-11 min-w-0 flex-1 rounded-lg border border-[var(--border-1)] bg-[var(--input)] px-2.5 text-xs text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:w-56"
            />
          ) : null}
          <button
            type="button"
            aria-label={searchOpen ? "Close approval search" : "Search approvals"}
            aria-expanded={searchOpen}
            onClick={() => {
              setSearchOpen(!searchOpen);
              setQuery("");
            }}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-[var(--border-1)] bg-[var(--surface-muted)] text-[var(--muted-foreground-2)] hover:bg-[var(--secondary)] hover:text-[var(--fg)] transition-colors    hover:bg-[var(--secondary-hover)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
          >
            <Search className="size-3.5" aria-hidden="true" />
          </button>
          {onRefresh ? (
            <button
              type="button"
              onClick={onRefresh}
              className="flex min-h-11 items-center rounded-lg border border-[var(--border-1)] bg-[var(--surface-muted)] px-2.5 text-[13px] font-medium text-[var(--fg)] transition-colors hover:bg-[var(--secondary)]    hover:bg-[var(--secondary-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              Refresh
            </button>
          ) : null}
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-4 lg:p-6 min-h-0 text-[var(--fg)] ">
        <div className="mx-auto flex max-w-5xl flex-col gap-6">
          <HarnessSessionPanel enabled={liveHarness} />

          {storedApprovalsError !== null ? (
            <LoadErrorState
              message={`Approval queue: ${storedApprovalsError}`}
              onRetry={onRefresh ?? (() => {})}
            />
          ) : null}

          <section aria-labelledby="pending-approvals-heading" className="border-t border-[var(--border-1)] py-4 first:border-t-0 first:pt-0">
            <details open className="group">
              <summary className="min-h-11 cursor-pointer rounded-lg px-2 text-sm text-[var(--fg)]  focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">
                <h2 id="pending-approvals-heading" className="inline-flex items-center gap-2 py-1 font-medium text-sm">
                  <span aria-hidden="true" className="size-2 rounded-full bg-[var(--warning)]" />
                  Needs approval
                  <span className="text-xs text-[var(--muted-foreground-2)] font-mono">
                    {totalPending}
                  </span>
                </h2>
              </summary>

              <div className="pt-3">
                {pendingApprovals.length + storedApprovals.length === 0 && storedApprovalsError !== null ? null : storedApprovalsLoading && pendingApprovals.length + storedApprovals.length === 0 ? (
                  <div role="status" aria-busy="true" className="flex flex-col gap-4 px-2 py-6">
                    <span className="sr-only">Loading approvals…</span>
                    {[0, 1].map((row) => (
                      <div key={row} className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-4" aria-hidden="true">
                        <div className="skeleton h-4 w-1/3" />
                        <div className="skeleton h-3 w-4/5" />
                        <div className="skeleton h-3 w-2/3" />
                      </div>
                    ))}
                  </div>
                ) : pendingApprovals.length + storedApprovals.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                    <span className="grid size-11 place-items-center rounded-full bg-[var(--panel)]">
                      <CheckCheck aria-hidden="true" className="size-5 text-[var(--success-fg)]" />
                    </span>
                    <p className="text-[13px] font-medium text-[var(--fg)]">Nothing needs you</p>
                  </div>
                ) : visiblePending.length + visibleStored.length === 0 ? (
                  <p className="py-12 text-center text-sm text-[var(--muted-foreground-2)] ">
                    No matching approvals
                  </p>
                ) : visiblePending.length + queueStored.length === 0 ? (
                  <p className="py-12 text-center text-sm text-[var(--muted-foreground-2)] ">
                    Only publication approvals are waiting. Review them under Publication review below.
                  </p>
                ) : (
                  <div className="flex flex-col divide-y divide-[var(--border-1)]border-y border-[var(--border-1)]  ">
                    {visiblePending.map((approval) => (
                      <ApprovalCard
                        key={approval.approvalId}
                        approval={approval}
                        decided={decisions[approval.approvalId] !== undefined}
                        decision={decisions[approval.approvalId]}
                        onDecideApproval={onDecideApproval}
                        agentName={orchestratorName ?? undefined}
                        reviewAfterPublish={reviewAfterPublishById?.[approval.approvalId]}
                      />
                    ))}
                    {queueStored.map((approval) => (
                      <div key={approval.approvalId}>
                        {onOpenInWork ? (
                          <div className="flex justify-end px-4 pt-2">
                            <button type="button" className={workLinkClass} onClick={() => onOpenInWork(approval)}>
                              Open in Work
                            </button>
                          </div>
                        ) : null}
                        <StoredApprovalCard
                          approval={approval}
                          decided={storedDecisions[approval.approvalId] !== undefined}
                          decision={storedDecisions[approval.approvalId]}
                          onDecide={onDecideStoredApproval}
                          conflict={claimConflicts[approval.approvalId] ?? null}
                          onClaimChoice={(choice) => onDecideStoredApproval(approval, choice !== "cancel", choice)}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </details>
          </section>

          {publicationStored.length > 0 ? (
            <section aria-label="Publication review" className="border-t border-[var(--border-1)] py-4">
              <h2 className="mb-3 text-sm font-medium">Publication review</h2>
              {publicationStored.map((approval) => (
                <div key={approval.approvalId}>
                  {onOpenInWork ? (
                    <div className="flex justify-end px-4 pt-2">
                      <button type="button" className={workLinkClass} onClick={() => onOpenInWork(approval)}>
                        Open in Work
                      </button>
                    </div>
                  ) : null}
                  <StoredApprovalCard approval={approval} decided={storedDecisions[approval.approvalId] !== undefined} decision={storedDecisions[approval.approvalId]} onDecide={onDecideStoredApproval} onInspectDiff={onInspectRunDiff} onOpenEvidence={onOpenRunEvidence} />
                </div>
              ))}
            </section>
          ) : null}

          {decidedStoredApprovals.length > 0 ? (
            <section aria-labelledby="recent-outcomes-heading" className="border-t border-[var(--border-1)] py-4 first:border-t-0 first:pt-0">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-1)] pb-3">
                <h2 id="recent-outcomes-heading" className="text-sm font-medium text-[var(--fg)] ">
                  Decided{" "}
                  <span className="ml-1.5 text-xs text-[var(--muted-foreground-2)] font-mono">
                    {decidedStoredApprovals.length}
                  </span>
                </h2>
                <div className="flex flex-wrap items-center gap-0.5rounded-lg bg-[var(--secondary)] p-0.5">
                  {(["all", "approved", "rejected", "executed"] as OutcomeFilter[]).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setOutcomeFilter(f)}
                      aria-pressed={outcomeFilter === f}
                      className={
                        "min-h-11 rounded px-3 text-xs capitalize transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] " +
                        (outcomeFilter === f
                          ? "bg-[var(--surface-muted)] font-medium text-[var(--fg)] shadow-[0_1px_2px_rgba(0,0,0,0.06)]  "
                          : "text-[var(--muted-foreground-2)] hover:text-[var(--fg)]")
                      }
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2">
                {filteredDecided.filter(matches).length === 0 ? (
                  <p className="px-4 py-10 text-center text-sm text-[var(--muted-foreground-2)] ">
                    No decided actions match the “{outcomeFilter}” filter.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border-1)]">
                    {filteredDecided.filter(matches).map((approval) => (
                      <div key={approval.approvalId} className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <DecidedApprovalRow approval={approval} />
                        </div>
                        {onOpenInWork ? (
                          <button
                            type="button"
                            className={`${workLinkClass} mr-4 mt-3 shrink-0`}
                            onClick={() => onOpenInWork(approval)}
                          >
                            Open in Work
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          ) : null}

          <section aria-label="Audit log" className="pt-2">
            <AuditPanel />
          </section>
        </div>
      </div>
    </MainCard>
  );
}

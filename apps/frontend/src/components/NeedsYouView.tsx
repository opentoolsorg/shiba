import { CheckCheck, Search } from "lucide-react";
import { type JSX, useState } from "react";
import { countOpen, type NeedsYouItem } from "../state/needs-you";
import type { StoredApproval } from "../types";
import { AuditPanel } from "./AuditPanel";
import { HarnessSessionPanel } from "./HarnessSessionPanel";
import { LoadErrorState } from "./LoadErrorState";
import { type NeedsYouActions, NeedsYouEntry, useNeedsYouRows } from "./NeedsYouEntry";
import { DecidedApprovalRow } from "./WorkspacePanel";
import { MainCard } from "./ui/ContextPanel";
import { EmptyState } from "./ui/EmptyState";
import { ListGroup } from "./ui/ListRow";

export interface NeedsYouViewProps extends NeedsYouActions {
  /** Newest first, from `buildNeedsYouItems`; the menu counts the same list. */
  items: readonly NeedsYouItem[];
  loading?: boolean;
  /** Plain names of the lists that could not be read. */
  failed?: readonly string[];
  /** The server cut a long list. */
  truncated?: boolean;
}

type OutcomeFilter = "all" | "approved" | "rejected" | "executed";

const focusRing = "focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";
const workLinkClass = `min-h-11 rounded px-2 text-xs text-(--muted-foreground-2) underline-offset-2 hover:underline hover:text-(--fg) ${focusRing}`;
/** These cards read their own content, so only the newest ones open by themselves. */
const OPEN_BY_DEFAULT = 3;

function matches(value: unknown, query: string): boolean {
  return JSON.stringify(value).toLowerCase().includes(query.toLowerCase());
}

function andList(words: readonly string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** One list of approvals, questions and problems for this viewer, in a personal or a team workspace. */
export function NeedsYouView({
  items,
  loading = false,
  failed = [],
  truncated = false,
  ...actions
}: NeedsYouViewProps): JSX.Element {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [liveWaiting, setLiveWaiting] = useState(false);
  const { onRefresh, approvals } = actions;
  const { rows, keep } = useNeedsYouRows(items);
  const visible = rows.filter((item) => matches(item, query));
  const open = countOpen(items);
  return (
    <MainCard>
      <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-(--border-1) px-4 py-2 select-none sm:py-0">
        <div className="flex min-w-0 items-baseline gap-2">
          <h1 className="text-[15px] font-semibold text-(--fg)">Needs you</h1>
          {open > 0 ? <span className="whitespace-nowrap text-xs text-(--muted-foreground-2) tabular-nums">{open} open</span> : null}
        </div>
        <div className={`ml-auto flex min-w-0 items-center gap-2 ${searchOpen ? "max-sm:w-full" : ""}`}>
          {searchOpen ? (
            <input
              type="search"
              aria-label="Search Needs you"
              placeholder="Search…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              // biome-ignore lint/a11y/noAutofocus: field is revealed by an explicit user action
              autoFocus
              className={`min-h-11 min-w-0 flex-1 rounded-lg border border-(--border-1) bg-(--input) px-2.5 text-xs text-(--fg) sm:w-56 ${focusRing}`}
            />
          ) : null}
          <button
            type="button"
            aria-label={searchOpen ? "Close search" : "Search"}
            aria-expanded={searchOpen}
            onClick={() => {
              setSearchOpen(!searchOpen);
              setQuery("");
            }}
            className={`flex min-h-11 min-w-11 items-center justify-center rounded-lg text-(--muted-foreground-2) transition-colors hover:bg-(--secondary) hover:text-(--fg) ${focusRing}`}
          >
            <Search className="size-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={onRefresh} className={`flex min-h-11 items-center rounded-full px-2.5 text-[13px] font-medium text-(--fg) transition-colors hover:bg-(--secondary) ${focusRing}`}>
            Refresh
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 text-(--fg) lg:p-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-6">
          {approvals ? <HarnessSessionPanel enabled={approvals.liveHarness} onWaitingChange={setLiveWaiting} /> : null}
          {failed.length > 0 ? (
            <LoadErrorState message={`We could not load your ${andList(failed)}. This list may miss something.`} onRetry={onRefresh} retryLabel="Try again" />
          ) : null}
          {visible.length > 0 ? (
            <ListGroup aria-label="Needs you">
              {visible.map((item, index) => <li key={item.key}><NeedsYouEntry item={item} defaultOpen={index < OPEN_BY_DEFAULT} onKeep={keep} {...actions} /></li>)}
            </ListGroup>
          ) : rows.length > 0 ? (
            <EmptyState variant="filtered" title="Nothing matches your search" onClearFilters={() => setQuery("")} clearFiltersLabel="Clear search" />
          ) : loading ? (
            <div role="status" aria-busy="true" className="flex flex-col gap-4">
              <span className="sr-only">Loading…</span>
              {[0, 1].map((row) => (
                <div key={row} className="flex flex-col gap-3 rounded-card border border-(--border-1) bg-(--card) p-4" aria-hidden="true">
                  <div className="skeleton h-4 w-1/3" />
                  <div className="skeleton h-3 w-4/5" />
                </div>
              ))}
            </div>
          ) : failed.length > 0 || truncated || liveWaiting ? null : (
            <EmptyState icon={CheckCheck} title="Nothing needs you" description="Approvals, questions and problems appear here." headingLevel={2} className="py-16" />
          )}
          {truncated ? <p className="text-xs text-(--muted-foreground-2)">There can be more than this list shows. Look in All tasks and in your chats too.</p> : null}
          {approvals ? <History decided={approvals.decided.filter((approval) => matches(approval, query))} onOpenInWork={approvals.onOpenInWork} /> : null}
        </div>
      </div>
    </MainCard>
  );
}

function History({ decided, onOpenInWork }: { decided: StoredApproval[]; onOpenInWork?: (approval: StoredApproval) => void }): JSX.Element {
  const [outcome, setOutcome] = useState<OutcomeFilter>("all");
  const shown = decided.filter((approval) => {
    if (outcome === "rejected") return approval.status === "rejected";
    if (outcome === "executed") return approval.execution?.status === "executed";
    if (outcome === "approved") return approval.status === "approved" && approval.execution?.status !== "failed";
    return true;
  });
  return (
    <details>
      <summary className={`flex min-h-11 cursor-pointer items-center rounded-lg px-2 text-[13px] text-(--muted-foreground-2) hover:text-(--fg) ${focusRing}`}>History</summary>
      <div className="flex flex-col gap-6 pt-2">
        {decided.length > 0 ? (
          <section aria-labelledby="decided-heading">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--border-1) pb-3">
              <h2 id="decided-heading" className="text-sm font-medium text-(--fg)">Decided</h2>
              <div className="flex flex-wrap items-center gap-0.5 rounded-3xl bg-(--secondary) p-0.5">
                {(["all", "approved", "rejected", "executed"] as const).map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    onClick={() => setOutcome(filter)}
                    aria-pressed={outcome === filter}
                    className={`min-h-11 rounded-full px-3 text-xs capitalize transition-colors ${focusRing} ${outcome === filter ? "bg-(--surface-muted) font-medium text-(--fg) shadow-card" : "text-(--muted-foreground-2) hover:text-(--fg)"}`}
                  >
                    {filter}
                  </button>
                ))}
              </div>
            </div>
            {shown.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-(--muted-foreground-2)">No decided actions match the “{outcome}” filter.</p>
            ) : (
              <div className="divide-y divide-(--border-1) pt-2">
                {shown.map((approval) => (
                  <div key={approval.approvalId} className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1"><DecidedApprovalRow approval={approval} /></div>
                    {onOpenInWork ? (
                      <button type="button" className={`${workLinkClass} mt-3 mr-4 shrink-0`} onClick={() => onOpenInWork(approval)}>Open in All tasks</button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : null}
        <section aria-label="Audit log"><AuditPanel /></section>
      </div>
    </details>
  );
}

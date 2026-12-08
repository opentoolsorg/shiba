import { useEffect, useMemo, useState, type JSX } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Inbox,
  ListChecks,
  RefreshCw,
  Server,
  Workflow,
} from "lucide-react";
import type { OperationalInboxItem, OperationalInboxKind, OperationalInboxResponse, OperationalInboxSource } from "@shiba/shared";
import { formatTimeAgo } from "../ui-helpers";
import { LoadErrorState } from "./LoadErrorState";

const KIND_ORDER: OperationalInboxKind[] = ["approval", "automation", "delegation", "orphaned-run", "orphaned-process"];
const KIND_LABEL: Record<OperationalInboxKind, string> = {
  approval: "Approvals",
  automation: "Automations",
  delegation: "Delegations",
  "orphaned-run": "Orphaned runs",
  "orphaned-process": "Orphaned processes",
};
const KIND_ICON = {
  approval: ListChecks,
  automation: Workflow,
  delegation: Clock,
  "orphaned-run": AlertTriangle,
  "orphaned-process": Server,
} as const;
const SOURCE_LABEL: Record<OperationalInboxSource, string> = {
  approvals: "approvals",
  automations: "automations",
  delegations: "delegations",
  orchestrators: "run registries",
};

function tone(item: OperationalInboxItem): string {
  if (item.severity === "critical") return "text-[var(--destructive)]";
  if (item.severity === "warning") return "text-[var(--warning-fg)]";
  return "text-[var(--primary)]";
}

export interface OperationalInboxViewProps {
  workspaceId?: string;
  onOpenApprovals?: () => void;
  onOpenAutomation?: (automationId?: string) => void;
  onOpenRun?: (runId: string, sessionId?: string) => void;
  onOpenHandoff?: (roomId: string, handoffId: string) => void;
  onOpenActivity?: () => void;
}

export function OperationalInboxView({
  workspaceId,
  onOpenApprovals,
  onOpenAutomation,
  onOpenRun,
  onOpenHandoff,
  onOpenActivity,
}: OperationalInboxViewProps): JSX.Element {
  const workspaceKey = workspaceId ?? "";
  const [result, setResult] = useState<{ workspaceKey: string; data: OperationalInboxResponse } | null>(null);
  const [failure, setFailure] = useState<{ workspaceKey: string; message: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshToken, setRefreshToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void fetch("/api/operational-inbox", {
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
      headers: workspaceId ? { "X-Shiba-Workspace": workspaceId } : {},
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Operational inbox failed (${response.status}).`);
        if (!controller.signal.aborted) {
          setResult({ workspaceKey, data: await response.json() as OperationalInboxResponse });
          setFailure(null);
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setFailure({ workspaceKey, message: cause instanceof Error ? cause.message : String(cause) });
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspaceId, workspaceKey, refreshToken]);

  const data = result?.workspaceKey === workspaceKey ? result.data : null;
  const error = failure?.workspaceKey === workspaceKey ? failure.message : null;

  const groups = useMemo(() => KIND_ORDER.map((kind) => ({
    kind,
    items: (data?.items ?? []).filter((item) => item.kind === kind),
  })).filter((group) => group.items.length > 0), [data]);
  const total = data ? Object.values(data.counts).reduce((sum, count) => sum + count, 0) : 0;
  const incomplete = data?.incomplete === true;
  const incompleteSources = data?.incompleteSources?.map((source) => SOURCE_LABEL[source]).join(", ");

  function open(item: OperationalInboxItem) {
    if (item.target.surface === "approvals") onOpenApprovals?.();
    else if (item.target.surface === "automations") onOpenAutomation?.(item.target.automationId);
    else if (item.target.surface === "work" && item.target.runId) onOpenRun?.(item.target.runId, item.target.sessionId);
    else if (item.target.surface === "threads" && item.target.roomId && item.target.handoffId) onOpenHandoff?.(item.target.roomId, item.target.handoffId);
    else onOpenActivity?.();
  }

  return (
    <main className="min-h-0 flex-1 overflow-y-auto bg-[var(--background)]" aria-labelledby="operational-inbox-title">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3 border border-[var(--border-1)] bg-[var(--card)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Inbox className="size-5 shrink-0 text-[var(--muted-foreground-2)]" aria-hidden="true" />
            <div className="min-w-0">
              <h1 id="operational-inbox-title" className="text-lg font-medium text-[var(--fg)]">Operational inbox</h1>
              <p className="text-sm text-[var(--muted-foreground-2)]">
                Everything waiting, stalled, or orphaned. Actions stay on the owning surface.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {total > 0 ? <span className="border border-[var(--border-1)] px-2 py-1 text-xs text-[var(--muted-foreground-2)]">{total} open</span> : null}
            <button
              type="button"
              className="flex min-h-11 items-center gap-2 border border-[var(--border-1)] px-3 text-sm text-[var(--fg)] hover:bg-[var(--card-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
              onClick={() => setRefreshToken((value) => value + 1)}
            >
              <RefreshCw className="size-4" aria-hidden="true" /> Refresh
            </button>
          </div>
        </header>

        {loading ? <p className="border border-[var(--border-1)] bg-[var(--card)] p-4 text-sm text-[var(--muted-foreground-2)]">Loading operational state…</p> : null}
        {error ? <LoadErrorState message={`Operational inbox unavailable: ${error}`} onRetry={() => setRefreshToken((value) => value + 1)} /> : null}
        {!loading && !error && incomplete ? (
          <section className="flex items-start gap-3 border border-[var(--warning-fg)] bg-[var(--warning-subtle)] px-4 py-3" aria-label="Incomplete operational data">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--warning-fg)]" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-medium text-[var(--fg)]">Operational data is incomplete</h2>
              <p className="mt-1 text-sm text-[var(--muted-foreground-2)]">
                Some sources could not be read{incompleteSources ? ` (${incompleteSources})` : ""}. This inbox may be missing work, so do not treat it as a complete all-clear.
              </p>
            </div>
          </section>
        ) : null}
        {!loading && !error && data !== null && total === 0 && !incomplete && !data.truncated ? (
          <section className="flex flex-col items-center gap-2 border border-[var(--border-1)] bg-[var(--card)] px-4 py-12 text-center">
            <CheckCircle2 className="size-7 text-[var(--success)]" aria-hidden="true" />
            <h2 className="text-base font-medium text-[var(--fg)]">Nothing needs triage</h2>
            <p className="max-w-md text-sm text-[var(--muted-foreground-2)]">No pending approvals, failed automations, stalled delegations, or orphaned work are visible in this scope.</p>
          </section>
        ) : null}

        {groups.map((group) => {
          const Icon = KIND_ICON[group.kind];
          return (
            <section key={group.kind} aria-labelledby={`inbox-${group.kind}`} className="border border-[var(--border-1)] bg-[var(--card)]">
              <h2 id={`inbox-${group.kind}`} className="flex items-center gap-2 border-b border-[var(--border-1)] px-4 py-2 text-sm font-medium text-[var(--fg)]">
                <Icon className="size-4 text-[var(--muted-foreground-2)]" aria-hidden="true" />
                {KIND_LABEL[group.kind]}
                <span className="text-xs font-normal text-[var(--muted-foreground-2)]">{group.items.length}</span>
              </h2>
              <div className="divide-y divide-[var(--border-1)]">
                {group.items.map((item) => (
                  <details key={item.id} className="group">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 px-4 py-3 text-left hover:bg-[var(--card-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)] [&::-webkit-details-marker]:hidden">
                      <span className={`size-2 shrink-0 rounded-full bg-current ${tone(item)}`} aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-[var(--fg)]">{item.title}</span>
                        <span className="mt-0.5 block text-xs text-[var(--muted-foreground-2)]">{item.state} · {formatTimeAgo(item.updatedAt)}</span>
                      </span>
                      <button
                        type="button"
                        aria-label={`Open owning surface for ${item.title}`}
                        className="flex min-h-11 items-center gap-1 border border-transparent px-2 text-xs text-[var(--muted-foreground-2)] hover:border-[var(--border-1)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
                        onClick={(event) => { event.preventDefault(); event.stopPropagation(); open(item); }}
                      >
                        Open <ExternalLink className="size-3.5" aria-hidden="true" />
                      </button>
                    </summary>
                    <div className="border-t border-[var(--border-1)] px-4 py-3 text-sm text-[var(--muted-foreground-2)]">
                      <p>{item.detail}</p>
                      <button type="button" className="mt-3 min-h-11 border border-[var(--border-1)] px-3 text-sm text-[var(--fg)] hover:bg-[var(--card-hover)]" onClick={() => open(item)}>
                        Open owning surface
                      </button>
                    </div>
                  </details>
                ))}
              </div>
            </section>
          );
        })}
        {data?.truncated ? <p className="border border-[var(--border-1)] bg-[var(--card)] px-4 py-3 text-xs text-[var(--muted-foreground-2)]">Operational coverage is truncated by protective caps. Inspect the owning surfaces for the complete scope.</p> : null}
      </div>
    </main>
  );
}

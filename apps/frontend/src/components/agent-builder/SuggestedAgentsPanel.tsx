import { useCallback, useEffect, useState, type JSX } from "react";
import type { AgentProposal, ReplayCase, ReplayRating } from "@shiba/shared";
import { AgentBuilderError, agentBuilder, type AgentBuilderOverview, scheduleLabel, type TrustOverview } from "../../agent-builder-client";
import { formatTimeAgo } from "../../ui-helpers";
import { EmptyState, StatusNotice } from "../surface";

const BTN =
  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-(--radius-button) border border-(--border-1) bg-(--card) px-3 text-[13px] font-medium text-(--fg) hover:bg-(--card-hover) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) disabled:opacity-50 touch:min-h-11";
const BTN_PRIMARY =
  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-(--radius-button) border border-(--accent-border) bg-(--primary) px-3 text-[13px] font-medium text-(--primary-text) hover:opacity-90 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) disabled:cursor-not-allowed disabled:opacity-50 touch:min-h-11";
const CARD = "flex flex-col gap-3 rounded-(--radius-card) border border-(--border-1) bg-(--panel) p-4";
const MUTED = "text-xs text-(--muted-foreground-2)";
const FIELD =
  "w-full rounded-(--radius-button) border border-(--border-1) bg-(--panel) px-2.5 py-1.5 text-xs text-(--fg) focus:border-(--accent-border) focus:outline-hidden";

const STATUS_LABEL: Record<AgentProposal["status"], string> = {
  proposed: "Suggested",
  testing: "Testing on past cases",
  tested: "Tested",
  approved: "Hired in draft mode",
  dismissed: "Dismissed",
};

const RATINGS: readonly (readonly [ReplayRating, string])[] = [["as_good", "As good"], ["better", "Better"], ["worse", "Worse"]];

function errorText(error: unknown): string {
  if (error instanceof AgentBuilderError) return error.unmet.length ? `${error.message} ${error.unmet.join(" ")}` : error.message;
  return error instanceof Error ? error.message : "Something went wrong.";
}

function ReplayCaseRow({ proposal, item, workspaceId, onChange }: {
  proposal: AgentProposal;
  item: ReplayCase;
  workspaceId?: string;
  onChange: (next: ReplayCase, proposal?: AgentProposal) => void;
}): JSX.Element {
  const [draft, setDraft] = useState(item.agentOutput ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await task(); } catch (caught) { setError(errorText(caught)); } finally { setBusy(false); }
  };
  if (item.status === "skipped") {
    return <li className={MUTED}>A case from {new Date(item.asOf).toLocaleDateString()} could not be queued.</li>;
  }
  return (
    <li className="flex flex-col gap-2 border-t border-(--border-1) pt-3">
      <p className={MUTED}>Case from {new Date(item.asOf).toLocaleDateString()} · {item.approvalId ? "test run waits for your approval in Threads" : "not queued yet"}</p>
      <p className="text-xs text-(--fg)">{item.input}</p>
      <div className="grid gap-2 md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <span className={MUTED}>What the team produced</span>
          <p className="whitespace-pre-wrap rounded-(--radius-button) bg-(--card) p-2 text-xs">{item.teamResult ?? "Shiba found no saved result for this case. Compare it from memory."}</p>
        </div>
        <label className="flex flex-col gap-1">
          <span className={MUTED}>What the agent drafted (paste it from the test run)</span>
          <textarea className={FIELD} rows={4} value={draft} onChange={(event) => setDraft(event.target.value)} disabled={busy} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BTN} disabled={busy || !draft.trim()} onClick={() => run(async () => {
          const result = await agentBuilder.output(proposal.id, item.id, draft, workspaceId);
          onChange(result.case);
        })}>Compare</button>
        {item.judge ? <span className={MUTED}>Match score {item.judge.score} of 100{item.judge.missing.length ? ` · missing: ${item.judge.missing.slice(0, 4).join(", ")}` : ""}</span> : null}
        <span className="grow" />
        <fieldset className="flex items-center gap-1" aria-label="Rate this case">
          {RATINGS.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={item.rating === value} disabled={busy}
              className={item.rating === value ? BTN_PRIMARY : BTN}
              onClick={() => run(async () => {
                const result = await agentBuilder.rate(proposal.id, item.id, value, workspaceId);
                onChange(result.case, result.proposal);
              })}>{label}</button>
          ))}
        </fieldset>
      </div>
      {error ? <StatusNotice tone="err">{error}</StatusNotice> : null}
    </li>
  );
}

function TrustSection({ employeeId, workspaceId, trustedMode, admin }: { employeeId: string; workspaceId?: string; trustedMode: boolean; admin: boolean }): JSX.Element {
  const [trust, setTrust] = useState<TrustOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setTrust(await agentBuilder.trust(employeeId, workspaceId)); } catch (caught) { setError(errorText(caught)); }
  }, [employeeId, workspaceId]);
  useEffect(() => { void load(); }, [load]);
  const run = async (task: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await task(); await load(); } catch (caught) { setError(errorText(caught)); } finally { setBusy(false); }
  };
  if (!trust) return error ? <StatusNotice tone="err">{error}</StatusNotice> : <p className={MUTED}>Loading trust…</p>;
  const active = trust.grants.filter((grant) => grant.status === "active");
  return (
    <section className="flex flex-col gap-2 border-t border-(--border-1) pt-3" aria-label="Trust">
      <h4 className="text-xs font-medium text-(--fg)">Trust</h4>
      {active.length === 0 ? (
        <p className={MUTED}>
          Draft mode: you approve every run and every send.
          {trust.runVerdict.eligible ? " This agent has earned trust for its routine runs." : ` To earn trust: ${trust.runVerdict.unmet.join(" ")}`}
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {active.map((grant) => (
            <li key={grant.id} className="flex flex-wrap items-center gap-2 text-xs">
              <span>{grant.level === "trusted_runs" ? "Trusted routine runs" : `Trusted ${grant.scope?.action ?? "action"}`} since {grant.grantedAt ? formatTimeAgo(grant.grantedAt) : "now"}</span>
              <span className={MUTED}>Shadow mode: Shiba records what it would skip and still asks you.</span>
              <button type="button" className={BTN} disabled={busy} onClick={() => run(() => agentBuilder.flag(grant.id, workspaceId))}>This was wrong</button>
              {admin ? <button type="button" className={BTN} disabled={busy} onClick={() => run(() => agentBuilder.revoke(grant.id, workspaceId))}>Revoke</button> : null}
            </li>
          ))}
        </ul>
      )}
      {admin ? (
        <div className="flex flex-wrap gap-2">
          {trustedMode && trust.runVerdict.eligible && active.length === 0 ? (
            <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => run(() => agentBuilder.grantRuns(employeeId, workspaceId))}>Trust its routine runs</button>
          ) : null}
          {active.length > 0 ? (
            <button type="button" className={BTN} disabled={busy} onClick={() => run(() => agentBuilder.draftMode(employeeId, workspaceId))}>Return to draft mode</button>
          ) : null}
        </div>
      ) : null}
      {trust.events.length ? (
        <details className="text-xs">
          <summary className={MUTED}>Trust log ({trust.events.length})</summary>
          <ul className="mt-1 flex flex-col gap-0.5">
            {trust.events.slice(0, 20).map((event) => (
              <li key={event.id} className={MUTED}>{formatTimeAgo(event.at)} · {event.kind.replace("_", " ")}{event.reason ? ` · ${event.reason.replace(/_/g, " ")}` : ""}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {error ? <StatusNotice tone="err">{error}</StatusNotice> : null}
    </section>
  );
}

function ProposalCard({ proposal, workspaceId, overview, onProposal }: {
  proposal: AgentProposal;
  workspaceId?: string;
  overview: AgentBuilderOverview;
  onProposal: (next: AgentProposal) => void;
}): JSX.Element {
  const [cases, setCases] = useState<ReplayCase[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (proposal.status !== "testing" && proposal.status !== "tested") return;
    let live = true;
    agentBuilder.cases(proposal.id, workspaceId).then((result) => { if (live) setCases(result.cases); }).catch((caught) => setError(errorText(caught)));
    return () => { live = false; };
  }, [proposal.id, proposal.status, workspaceId]);
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await task(); } catch (caught) { setError(errorText(caught)); } finally { setBusy(false); }
  };
  return (
    <article className={CARD} aria-label={proposal.job.title}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-(--fg)">{proposal.job.title}</h3>
        <span className={MUTED}>{STATUS_LABEL[proposal.status]}</span>
      </div>
      <p className="text-xs text-(--fg)">Saves about <strong>{proposal.estimate.hoursPerWeek} hours a week</strong>. {proposal.estimate.basis}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className={MUTED}>Produces</dt><dd>{proposal.job.result}</dd>
        <dt className={MUTED}>Runs</dt><dd>{scheduleLabel(proposal.trigger.cron, proposal.trigger.timezone)}, after your approval</dd>
        <dt className={MUTED}>Output</dt><dd>{proposal.deliverables.join(", ") || "A draft file"}</dd>
        {proposal.requestedTools.length ? (<><dt className={MUTED}>May ask for</dt><dd>{proposal.requestedTools.map((tool) => tool.capabilityId.replace("mcp:shiba:", "")).join(", ")} (granted later, by you)</dd></>) : null}
      </dl>
      <div className="flex flex-wrap gap-2">
        {proposal.status === "proposed" ? (
          <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => run(async () => {
            const result = await agentBuilder.test(proposal.id, workspaceId);
            setCases(result.cases);
            onProposal(result.proposal);
          })}>Test on past cases</button>
        ) : null}
        {proposal.status === "tested" && overview.admin ? (
          <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => run(async () => onProposal((await agentBuilder.approve(proposal.id, workspaceId)).proposal))}>Hire in draft mode</button>
        ) : null}
        {proposal.status !== "approved" && proposal.status !== "dismissed" ? (
          <button type="button" className={BTN} disabled={busy} onClick={() => run(async () => onProposal((await agentBuilder.dismissProposal(proposal.id, workspaceId)).proposal))}>Dismiss</button>
        ) : null}
      </div>
      {cases && (proposal.status === "testing" || proposal.status === "tested") ? (
        <ul className="flex flex-col gap-3" aria-label="Replay cases">
          <li className={MUTED}>Each test run refuses every write. Approve the test runs in Threads, then compare and rate each case.</li>
          {cases.map((item) => (
            <ReplayCaseRow key={item.id} proposal={proposal} item={item} workspaceId={workspaceId} onChange={(next, updated) => {
              setCases((current) => current?.map((entry) => (entry.id === next.id ? next : entry)) ?? null);
              if (updated) onProposal(updated);
            }} />
          ))}
        </ul>
      ) : null}
      {proposal.status === "approved" && proposal.customAgentId ? (
        <TrustSection employeeId={proposal.customAgentId} workspaceId={workspaceId} trustedMode={overview.trustedMode} admin={overview.admin} />
      ) : null}
      {error ? <StatusNotice tone="err">{error}</StatusNotice> : null}
    </article>
  );
}

/** Suggested agents: proposals drafted from the work this workspace repeats. */
export function SuggestedAgentsPanel({ workspaceId }: { workspaceId?: string }): JSX.Element {
  const [overview, setOverview] = useState<AgentBuilderOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    agentBuilder.overview(workspaceId).then((next) => { if (live) setOverview(next); }).catch((caught) => { if (live) setError(errorText(caught)); });
    return () => { live = false; };
  }, [workspaceId]);
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await task(); } catch (caught) { setError(errorText(caught)); } finally { setBusy(false); }
  };
  const visible = overview?.proposals.filter((proposal) => proposal.status !== "dismissed") ?? [];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={MUTED}>
          Shiba looks at work your team repeats and suggests agents for it. Each agent starts in draft mode: you approve every run.
          {overview?.lastScanAt ? ` Last checked ${formatTimeAgo(overview.lastScanAt)}.` : ""}
        </p>
        <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => run(async () => setOverview(await agentBuilder.scan(workspaceId)))}>
          {busy ? "Looking…" : "Find agents"}
        </button>
      </div>
      {error ? <StatusNotice tone="err">{error}</StatusNotice> : null}
      {overview && visible.length === 0 ? (
        <EmptyState title="No suggestions yet" detail="Shiba needs the same work at least 3 times across 2 weeks. Tap Find agents to check now." />
      ) : null}
      {overview ? visible.map((proposal) => (
        <ProposalCard key={proposal.id} proposal={proposal} workspaceId={workspaceId} overview={overview} onProposal={(next) => {
          setOverview((current) => current ? { ...current, proposals: current.proposals.map((item) => (item.id === next.id ? next : item)) } : current);
        }} />
      )) : null}
      {overview?.admin ? (
        <label className="flex items-start gap-2 text-xs">
          <input type="checkbox" checked={overview.trustedMode} disabled={busy} onChange={(event) => {
            const next = event.target.checked;
            void run(async () => {
              await agentBuilder.setTrustedMode(next, workspaceId);
              setOverview((current) => current ? { ...current, trustedMode: next } : current);
            });
          }} />
          <span>
            Trusted mode (shadow). Agents that earn trust record the approvals they would skip. Every run and every send still waits for you.
            Payments, deletes, new recipients and public posts always need your approval.
          </span>
        </label>
      ) : null}
    </div>
  );
}

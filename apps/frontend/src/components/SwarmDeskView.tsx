import { useMemo, useState, type JSX } from "react";
import {
  SWARM_LANES,
  formatRunAge,
  projectSwarmDesk,
  parseSwarmIntake,
  type SwarmCard,
  type SwarmLane,
  type SwarmMode,
  type SwarmRunInput,
} from "@shiba/shared";
import { parseRepoName } from "../ui-helpers";

export interface SwarmDeskViewProps {
  runs: SwarmRunInput[];
  onApplyIntake: (prompt: string) => void;
  shareUrlFor: (runId: string) => Promise<string>;
  onResolve?: (runId: string) => Promise<void> | void;
  onOpenRun?: (runId: string) => void;
}

const LANE_LABELS: Record<SwarmLane, string> = {
  backlog: "Backlog",
  in_progress: "In progress",
  needs_review: "Needs review",
  archived: "Archived",
};

const MODE_LABELS: Record<SwarmMode, string> = {
  den: "Den",
  build: "Build",
  review: "Review",
};

export function SwarmDeskView({
  runs,
  onApplyIntake,
  shareUrlFor,
  onResolve,
  onOpenRun,
}: SwarmDeskViewProps): JSX.Element {
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [intakeText, setIntakeText] = useState("");
  const [search, setSearch] = useState("");
  const [resolving, setResolving] = useState<Record<string, boolean>>({});
  const [resolveErrors, setResolveErrors] = useState<Record<string, string>>({});
  const [shareUrls, setShareUrls] = useState<Record<string, string>>({});
  const [shareErrors, setShareErrors] = useState<Record<string, string>>({});
  const [sharingRunIds, setSharingRunIds] = useState<Record<string, boolean>>({});

  const parsedIntake = useMemo(() => parseSwarmIntake(intakeText), [intakeText]);
  const isApplyDisabled = !parsedIntake.prompt.trim();

  const desk = useMemo(() => projectSwarmDesk(runs), [runs]);
  const selectedCard = Object.values(desk).flat().find((card) => card.runId === selectedRunId) ?? null;
  const handleResolve = async (runId: string) => {
    if (!onResolve || resolving[runId]) return;
    setResolving((previous) => ({ ...previous, [runId]: true }));
    setResolveErrors((previous) => ({ ...previous, [runId]: "" }));
    try { await onResolve(runId); }
    catch (error) {
      setResolveErrors((previous) => ({ ...previous, [runId]: error instanceof Error ? error.message : String(error) }));
    } finally { setResolving((previous) => ({ ...previous, [runId]: false })); }
  };

  const handleApply = () => {
    if (isApplyDisabled) return;
    onApplyIntake(parsedIntake.prompt);
  };

  const handleShare = async (runId: string) => {
    setSharingRunIds((prev) => ({ ...prev, [runId]: true }));
    setShareErrors((prev) => {
      const next = { ...prev };
      delete next[runId];
      return next;
    });

    try {
      const url = await shareUrlFor(runId);
      setShareUrls((prev) => ({ ...prev, [runId]: url }));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setShareErrors((prev) => ({ ...prev, [runId]: message }));
    } finally {
      setSharingRunIds((prev) => {
        const next = { ...prev };
        delete next[runId];
        return next;
      });
    }
  };

  return (
    <div className="flex-1 min-w-0 min-h-0 overflow-y-auto overscroll-contain bg-[var(--bg)] text-[var(--fg)]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col gap-6">
        {/* Header row */}
        <div>
          <h2 className="text-lg font-semibold font-sans tracking-tight text-[var(--fg)]">
            Swarm desk
          </h2>
          <p className="text-xs text-[var(--muted-foreground-2)] mt-0.5">
            Backlog, in progress, needs review, archived. Threads queue here. Concurrent sandboxes stay capped by wrangler max_instances. Marking a task resolved does not approve publication.
          </p>
        </div>

        {/* Intake composer */}
        <section className="bg-[var(--card)] border border-[var(--border-2)] rounded-[var(--radius-button)] p-4 shadow-[var(--sh-card)] flex flex-col gap-3">
          <label htmlFor="swarm-intake-textarea" className="text-xs font-semibold text-[var(--fg)]">
            Linear link, Sentry link, or a plain task
          </label>
          <textarea
            id="swarm-intake-textarea"
            value={intakeText}
            onChange={(e) => setIntakeText(e.target.value)}
            placeholder="Paste a Linear issue URL, Sentry issue link, or plain task description..."
            rows={3}
            className="w-full resize-y bg-[var(--panel)] border border-[var(--border-1)] rounded-[var(--radius-button)] p-2.5 text-xs font-mono text-[var(--fg)] placeholder-[var(--muted-foreground-3)]/70 focus:outline-none focus:border-[color-mix(in_oklch,var(--accent-border)_50%,transparent)] focus:ring-1 focus:ring-[var(--ring)] transition-colors motion-reduce:transition-none"
          />
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={handleApply}
              disabled={isApplyDisabled}
              className="bg-[var(--primary)] text-[var(--primary-text)] hover:bg-[color-mix(in_oklch,var(--primary)_88%,black)] min-h-9 rounded-[var(--radius-button)] text-xs font-semibold px-4 py-1.5 flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
            >
              Use as task
            </button>
          </div>
        </section>

        {/* Four lanes: stacked below lg, 4 columns from lg (1024px) */}
        <input
          type="search"
          aria-label="Search threads"
          placeholder="Search threads…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="w-full min-h-11 bg-[var(--card)] border border-[var(--border-2)] rounded-[var(--radius-button)] px-3 text-sm text-[var(--fg)] placeholder-[var(--muted-foreground-3)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
        />
        {selectedCard ? <section aria-label="Selected run summary" className="border border-[var(--border-2)] bg-[var(--card)] p-4"><h3 className="text-sm font-semibold">{selectedCard.title}</h3><p className="mt-1 text-xs text-[var(--muted-foreground-2)]">{selectedCard.repoUrl} · {selectedCard.baseBranch} · {selectedCard.status}</p><p className="mt-2 text-xs">{selectedCard.task}</p>{selectedCard.pullUrl ? <a className="mt-2 inline-block text-xs underline" href={selectedCard.pullUrl}>Pull request</a> : null}</section> : null}
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 items-start">
          {SWARM_LANES.map((lane) => {
            const cards: SwarmCard[] = desk[lane].filter((card) =>
              [card.title, card.repoUrl, card.runId, card.issueRef ?? ""].some((value) => value.toLowerCase().includes(search.trim().toLowerCase())),
            );
            const laneLabel = LANE_LABELS[lane];

            return (
              <section
                key={lane}
                aria-label={laneLabel}
                className="paper-window rounded-[var(--radius-button)] overflow-hidden flex flex-col"
              >
                <header className="bez-titlebar">
                  <h3 className="text-[12px] font-mono">
                    {laneLabel}
                  </h3>
                  <span className="text-[12px] font-mono text-white/90">
                    {cards.length}
                  </span>
                </header>

                <div className="p-3 bg-[var(--card)] flex flex-col gap-3 min-h-[140px]">
                  {cards.length === 0 ? (
                    <div className="py-8 text-center text-xs text-[var(--muted-foreground-2)]">
                      Nothing in this lane.
                    </div>
                  ) : (
                    cards.map((card) => {
                      const shareUrl = shareUrls[card.runId];
                      const shareError = shareErrors[card.runId];
                      const isSharing = Boolean(sharingRunIds[card.runId]);
                      const modeLabel = MODE_LABELS[card.mode];
                      const repoName = parseRepoName(card.repoUrl);

                      return (
                        <article
                          key={card.runId}
                          className="bg-[var(--card)] border border-[var(--border-2)] rounded-[var(--radius-button)] p-3 shadow-[var(--sh-card)] flex flex-col gap-2.5 transition-colors hover:border-[color-mix(in_oklch,var(--accent-border)_30%,transparent)] motion-reduce:transition-none"
                        >
                          {/* Title */}
                          <h4 className="text-[13px] font-medium text-[var(--fg)] leading-snug break-words">
                            {card.title}
                          </h4>
                          <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--muted-foreground-2)]">
                            {card.issueRef ? <span className="font-mono border border-[var(--border-2)] px-1.5 py-0.5">{card.issueRef}</span> : null}
                            <span>{formatRunAge(card.updatedAt, Date.now())}</span>
                            {card.costUsd != null ? <span>${card.costUsd.toFixed(2)}</span> : null}
                          </div>

                          {/* Mode chip and Repo */}
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[12px] font-bold border rounded-[var(--radius-button)] px-2 py-0.5 text-[var(--text-link)] border-[color-mix(in_oklch,var(--accent-border)_30%,transparent)] bg-[var(--primary-soft)]">
                              {modeLabel}
                            </span>
                            <span className="text-[12px] font-mono text-[var(--muted-foreground-2)] truncate">
                              {repoName}
                            </span>
                          </div>

                          {/* Screenshot preview if present */}
                          {typeof card.screenshotUrl === "string" && card.screenshotUrl.trim().length > 0 ? (
                            <div className="border border-[var(--border-1)] overflow-hidden bg-[var(--bg)]">
                              <img
                                src={card.screenshotUrl}
                                alt="Run preview"
                                className="w-full h-auto block object-cover"
                              />
                            </div>
                          ) : null}

                          <div className="flex gap-3">
                            <button type="button" className="min-h-11 text-xs underline" aria-pressed={selectedRunId === card.runId} onClick={() => setSelectedRunId((current) => current === card.runId ? null : card.runId)}>Show summary</button>
                            {onOpenRun ? <button type="button" className="min-h-11 text-xs underline" onClick={() => { setSelectedRunId(card.runId); onOpenRun(card.runId); }}>{card.status === "completed" ? "Review result" : "Open run"}</button> : null}
                          </div>
                          {/* Share button & results */}
                          <div className="pt-1 border-t border-[var(--border-1)] flex flex-col gap-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => handleShare(card.runId)}
                                disabled={isSharing}
                                className="text-[12px] font-mono font-medium text-[var(--text-link)] hover:text-[var(--text-link)] border border-[var(--border-1)] hover:border-[color-mix(in_oklch,var(--accent-border)_40%,transparent)] bg-[var(--card)] px-2.5 py-1 rounded-[var(--radius-button)] transition-colors disabled:opacity-50 motion-reduce:transition-none"
                              >
                                {isSharing ? "Sharing..." : "Share"}
                              </button>
                              {lane === "needs_review" && onResolve ? (
                                <button type="button" onClick={() => handleResolve(card.runId)} disabled={Boolean(resolving[card.runId])}
                                  className="min-h-11 text-[12px] font-mono text-[var(--text-link)] border border-[var(--border-2)] px-2 rounded-[var(--radius-button)] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
                                  {resolving[card.runId] ? "Resolving..." : "Mark resolved"}
                                </button>
                              ) : null}
                            </div>

                            {shareUrl ? (
                              <div className="text-[12px] font-mono text-[var(--success-fg)] bg-[color-mix(in_oklch,var(--success)_12%,transparent)] border border-[color-mix(in_oklch,var(--success)_30%,transparent)] px-2 py-1 rounded-[var(--radius-button)] break-all select-all">
                                {shareUrl}
                              </div>
                            ) : null}

                            {shareError ? (
                              <div className="text-[12px] font-mono text-[var(--destructive)] bg-[var(--destructive-soft)] border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] px-2 py-1 rounded-[var(--radius-button)] break-all">
                                {shareError}
                              </div>
                            ) : null}
                            {resolveErrors[card.runId] ? <div role="alert" className="text-[12px] font-mono text-[var(--destructive)] border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] px-2 py-1 break-all">{resolveErrors[card.runId]}</div> : null}
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

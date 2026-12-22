import type { JSX } from "react";

export interface RouterCandidate {
  actorId: string;
  name: string;
}

/** Reason for a primary-bot handoff, plus a picker that creates another handoff. */
export function RouterChip({
  reason,
  candidates,
  runActive = false,
  disabled = false,
  onReassign,
}: {
  reason: string;
  candidates: RouterCandidate[];
  runActive?: boolean;
  disabled?: boolean;
  onReassign: (actorId: string) => void;
}): JSX.Element {
  return (
    <section aria-label="Router decision" className="mt-1 w-full max-w-lg px-3 py-1 text-[13px] text-(--muted-foreground-1)">
      <p className="wrap-anywhere">because {reason}</p>
      {runActive ? (
        <p className="mt-1 text-xs text-(--muted-foreground-2)">
          This employee is working. Reassign creates a new handoff that still waits for approval.
        </p>
      ) : null}
      <label className="mt-1 flex flex-wrap items-center gap-2 text-xs text-(--muted-foreground-2)">
        Reassign
        <select
          aria-label="Reassign"
          value=""
          disabled={disabled || candidates.length === 0}
          onChange={(event) => {
            const actorId = event.target.value;
            if (actorId) onReassign(actorId);
          }}
          className="min-h-11 min-w-0 max-w-full rounded-md border border-(--border-1) bg-(--card) px-2 text-base text-(--fg) sm:text-sm"
        >
          <option value="">Choose an employee</option>
          {candidates.map((candidate) => (
            <option key={candidate.actorId} value={candidate.actorId}>
              {candidate.name}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}

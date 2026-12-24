/**
 * BrainView — the company brain: a review queue for facts the extraction job found
 * (accept, dismiss, pick the right record), the list of people, projects and customers,
 * and a readable page per record built from its facts. Every fact names its source.
 * Old current facts are marked "Due for a check" and listed with a "Still true" button.
 * Facts accepted automatically from a trusted source say so, with an "Undo" button that puts
 * them back in the review queue.
 */
import type {
  BrainClaim,
  BrainEntity,
  BrainEntityDetail,
  BrainEntityKind,
  BrainOpenItems,
  BrainPredicate,
} from "@shiba/shared";
import { Check, Clock, Network, Pencil, Plus, RefreshCw, RotateCcw, X } from "lucide-react";
import { type JSX, useCallback, useEffect, useMemo, useState } from "react";
import { teamWorkspaceHeaders } from "../team-workspaces-client";
import { EmptyState } from "./ui/ContextPanel";

const BUTTON =
  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full border border-(--border-1) bg-(--card) px-3 py-1.5 text-xs font-medium text-(--fg) transition-colors hover:bg-(--panel) disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";
const PRIMARY =
  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full bg-(--primary) px-3 py-1.5 text-xs font-medium text-(--primary-text) hover:bg-(--button-primary-hover) transition-colors disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)";
const FIELD =
  "w-full rounded-lg border border-(--border-1) bg-(--card) px-2.5 py-1.5 text-xs text-(--fg) placeholder:text-(--muted-foreground-3) focus:outline-hidden focus:ring-1 focus:ring-(--ring)";
const DUE_MARKER =
  "inline-flex items-center gap-1 rounded-full border border-[color-mix(in_oklch,var(--warning-fg)_30%,transparent)] bg-[color-mix(in_oklch,var(--warning-fg)_12%,transparent)] px-2 py-0.5 text-[12px] font-medium text-(--warning-fg)";
/** The server ends a page line with this for a fact due for a check (`BRAIN_DUE_MARK`). */
const PAGE_DUE_LINE = /^(.*) · due for a check, last checked (\d{4}-\d{2}-\d{2})$/;

function DueMarker({ checkedAt }: { checkedAt?: string }): JSX.Element {
  return (
    <span className={DUE_MARKER} title={checkedAt ? `Last checked ${checkedAt}` : undefined}>
      <Clock className="size-3" aria-hidden="true" />
      Due for a check
    </span>
  );
}

const PREDICATES: BrainPredicate[] = [
  "role",
  "team",
  "works_on",
  "owns",
  "reports_to",
  "customer_of",
  "status",
  "deadline",
  "decision",
  "contact",
  "note",
];
const KINDS: BrainEntityKind[] = ["person", "project", "customer", "team", "other"];

export const PREDICATE_LABELS: Record<BrainPredicate, string> = {
  role: "Role",
  team: "Team",
  works_on: "Works on",
  owns: "Owns",
  reports_to: "Reports to",
  customer_of: "Customer of",
  status: "Status",
  deadline: "Deadline",
  decision: "Decision",
  contact: "Contact",
  note: "Note",
};

/** A failed brain request. `status` is null when the request did not reach the server. */
export class BrainRequestError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    /** The server's error code, when it sent one (e.g. "brain_off_deployment"). */
    readonly code?: string,
  ) {
    super(message);
  }
}

export const BRAIN_OFFLINE_TEXT = "Could not reach Shiba. Check your connection, then try again.";

/**
 * Text a person sees for a failed request. The server's own text names only what this viewer
 * can read, so it is kept where it says what to do. A server fault never shows its raw text.
 */
export function brainErrorText(status: number, serverText?: string): string {
  if (status === 401) return "Your session has ended. Sign in again.";
  if (status === 429) return "Too many requests. Wait a moment, then try again.";
  if (status >= 500 && !(status === 503 && serverText))
    return "Company brain is not responding right now. Try again in a minute.";
  if (serverText) return serverText;
  if (status === 403) return "You do not have access to this.";
  if (status === 404) return "This is no longer here. Refresh to see the latest.";
  if (status === 409) return "This changed meanwhile. Refresh and try again.";
  return `Request failed (${status}).`;
}

async function brainJson<T>(path: string, workspaceId?: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  // A team workspace is selected explicitly; every route rechecks membership.
  for (const [name, value] of Object.entries(teamWorkspaceHeaders(workspaceId)))
    headers.set(name, value);
  if (init?.body) headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(path, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
      headers,
    });
  } catch {
    throw new BrainRequestError(BRAIN_OFFLINE_TEXT, null);
  }
  const body = (await response.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!response.ok)
    throw new BrainRequestError(
      brainErrorText(response.status, typeof body.error === "string" ? body.error : undefined),
      response.status,
      typeof body.code === "string" ? body.code : undefined,
    );
  return body;
}

function messageOf(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}

/** Older servers do not send every list; a missing list is empty. */
function openItemsOf(body: Partial<BrainOpenItems>): BrainOpenItems {
  return {
    pending: body.pending ?? [],
    unresolved: body.unresolved ?? [],
    conflicts: body.conflicts ?? [],
    dueForCheck: body.dueForCheck ?? [],
    handovers: body.handovers ?? [],
  };
}

const NO_OPEN_ITEMS: BrainOpenItems = openItemsOf({});

/**
 * Where the brain stands for this viewer. The settings route tells the cases apart: 404 means
 * the deployment has no brain; `enabled: false` means the workspace has not turned it on.
 */
type BrainGate =
  | { kind: "loading" }
  | { kind: "deployment-off" }
  | { kind: "workspace-off"; canEdit: boolean }
  | { kind: "on" }
  | { kind: "error" };

/** First-run guide: shown while the viewer has no records, nothing to review and nothing to check. */
function BrainFirstRun(): JSX.Element {
  return (
    <section
      className="flex flex-col gap-2 rounded-xl border border-dashed border-(--border-1) bg-(--card) p-4"
      aria-label="Get started"
    >
      <p className="text-sm font-semibold text-(--fg)">No facts yet</p>
      <ol className="flex list-decimal flex-col gap-1 pl-4 text-xs text-(--muted-foreground-1)">
        <li>Add a file or a note to this workspace, or sync a Slack channel.</li>
        <li>
          Shiba reads it and lists the facts it finds here. This can take a few minutes. Press
          Refresh to check.
        </li>
        <li>Accept the facts that are right. Shiba uses only accepted facts.</li>
      </ol>
      <p className="text-xs text-(--muted-foreground-2)">
        Shiba also reads the files and notes you already have, a few at a time. You can also add
        a fact you know below.
      </p>
    </section>
  );
}

function day(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function claimSourceLabel(
  claim: Pick<BrainClaim, "sourceName" | "sourceKind" | "statedAt">,
): string {
  return `${claim.sourceName ?? claim.sourceKind} · ${day(claim.statedAt)}`;
}

/** Asks if an older owner still owns a thing that a newer fact gives to someone else. */
function HandoverItem({
  handover: { objectName, older, newer },
  busy,
  onAction,
}: {
  handover: BrainOpenItems["handovers"][number];
  busy: boolean;
  onAction: (body: Record<string, unknown>) => void;
}) {
  return (
    <li
      className="rounded-xl border border-(--border-1) bg-(--card) p-3"
      data-testid="brain-handover-item"
    >
      <p className="text-sm text-(--fg)">
        <span className="font-semibold">{objectName}</span> · {newer.entityName} owns it now. Does{" "}
        {older.entityName} still own it too?
      </p>
      <p className="mt-1 font-mono text-[12px] text-(--muted-foreground-2)">
        {newer.entityName}: {claimSourceLabel(newer)}
      </p>
      <p className="font-mono text-[12px] text-(--muted-foreground-2)">
        {older.entityName}: {claimSourceLabel(older)}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          className={PRIMARY}
          disabled={busy}
          onClick={() =>
            onAction({ action: "end_ownership", claimId: older.id, newerClaimId: newer.id })
          }
        >
          No, only {newer.entityName}
        </button>
        <button
          type="button"
          className={BUTTON}
          disabled={busy}
          onClick={() => onAction({ action: "keep_ownership", claimId: older.id, newerClaimId: newer.id })}
        >
          Yes, both own it
        </button>
      </div>
    </li>
  );
}

/** "Accepted automatically from <source>" and an Undo button that sends the fact back to review. */
function AutoAccepted({
  claim,
  busy,
  onAction,
}: {
  claim: BrainClaim;
  busy: boolean;
  onAction: (body: Record<string, unknown>) => void;
}): JSX.Element {
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs text-(--muted-foreground-2)">
      <span>Accepted automatically from {claim.sourceName ?? claim.sourceKind}</span>
      <button
        type="button"
        className={BUTTON}
        disabled={busy}
        onClick={() => onAction({ action: "undo_auto_accept", claimId: claim.id })}
      >
        <RotateCcw className="size-3.5" aria-hidden="true" />
        Undo
      </button>
    </span>
  );
}

/** Minimal renderer for the server's entity page markdown: headings, bullets with bold labels, text. */
export function BrainPage({ markdown }: { markdown: string }): JSX.Element {
  const unescape = (value: string) => value.replace(/\\([\\`*_[\]<>|#])/g, "$1");
  const blocks = markdown.split("\n").filter((line) => line.trim() !== "");
  return (
    <article className="flex flex-col gap-2" aria-label="Record page">
      {blocks.map((line, index) => {
        const key = `${index}-${line.slice(0, 12)}`;
        if (line.startsWith("# "))
          return (
            <h3 key={key} className="text-xl font-medium text-(--fg)">
              {unescape(line.slice(2))}
            </h3>
          );
        if (line.startsWith("## "))
          return (
            <h4 key={key} className="mt-3 text-sm font-semibold text-(--fg)">
              {unescape(line.slice(3))}
            </h4>
          );
        if (line.startsWith("- ")) {
          // Anchored at the end: a value is always followed by its source, so it cannot fake this.
          const due = PAGE_DUE_LINE.exec(line);
          const checkedAt = due?.[2];
          const text = due?.[1] ?? line;
          const match = /^- \*\*(.+?):\*\* (.*)$/.exec(text);
          return (
            <p
              key={key}
              className="rounded-lg border border-(--border-1) bg-(--card) px-3 py-2 text-sm text-(--fg)"
            >
              {match ? (
                <>
                  <span className="font-semibold">{unescape(match[1]!)}:</span>{" "}
                  {unescape(match[2]!)}
                </>
              ) : (
                unescape(text.slice(2))
              )}
              {checkedAt ? (
                <>
                  {" "}
                  <DueMarker checkedAt={checkedAt} />
                </>
              ) : null}
            </p>
          );
        }
        return (
          <p key={key} className="text-xs text-(--muted-foreground-2)">
            {unescape(line)}
          </p>
        );
      })}
    </article>
  );
}

function ReviewItem({
  claim,
  subject,
  onAction,
  busy,
  candidates,
  conflict = false,
  due = false,
}: {
  claim: BrainClaim;
  subject: string;
  busy: boolean;
  candidates?: Array<{ entityId: string; name: string }>;
  /** A confirmed value that disagrees with another; it is settled by dismissing or editing. */
  conflict?: boolean;
  /** A current fact not checked for a while; it is kept with "Still true" or fixed with Edit. */
  due?: boolean;
  onAction: (body: Record<string, unknown>) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(claim.value);
  // A confirmed fact (in conflict or due for a check) is fixed in place, not accepted.
  const confirmed = conflict || due;
  return (
    <li
      className="rounded-xl border border-(--border-1) bg-(--card) p-3"
      data-testid="brain-review-item"
    >
      <p className="text-sm text-(--fg)">
        <span className="font-semibold">{subject}</span> · {PREDICATE_LABELS[claim.predicate]}:{" "}
        {claim.value}
        {due ? (
          <>
            {" "}
            <DueMarker checkedAt={claim.checkedAt ? day(claim.checkedAt) : undefined} />
          </>
        ) : null}
      </p>
      <p className="mt-1 font-mono text-[12px] text-(--muted-foreground-2)">
        {claimSourceLabel(claim)}
        {due && claim.checkedAt ? ` · last checked ${day(claim.checkedAt)}` : ""}
      </p>
      {conflict ? (
        <p className="mt-1 text-xs text-(--muted-foreground-2)">
          Dismiss the value that is wrong. The other value then becomes current.
        </p>
      ) : null}
      {claim.autoAccepted ? (
        <div className="mt-1">
          <AutoAccepted claim={claim} busy={busy} onAction={onAction} />
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        {due ? (
          <button
            type="button"
            className={PRIMARY}
            disabled={busy}
            onClick={() => onAction({ action: "verify_claim", claimId: claim.id })}
          >
            <Check className="size-3.5" aria-hidden="true" />
            Still true
          </button>
        ) : conflict ? null : candidates ? (
          candidates.map((candidate) => (
            <button
              key={candidate.entityId}
              type="button"
              className={BUTTON}
              disabled={busy}
              onClick={() =>
                onAction({
                  action: "resolve_claim",
                  claimId: claim.id,
                  entityId: candidate.entityId,
                })
              }
            >
              <Check className="size-3.5" aria-hidden="true" />
              This is {candidate.name}
            </button>
          ))
        ) : (
          <button
            type="button"
            className={PRIMARY}
            disabled={busy}
            onClick={() => onAction({ action: "accept_claim", claimId: claim.id })}
          >
            <Check className="size-3.5" aria-hidden="true" />
            Accept
          </button>
        )}
        {due ? null : (
          <button
            type="button"
            className={BUTTON}
            disabled={busy}
            onClick={() => onAction({ action: "dismiss_claim", claimId: claim.id })}
          >
            <X className="size-3.5" aria-hidden="true" />
            Dismiss
          </button>
        )}
        {candidates ? null : (
          <button
            type="button"
            className={BUTTON}
            disabled={busy}
            aria-expanded={editing}
            onClick={() => setEditing((open) => !open)}
          >
            <Pencil className="size-3.5" aria-hidden="true" />
            Edit
          </button>
        )}
      </div>
      {editing ? (
        <form
          className="mt-2 flex flex-wrap gap-2"
          aria-label="Edit fact"
          onSubmit={(event) => {
            event.preventDefault();
            // Saving the corrected value also accepts the fact.
            onAction({
              action: "edit_claim",
              claimId: claim.id,
              value: draft.trim(),
              expectedValue: claim.value,
            });
            setEditing(false);
          }}
        >
          <input
            className={FIELD}
            aria-label="Corrected value"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            required
            maxLength={400}
          />
          <button type="submit" className={PRIMARY} disabled={busy || !draft.trim()}>
            {confirmed ? "Save" : "Save and accept"}
          </button>
        </form>
      ) : null}
    </li>
  );
}

function AddFactForm({ onSaved, workspaceId }: { onSaved: () => void; workspaceId?: string }) {
  const [subject, setSubject] = useState("");
  const [subjectKind, setSubjectKind] = useState<BrainEntityKind>("person");
  const [predicate, setPredicate] = useState<BrainPredicate>("role");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  return (
    <form
      className="flex flex-col gap-2 rounded-xl border border-(--border-1) bg-(--surface-subtle) p-3"
      aria-label="Add a fact"
      onSubmit={(event) => {
        event.preventDefault();
        setSaving(true);
        setError(null);
        brainJson("/api/brain/corrections", workspaceId, {
          method: "POST",
          body: JSON.stringify({
            action: "state_fact",
            fact: { subject, subjectKind, predicate, value },
          }),
        })
          .then(() => {
            setSubject("");
            setValue("");
            onSaved();
          })
          .catch((cause: unknown) =>
            setError(cause instanceof Error ? cause.message : "Could not save the fact."),
          )
          .finally(() => setSaving(false));
      }}
    >
      <p className="text-xs font-semibold text-(--fg)">Add a fact you know</p>
      {/* Fields lock while a save runs, so the save never clears a newer draft. */}
      <fieldset className="grid gap-2 sm:grid-cols-2" disabled={saving}>
        <input
          className={FIELD}
          aria-label="Name"
          placeholder="Name, for example Ada Lovelace"
          value={subject}
          onChange={(event) => setSubject(event.target.value)}
          required
          maxLength={120}
        />
        <select
          className={FIELD}
          aria-label="Kind"
          value={subjectKind}
          onChange={(event) => setSubjectKind(event.target.value as BrainEntityKind)}
        >
          {KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {kind}
            </option>
          ))}
        </select>
        <select
          className={FIELD}
          aria-label="Fact type"
          value={predicate}
          onChange={(event) => setPredicate(event.target.value as BrainPredicate)}
        >
          {PREDICATES.map((item) => (
            <option key={item} value={item}>
              {PREDICATE_LABELS[item]}
            </option>
          ))}
        </select>
        <input
          className={FIELD}
          aria-label="Value"
          placeholder="Value"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          required
          maxLength={400}
        />
      </fieldset>
      {error ? (
        <p role="alert" className="text-xs text-rose-600">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        className={`${PRIMARY} self-start`}
        disabled={saving || !subject.trim() || !value.trim()}
      >
        <Plus className="size-3.5" aria-hidden="true" />
        Save fact
      </button>
    </form>
  );
}

export function BrainView({ workspaceId }: { workspaceId?: string } = {}): JSX.Element {
  const [gate, setGate] = useState<BrainGate>({ kind: "loading" });
  const [entities, setEntities] = useState<BrainEntity[]>([]);
  const [open, setOpen] = useState<BrainOpenItems>(NO_OPEN_ITEMS);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState<string | null>(null);
  /** Live facts of the selected record that a trusted source accepted without review. */
  const [autoFacts, setAutoFacts] = useState<BrainClaim[]>([]);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageAttempt, setPageAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    // A failed read keeps what is already shown; only a first read becomes a full-page error.
    const fail = (cause: unknown) => {
      setError(messageOf(cause, "Company brain did not load."));
      setGate((current) => (current.kind === "on" ? current : { kind: "error" }));
    };
    try {
      // The data reads answer 404 while the brain is off; the settings read says why.
      const [settings, list, items] = await Promise.allSettled([
        brainJson<{ enabled?: unknown; canEdit?: unknown }>("/api/brain/settings", workspaceId),
        brainJson<{ entities?: BrainEntity[] }>("/api/brain/entities", workspaceId),
        brainJson<Partial<BrainOpenItems>>("/api/brain/open-items", workspaceId),
      ]);
      if (settings.status === "rejected") {
        // Only the deployment's own "off" answer means that; another 404 (a workspace you left,
        // a membership read that failed) is an error with Try again.
        if (
          settings.reason instanceof BrainRequestError &&
          settings.reason.code === "brain_off_deployment"
        )
          setGate({ kind: "deployment-off" });
        else fail(settings.reason);
        return;
      }
      if (typeof settings.value.enabled !== "boolean") {
        fail(new Error("Company brain settings could not be read. Try again."));
        return;
      }
      if (!settings.value.enabled) {
        // Nothing from an earlier read stays on screen once the brain is off.
        setEntities([]);
        setOpen(NO_OPEN_ITEMS);
        setSelected(null);
        setGate({ kind: "workspace-off", canEdit: settings.value.canEdit === true });
        return;
      }
      if (list.status === "rejected" || items.status === "rejected") {
        fail(list.status === "rejected" ? list.reason : (items as PromiseRejectedResult).reason);
        return;
      }
      const loaded = list.value.entities ?? [];
      setEntities(loaded);
      setOpen(openItemsOf(items.value));
      setSelected((current) => current ?? loaded[0]?.id ?? null);
      setGate({ kind: "on" });
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  const turnOn = useCallback(() => {
    setBusy(true);
    setError(null);
    brainJson("/api/brain/settings", workspaceId, {
      method: "PUT",
      body: JSON.stringify({ enabled: true }),
    })
      .then(load)
      .catch((cause: unknown) => setError(messageOf(cause, "Company brain did not turn on.")))
      .finally(() => setBusy(false));
  }, [load, workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selected) {
      setPage(null);
      setAutoFacts([]);
      return;
    }
    let cancelled = false;
    setPageError(null);
    // Best effort: without the record's facts the page still shows, only without Undo buttons.
    brainJson<BrainEntityDetail>(`/api/brain/entities/${encodeURIComponent(selected)}`, workspaceId)
      .then((detail) => {
        if (!cancelled)
          setAutoFacts(
            detail.claims.filter(
              (claim) =>
                claim.autoAccepted &&
                claim.entityId === selected &&
                (claim.status === "current" || claim.status === "conflict"),
            ),
          );
      })
      .catch(() => {
        if (!cancelled) setAutoFacts([]);
      });
    brainJson<{ markdown: string }>(
      `/api/brain/entities/${encodeURIComponent(selected)}/page`,
      workspaceId,
    )
      .then((body) => {
        if (!cancelled) setPage(body.markdown);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setPage(null);
        setPageError(messageOf(cause, "This record did not load."));
      });
    return () => {
      cancelled = true;
    };
    // pageAttempt reruns the read when the person presses Try again.
  }, [selected, entities, workspaceId, pageAttempt]);

  const act = useCallback(
    (body: Record<string, unknown>) => {
      setBusy(true);
      brainJson("/api/brain/corrections", workspaceId, {
        method: "POST",
        body: JSON.stringify(body),
      })
        .then(load)
        .catch((cause: unknown) => setError(messageOf(cause, "That change did not save.")))
        .finally(() => setBusy(false));
    },
    [load, workspaceId],
  );

  const grouped = useMemo(() => {
    const groups = new Map<BrainEntityKind, BrainEntity[]>();
    for (const entity of entities)
      groups.set(entity.kind, [...(groups.get(entity.kind) ?? []), entity]);
    return KINDS.flatMap((kind) =>
      groups.get(kind)?.length ? [[kind, groups.get(kind)!] as const] : [],
    );
  }, [entities]);

  const reviewCount = open.pending.length + open.unresolved.length + open.conflicts.length;
  const firstRun =
    !entities.length && !reviewCount && !open.dueForCheck.length && !open.handovers.length;

  if (gate.kind === "loading")
    return (
      <div role="status" aria-busy="true" className="flex">
        <EmptyState icon={Network} title="Loading Company brain…" />
      </div>
    );
  if (gate.kind === "deployment-off")
    return (
      <EmptyState
        icon={Network}
        title="Company brain is not available"
        description="This Shiba install does not have Company brain. Ask the person who runs it to turn it on."
      />
    );
  if (gate.kind === "error")
    return (
      <EmptyState
        icon={Network}
        title="Company brain did not load"
        description={error ?? undefined}
        action={
          <button type="button" className={BUTTON} onClick={() => void load()} disabled={loading}>
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Try again
          </button>
        }
      />
    );
  if (gate.kind === "workspace-off")
    return (
      <div className="flex flex-col items-center" data-testid="brain-off">
        <EmptyState
          icon={Network}
          title="Company brain is off for this workspace"
          description={
            gate.canEdit
              ? "Turn it on to let Shiba learn facts from this workspace's files, notes and synced chats. It also reads the files and notes you already have. People review every fact before it is used. You can turn it off in Settings → General."
              : "Ask a workspace owner or admin to turn it on in Settings → General."
          }
          action={
            gate.canEdit ? (
              <button type="button" className={PRIMARY} onClick={turnOn} disabled={busy}>
                {busy ? "Turning on…" : "Turn on Company brain"}
              </button>
            ) : undefined
          }
        />
        {error ? (
          <p role="alert" className="text-xs text-rose-600">
            {error}
          </p>
        ) : null}
      </div>
    );

  return (
    <div
      className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]"
      data-testid="brain-view"
    >
      <aside className="flex flex-col gap-3" aria-label="Records">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold text-(--fg)">Records ({entities.length})</p>
          <button
            type="button"
            className={BUTTON}
            onClick={() => void load()}
            disabled={loading}
            aria-label="Refresh"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
          </button>
        </div>
        {grouped.length ? (
          grouped.map(([kind, list]) => (
            <div key={kind} className="flex flex-col gap-1">
              <p className="font-mono text-[12px] uppercase text-(--muted-foreground-2)">{kind}</p>
              {list.map((entity) => (
                <button
                  key={entity.id}
                  type="button"
                  onClick={() => setSelected(entity.id)}
                  className={`rounded-lg px-2.5 py-1.5 text-left text-sm ${selected === entity.id ? "bg-(--panel) font-semibold text-(--fg)" : "text-(--muted-foreground-1) hover:bg-(--panel)"}`}
                >
                  {entity.name}
                </button>
              ))}
            </div>
          ))
        ) : (
          <p className="text-xs text-(--muted-foreground-2)">
            {loading ? "Loading…" : "No records yet. Accepting a fact adds its record here."}
          </p>
        )}
      </aside>

      <section className="flex flex-col gap-4">
        {error ? (
          <p role="alert" className="text-xs text-rose-600">
            {error}
          </p>
        ) : null}
        {firstRun ? (
          <BrainFirstRun />
        ) : (
          <section className="flex flex-col gap-2" aria-label="Review queue">
            <p className="text-xs font-semibold text-(--fg)">Needs your review ({reviewCount})</p>
            {reviewCount ? (
              <ul className="flex flex-col gap-2">
                {open.unresolved.map((claim) => (
                  <ReviewItem
                    key={claim.id}
                    claim={claim}
                    subject={`${claim.subject} (which one?)`}
                    candidates={claim.candidates}
                    busy={busy}
                    onAction={act}
                  />
                ))}
                {open.conflicts.map((claim) => (
                  <ReviewItem
                    key={claim.id}
                    claim={claim}
                    subject={`${claim.entityName} (sources disagree)`}
                    conflict
                    busy={busy}
                    onAction={act}
                  />
                ))}
                {open.pending.map((claim) => (
                  <ReviewItem
                    key={claim.id}
                    claim={claim}
                    subject={claim.subject}
                    busy={busy}
                    onAction={act}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-xs text-(--muted-foreground-2)">
                Nothing waiting. New facts from files, notes, meetings and synced channels show here
                first.
              </p>
            )}
          </section>
        )}
        {open.handovers.length ? (
          <section className="flex flex-col gap-2" aria-label="Changed owner">
            <p className="text-xs font-semibold text-(--fg)">
              Changed owner? ({open.handovers.length})
            </p>
            <ul className="flex flex-col gap-2">
              {open.handovers.map((handover) => (
                <HandoverItem
                  key={handover.older.id}
                  handover={handover}
                  busy={busy}
                  onAction={act}
                />
              ))}
            </ul>
          </section>
        ) : null}
        {open.dueForCheck.length ? (
          <section className="flex flex-col gap-2" aria-label="Due for a check">
            <p className="text-xs font-semibold text-(--fg)">
              Still true? ({open.dueForCheck.length})
            </p>
            <p className="text-xs text-(--muted-foreground-2)">
              No one has checked these facts for a while. Keep the ones that are still true and
              edit the rest.
            </p>
            <ul className="flex flex-col gap-2">
              {open.dueForCheck.map((claim) => (
                <ReviewItem
                  key={claim.id}
                  claim={claim}
                  subject={claim.entityName}
                  due
                  busy={busy}
                  onAction={act}
                />
              ))}
            </ul>
          </section>
        ) : null}
        {page ? <BrainPage markdown={page} /> : null}
        {page && autoFacts.length ? (
          <section className="flex flex-col gap-2" aria-label="Accepted automatically">
            <p className="text-xs font-semibold text-(--fg)">Accepted automatically</p>
            <ul className="flex flex-col gap-2">
              {autoFacts.map((claim) => (
                <li
                  key={claim.id}
                  className="flex flex-col gap-1 rounded-lg border border-(--border-1) bg-(--card) px-3 py-2 text-sm text-(--fg)"
                >
                  <span>
                    <span className="font-semibold">{PREDICATE_LABELS[claim.predicate]}:</span>{" "}
                    {claim.value}
                  </span>
                  <AutoAccepted claim={claim} busy={busy} onAction={act} />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {pageError ? (
          <div role="alert" className="flex items-center gap-2 text-xs text-rose-600">
            <span>{pageError}</span>
            <button
              type="button"
              className={BUTTON}
              onClick={() => setPageAttempt((attempt) => attempt + 1)}
            >
              Try again
            </button>
          </div>
        ) : null}
        <AddFactForm onSaved={() => void load()} workspaceId={workspaceId} />
      </section>
    </div>
  );
}

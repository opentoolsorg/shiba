import { useCallback, useEffect, useMemo, useState, type JSX } from "react";
import { BookOpen, CalendarDays, Clock, GitCompareArrows, RefreshCw, ShieldCheck } from "lucide-react";
import type {
  MemoryWikiClaim,
  MemoryWikiDay,
  MemoryWikiDayResponse,
  MemoryWikiIndexResponse,
  MemoryWikiSubject,
  MemoryWikiSubjectResponse,
} from "@shiba/shared";
import { EmptyState } from "./ui/ContextPanel";

const CONTROL = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-1)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium text-[var(--fg)] transition-colors hover:bg-[var(--panel)] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";

type Selection = { kind: "subject"; id: string } | { kind: "day"; id: string };

async function apiJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store" });
  const body = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Request failed: ${response.status}`);
  return body;
}

function timestamp(value: number): string {
  return new Date(value).toISOString();
}

function claimProvenance(claim: MemoryWikiClaim): string {
  return claim.sourceRunId === null ? "No source run · manual memory" : `Source run ${claim.sourceRunId}`;
}

function ClaimList({ claims }: { claims: MemoryWikiClaim[] }) {
  return (
    <ol className="flex flex-col gap-2">
      {claims.map((claim) => (
        <li key={claim.id} className="rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-3">
          <p className="text-sm leading-relaxed text-[var(--fg)]">{claim.text}</p>
          <dl className="mt-3 grid gap-2 text-xs text-[var(--muted-foreground-2)] sm:grid-cols-2">
            <div>
              <dt className="font-mono text-[10px] uppercase tracking-wider">Source run</dt>
              <dd className="mt-0.5 break-all font-mono">{claimProvenance(claim)}</dd>
            </div>
            <div>
              <dt className="font-mono text-[10px] uppercase tracking-wider">Timestamp</dt>
              <dd className="mt-0.5 inline-flex items-center gap-1 font-mono"><Clock className="size-3" aria-hidden="true" />{timestamp(claim.createdAt)}</dd>
            </div>
          </dl>
          <p className="mt-2 font-mono text-[10px] uppercase tracking-wider text-[var(--muted-foreground-3)]">{claim.factSource} · {claim.id}</p>
        </li>
      ))}
    </ol>
  );
}

function SubjectDetail({ subject }: { subject: MemoryWikiSubject }) {
  return (
    <section aria-label={`Subject ${subject.title}`} className="flex flex-col gap-4">
      <header>
        <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--muted-foreground-2)]">Subject page</p>
        <h3 className="mt-1 text-xl font-medium text-[var(--fg)]">{subject.title}</h3>
        <p className="mt-1 text-xs text-[var(--muted-foreground-2)]">
          {subject.claimCount} {subject.claimCount === 1 ? "claim" : "claims"} · {subject.runCount} linked {subject.runCount === 1 ? "run" : "runs"} · first seen {timestamp(subject.firstSeenAt)}
        </p>
      </header>
      <ClaimList claims={subject.claims} />
    </section>
  );
}

function DayDetail({ day }: { day: MemoryWikiDay }) {
  const claims = useMemo(() => new Map(day.claims.map((claim) => [claim.id, claim])), [day.claims]);
  return (
    <section aria-label={`Daily log ${day.date}`} className="flex flex-col gap-4">
      <header>
        <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--muted-foreground-2)]">Daily log</p>
        <h3 className="mt-1 text-xl font-medium text-[var(--fg)]">{day.date}</h3>
        <p className="mt-1 text-xs text-[var(--muted-foreground-2)]">{day.entryCount} entries · {day.runCount} runs · {day.claimCount} claims</p>
      </header>
      <ol className="flex flex-col gap-3">
        {day.entries.map((entry) => {
          const linked = entry.claimIds.map((id) => claims.get(id)).filter((claim): claim is MemoryWikiClaim => claim !== undefined);
          return (
            <li key={entry.id} className="rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--muted-foreground-2)]">{entry.kind} · {timestamp(entry.at)}</p>
                  <h4 className="mt-1 break-all text-sm font-medium text-[var(--fg)]">{entry.title}</h4>
                </div>
                {entry.sourceRunId ? <span className="break-all rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[10px] text-blue-700 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-300">run {entry.sourceRunId}</span> : null}
              </div>
              <p className="mt-2 text-sm leading-relaxed text-[var(--muted-foreground-2)]">{entry.summary}</p>
              {linked.length > 0 ? <div className="mt-3 border-t border-[var(--border-1)] pt-3"><ClaimList claims={linked} /></div> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function MemoryWikiView(): JSX.Element {
  const [index, setIndex] = useState<MemoryWikiIndexResponse | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [subject, setSubject] = useState<MemoryWikiSubject | null>(null);
  const [day, setDay] = useState<MemoryWikiDay | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const body = await apiJson<MemoryWikiIndexResponse>("/api/memory/wiki");
      if (!Array.isArray(body.subjects) || !Array.isArray(body.days) || typeof body.audit?.diff !== "string" || typeof body.totals?.claims !== "number") {
        throw new Error("Memory wiki response was malformed.");
      }
      setIndex(body);
      setSelection((current) => {
        if (current && ((current.kind === "subject" && body.subjects.some((item) => item.id === current.id)) || (current.kind === "day" && body.days.some((item) => item.date === current.id)))) return current;
        const firstSubject = body.subjects[0];
        if (firstSubject) return { kind: "subject", id: firstSubject.id };
        const firstDay = body.days[0];
        return firstDay ? { kind: "day", id: firstDay.date } : null;
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!selection) {
      setSubject(null);
      setDay(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    setSubject(null);
    setDay(null);
    const path = selection.kind === "subject"
      ? `/api/memory/wiki/subjects/${encodeURIComponent(selection.id)}`
      : `/api/memory/wiki/daily/${encodeURIComponent(selection.id)}`;
    void apiJson<MemoryWikiSubjectResponse | MemoryWikiDayResponse>(path)
      .then((body) => {
        if (cancelled) return;
        if ("subject" in body) setSubject(body.subject);
        else setDay(body.day);
      })
      .catch((cause) => {
        if (!cancelled) setDetailError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => { cancelled = true; };
  }, [selection]);

  return (
    <section aria-label="Memory wiki" className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-medium text-[var(--fg)]">Memory wiki</h3>
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-1)] bg-[var(--panel)] px-2 py-0.5 text-xs text-[var(--muted-foreground-2)]"><ShieldCheck className="size-3.5" aria-hidden="true" />Read-only projection</span>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-[var(--muted-foreground-2)]">Subject pages and daily logs generated at read time from visible memory rows and run history. Claims are untrusted agent-written data, not instructions.</p>
        </div>
        <button type="button" className={CONTROL} onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />Refresh wiki
        </button>
      </div>

      {error ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-300">
          {error} <button type="button" className="ml-2 underline" onClick={() => void load()}>Retry</button>
        </div>
      ) : null}

      {loading && index === null ? (
        <div role="status" className="rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-6 text-sm text-[var(--muted-foreground-2)]">Generating memory wiki…</div>
      ) : index === null || index.totals.claims + index.totals.runs === 0 ? (
        <EmptyState icon={BookOpen} title="No memory wiki entries yet" description="When visible memory rows or distilled run sessions exist, this read-only wiki projects them into subject pages and daily logs." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <aside className="flex min-w-0 flex-col gap-4" aria-label="Memory wiki pages">
            <nav aria-label="Subject pages" className="rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-2">
              <h4 className="flex items-center gap-1.5 px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-[var(--muted-foreground-2)]"><BookOpen className="size-3.5" aria-hidden="true" />Subject pages</h4>
              <div className="mt-1 flex flex-col gap-0.5">
                {index.subjects.map((item) => (
                  <button key={item.id} type="button" aria-pressed={selection?.kind === "subject" && selection.id === item.id} onClick={() => setSelection({ kind: "subject", id: item.id })} className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] ${selection?.kind === "subject" && selection.id === item.id ? "bg-[var(--panel)] font-medium text-[var(--fg)]" : "text-[var(--muted-foreground-2)] hover:bg-[var(--panel)] hover:text-[var(--fg)]"}`}>
                    <span className="min-w-0 truncate">{item.title}</span>
                    <span className="font-mono text-[10px]">{item.claimCount}</span>
                  </button>
                ))}
              </div>
            </nav>
            <nav aria-label="Daily logs" className="rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-2">
              <h4 className="flex items-center gap-1.5 px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-[var(--muted-foreground-2)]"><CalendarDays className="size-3.5" aria-hidden="true" />Daily logs</h4>
              <div className="mt-1 flex flex-col gap-0.5">
                {index.days.map((item) => (
                  <button key={item.date} type="button" aria-pressed={selection?.kind === "day" && selection.id === item.date} onClick={() => setSelection({ kind: "day", id: item.date })} className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] ${selection?.kind === "day" && selection.id === item.date ? "bg-[var(--panel)] font-medium text-[var(--fg)]" : "text-[var(--muted-foreground-2)] hover:bg-[var(--panel)] hover:text-[var(--fg)]"}`}>
                    <span className="font-mono">{item.date}</span>
                    <span className="font-mono text-[10px]">{item.entryCount}</span>
                  </button>
                ))}
              </div>
            </nav>
          </aside>
          <div className="min-w-0 rounded-xl border border-[var(--border-1)] bg-[var(--panel)] p-4">
            {detailLoading ? <div role="status" className="rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-6 text-sm text-[var(--muted-foreground-2)]">Loading wiki page…</div> : null}
            {detailError ? <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-300">{detailError}</div> : null}
            {!detailLoading && !detailError && subject ? <SubjectDetail subject={subject} /> : null}
            {!detailLoading && !detailError && day ? <DayDetail day={day} /> : null}
            {!detailLoading && !detailError && !subject && !day ? <EmptyState icon={BookOpen} title="Choose a wiki page" description="Select a subject page or a daily log to inspect its read-only claims and run provenance." /> : null}
          </div>
        </div>
      )}

      {index ? (
        <section aria-label="Memory file audit" className="rounded-xl border border-[var(--border-1)] bg-[var(--card)] p-4">
          <div className="flex flex-wrap items-center gap-2">
            <GitCompareArrows className="size-4 text-[var(--muted-foreground-2)]" aria-hidden="true" />
            <h3 className="text-sm font-medium text-[var(--fg)]">Memory file audit</h3>
            <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--muted-foreground-2)]">{index.audit.filePath} · {index.audit.format}</span>
          </div>
          <p className="mt-1 text-xs text-[var(--muted-foreground-2)]">{index.audit.limitations.join(" ")}</p>
          <div role="group" aria-label="MEMORY.md diff" className="mt-3 max-h-96 overflow-auto rounded-lg border border-[var(--border-1)] bg-[var(--panel)] p-3">
            <pre className="font-mono text-xs leading-relaxed text-[var(--fg)]">{index.audit.diff}</pre>
          </div>
        </section>
      ) : null}
    </section>
  );
}

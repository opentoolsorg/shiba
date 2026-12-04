import { useCallback, useEffect, useRef, useState } from "react";
import { routineCadence, routineCron, routineInfo, WEEKDAYS, type RoutinePreset, type RoutineRecord, type RoutineSource, type RoutineTestRun } from "../routines";
import { WorkDetailModal } from "./WorkDetailModal";
import { SwitchControl, SwitchControlThumb } from "./ui/Controls";

const control = "min-h-11 rounded border border-[var(--border-1)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--fg)] disabled:opacity-50";

export function useRoutines(enabled: boolean, refreshToken = 0) {
  const [routines, setRoutines] = useState<RoutineRecord[]>([]);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    if (!enabled) { setRoutines([]); return; }
    let current = true;
    let generation = 0;
    const load = async () => {
      const requestGeneration = ++generation;
      try {
        const response = await fetch("/api/automations");
        if (!response.ok) throw new Error(`Routines request failed (${response.status}).`);
        const body = await response.json() as { automations?: RoutineRecord[] };
        if (current && generation === requestGeneration) { setRoutines((body.automations ?? []).filter((item) => item.triggers.some((trigger) => trigger.kind === "schedule" || trigger.kind === "webhook"))); setError(""); }
      } catch (cause) { if (current && generation === requestGeneration) setError(cause instanceof Error ? cause.message : "Could not load routines."); }
    };
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => { current = false; window.clearInterval(timer); };
  }, [enabled, revision, refreshToken]);
  return { routines, error, refresh };
}

function routineOutcome(outcome: string | undefined, triggered: boolean): string {
  if (!outcome) return triggered ? "Triggered" : "Not run yet";
  const labels: Record<string, string> = { "approval-pending": "Waiting for approval", "queue-outcome-unknown": "Queue status unknown", "not-queued": "Not queued", approved: "Approved", expired: "Approval expired", rejected: "Rejected", running: "Running", completed: "Completed", error: "Failed", aborted: "Stopped", cancelled: "Cancelled", unknown: "Unknown" };
  return labels[outcome] ?? "Unknown";
}

interface RoutineHistoryRun {
  id: string;
  status: string;
  outcome: "normal" | "quiet" | "failed";
  failure_reason: string | null;
  answer_summary: string | null;
  created_at: number;
}

const BLOCKED_LABEL: Record<string, string> = {
  repository_write: "Repository write",
  pull_request: "Pull request",
  connector_write: "Connector write",
  unknown_write: "Unverified write",
};
const TEST_RUN_LABEL: Record<string, string> = {
  queued: "Waiting to start",
  running: "Running",
  completed: "Finished",
  error: "Failed",
  aborted: "Stopped",
  cancelled: "Cancelled",
  unknown: "Outcome unknown",
};

function TestRuns({ testRuns }: { testRuns: RoutineTestRun[] }) {
  if (!testRuns.length) return null;
  return <div className="w-full min-w-0 space-y-2 border-t border-[var(--border-1)] pt-2">
    <p className="text-xs font-medium">Test runs</p>
    {testRuns.map((run) => <details key={run.runId} className="text-xs">
      <summary className="min-h-11 cursor-pointer content-center break-words rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--fg)]">
        Test run · {TEST_RUN_LABEL[run.status] ?? run.status} · {run.blocked.length} {run.blocked.length === 1 ? "write blocked" : "writes blocked"}
        {run.at ? <span className="ml-2 tabular-nums text-[var(--muted-foreground-2)]">{new Date(run.at).toLocaleString()}</span> : null}
      </summary>
      {run.blocked.length ? <ul className="mt-1 space-y-1 pl-4">
        {run.blocked.map((action) => <li key={`${action.kind}-${action.at}-${action.target}`} className="break-words">
          {BLOCKED_LABEL[action.kind] ?? action.kind}: <code className="break-all">{action.target}</code> — not executed
        </li>)}
      </ul> : <p className="mt-1 text-[var(--muted-foreground-2)]">No blocked writes were recorded.</p>}
    </details>)}
  </div>;
}

function RoutineHistory({ record }: { record: RoutineRecord }) {
  const [runs, setRuns] = useState<RoutineHistoryRun[]>([]);
  const [testRuns, setTestRuns] = useState<RoutineTestRun[]>(record.testRuns ?? []);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    const load = async () => {
      try {
        const response = await fetch(`/api/automations/${encodeURIComponent(record.id)}`);
        if (!response.ok) throw new Error(`Could not load recent runs (${response.status}).`);
        const body = await response.json() as { runs?: RoutineHistoryRun[]; testRuns?: RoutineTestRun[] };
        if (current) { setRuns(body.runs ?? []); setTestRuns((body.testRuns ?? []).filter((run) => run.runId)); setError(""); }
      } catch (cause) {
        if (current) setError(cause instanceof Error ? cause.message : "Could not load recent runs.");
      }
    };
    void load();
    return () => { current = false; };
  }, [record]);
  return <div className="w-full min-w-0">
    {error ? <p role="alert" className="text-xs text-[var(--destructive-fg)]">{error}</p> : null}
    <TestRuns testRuns={testRuns} />
    {runs.length ? <ul aria-label={`Recent runs for ${routineInfo(record).name}`} className="divide-y divide-[var(--border-1)] border-t border-[var(--border-1)]">
      {runs.map((run) => {
        const timestamp = <time dateTime={new Date(run.created_at).toISOString()} className="text-xs font-normal tabular-nums text-[var(--muted-foreground-2)]">{new Date(run.created_at).toLocaleString()}</time>;
        return <li key={run.id} className="py-2">
          {run.outcome === "quiet" ? <details>
            <summary className="min-h-11 cursor-pointer content-center break-words rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--fg)]">No update <span className="ml-2">{timestamp}</span></summary>
            <p className="mt-1 whitespace-pre-wrap break-words text-[var(--muted-foreground-2)]">{run.answer_summary || "No answer recorded."}</p>
          </details> : <>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className={run.outcome === "failed" || run.status === "failed" ? "font-medium text-[var(--destructive-fg)]" : ""}>{run.outcome === "failed" || run.status === "failed" ? "Failed" : run.status === "terminal" ? "Completed" : run.status === "awaiting_approval" ? "Waiting for approval" : run.status === "dispatched" ? "Dispatched" : routineOutcome(run.status, true)}</span>{timestamp}</p>
            {run.failure_reason ? <p className="mt-1 whitespace-pre-wrap break-words">{run.failure_reason}</p> : null}
            {run.answer_summary ? <p className="mt-1 whitespace-pre-wrap break-words text-[var(--muted-foreground-2)]">{run.answer_summary}</p> : null}
          </>}
        </li>;
      })}
    </ul> : null}
  </div>;
}

export function RoutinesList({ routines, error, onChanged }: { routines: RoutineRecord[]; error?: string; onChanged(): void }) {
  const [busy, setBusy] = useState("");
  const [mutationError, setMutationError] = useState("");
  const [testRunNotice, setTestRunNotice] = useState("");
  const [revealed, setRevealed] = useState<{ id: string; secret: string } | null>(null);
  const switchRefs = useRef(new Map<string, HTMLElement>());
  const setSwitchRef = (id: string) => (node: HTMLElement | null) => {
    if (node) switchRefs.current.set(id, node);
    else switchRefs.current.delete(id);
  };
  const changeSecret = async (id: string, method: "POST" | "DELETE") => {
    setBusy(id); setMutationError(""); setRevealed(null);
    try {
      const response = await fetch(`/api/automations/${encodeURIComponent(id)}/hook-secret`, { method });
      const body = await response.json() as { hookSecret?: string; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not change webhook secret.");
      if (body.hookSecret) setRevealed({ id, secret: body.hookSecret });
      onChanged();
    } catch (cause) { setMutationError(cause instanceof Error ? cause.message : "Could not change webhook secret."); }
    finally { setBusy(""); }
  };
  const startTestRun = async (routine: RoutineRecord) => {
    setBusy(`test-${routine.id}`); setMutationError(""); setTestRunNotice("");
    try {
      const response = await fetch(`/api/automations/${encodeURIComponent(routine.id)}/test-run`, { method: "POST" });
      const body = await response.json() as { approvalId?: string; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not queue a test run.");
      setTestRunNotice("Test run queued. Approve it in Approvals to start it; every write stays blocked.");
    } catch (cause) { setMutationError(cause instanceof Error ? cause.message : "Could not queue a test run."); }
    finally { setBusy(""); }
  };
  const toggle = async (routine: RoutineRecord) => {
    setBusy(routine.id); setMutationError("");
    try {
      const response = await fetch(`/api/automations/${encodeURIComponent(routine.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: !routine.enabled }) });
      if (!response.ok) throw new Error("Could not change routine.");
      onChanged();
    } catch (cause) { setMutationError(cause instanceof Error ? cause.message : "Could not change routine."); }
    finally {
      setBusy("");
      window.requestAnimationFrame(() => {
        if (document.activeElement === document.body) switchRefs.current.get(routine.id)?.focus();
      });
    }
  };
  return <section aria-label="Routines" className="min-h-0 overflow-y-auto p-4">
    {error || mutationError ? <p role="alert">{error || mutationError}</p> : null}
    {testRunNotice ? <p role="status" className="border-b border-[var(--border-1)] pb-2 text-sm">{testRunNotice}</p> : null}
    {!error && !routines.length ? <p className="text-sm text-[var(--muted-foreground-2)]">No routines yet. Choose “Repeat this…” on a task to schedule recurring work.</p> : null}
    {routines.map((record) => {
      const routine = routineInfo(record);
      return <article key={record.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-1)] py-3 text-sm">
        <div className="min-w-0"><h3 className="break-words font-medium">{routine.name}</h3>
          <p className="mt-1 text-xs text-[var(--muted-foreground-2)]">{routine.schedule ? `Repeats ${routineCadence(routine.schedule, routine.timezone).replace(/^Every /, "every ")}` : "Webhook routine"}</p>
          <p className="mt-1 text-xs">{record.enabled ? `Next run: ${routine.nextRunAt ? new Date(routine.nextRunAt).toLocaleString(undefined, { timeZone: routine.timezone }) : "Unavailable"}` : "Paused"}</p>
          <p className="mt-1 text-xs">Last run: {routineOutcome(record.occurrences?.at(-1)?.outcome, Boolean(record.lastTriggeredAt))}</p>
          {record.lastSkip ? <p className="mt-1 text-xs text-[var(--muted-foreground-2)]">Last skip: {record.lastSkip.reason}</p> : null}
          {record.triggers.find((trigger) => trigger.watch)?.watch?.url ? <p className="mt-1 break-all text-xs text-[var(--muted-foreground-2)]">Watches {record.triggers.find((trigger) => trigger.watch)?.watch?.url}</p> : null}
          {record.triggers.some((trigger) => trigger.kind === "webhook") ? <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="break-all">{`${window.location.origin}/api/hooks/${encodeURIComponent(record.id)}`}</code>
            <button type="button" className={control} disabled={busy === record.id} onClick={() => void changeSecret(record.id, "POST")}>Rotate secret</button>
            <button type="button" className={control} disabled={busy === record.id} onClick={() => void changeSecret(record.id, "DELETE")}>Revoke secret</button>
            {revealed?.id === record.id ? <div><p>Save this secret now. It will not be shown again.</p><code className="break-all">{revealed.secret}</code><button type="button" className={control} onClick={() => void navigator.clipboard.writeText(revealed.secret).catch(() => setMutationError("Could not copy secret."))}>Copy secret</button><button type="button" className={control} onClick={() => setRevealed(null)}>Hide secret</button></div> : null}
          </div> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={control} disabled={busy === `test-${record.id}`} onClick={() => void startTestRun(record)}>Start test run</button>
        <label className="flex min-h-11 items-center gap-2 text-sm text-[var(--fg)]">
          <SwitchControl ref={setSwitchRef(record.id)} aria-label={`Enable ${routine.name}`} checked={record.enabled} disabled={busy === record.id} onCheckedChange={() => void toggle(record)}><SwitchControlThumb /></SwitchControl>
          <span>{record.enabled ? "On" : "Off"}</span>
        </label>
        </div>
        <p className="w-full min-w-0 text-xs text-[var(--muted-foreground-2)]">
          A test run executes the routine once with every write refused and recorded, and it starts only after you approve it in Approvals.
        </p>
        <RoutineHistory record={record} />
      </article>;
    })}
  </section>;
}

export function EmployeeRoutines({ employeeId }: { employeeId: string }) {
  const state = useRoutines(true);
  return <div className="mt-4"><h3 className="font-medium">Routines</h3><RoutinesList {...state} routines={state.routines.filter((routine) => routine.customAgentId === employeeId)} onChanged={state.refresh} /></div>;
}

export function RepeatRoutineDialog({ source, employees, onClose, onCreated }: {
  source: RoutineSource;
  employees: { id: string; name: string }[];
  onClose(): void;
  onCreated(): void;
}) {
  const [name, setName] = useState((source.prompt.split("\n")[0] ?? "").slice(0, 120));
  const [preset, setPreset] = useState<RoutinePreset>("weekly");
  const [time, setTime] = useState("09:00");
  const [timezone, setTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [weekday, setWeekday] = useState(1);
  const [day, setDay] = useState(1);
  const [custom, setCustom] = useState("0 9 * * 1");
  const [watchUrl, setWatchUrl] = useState("");
  const [employee, setEmployee] = useState(source.customAgentId ?? "");
  const [skip, setSkip] = useState(true);
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    setBusy(true); setError("");
    try {
      Intl.DateTimeFormat(undefined, { timeZone: timezone });
      const cron = routineCron(preset, time, weekday, day, custom);
      const response = await fetch("/api/automations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...source, name: name.trim(), enabled, skipWhilePending: skip, customAgentId: employee || undefined, triggers: [{ kind: "schedule", cron, timezone, ...(watchUrl.trim() ? { watch: { kind: "url", url: watchUrl.trim() } } : {}) }] }) });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not create routine.");
      onCreated(); onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create routine."); }
    finally { setBusy(false); }
  };
  return <WorkDetailModal label="Repeat this task" compact onClose={onClose}>
    <form className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <div className="flex items-center justify-between"><h2 className="text-xl">Repeat this…</h2><button type="button" aria-label="Close task" onClick={onClose} className={control}>Close</button></div>
      <label className="flex flex-col gap-1 text-sm">Routine name<input required maxLength={120} className={control} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <p className="whitespace-pre-wrap break-words text-sm">{source.prompt}</p>
      <label className="flex flex-col gap-1 text-sm">Cadence<select className={control} value={preset} onChange={(event) => setPreset(event.target.value as RoutinePreset)}><option value="daily">Daily</option><option value="weekdays">Weekdays</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="custom">Custom cron</option></select></label>
      {preset === "weekly" ? <label className="flex flex-col gap-1 text-sm">Day<select className={control} value={weekday} onChange={(event) => setWeekday(Number(event.target.value))}>{WEEKDAYS.map((label, value) => <option key={label} value={value}>{label}</option>)}</select></label> : null}
      {preset === "monthly" ? <label className="flex flex-col gap-1 text-sm">Date of month<input className={control} type="number" min={1} max={31} value={day} onChange={(event) => setDay(Number(event.target.value))} /></label> : null}
      {preset === "custom" ? <label className="flex flex-col gap-1 text-sm">Cron expression<input required className={control} value={custom} onChange={(event) => setCustom(event.target.value)} /><span>Five fields; at most one run every five minutes.</span></label> : <label className="flex flex-col gap-1 text-sm">Time<input required className={control} type="time" value={time} onChange={(event) => setTime(event.target.value)} /></label>}
      <label className="flex flex-col gap-1 text-sm">Timezone<input required className={control} value={timezone} onChange={(event) => setTimezone(event.target.value)} /></label>
      <label className="flex flex-col gap-1 text-sm">Watch URL (optional)<input className={control} type="url" inputMode="url" placeholder="https://status.example.com/feed" value={watchUrl} onChange={(event) => setWatchUrl(event.target.value)} /><span className="text-xs text-[var(--muted-foreground-2)]">The first read records a baseline. Later ticks wake the model only when the bounded response changes.</span></label>
      <label className="flex flex-col gap-1 text-sm">Employee<select className={control} value={employee} onChange={(event) => setEmployee(event.target.value)}><option value="">Workspace default</option>{employees.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={skip} onChange={(event) => setSkip(event.target.checked)} />Skip while the previous run is waiting for approval</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />Enabled</label>
      <p className="text-xs text-[var(--muted-foreground-2)]">Each occurrence needs human approval before work starts. Monthly dates absent from a month are skipped.</p>
      {error ? <p role="alert" className="text-sm">{error}</p> : null}
      <button className={control} type="submit" disabled={busy || !source.prompt.trim()}>{busy ? "Creating…" : "Create routine"}</button>
    </form>
  </WorkDetailModal>;
}

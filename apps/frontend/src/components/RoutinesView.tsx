import { useCallback, useEffect, useRef, useState } from "react";
import { deliveryTargetLabel, parseDeliveryTarget, reportRoutineSource, routineCadence, routineCron, routineInfo, WEEKDAYS, type ConversationReminder, type DeliveryKind, type RoutineDeliveryTarget, type RoutinePreset, type RoutineRecord, type RoutineSource, type RoutineTestRun } from "../routines";
import { createCompletionDrivenPoll, documentVisibilityPause, POLL_REQUEST_TIMEOUT_MS } from "../polling";
import { WorkDetailModal } from "./WorkDetailModal";
import { SwitchControl, SwitchControlThumb } from "./ui/Controls";
import { fieldClass, primaryButtonClass, viewButtonClass } from "./ui/button-classes";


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
        const response = await fetch("/api/automations", { signal: AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS) });
        if (!response.ok) throw new Error(`Routines request failed (${response.status}).`);
        const body = await response.json() as { automations?: RoutineRecord[] };
        if (current && generation === requestGeneration) { setRoutines((body.automations ?? []).filter((item) => item.triggers.some((trigger) => trigger.kind === "schedule" || trigger.kind === "webhook"))); setError(""); }
      } catch (cause) { if (current && generation === requestGeneration) setError(cause instanceof Error ? cause.message : "Could not load routines."); }
    };
    const poll = createCompletionDrivenPoll({ intervalMs: 30_000, load, pause: documentVisibilityPause() });
    return () => { current = false; poll.stop(); };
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
  return <div className="w-full min-w-0 space-y-2 border-t border-(--border-1) pt-2">
    <p className="text-xs font-medium">Test runs</p>
    {testRuns.map((run) => <details key={run.runId} className="text-xs">
      <summary className="min-h-11 cursor-pointer content-center wrap-break-word rounded focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--fg)">
        Test run · {TEST_RUN_LABEL[run.status] ?? run.status} · {run.blocked.length} {run.blocked.length === 1 ? "write blocked" : "writes blocked"}
        {run.at ? <span className="ml-2 tabular-nums text-(--muted-foreground-2)">{new Date(run.at).toLocaleString()}</span> : null}
      </summary>
      {run.blocked.length ? <ul className="mt-1 space-y-1 pl-4">
        {run.blocked.map((action) => <li key={`${action.kind}-${action.at}-${action.target}`} className="wrap-break-word">
          {BLOCKED_LABEL[action.kind] ?? action.kind}: <code className="break-all">{action.target}</code> — not executed
        </li>)}
      </ul> : <p className="mt-1 text-(--muted-foreground-2)">No blocked writes were recorded.</p>}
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
    {error ? <p role="alert" className="text-xs text-(--destructive-fg)">{error}</p> : null}
    <TestRuns testRuns={testRuns} />
    {runs.length ? <ul aria-label={`Recent runs for ${routineInfo(record).name}`} className="divide-y divide-(--border-1) border-t border-(--border-1)">
      {runs.map((run) => {
        const timestamp = <time dateTime={new Date(run.created_at).toISOString()} className="text-xs font-normal tabular-nums text-(--muted-foreground-2)">{new Date(run.created_at).toLocaleString()}</time>;
        return <li key={run.id} className="py-2">
          {run.outcome === "quiet" ? <details>
            <summary className="min-h-11 cursor-pointer content-center wrap-break-word rounded focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--fg)">No update <span className="ml-2">{timestamp}</span></summary>
            <p className="mt-1 whitespace-pre-wrap wrap-break-word text-(--muted-foreground-2)">{run.answer_summary || "No answer recorded."}</p>
          </details> : <>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className={run.outcome === "failed" || run.status === "failed" ? "font-medium text-(--destructive-fg)" : ""}>{run.outcome === "failed" || run.status === "failed" ? "Failed" : run.status === "terminal" ? "Completed" : run.status === "awaiting_approval" ? "Waiting for approval" : run.status === "dispatched" ? "Dispatched" : routineOutcome(run.status, true)}</span>{timestamp}</p>
            {run.failure_reason ? <p className="mt-1 whitespace-pre-wrap wrap-break-word">{run.failure_reason}</p> : null}
            {run.answer_summary ? <p className="mt-1 whitespace-pre-wrap wrap-break-word text-(--muted-foreground-2)">{run.answer_summary}</p> : null}
          </>}
        </li>;
      })}
    </ul> : null}
  </div>;
}


const DELIVERY_KIND_LABEL: Record<DeliveryKind, { label: string; placeholder: string }> = {
  slack: { label: "Slack channel or DM", placeholder: "C0123ABCD" },
  teams: { label: "Teams conversation", placeholder: "teams:…" },
  email: { label: "Email", placeholder: "you@example.com" },
};
const RECEIPT_LABEL: Record<string, string> = { posted: "Posted", failed: "Failed", skipped: "Not sent" };

async function saveDelivery(id: string, delivery: RoutineDeliveryTarget[]): Promise<void> {
  const response = await fetch(`/api/automations/${encodeURIComponent(id)}/delivery`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ delivery }),
  });
  const body = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(body.error || "Could not save delivery targets.");
}

/** Edits where a finished report is posted. Tasks always keeps the report. */
export function DeliveryTargetsEditor({ targets, onChange }: { targets: RoutineDeliveryTarget[]; onChange(targets: RoutineDeliveryTarget[]): void }) {
  const [kind, setKind] = useState<DeliveryKind>("slack");
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const external = targets.filter((target) => target.kind !== "dashboard");
  const add = () => {
    const target = parseDeliveryTarget(kind, value);
    if (!target) { setError(`Enter a valid ${DELIVERY_KIND_LABEL[kind].label.toLowerCase()}.`); return; }
    if (external.some((item) => JSON.stringify(item) === JSON.stringify(target))) { setError("That place is already listed."); return; }
    setError(""); setValue("");
    onChange([...external, target]);
  };
  return <fieldset className="flex flex-col gap-2 text-sm">
    <legend className="font-medium">Also post the report to</legend>
    {external.length ? <ul className="space-y-1">
      {external.map((target, index) => <li key={JSON.stringify(target)} className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-all">{deliveryTargetLabel(target)}</span>
        <button type="button" className={viewButtonClass} aria-label={`Remove ${deliveryTargetLabel(target)}`} onClick={() => onChange(external.filter((_, at) => at !== index))}>Remove</button>
      </li>)}
    </ul> : <p className="text-xs text-(--muted-foreground-2)">Only Tasks. Reports always appear in this routine's history.</p>}
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1">Where<select className={fieldClass} value={kind} onChange={(event) => setKind(event.target.value as DeliveryKind)}>
        {(Object.keys(DELIVERY_KIND_LABEL) as DeliveryKind[]).map((item) => <option key={item} value={item}>{DELIVERY_KIND_LABEL[item].label}</option>)}
      </select></label>
      <label className="flex min-w-0 flex-1 flex-col gap-1">Destination<input className={fieldClass} value={value} placeholder={DELIVERY_KIND_LABEL[kind].placeholder} onChange={(event) => setValue(event.target.value)} /></label>
      <button type="button" className={viewButtonClass} disabled={!value.trim()} onClick={add}>Add</button>
    </div>
    {error ? <p role="alert" className="text-xs text-(--destructive-fg)">{error}</p> : null}
    <p className="text-xs text-(--muted-foreground-2)">You can only pick places you can post to yourself: a Slack channel you are in, a Teams conversation Shiba already replies in, or your own or a workspace member's email. Test runs never post outside Shiba.</p>
  </fieldset>;
}

function RoutineDelivery({ record, onChanged }: { record: RoutineRecord; onChanged(): void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<RoutineDeliveryTarget[]>(record.delivery ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!record.triggers.some((trigger) => trigger.kind === "schedule")) return null;
  const targets = (record.delivery ?? []).filter((target) => target.kind !== "dashboard");
  const receipts = (record.deliveryReceipts ?? []).slice(-5).reverse();
  const save = async () => {
    setBusy(true); setError("");
    try { await saveDelivery(record.id, draft); setEditing(false); onChanged(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save delivery targets."); }
    finally { setBusy(false); }
  };
  return <div className="w-full min-w-0 space-y-2 text-xs">
    <p className="flex flex-wrap items-center gap-2">
      <span>Report goes to: Tasks{targets.map((target) => `, ${deliveryTargetLabel(target)}`).join("")}</span>
      {!editing ? <button type="button" className={viewButtonClass} onClick={() => { setDraft(record.delivery ?? []); setEditing(true); }}>Edit delivery</button> : null}
    </p>
    {editing ? <div className="space-y-2 border-t border-(--border-1) pt-2">
      <DeliveryTargetsEditor targets={draft} onChange={setDraft} />
      {error ? <p role="alert" className="text-(--destructive-fg)">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={viewButtonClass} disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save delivery"}</button>
        <button type="button" className={viewButtonClass} disabled={busy} onClick={() => { setEditing(false); setError(""); }}>Cancel</button>
      </div>
    </div> : null}
    {receipts.length ? <ul aria-label={`Recent deliveries for ${routineInfo(record).name}`} className="space-y-1">
      {receipts.map((receipt) => <li key={`${receipt.runId}-${receipt.target}`} className="wrap-break-word">
        {RECEIPT_LABEL[receipt.status] ?? receipt.status} · <span className="break-all">{receipt.target}</span>
        <span className="ml-2 tabular-nums text-(--muted-foreground-2)">{new Date(receipt.at).toLocaleString()}</span>
        {receipt.detail ? <span className="block text-(--muted-foreground-2)">{receipt.detail}</span> : null}
      </li>)}
    </ul> : null}
  </div>;
}

/** Reminders Shiba will post back into a conversation later. */
export function UpcomingReminders() {
  const [reminders, setReminders] = useState<ConversationReminder[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const response = await fetch("/api/reminders");
        if (!response.ok) throw new Error(`Could not load reminders (${response.status}).`);
        const body = await response.json() as { reminders?: ConversationReminder[]; enabled?: boolean };
        if (current) { setReminders((body.reminders ?? []).filter((item) => item.status === "scheduled")); setEnabled(body.enabled === true); setError(""); }
      } catch (cause) { if (current) setError(cause instanceof Error ? cause.message : "Could not load reminders."); }
    })();
    return () => { current = false; };
  }, []);
  const cancel = async (id: string) => {
    setBusy(id); setError("");
    try {
      const response = await fetch(`/api/reminders/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Could not cancel the reminder.");
      setReminders((list) => list.filter((item) => item.id !== id));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not cancel the reminder."); }
    finally { setBusy(""); }
  };
  if (!enabled && !reminders.length && !error) return null;
  return <section aria-label="Upcoming reminders" className="space-y-2 border-b border-(--border-1) pb-3 text-sm">
    <h3 className="font-medium">Upcoming reminders</h3>
    {error ? <p role="alert" className="text-xs text-(--destructive-fg)">{error}</p> : null}
    {!reminders.length && !error ? <p className="text-xs text-(--muted-foreground-2)">None scheduled. Ask an employee in any conversation to follow up later.</p> : null}
    <ul className="space-y-2">
      {reminders.map((reminder) => <li key={reminder.id} className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="wrap-break-word">{reminder.text}</p>
          <p className="text-xs text-(--muted-foreground-2)">
            <time dateTime={new Date(reminder.dueAt).toISOString()} className="tabular-nums">{new Date(reminder.dueAt).toLocaleString()}</time>
            {reminder.onlyIfNoReply ? " · only if nobody replied" : ""}
          </p>
        </div>
        <button type="button" className={viewButtonClass} disabled={busy === reminder.id} aria-label={`Cancel reminder: ${reminder.text.slice(0, 60)}`} onClick={() => void cancel(reminder.id)}>Cancel</button>
      </li>)}
    </ul>
  </section>;
}

export function RoutinesList({ routines, error, onChanged, showReminders = false, employees }: {
  routines: RoutineRecord[];
  error?: string;
  onChanged(): void;
  /** Lists the workspace's upcoming conversation reminders above the routines. */
  showReminders?: boolean;
  /** When given, offers a report routine that starts from a written prompt. */
  employees?: { id: string; name: string }[];
}) {
  const [reportSource, setReportSource] = useState<RoutineSource | null>(null);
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
      setTestRunNotice("Test run queued. Approve it in Needs you to start it; every write stays blocked.");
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
    {testRunNotice ? <p role="status" className="border-b border-(--border-1) pb-2 text-sm">{testRunNotice}</p> : null}
    {showReminders ? <UpcomingReminders /> : null}
    {employees ? <div className="flex justify-end py-2"><button type="button" className={viewButtonClass} onClick={() => setReportSource(reportRoutineSource(""))}>New report routine</button></div> : null}
    {reportSource && employees ? <RepeatRoutineDialog source={reportSource} editablePrompt employees={employees} onClose={() => setReportSource(null)} onCreated={onChanged} /> : null}
    {!error && !routines.length ? <p className="text-sm text-(--muted-foreground-2)">No routines yet. Choose “Repeat this…” on a task to schedule recurring work{employees ? ", or start a report routine" : ""}.</p> : null}
    {routines.map((record) => {
      const routine = routineInfo(record);
      return <article key={record.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-(--border-1) py-3 text-sm">
        <div className="min-w-0"><h3 className="wrap-break-word font-medium">{routine.name}</h3>
          <p className="mt-1 text-xs text-(--muted-foreground-2)">{routine.schedule ? `Repeats ${routineCadence(routine.schedule, routine.timezone).replace(/^Every /, "every ")}` : "Webhook routine"}</p>
          <p className="mt-1 text-xs">{record.enabled ? `Next run: ${routine.nextRunAt ? new Date(routine.nextRunAt).toLocaleString(undefined, { timeZone: routine.timezone }) : "Unavailable"}` : "Paused"}</p>
          <p className="mt-1 text-xs">Last run: {routineOutcome(record.occurrences?.at(-1)?.outcome, Boolean(record.lastTriggeredAt))}</p>
          {record.lastSkip ? <p className="mt-1 text-xs text-(--muted-foreground-2)">Last skip: {record.lastSkip.reason}</p> : null}
          {record.triggers.find((trigger) => trigger.watch)?.watch?.url ? <p className="mt-1 break-all text-xs text-(--muted-foreground-2)">Watches {record.triggers.find((trigger) => trigger.watch)?.watch?.url}</p> : null}
          {record.triggers.some((trigger) => trigger.kind === "webhook") ? <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="break-all">{`${window.location.origin}/api/hooks/${encodeURIComponent(record.id)}`}</code>
            <button type="button" className={viewButtonClass} disabled={busy === record.id} onClick={() => void changeSecret(record.id, "POST")}>Rotate secret</button>
            <button type="button" className={viewButtonClass} disabled={busy === record.id} onClick={() => void changeSecret(record.id, "DELETE")}>Revoke secret</button>
            {revealed?.id === record.id ? <div><p>Save this secret now. It will not be shown again.</p><code className="break-all">{revealed.secret}</code><button type="button" className={viewButtonClass} onClick={() => void navigator.clipboard.writeText(revealed.secret).catch(() => setMutationError("Could not copy secret."))}>Copy secret</button><button type="button" className={viewButtonClass} onClick={() => setRevealed(null)}>Hide secret</button></div> : null}
          </div> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={viewButtonClass} disabled={busy === `test-${record.id}`} onClick={() => void startTestRun(record)}>Start test run</button>
        <label className="flex min-h-11 items-center gap-2 text-sm text-(--fg)">
          <SwitchControl ref={setSwitchRef(record.id)} aria-label={`Enable ${routine.name}`} checked={record.enabled} disabled={busy === record.id} onCheckedChange={() => void toggle(record)}><SwitchControlThumb /></SwitchControl>
          <span>{record.enabled ? "On" : "Off"}</span>
        </label>
        </div>
        <p className="w-full min-w-0 text-xs text-(--muted-foreground-2)">
          A test run executes the routine once with every write refused and recorded, and it starts only after you approve it in Needs you.
        </p>
        <RoutineDelivery record={record} onChanged={onChanged} />
        <RoutineHistory record={record} />
      </article>;
    })}
  </section>;
}

export function EmployeeRoutines({ employeeId }: { employeeId: string }) {
  const state = useRoutines(true);
  return <div className="mt-4"><h3 className="font-medium">Routines</h3><RoutinesList {...state} routines={state.routines.filter((routine) => routine.customAgentId === employeeId)} onChanged={state.refresh} /></div>;
}

export function RepeatRoutineDialog({ source, employees, onClose, onCreated, editablePrompt = false }: {
  source: RoutineSource;
  employees: { id: string; name: string }[];
  onClose(): void;
  onCreated(): void;
  /** A report routine written here rather than repeated from an existing task. */
  editablePrompt?: boolean;
}) {
  const [name, setName] = useState((source.prompt.split("\n")[0] ?? "").slice(0, 120));
  const [prompt, setPrompt] = useState(source.prompt);
  const [delivery, setDelivery] = useState<RoutineDeliveryTarget[]>([]);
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
      const response = await fetch("/api/automations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...source, prompt: editablePrompt ? prompt.trim() : source.prompt, name: name.trim(), enabled, skipWhilePending: skip, customAgentId: employee || undefined, triggers: [{ kind: "schedule", cron, timezone, ...(watchUrl.trim() ? { watch: { kind: "url", url: watchUrl.trim() } } : {}) }] }) });
      const body = await response.json().catch(() => ({})) as { error?: string; automation?: { id?: string } };
      if (!response.ok) throw new Error(body.error || "Could not create routine.");
      onCreated();
      if (delivery.length && body.automation?.id) {
        try { await saveDelivery(body.automation.id, delivery); }
        catch (cause) { setError(`Routine created, but delivery was not saved: ${cause instanceof Error ? cause.message : "unknown error"} Edit it in Routines.`); return; }
      }
      onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create routine."); }
    finally { setBusy(false); }
  };
  const effectivePrompt = editablePrompt ? prompt : source.prompt;
  return <WorkDetailModal label={editablePrompt ? "New report routine" : "Repeat this task"} compact onClose={onClose}>
    <form className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <div className="flex items-center justify-between"><h2 className="text-xl">{editablePrompt ? "New report routine" : "Repeat this…"}</h2><button type="button" aria-label="Close task" onClick={onClose} className={viewButtonClass}>Close</button></div>
      <label className="flex flex-col gap-1 text-sm">Routine name<input required maxLength={120} className={fieldClass} value={name} onChange={(event) => setName(event.target.value)} /></label>
      {editablePrompt ? <label className="flex flex-col gap-1 text-sm">What should the report cover?<textarea required rows={4} maxLength={8000} className={fieldClass} value={prompt} placeholder="Summarize last week's open support tickets by priority." onChange={(event) => { const next = event.target.value; if (!name.trim() || name === (prompt.split("\n")[0] ?? "").slice(0, 120)) setName((next.split("\n")[0] ?? "").slice(0, 120)); setPrompt(next); }} /></label>
        : <p className="whitespace-pre-wrap wrap-break-word text-sm">{source.prompt}</p>}
      <label className="flex flex-col gap-1 text-sm">Cadence<select className={fieldClass} value={preset} onChange={(event) => setPreset(event.target.value as RoutinePreset)}><option value="daily">Daily</option><option value="weekdays">Weekdays</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="custom">Custom cron</option></select></label>
      {preset === "weekly" ? <label className="flex flex-col gap-1 text-sm">Day<select className={fieldClass} value={weekday} onChange={(event) => setWeekday(Number(event.target.value))}>{WEEKDAYS.map((label, value) => <option key={label} value={value}>{label}</option>)}</select></label> : null}
      {preset === "monthly" ? <label className="flex flex-col gap-1 text-sm">Date of month<input className={fieldClass} type="number" min={1} max={31} value={day} onChange={(event) => setDay(Number(event.target.value))} /></label> : null}
      {preset === "custom" ? <label className="flex flex-col gap-1 text-sm">Cron expression<input required className={fieldClass} value={custom} onChange={(event) => setCustom(event.target.value)} /><span>Five fields; at most one run every five minutes.</span></label> : <label className="flex flex-col gap-1 text-sm">Time<input required className={fieldClass} type="time" value={time} onChange={(event) => setTime(event.target.value)} /></label>}
      <label className="flex flex-col gap-1 text-sm">Timezone<input required className={fieldClass} value={timezone} onChange={(event) => setTimezone(event.target.value)} /></label>
      <label className="flex flex-col gap-1 text-sm">Watch URL (optional)<input className={fieldClass} type="url" inputMode="url" placeholder="https://status.example.com/feed" value={watchUrl} onChange={(event) => setWatchUrl(event.target.value)} /><span className="text-xs text-(--muted-foreground-2)">The first read records a baseline. Later ticks wake the model only when the bounded response changes.</span></label>
      <label className="flex flex-col gap-1 text-sm">Employee<select className={fieldClass} value={employee} onChange={(event) => setEmployee(event.target.value)}><option value="">Workspace default</option>{employees.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <DeliveryTargetsEditor targets={delivery} onChange={setDelivery} />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={skip} onChange={(event) => setSkip(event.target.checked)} />Skip while the previous run is waiting for approval</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />Enabled</label>
      <p className="text-xs text-(--muted-foreground-2)">Each occurrence needs human approval before work starts, and the report is posted only after the approved run finishes. Monthly dates absent from a month are skipped.</p>
      {error ? <p role="alert" className="text-sm">{error}</p> : null}
      <button className={primaryButtonClass} type="submit" disabled={busy || !effectivePrompt.trim()}>{busy ? "Creating…" : "Create routine"}</button>
    </form>
  </WorkDetailModal>;
}

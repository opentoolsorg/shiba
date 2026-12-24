/** The routines of a team's AI employee: work that it starts by itself at a set time. Everyone who sees the employee can read the results. */
import { TEAM_ROUTINE_PROMPT_MAX_CHARS, type TeamRoutine, type TeamRoutineInput, type TeamRoutineRun } from "@shiba/shared";
import { type FormEvent, type JSX, useEffect, useRef, useState } from "react";
import { createRoutine, deleteRoutine, localTimeZone, routineInput, runRoutine, saveRoutine, scheduleText, useTeamRoutines, WEEKDAYS } from "../../team-routines";
import { formatTimeAgo } from "../../ui-helpers";
import { MarkdownPreview } from "../TaskDetailSections";
import { confirmAction } from "../ui/ConfirmDialog";
import { ACTION, FIELD, MUTED, PRIMARY } from "./employee-styles";

const LABEL = "flex min-w-0 flex-col gap-1 text-xs font-medium text-(--fg)";
const CONTROL = `${FIELD} min-h-11 font-normal`;
const moment = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const isOpen = (run: TeamRoutineRun) => run.status === "queued" || run.status === "running";
const failure = (error: unknown) => error instanceof Error && !(error instanceof TypeError) ? error.message : "Shiba could not be reached. Try again.";
const twoDigits = (value: number) => String(value).padStart(2, "0");

function timeZones(current: string): string[] {
  const known = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return [...new Set([current, localTimeZone(), "UTC", ...known])];
}

function RoutineForm({ employeeName, start, onSave, onCancel }: {
  employeeName: string;
  start: TeamRoutineInput;
  onSave: (routine: TeamRoutineInput) => Promise<void>;
  onCancel: () => void;
}): JSX.Element {
  const [routine, setRoutine] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus({ preventScroll: true }); }, []);
  const edit = (change: Partial<TeamRoutineInput>) => setRoutine((current) => ({ ...current, ...change }));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave({ ...routine, name: routine.name.trim(), prompt: routine.prompt.trim() });
    } catch (problem) {
      setError(failure(problem));
      setBusy(false);
    }
  };
  return <form aria-label="Routine" onSubmit={(event) => void submit(event)} className="mt-3 flex flex-col gap-3 rounded-(--radius-button) border border-(--border-1) bg-(--card) p-3">
    <label className={LABEL}>Name
      <input ref={first} required value={routine.name} maxLength={80} disabled={busy} placeholder="Monday post ideas" onChange={(event) => edit({ name: event.target.value })} className={CONTROL} />
    </label>
    <label className={LABEL}>What should {employeeName} do?
      <textarea required rows={4} value={routine.prompt} maxLength={TEAM_ROUTINE_PROMPT_MAX_CHARS} disabled={busy} placeholder="Write three post ideas for this week. Give each a title and one sentence." onChange={(event) => edit({ prompt: event.target.value })} className={`${CONTROL} resize-y leading-5`} />
    </label>
    <p className={`text-xs ${MUTED}`}>In a routine, {employeeName} has no apps, no web access and no files. Put all that the work needs in this text.</p>
    <div className="grid grid-cols-2 gap-3">
      <label className={LABEL}>Repeats
        <select value={routine.mode} disabled={busy} onChange={(event) => { const mode = event.target.value as TeamRoutineInput["mode"]; edit({ mode, weekday: mode === "weekly" ? 1 : null }); }} className={CONTROL}>
          <option value="daily">Every day</option>
          <option value="weekdays">Weekdays</option>
          <option value="weekly">Every week</option>
        </select>
      </label>
      <label className={LABEL}>Time
        <input type="time" required value={`${twoDigits(routine.hour)}:${twoDigits(routine.minute)}`} disabled={busy} onChange={(event) => { const [hour, minute] = event.target.value.split(":").map(Number); if (hour !== undefined && minute !== undefined) edit({ hour, minute }); }} className={CONTROL} />
      </label>
      {routine.mode === "weekly" ? <label className={LABEL}>Day
        <select value={routine.weekday ?? 1} disabled={busy} onChange={(event) => edit({ weekday: Number(event.target.value) })} className={CONTROL}>
          {WEEKDAYS.map((day, index) => <option key={day} value={index}>{day}</option>)}
        </select>
      </label> : null}
      <label className={`${LABEL} ${routine.mode === "weekly" ? "" : "col-span-2"}`}>Time zone
        <select value={routine.timezone} disabled={busy} onChange={(event) => edit({ timezone: event.target.value })} className={CONTROL}>
          {timeZones(start.timezone).map((zone) => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}
        </select>
      </label>
    </div>
    {error ? <p role="alert" className="text-xs text-(--destructive)">{error}</p> : null}
    <div className="flex flex-wrap gap-2">
      <button type="submit" disabled={busy} className={PRIMARY}>{busy ? "Saving…" : "Save routine"}</button>
      <button type="button" disabled={busy} onClick={onCancel} className={ACTION}>Cancel</button>
    </div>
  </form>;
}

function RunRow({ run, open }: { run: TeamRoutineRun; open: boolean }): JSX.Element {
  if (isOpen(run)) return <p role="status" className={`text-xs ${MUTED}`}>{run.status === "running" ? "Working on it…" : "Starting…"}</p>;
  const when = formatTimeAgo(run.finishedAt ?? run.scheduledFor);
  if (run.status === "failed") return <p className="text-xs text-(--warning-fg)"><span className="font-medium">No result, {when}.</span> <span className="wrap-anywhere">{run.error}</span></p>;
  return <details open={open} className="min-w-0">
    <summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)">Result, {when}</summary>
    <div className="flex flex-col gap-2 pb-2 text-sm wrap-break-word"><MarkdownPreview source={run.result ?? ""} allowMailto={false} /></div>
  </details>;
}

export function TeamRoutines({ employeeId, employeeName, workspaceId }: { employeeId: string; employeeName: string; workspaceId: string }): JSX.Element | null {
  const [waiting, setWaiting] = useState(false);
  const { data, failed, gone, refresh } = useTeamRoutines(employeeId, workspaceId, waiting);
  /** The routine as it was when the form opened, so a change by another person is not overwritten. */
  const [editing, setEditing] = useState<TeamRoutine | "new" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const routines = data?.routines ?? [];
  const open = routines.some(({ runs }) => runs.some(isOpen));
  useEffect(() => setWaiting(open), [open]);
  // Without a routine, only a person who can add one sees this part.
  if (!data?.canChange && !routines.length)
    return failed && !gone && !data ? <p role="status" className="text-xs text-(--warning-fg)">The routines could not be loaded. Shiba tries again by itself.</p> : null;

  const act = async (routine: TeamRoutine, work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(routine.id);
    setError(null);
    try {
      await work();
    } catch (problem) {
      setError({ id: routine.id, text: failure(problem) });
    } finally {
      refresh();
      setBusy(null);
    }
  };
  const remove = async (routine: TeamRoutine) => {
    if (!await confirmAction({ title: `Delete "${routine.name}"?`, description: "The routine and its results are deleted. You cannot undo this.", confirmLabel: "Delete routine" })) return;
    await act(routine, () => deleteRoutine(routine, workspaceId));
  };
  const close = () => { setEditing(null); requestAnimationFrame(() => add.current?.focus({ preventScroll: true })); };

  return <section aria-label={`Routines of ${employeeName}`} className="rounded-(--radius-button) border border-(--border-1) bg-(--panel) p-3">
    <h3 className="text-xs font-medium text-(--fg)">Routines</h3>
    <p className={`mt-0.5 text-[12px] ${MUTED}`}>{employeeName} starts these by itself, within five minutes after the set time. Each run uses one AI reply of your company. Everyone who can see {employeeName} can read the results.</p>
    {failed ? <p role="status" className="mt-2 text-xs text-(--warning-fg)">The routines are not up to date.</p> : null}
    {routines.length ? <ul aria-label="Routines" className="mt-3 flex flex-col gap-2">
      {routines.map((routine) => <li key={routine.id} className="min-w-0 rounded-(--radius-button) border border-(--border-1) bg-(--card) p-3">
        {editing !== "new" && editing?.id === routine.id ? <RoutineForm employeeName={employeeName} start={routineInput(editing)} onCancel={close}
          onSave={async (next) => { await saveRoutine(editing, workspaceId, next); refresh(); close(); }} /> : <>
          <p className="wrap-anywhere text-[13px] font-medium text-(--fg)">{routine.name}</p>
          <p className={`mt-0.5 text-xs ${MUTED}`}>{scheduleText(routine)}. {routine.enabled ? routine.nextRunAt === null ? "" : `Next: ${moment.format(routine.nextRunAt)}.` : "Off."}</p>
          {routine.pausedReason ? <p className="mt-1 text-xs text-(--warning-fg)">{routine.pausedReason} Shiba turned the routine off.</p> : null}
          {routine.runs.length ? <div className="mt-2 flex flex-col gap-1">
            {/* A refused start is newer than the last result, so both show. */}
            {routine.runs.filter((run, index) => index === 0 || run.status !== "failed").slice(0, 3).map((run, index) => <RunRow key={run.id} run={run} open={index === 0} />)}
          </div> : null}
          {error?.id === routine.id ? <p role="alert" className="mt-2 text-xs text-(--destructive)">{error.text}</p> : null}
          {data?.canChange ? <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy !== null || routine.runs.some(isOpen)} onClick={() => void act(routine, () => runRoutine(routine, workspaceId))} aria-label={`Run ${routine.name} now`} className={ACTION}>Run now</button>
            <button type="button" disabled={busy !== null} onClick={() => setEditing(routine)} aria-label={`Edit ${routine.name}`} className={ACTION}>Edit</button>
            <button type="button" disabled={busy !== null} onClick={() => void act(routine, () => saveRoutine(routine, workspaceId, { ...routineInput(routine), enabled: !routine.enabled }))} aria-label={`Turn ${routine.name} ${routine.enabled ? "off" : "on"}`} className={ACTION}>{routine.enabled ? "Turn off" : "Turn on"}</button>
            <button type="button" disabled={busy !== null} onClick={() => void remove(routine)} aria-label={`Delete ${routine.name}`} className={ACTION}>Delete</button>
          </div> : null}
        </>}
      </li>)}
    </ul> : null}
    {!data?.canChange ? null : editing === "new"
      ? <RoutineForm employeeName={employeeName} start={{ name: "", prompt: "", mode: "weekdays", hour: 9, minute: 0, weekday: null, timezone: localTimeZone(), enabled: true }} onCancel={close}
        onSave={async (next) => { await createRoutine(employeeId, workspaceId, next); refresh(); close(); }} />
      : <button ref={add} type="button" onClick={() => setEditing("new")} className={`mt-3 ${ACTION}`}>Add a routine</button>}
  </section>;
}

import { useCallback, useEffect, useMemo, useState, type JSX } from "react";
import {
  CHECKIN_LIMITS,
  type CheckinPreferences,
  type CheckinSettingsResponse,
  type CheckinWeekday,
} from "@shiba/shared";
import { LoadErrorState } from "../LoadErrorState";
import { Card } from "../settings-ui";

const PATH = "/api/workspace-notifications/checkins";
const WEEKDAYS: Array<{ day: CheckinWeekday; short: string; long: string }> = [
  { day: 1, short: "Mon", long: "Monday" },
  { day: 2, short: "Tue", long: "Tuesday" },
  { day: 3, short: "Wed", long: "Wednesday" },
  { day: 4, short: "Thu", long: "Thursday" },
  { day: 5, short: "Fri", long: "Friday" },
  { day: 6, short: "Sat", long: "Saturday" },
  { day: 0, short: "Sun", long: "Sunday" },
];
const INPUT = "min-h-11 rounded-md border border-(--border-2) bg-(--input) px-3 text-sm text-(--fg)";
const PRIMARY = "min-h-11 shrink-0 rounded-lg bg-(--primary) px-4 text-sm font-semibold text-(--primary-text) disabled:opacity-60";
const SECONDARY = "min-h-11 shrink-0 rounded-lg border border-(--border-1) px-4 text-sm font-semibold text-(--fg) disabled:opacity-60";

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function timeZones(current: string): string[] {
  const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  return [...new Set([current, browserTimeZone(), "UTC", ...supported])];
}

/** Five-minute grid the job tick can reach; the backend refuses anything else. */
function onGrid(value: string): string {
  const [hours = "09", minutes = "00"] = value.split(":");
  const rounded = Math.min(55, Math.round(Number(minutes) / CHECKIN_LIMITS.minuteStep) * CHECKIN_LIMITS.minuteStep);
  return `${hours.padStart(2, "0")}:${String(rounded).padStart(2, "0")}`;
}

async function request(workspaceId: string | undefined, path: string, init?: RequestInit): Promise<CheckinSettingsResponse> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...(workspaceId ? { "X-Shiba-Workspace": workspaceId } : {}) },
  });
  const body = (await response.json().catch(() => ({}))) as Partial<CheckinSettingsResponse> & { error?: string };
  if (!response.ok || !body.prefs || !body.workspace) throw new Error(body.error ?? `Check-in settings unavailable (${response.status}).`);
  return body as CheckinSettingsResponse;
}

/** A member's own check-in times, plus the owner/admin weekly digest and its time-saved assumption. */
export function CheckinsSection({ workspaceId }: { workspaceId?: string }): JSX.Element {
  const [settings, setSettings] = useState<CheckinSettingsResponse | null>(null);
  const [draft, setDraft] = useState<CheckinPreferences | null>(null);
  const [minutes, setMinutes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  const apply = useCallback((next: CheckinSettingsResponse) => {
    setSettings(next);
    setDraft(next.prefs);
    setMinutes(String(next.workspace.minutesSavedPerRun));
  }, []);

  const reload = useCallback(() => {
    setError(null);
    void request(workspaceId, PATH)
      .then(apply)
      .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
  }, [apply, workspaceId]);

  useEffect(() => {
    reload();
  }, [reload]);

  const zones = useMemo(() => timeZones(draft?.timeZone ?? "UTC"), [draft?.timeZone]);

  /** The card has two forms. `take` updates the saved one only, so unsaved changes in the other one stay. */
  const save = async (path: string, body: unknown, message: string, take: (next: CheckinSettingsResponse) => void) => {
    setSaving(true);
    setNotice("");
    setError(null);
    try {
      const next = await request(workspaceId, path, { method: "PUT", body: JSON.stringify(body) });
      setSettings(next);
      take(next);
      setNotice(message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  if (error && !settings) return <LoadErrorState message={error} onRetry={reload} />;
  if (!settings || !draft) {
    return (
      <Card>
        <div role="status" className="px-4 py-6 text-center text-xs text-(--muted-foreground-2)">
          Reading check-in settings…
        </div>
      </Card>
    );
  }

  const update = (patch: Partial<CheckinPreferences>) => setDraft({ ...draft, ...patch });
  const toggleDay = (day: CheckinWeekday) =>
    update({ weekdays: draft.weekdays.includes(day) ? draft.weekdays.filter((item) => item !== day) : [...draft.weekdays, day] });
  const localZone = browserTimeZone();

  return (
    <Card>
      <section aria-labelledby="checkins-heading" className="border-b border-(--border-1) px-4 py-4">
        <h2 id="checkins-heading" className="text-sm font-medium text-(--fg)">Check-ins</h2>
        <p className="mt-1 text-xs leading-relaxed text-(--muted-foreground-2)">
          A short summary at the times you choose: approvals waiting on you, runs that finished or need a look, tasks waiting on you, and automations scheduled later that day. Shiba builds it from workspace state without a model call and sends nothing when there is nothing to report.
        </p>
        {!settings.available ? (
          <p role="note" className="mt-2 text-xs text-(--muted-foreground-2)">
            Check-ins are not turned on for this deployment yet. Your choices are saved and apply once an operator sets SHIBA_CHECKINS.
          </p>
        ) : null}
        <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3">
          <input type="checkbox" checked={draft.enabled} onChange={() => update({ enabled: !draft.enabled })} />
          <span className="text-sm text-(--fg)">Send me check-ins</span>
        </label>
        <fieldset className="mt-3" disabled={!draft.enabled}>
          <legend className="text-xs font-medium text-(--fg)">Times</legend>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {draft.times.map((time, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a slot's position is its identity while its time is being edited.
              <span key={index} className="flex items-center gap-1">
                <input
                  type="time"
                  step={CHECKIN_LIMITS.minuteStep * 60}
                  aria-label={`Check-in time ${index + 1}`}
                  value={time}
                  onChange={(event) => update({ times: draft.times.map((item, at) => (at === index ? onGrid(event.target.value) : item)) })}
                  className={INPUT}
                />
                <button
                  type="button"
                  aria-label={`Remove check-in time ${time}`}
                  onClick={() => update({ times: draft.times.filter((_, at) => at !== index) })}
                  className="min-h-11 min-w-11 text-sm text-(--muted-foreground-2)"
                >
                  ×
                </button>
              </span>
            ))}
            {draft.times.length < CHECKIN_LIMITS.maxTimes ? (
              <button type="button" onClick={() => update({ times: [...draft.times, "12:00"] })} className={SECONDARY}>
                Add time
              </button>
            ) : null}
          </div>
        </fieldset>
        <fieldset className="mt-3" disabled={!draft.enabled}>
          <legend className="text-xs font-medium text-(--fg)">Days</legend>
          <div className="mt-1 flex flex-wrap gap-1">
            {WEEKDAYS.map(({ day, short, long }) => (
              <label key={day} className="flex min-h-11 cursor-pointer items-center gap-1 px-2 text-sm text-(--fg)">
                <input type="checkbox" aria-label={long} checked={draft.weekdays.includes(day)} onChange={() => toggleDay(day)} />
                {short}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="text-xs font-medium text-(--fg)" htmlFor="checkins-time-zone">Time zone</label>
          <select id="checkins-time-zone" value={draft.timeZone} onChange={(event) => update({ timeZone: event.target.value })} className={INPUT}>
            {zones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
          </select>
          {draft.timeZone !== localZone ? (
            <button type="button" onClick={() => update({ timeZone: localZone })} className="min-h-11 text-xs font-semibold text-(--text-link)">
              Use {localZone}
            </button>
          ) : null}
        </div>
        {settings.canReceiveWeeklyDigest ? (
          <div className="mt-4 border-t border-(--border-1) pt-3">
            <label className="flex min-h-11 cursor-pointer items-center gap-3">
              <input type="checkbox" checked={draft.weeklyDigest} onChange={() => update({ weeklyDigest: !draft.weeklyDigest })} />
              <span className="text-sm text-(--fg)">Send me the weekly digest</span>
            </label>
            <p className="text-xs leading-relaxed text-(--muted-foreground-2)">
              For owners and admins: runs completed, approvals decided, median time to approve, and an estimate of time saved.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select aria-label="Weekly digest day" value={draft.weeklyDay} disabled={!draft.weeklyDigest} onChange={(event) => update({ weeklyDay: Number(event.target.value) as CheckinWeekday })} className={INPUT}>
                {WEEKDAYS.map(({ day, long }) => <option key={day} value={day}>{long}</option>)}
              </select>
              <input type="time" aria-label="Weekly digest time" step={CHECKIN_LIMITS.minuteStep * 60} value={draft.weeklyTime} disabled={!draft.weeklyDigest} onChange={(event) => update({ weeklyTime: onGrid(event.target.value) })} className={INPUT} />
            </div>
          </div>
        ) : null}
        <div className="mt-4">
          <button
            type="button"
            disabled={saving}
            onClick={() => void save(PATH, {
              enabled: draft.enabled,
              times: draft.times,
              weekdays: draft.weekdays,
              timeZone: draft.timeZone,
              ...(settings.canReceiveWeeklyDigest ? { weeklyDigest: draft.weeklyDigest, weeklyDay: draft.weeklyDay, weeklyTime: draft.weeklyTime } : {}),
            }, "Check-in settings saved.", (next) => setDraft(next.prefs))}
            className={PRIMARY}
          >
            Save check-ins
          </button>
        </div>
      </section>
      {settings.canEditWorkspace ? (
        <section aria-labelledby="checkins-estimate-heading" className="px-4 py-4">
          <h2 id="checkins-estimate-heading" className="text-sm font-medium text-(--fg)">Time-saved estimate</h2>
          <p className="mt-1 text-xs leading-relaxed text-(--muted-foreground-2)">
            The weekly digest multiplies completed runs by this many minutes. It is an assumption, not a measurement, and the digest says so.
            {settings.workspace.isDefault ? " Currently the default." : ""}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="text-xs font-medium text-(--fg)" htmlFor="checkins-minutes">Minutes saved per completed run</label>
            <input
              id="checkins-minutes"
              type="number"
              min={0}
              max={CHECKIN_LIMITS.maxMinutesSavedPerRun}
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
              className={`${INPUT} w-24`}
            />
            <button
              type="button"
              disabled={saving || minutes.trim() === ""}
              onClick={() => void save(`${PATH}/workspace`, { minutesSavedPerRun: Math.round(Number(minutes)) }, "Estimate saved.", (next) => setMinutes(String(next.workspace.minutesSavedPerRun)))}
              className={SECONDARY}
            >
              Save estimate
            </button>
          </div>
        </section>
      ) : null}
      {notice ? <p role="status" className="border-t border-(--border-1) px-4 py-2 text-xs text-(--success-fg)">{notice}</p> : null}
      {error ? <p role="alert" className="border-t border-(--border-1) px-4 py-2 text-xs text-(--destructive)">{error}</p> : null}
    </Card>
  );
}

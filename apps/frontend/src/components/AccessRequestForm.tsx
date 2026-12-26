/** "Ask for access" on the sign-in screen. The request goes to the person who runs this Shiba; it opens no account. */
import { ACCESS_REQUEST_LIMITS, type BusinessType, HEARD_FROM, STARTER_PACKS } from "@shiba/shared";
import { type FormEvent, type JSX, useEffect, useRef, useState } from "react";

const labelClass = "flex flex-col gap-1 text-xs font-medium text-(--muted-foreground-2)";
const inputClass = "w-full min-h-11 rounded-button border border-(--border-1) bg-(--input) px-3 text-sm font-normal normal-case tracking-normal text-(--fg) focus:outline-hidden focus:border-(--accent-border)";
/** The source and the chosen team go into the same note, so each needs some of its space. */
const NOTE_LIMIT = ACCESS_REQUEST_LIMITS.note - 40;
const TEAM_SPACE = 60;

/** `email` and `name` are what the person typed in the form before this one. `team` is the ready team of the link that they followed. */
export function AccessRequestForm({ email, name, team }: { email?: string; name?: string; team?: BusinessType }): JSX.Element {
  const [pending, setPending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const done = useRef<HTMLParagraphElement>(null);
  // The form goes away, so the keyboard and the screen reader go on from the answer.
  useEffect(() => { if (sentTo) done.current?.focus(); }, [sentTo]);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const { source, ...fields } = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    const note = [team && `Team: ${STARTER_PACKS[team].name}.`, source && `Heard from: ${source}.`, fields.note].filter(Boolean).join(" ");
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/access-requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...fields, note }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: unknown };
        setError(typeof body.error === "string" ? body.error : "Your request was not sent. Try again.");
        return;
      }
      setSentTo((fields.email ?? "").trim());
    } catch {
      setError("Could not reach Shiba. Check your connection, then try again.");
    } finally {
      setPending(false);
    }
  }

  if (sentTo) {
    return (
      <p ref={done} tabIndex={-1} role="status" className="outline-hidden text-sm leading-relaxed text-(--fg)">
        We have your request. If it is accepted, an invitation comes to <strong className="font-semibold wrap-anywhere">{sentTo}</strong>. The link in it works for 24 hours.
        {team ? ` Open it in this browser, and the setup starts with “${STARTER_PACKS[team].name}”.` : null}
      </p>
    );
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="mt-1 flex w-full flex-col gap-3 text-left">
      {team ? <p className="rounded-md bg-(--secondary) px-3 py-2 text-[13px] text-(--fg)">
        You chose the team “{STARTER_PACKS[team].name}”. Your request says so. Do you have an account? Sign in, and the setup starts with this team.
      </p> : null}
      <label className={labelClass}>
        Work email
        <input name="email" type="email" required autoComplete="email" defaultValue={email} maxLength={ACCESS_REQUEST_LIMITS.email} className={inputClass} />
      </label>
      <label className={labelClass}>
        Company name
        <input name="company" type="text" required autoComplete="organization" maxLength={ACCESS_REQUEST_LIMITS.company} className={inputClass} />
      </label>
      <label className={labelClass}>
        Your name (optional)
        <input name="name" type="text" autoComplete="name" defaultValue={name} maxLength={ACCESS_REQUEST_LIMITS.name} className={inputClass} />
      </label>
      <label className={labelClass}>
        What should Shiba do for you? (optional)
        <textarea name="note" rows={3} maxLength={team ? NOTE_LIMIT - TEAM_SPACE : NOTE_LIMIT} className={`${inputClass} py-2.5`} />
      </label>
      <label className={labelClass}>
        How did you hear about Shiba? (optional)
        <select name="source" className={inputClass}>
          <option value="">Select an option</option>
          {HEARD_FROM.map((source) => <option key={source}>{source}</option>)}
        </select>
      </label>
      {/* Hidden from people. Only a program fills it. */}
      <div aria-hidden="true" className="hidden">
        <label>Website<input name="website" type="text" tabIndex={-1} autoComplete="off" /></label>
      </div>
      <p className="text-xs leading-relaxed text-(--muted-foreground-2)">
        The person who runs this Shiba reads your answers. They help to decide about access, and show how people find Shiba.
      </p>
      {error ? <p role="alert" className="text-sm text-(--destructive)">{error}</p> : null}
      <button type="submit" disabled={pending}
        className="w-full min-h-11 rounded-full bg-(--primary) px-5 text-sm font-semibold text-(--primary-text) shadow-card transition-colors hover:bg-(--button-primary-hover) active:scale-[0.99] disabled:opacity-60">
        {pending ? "Sending…" : "Ask for access"}
      </button>
    </form>
  );
}

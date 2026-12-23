import type { AgentJob, CallFollowupResult } from "@shiba/shared";
import { type JSX, useId, useRef, useState } from "react";
import { startCallFollowup } from "../../jobs-client";
import { primaryButtonClass, viewButtonClass } from "../ui/button-classes";
import { Section } from "../ui/Section";
import { EXAMPLE_CALL } from "./examples";
import { cardClass, CopyButton, Field, fieldClass } from "./job-ui";

/** Paste one call, get a draft. The text stays in the form until the draft arrives. */
export function CallFollowupForm({ workspaceId, onDone }: {
  workspaceId: string | null;
  /** Runs after success and after failure, because a failed job is also listed. */
  onDone: (job: AgentJob | null) => void;
}): JSX.Element {
  const [title, setTitle] = useState("");
  const [transcript, setTranscript] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const job = await startCallFollowup(workspaceId, { title: title.trim(), transcript });
      setTitle("");
      setTranscript("");
      onDone(job);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The job could not start.");
      onDone(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      aria-label="Call follow-up"
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Field label="Call title">
        {(control) => (
          <input {...control} className={fieldClass} value={title} maxLength={200} required disabled={busy}
            placeholder="Launch call with Acme" onChange={(event) => setTitle(event.target.value)} />
        )}
      </Field>
      <Field label="Transcript" hint="Shiba keeps the draft, not the transcript.">
        {(control) => (
          <textarea {...control} className={`${fieldClass} min-h-56 resize-y leading-6`} value={transcript} required disabled={busy}
            placeholder="Paste the text of the call" onChange={(event) => setTranscript(event.target.value)} />
        )}
      </Field>
      {error ? <p role="alert" className="text-sm text-(--destructive)">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={primaryButtonClass} disabled={busy || !title.trim() || !transcript.trim()}>
          {busy ? "Writing the follow-up" : "Write the follow-up"}
        </button>
        <button type="button" className={viewButtonClass} disabled={busy} onClick={() => fileInput.current?.click()}>
          Open a text file
        </button>
        {title || transcript ? null : (
          <button type="button" className={viewButtonClass} onClick={() => {
            setTitle(EXAMPLE_CALL.title);
            setTranscript(EXAMPLE_CALL.transcript);
          }}>Use an example</button>
        )}
        <input ref={fileInput} type="file" accept=".txt,.vtt,.md,text/plain,text/vtt" className="hidden" aria-label="Text file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            file.text().then(setTranscript, () => setError("This file could not be read."));
          }} />
      </div>
      {busy ? <p role="status" className="text-[13px] text-(--muted-foreground-2)">Reading the call. Keep this page open.</p> : null}
    </form>
  );
}

function Quote({ text }: { text: string | null }): JSX.Element {
  return text ? (
    <blockquote className="mt-2 border-l-2 border-(--border-3) pl-3 text-[13px] leading-5 text-(--muted-foreground-2)">{text}</blockquote>
  ) : (
    <p className="mt-2 text-[13px] text-(--warning-fg)">No matching line in the call. Check this one.</p>
  );
}

export function CallFollowupDraft({ result }: { result: CallFollowupResult }): JSX.Element {
  const [subject, setSubject] = useState(result.email.subject);
  const [body, setBody] = useState(result.email.body);
  const emailHeading = useId();
  return (
    <div className="flex flex-col gap-8">
      <Section title="Recap">
        <p className="max-w-prose text-sm leading-6 text-(--fg)">{result.recap}</p>
      </Section>
      <Section title="Promises" description="Each one shows its line from the call, when Shiba found one.">
        {result.promises.length ? (
          <ul className="flex flex-col gap-3">
            {result.promises.map((item, index) => (
              <li key={index} className={cardClass}>
                <p className="text-sm font-medium text-(--fg)">{item.text}</p>
                <p className="mt-1 text-[13px] text-(--muted-foreground-2)">
                  {item.owner ?? "No owner named"} · {item.due ?? "No date named"}
                </p>
                <Quote text={item.quote} />
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-(--muted-foreground-2)">Nobody promised anything on this call.</p>}
      </Section>
      {result.decisions.length ? (
        <Section title="Decisions">
          <ul className="flex flex-col gap-3">
            {result.decisions.map((item, index) => (
              <li key={index} className={cardClass}>
                <p className="text-sm font-medium text-(--fg)">{item.text}</p>
                <Quote text={item.quote} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {result.openQuestions.length ? (
        <Section title="Open questions">
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm leading-6 text-(--fg)">
            {result.openQuestions.map((item, index) => <li key={index}>{item}</li>)}
          </ul>
        </Section>
      ) : null}
      <section aria-labelledby={emailHeading} className="flex flex-col gap-3">
        <div>
          <h2 id={emailHeading} className="text-sm font-semibold text-(--fg)">Follow-up email</h2>
          <p className="mt-1 text-[13px] text-(--muted-foreground-2)">Edit it, then copy it into your mail. Shiba does not send it, and your edits here are not saved.</p>
        </div>
        <Field label="Subject">
          {(control) => (
            <input {...control} className={fieldClass} value={subject} onChange={(event) => setSubject(event.target.value)} />
          )}
        </Field>
        <Field label="Message">
          {(control) => (
            <textarea {...control} className={`${fieldClass} min-h-64 resize-y leading-6`} value={body} onChange={(event) => setBody(event.target.value)} />
          )}
        </Field>
        <div className="flex flex-wrap gap-2">
          <CopyButton text={body} label="Copy message" />
          <CopyButton text={subject} label="Copy subject" />
        </div>
      </section>
    </div>
  );
}

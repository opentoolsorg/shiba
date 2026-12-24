import {
  type AgentJob,
  CONTENT_BRIEF_MAX_CHARS,
  CONTENT_EXAMPLES_MAX_CHARS,
  CONTENT_FORMATS,
  type ContentDraftResult,
  type ContentFormat,
} from "@shiba/shared";
import { type JSX, useState } from "react";
import { saveAsNote, startContentDraft } from "../../jobs-client";
import { primaryButtonClass, viewButtonClass } from "../ui/button-classes";
import { Section } from "../ui/Section";
import { EXAMPLE_BRIEF } from "./examples";
import { CopyButton, Field, fieldClass } from "./job-ui";

const FORMAT_WORDS: Record<ContentFormat, string> = {
  social_post: "Social post",
  article: "Article",
  newsletter: "Newsletter",
};

export function ContentDraftForm({ workspaceId, onDone }: {
  workspaceId: string | null;
  /** Runs after success and after failure, because a failed job is also listed. */
  onDone: (job: AgentJob | null) => void;
}): JSX.Element {
  const [format, setFormat] = useState<ContentFormat>("social_post");
  const [brief, setBrief] = useState("");
  const [examples, setExamples] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const job = await startContentDraft(workspaceId, { format, brief, examples });
      // The examples stay, because the next piece usually has the same voice.
      setBrief("");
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
      aria-label="Content"
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Field label="What to write">
        {(control) => (
          <select {...control} className={`${fieldClass} min-h-11`} value={format} disabled={busy}
            onChange={(event) => setFormat(event.target.value as ContentFormat)}>
            {CONTENT_FORMATS.map((item) => <option key={item} value={item}>{FORMAT_WORDS[item]}</option>)}
          </select>
        )}
      </Field>
      <Field label="Brief" hint="Put every fact here. Shiba marks the places where one is missing.">
        {(control) => (
          <textarea {...control} className={`${fieldClass} min-h-40 resize-y leading-6`} value={brief} required maxLength={CONTENT_BRIEF_MAX_CHARS} disabled={busy}
            placeholder="Who it is for, what happened, the numbers, and what the reader should do" onChange={(event) => setBrief(event.target.value)} />
        )}
      </Field>
      <Field label="Earlier pieces (optional)" hint="Paste two or three that sound like you. Shiba copies the voice, not the facts, and does not keep them.">
        {(control) => (
          <textarea {...control} className={`${fieldClass} min-h-28 resize-y leading-6`} value={examples} maxLength={CONTENT_EXAMPLES_MAX_CHARS} disabled={busy}
            onChange={(event) => setExamples(event.target.value)} />
        )}
      </Field>
      {error ? <p role="alert" className="text-sm text-(--destructive)">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryButtonClass} disabled={busy || !brief.trim()}>
          {busy ? "Writing the draft" : "Write the draft"}
        </button>
        {brief ? null : <button type="button" className={viewButtonClass} onClick={() => setBrief(EXAMPLE_BRIEF)}>Use an example</button>}
      </div>
      {busy ? <p role="status" className="text-[13px] text-(--muted-foreground-2)">Reading the brief. Keep this page open.</p> : null}
    </form>
  );
}

export function ContentDraftView({ workspaceId, result }: { workspaceId: string | null; result: ContentDraftResult }): JSX.Element {
  const [title, setTitle] = useState(result.title);
  const [body, setBody] = useState(result.body);
  const [saved, setSaved] = useState<"no" | "saving" | "yes">("no");
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaved("saving");
    setError(null);
    try {
      await saveAsNote(workspaceId, { title: title.trim() || FORMAT_WORDS[result.format], markdown: body });
      setSaved("yes");
    } catch (cause) {
      setSaved("no");
      setError(cause instanceof Error ? cause.message : "The note could not be saved.");
    }
  }

  return (
    <div className="flex flex-col gap-8">
      {result.toCheck.length ? (
        <Section title="Check these lines" description="Each one has a number, a link or a quote that is not in your brief.">
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm leading-6 text-(--fg)">
            {result.toCheck.map((line, index) => <li key={index}>{line}</li>)}
          </ul>
        </Section>
      ) : null}
      <Section title={FORMAT_WORDS[result.format]} description="Edit it here, then copy it or save it as a note. Shiba does not post it.">
        <div className="flex flex-col gap-4">
          <Field label="Title">
            {(control) => (
              <input {...control} className={fieldClass} value={title} onChange={(event) => {
                setTitle(event.target.value);
                setSaved("no");
              }} />
            )}
          </Field>
          <Field label="Text">
            {(control) => (
              <textarea {...control} className={`${fieldClass} min-h-96 resize-y leading-6`} value={body} onChange={(event) => {
                setBody(event.target.value);
                setSaved("no");
              }} />
            )}
          </Field>
          {error ? <p role="alert" className="text-sm text-(--destructive)">{error}</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            <CopyButton text={body} label="Copy text" />
            <button type="button" className={viewButtonClass} disabled={saved !== "no" || !body.trim()} onClick={() => void save()}>
              {saved === "yes" ? "Saved in Notes" : saved === "saving" ? "Saving" : "Save as a note"}
            </button>
          </div>
          <p role="status" className="text-[13px] text-(--muted-foreground-2)">
            {saved === "yes" ? "The note is private to you." : "Edits here are not saved until you save a note."}
          </p>
        </div>
      </Section>
    </div>
  );
}

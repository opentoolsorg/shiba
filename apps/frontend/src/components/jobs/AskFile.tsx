import type { AgentJob, DataQuestionResult } from "@shiba/shared";
import { type JSX, type ReactNode, useState } from "react";
import { startDataQuestion } from "../../jobs-client";
import { formatTimeAgo } from "../../ui-helpers";
import { viewButtonClass } from "../ui/button-classes";
import { Section } from "../ui/Section";
import { EXAMPLE_INVOICES, EXAMPLE_QUESTION } from "./examples";
import { FilePicker } from "./FilePicker";
import { CopyButton, DataGrid, Field, fieldClass, StartAiJobButton } from "./job-ui";

/** Choose or upload a CSV export, then ask one question about it. */
export function AskFileForm({ workspaceId, fileId, onFileId, onDone }: {
  workspaceId: string | null;
  fileId: string;
  onFileId: (id: string) => void;
  /** Runs after success and after failure, because a failed job is also listed. */
  onDone: (job: AgentJob | null) => void;
}): JSX.Element {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const job = await startDataQuestion(workspaceId, { fileId, question });
      setQuestion("");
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
      aria-label="Ask a file"
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <FilePicker workspaceId={workspaceId} fileId={fileId} disabled={busy} uploading={uploading} example={EXAMPLE_INVOICES} onExample={() => setQuestion((typed) => typed || EXAMPLE_QUESTION)} onFileId={onFileId} onUploading={setUploading} onError={setError}
        hint="A CSV export with headers, up to 10 MB. Uploaded files are private to you." />
      <Field label="Question" hint="Your AI provider gets the headers, short lists of values, the notes on the file and the result. It does not get the full file. Emails and phone numbers are hidden.">
        {(control) => (
          <textarea {...control} className={`${fieldClass} min-h-24 resize-y leading-6`} value={question} required maxLength={500} disabled={busy}
            placeholder="Who is more than 30 days late, and how much do they owe?" onChange={(event) => setQuestion(event.target.value)} />
        )}
      </Field>
      {error ? <p role="alert" className="text-sm text-(--destructive)">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <StartAiJobButton disabled={busy || uploading || !fileId || !question.trim()}>
          {busy ? "Finding the answer" : "Get the answer"}
        </StartAiJobButton>
      </div>
      {busy ? <p role="status" className="text-[13px] text-(--muted-foreground-2)">Reading the file. Keep this page open.</p> : null}
    </form>
  );
}

const Muted = ({ children }: { children: ReactNode }) => <p className="text-[13px] text-(--muted-foreground-2)">{children}</p>;
const spaced = (name: string) => name.replaceAll("_", " ");

export function DataAnswer({ result, onAskAgain }: { result: DataQuestionResult; onAskAgain: () => void }): JSX.Element {
  const askAgain = <button type="button" className={viewButtonClass} onClick={onAskAgain}>Ask this file again</button>;
  const notes = result.notes.length ? (
    <Section title="About this file">
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm leading-6 text-(--fg)">
        {result.notes.map((note) => <li key={note}>{note}</li>)}
      </ul>
    </Section>
  ) : null;
  if (result.cannotTell !== null)
    return (
      <div className="flex flex-col gap-8">
        <Section title="Shiba cannot tell">
          <p className="max-w-prose text-sm leading-6 text-(--fg)">{result.cannotTell}</p>
          <div className="mt-4">{askAgain}</div>
        </Section>
        {notes}
      </div>
    );
  const { rows, columns, usedRowCount, file } = result;
  return (
    <div className="flex flex-col gap-8">
      <Section title="Answer">
        <div className="flex flex-col gap-4">
          <p className="max-w-prose text-sm leading-6 text-(--fg)">
            {result.answer ?? (rows.length ? "Shiba could not check a sentence against the numbers, so here are the numbers alone." : "The file has no matching rows.")}
          </p>
          {rows.length ? <DataGrid caption="Result" columns={columns.map(spaced)} rows={rows} /> : null}
          {result.moreRows ? <Muted>These are the first {rows.length} rows. There are more.</Muted> : null}
          <div className="flex flex-wrap gap-2">
            {result.answer ? <CopyButton text={result.answer} label="Copy answer" /> : null}
            {askAgain}
          </div>
        </div>
      </Section>
      <Section title="Where it comes from" description={`${file.name}, uploaded ${formatTimeAgo(file.uploadedAt)}.`}>
        <div className="flex flex-col gap-4">
          {result.reading ? <p className="max-w-prose text-sm leading-6 text-(--fg)">{result.reading}</p> : null}
          <Muted>
            It uses {usedRowCount.toLocaleString("en-US")} of {file.rowCount.toLocaleString("en-US")} rows.
            {usedRowCount > result.usedRows.length ? ` These are the first ${result.usedRows.length}.` : ""}
          </Muted>
          {result.usedRows.length ? <DataGrid caption="Rows used" columns={result.usedColumns} rows={result.usedRows} /> : null}
          <details className="text-[13px] text-(--muted-foreground-2)">
            <summary className="min-h-11 cursor-pointer content-center focus-visible:outline-2 focus-visible:outline-(--ring)">Show the query</summary>
            <pre className="overflow-x-auto whitespace-pre-wrap rounded-md bg-(--surface-muted) p-3 text-(--fg)">{result.filter ? `Rows: ${result.filter}\n` : ""}{result.query}</pre>
          </details>
        </div>
      </Section>
      {notes}
    </div>
  );
}

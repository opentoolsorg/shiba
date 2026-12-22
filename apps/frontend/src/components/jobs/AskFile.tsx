import type { AgentJob, DataQuestionResult, KnowledgeFile } from "@shiba/shared";
import { type JSX, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { uploadFile } from "../../files-upload-client";
import { listQuestionFiles, startDataQuestion } from "../../jobs-client";
import { teamWorkspaceHeaders } from "../../team-workspaces-client";
import { formatTimeAgo } from "../../ui-helpers";
import { primaryButtonClass, viewButtonClass } from "../ui/button-classes";
import { Section } from "../ui/Section";
import { CopyButton, Field, fieldClass } from "./job-ui";

/** Choose or upload a CSV export, then ask one question about it. */
export function AskFileForm({ workspaceId, fileId, onFileId, onDone }: {
  workspaceId: string | null;
  fileId: string;
  onFileId: (id: string) => void;
  /** Runs after success and after failure, because a failed job is also listed. */
  onDone: (job: AgentJob | null) => void;
}): JSX.Element {
  const [files, setFiles] = useState<KnowledgeFile[] | null>(null);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState<"upload" | "ask" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      setFiles(await listQuestionFiles(workspaceId));
    } catch (cause) {
      setFiles([]);
      setError(cause instanceof Error ? cause.message : "Your files could not load.");
    }
  }, [workspaceId]);
  useEffect(() => void refresh(), [refresh]);

  async function upload(file: File) {
    setBusy("upload");
    setError(null);
    try {
      const saved = await uploadFile(file, {
        scope: "personal",
        folderId: null,
        headers: teamWorkspaceHeaders(workspaceId ?? undefined),
      });
      await refresh();
      if (saved) onFileId(saved.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The file could not be uploaded.");
    } finally {
      setBusy(null);
    }
  }
  async function submit() {
    setBusy("ask");
    setError(null);
    try {
      const job = await startDataQuestion(workspaceId, { fileId, question });
      setQuestion("");
      onDone(job);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The job could not start.");
      onDone(null);
    } finally {
      setBusy(null);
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
      <div className="flex flex-col gap-2">
        <Field label="File" hint="A CSV export with headers, up to 10 MB. Uploaded files are private to you.">
          {(control) => (
            <select {...control} className={`${fieldClass} min-h-11`} value={fileId} required disabled={busy !== null || !files?.length}
              onChange={(event) => onFileId(event.target.value)}>
              <option value="">{files === null ? "Loading your files" : files.length ? "Choose a file" : "No CSV files yet"}</option>
              {files?.map((file) => (
                <option key={file.id} value={file.id}>{file.name}{file.scope === "workspace" ? " (shared)" : ""}, {formatTimeAgo(file.updatedAt)}</option>
              ))}
            </select>
          )}
        </Field>
        <div>
          <button type="button" className={viewButtonClass} disabled={busy !== null} onClick={() => fileInput.current?.click()}>
            {busy === "upload" ? "Uploading" : "Upload a CSV"}
          </button>
          <input ref={fileInput} type="file" accept=".csv,text/csv" className="hidden" aria-label="CSV file"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void upload(file);
            }} />
        </div>
      </div>
      <Field label="Question" hint="Your AI provider gets the headers, short lists of values, the notes on the file and the result. It does not get the full file. Emails and phone numbers are hidden.">
        {(control) => (
          <textarea {...control} className={`${fieldClass} min-h-24 resize-y leading-6`} value={question} required maxLength={500} disabled={busy === "ask"}
            placeholder="Who is more than 30 days late, and how much do they owe?" onChange={(event) => setQuestion(event.target.value)} />
        )}
      </Field>
      {error ? <p role="alert" className="text-sm text-(--destructive)">{error}</p> : null}
      <div>
        <button type="submit" className={primaryButtonClass} disabled={busy !== null || !fileId || !question.trim()}>
          {busy === "ask" ? "Finding the answer" : "Get the answer"}
        </button>
      </div>
      {busy === "ask" ? <p role="status" className="text-[13px] text-(--muted-foreground-2)">Reading the file. Keep this page open.</p> : null}
    </form>
  );
}

const show = (value: string | number | null) =>
  typeof value === "number" ? value.toLocaleString("en-US", { maximumFractionDigits: 4 }) : (value ?? "");

function ResultTable({ caption, columns, rows }: {
  caption: string;
  columns: string[];
  rows: (string | number | null)[][];
}): JSX.Element {
  return (
    <div className="max-h-96 overflow-auto rounded-(--radius-card) border border-(--border-1) bg-(--card)">
      <table className="w-full text-left text-[13px] text-(--fg)">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-(--muted-foreground-2)">
          <tr>{columns.map((column, index) => <th key={index} scope="col" className="whitespace-nowrap border-b border-(--border-1) px-3 py-2 font-medium">{column}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-b border-(--border-1) last:border-b-0">
              {row.map((value, position) => (
                <td key={position} className={`max-w-72 truncate px-3 py-2 ${typeof value === "number" ? "tabular-nums" : ""}`}>{show(value)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
          {rows.length ? <ResultTable caption="Result" columns={columns.map(spaced)} rows={rows} /> : null}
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
          {result.usedRows.length ? <ResultTable caption="Rows used" columns={result.usedColumns} rows={result.usedRows} /> : null}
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

import { EMPLOYEE_FILES_DIR, type EmployeeFileList } from "@shiba/shared";
import { useEffect, useState, type JSX } from "react";
import { confirmAction } from "../ui/ConfirmDialog";
import { BotSectionState } from "./BotPanel";

const size = (bytes: number): string =>
  bytes < 1024 ? `${bytes} B` : bytes < 1_048_576 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`;

const textButton = "text-[12px] text-(--text-link) underline disabled:opacity-50";

/** The route answers 409 when the saved set itself is the problem. Only that answer has a sentence for a person. */
class SavedSetError extends Error {}

async function request(url: string, failed: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...init }).catch(() => null);
  if (response?.ok) return response.json();
  if (response?.status === 401) throw new Error("Sign in again to see the saved files.");
  if (response?.status !== 409) throw new Error(failed);
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  throw new SavedSetError(body.error ?? failed);
}

const asError = (cause: unknown): Error => (cause instanceof Error ? cause : new Error(String(cause)));

/**
 * The files this employee keeps for the signed-in person. Nobody else sees them.
 * A new `finishedRuns` value reads the list again, because a run saves its files when it ends.
 */
export function EmployeeFiles({ employeeId, name, finishedRuns }: { employeeId: string; name: string; finishedRuns: string }): JSX.Element {
  const url = `/api/custom-agents/${encodeURIComponent(employeeId)}/files`;
  const [list, setList] = useState<EmployeeFileList | null>(null);
  const [readError, setReadError] = useState<Error | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [reads, setReads] = useState(0);
  const [reading, setReading] = useState(true);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setReading(true);
    request(url, "The saved files could not be read.", { signal: controller.signal }).then(
      (next) => { if (!controller.signal.aborted) { setList(next as EmployeeFileList); setReadError(null); setReading(false); } },
      (cause: unknown) => { if (!controller.signal.aborted) { setReadError(asError(cause)); setReading(false); } },
    );
    return () => controller.abort();
  }, [url, reads, finishedRuns]);

  const remove = async (path?: string) => {
    const confirmed = await confirmAction({
      title: path === undefined ? "Remove all saved files?" : `Remove ${path}?`,
      description: `${name} cannot use ${path === undefined ? "these files" : "this file"} in its next task. You cannot undo this.`,
      confirmLabel: "Remove",
      cancelLabel: "Keep",
    });
    if (!confirmed) return;
    setRemoving(true);
    setRemoveError(null);
    try {
      await request(path === undefined ? url : `${url}?path=${encodeURIComponent(path)}`,
        path === undefined ? "The files could not be removed. Try again." : `${path} could not be removed. Try again.`, { method: "DELETE" });
      setList((current) => ({ files: path === undefined ? [] : current?.files.filter((file) => file.path !== path) ?? [], updatedAt: current?.updatedAt ?? null }));
      setReadError(null);
      // This also stops an earlier read, which can still hold the removed file.
      setReads((count) => count + 1);
    } catch (cause) {
      setRemoveError(asError(cause).message);
    } finally {
      setRemoving(false);
    }
  };

  // A damaged set stops each new task, so a person can remove it without a list.
  const canRemoveAll = (list !== null && list.files.length > 0) || readError instanceof SavedSetError;

  return (
    <section aria-labelledby="bot-computer-files" className="flex flex-col gap-2">
      <h3 id="bot-computer-files" className="text-xs font-medium text-(--muted-foreground-2)">Saved files</h3>
      <p className="text-[12px] leading-relaxed text-(--muted-foreground-2)">
        {name} keeps these files between your tasks, in the folder <code>{EMPLOYEE_FILES_DIR}</code>. Only you can see them. Tasks with a
        repository, in a shared room, from Slack or from a routine do not use them.
      </p>
      {removeError ? <p role="alert" className="text-[12px] text-(--destructive)">{removeError}</p> : null}
      {readError ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p role="alert" className="text-[12px] text-(--destructive)">{readError.message}</p>
          <button type="button" disabled={reading} onClick={() => setReads((count) => count + 1)} className={textButton}>Try again</button>
        </div>
      ) : null}
      {list && list.files.length > 0 ? (
        <ul aria-label="Saved files" className="divide-y divide-(--border-1) rounded-md border border-(--border-1) bg-(--card) px-3">
          {list.files.map((file) => (
            <li key={file.path} className="flex items-center gap-3 py-2 text-[12px]">
              <a href={`${url}?path=${encodeURIComponent(file.path)}`} download className="min-w-0 flex-1 break-all text-(--text-link) underline">
                {file.path}
              </a>
              <span className="shrink-0 text-(--muted-foreground-2)">{size(file.bytes)}</span>
              <button type="button" disabled={removing} aria-label={`Remove ${file.path}`} onClick={() => void remove(file.path)} className={`shrink-0 ${textButton}`}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : readError ? null : (
        <BotSectionState>{list ? `No saved files yet. ${name} can save files here during a task.` : "Loading saved files…"}</BotSectionState>
      )}
      {canRemoveAll ? (
        <button type="button" disabled={removing} onClick={() => void remove()} className={`self-start ${textButton}`}>Remove all…</button>
      ) : null}
    </section>
  );
}

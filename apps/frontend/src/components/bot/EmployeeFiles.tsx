import { EMPLOYEE_FILES_DIR, type EmployeeFileList } from "@shiba/shared";
import { useCallback, useEffect, useState, type JSX } from "react";
import { BotSectionState } from "./BotPanel";

const size = (bytes: number): string =>
  bytes < 1024 ? `${bytes} B` : bytes < 1_048_576 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`;

/** The files this employee keeps for the signed-in person. Nobody else sees them. */
export function EmployeeFiles({ employeeId, name }: { employeeId: string; name: string }): JSX.Element {
  const url = `/api/custom-agents/${encodeURIComponent(employeeId)}/files`;
  const [list, setList] = useState<EmployeeFileList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);

  const request = useCallback(async (target: string, init?: RequestInit) => {
    const response = await fetch(target, { credentials: "same-origin", cache: "no-store", ...init });
    const body = (await response.json().catch(() => ({}))) as EmployeeFileList & { error?: string };
    if (!response.ok) throw new Error(body.error ?? "The saved files could not be read.");
    return body;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setList(null);
    setError(null);
    setConfirmAll(false);
    request(url, { signal: controller.signal }).then(setList, (cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    });
    return () => controller.abort();
  }, [request, url]);

  const remove = async (path?: string) => {
    setBusy(true);
    setError(null);
    try {
      await request(path === undefined ? url : `${url}?path=${encodeURIComponent(path)}`, { method: "DELETE" });
      setConfirmAll(false);
      setList(await request(url));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  // A set that cannot be read stops each new task, so a person can remove it without a list.
  const canRemoveAll = list ? list.files.length > 0 : error !== null;

  return (
    <section aria-labelledby="bot-computer-files" className="flex flex-col gap-2">
      <h3 id="bot-computer-files" className="text-xs font-medium text-(--muted-foreground-2)">Saved files</h3>
      <p className="text-[12px] leading-relaxed text-(--muted-foreground-2)">
        {name} keeps these files between your tasks, in the folder <code>{EMPLOYEE_FILES_DIR}</code>. Only you can see them. Tasks with a
        repository, in a shared room, from Slack or from a routine do not use them.
      </p>
      {error ? <p role="alert" className="text-[12px] text-(--destructive)">{error}</p> : null}
      {list && list.files.length > 0 ? (
        <ul aria-label="Saved files" className="divide-y divide-(--border-1) rounded-md border border-(--border-1) bg-(--card) px-3">
          {list.files.map((file) => (
            <li key={file.path} className="flex items-center gap-3 py-2 text-[12px]">
              <a href={`${url}?path=${encodeURIComponent(file.path)}`} download className="min-w-0 flex-1 break-all text-(--text-link) underline">
                {file.path}
              </a>
              <span className="shrink-0 text-(--muted-foreground-2)">{size(file.bytes)}</span>
              <button type="button" disabled={busy} aria-label={`Remove ${file.path}`} onClick={() => void remove(file.path)} className="shrink-0 text-(--text-link) underline disabled:opacity-50">
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : error ? null : (
        <BotSectionState>{list ? `No saved files yet. ${name} can save files here during a task.` : "Loading saved files…"}</BotSectionState>
      )}
      {canRemoveAll ? (
        <div className="flex flex-wrap items-center gap-3 text-[12px]">
          {confirmAll ? (
            <>
              <span>Remove all {list ? `${list.files.length} ` : "saved "}files? You cannot undo this.</span>
              <button type="button" disabled={busy} onClick={() => void remove()} className="text-(--destructive) underline disabled:opacity-50">Remove all files</button>
              <button type="button" disabled={busy} onClick={() => setConfirmAll(false)} className="text-(--text-link) underline">Keep them</button>
            </>
          ) : (
            <button type="button" disabled={busy} onClick={() => setConfirmAll(true)} className="text-(--text-link) underline disabled:opacity-50">Remove all…</button>
          )}
        </div>
      ) : null}
    </section>
  );
}

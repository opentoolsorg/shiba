/** Ready-made jobs: start one with what you have, read the draft, and open earlier ones. */
import type { AgentJob, AgentJobSummary } from "@shiba/shared";
import { Trash2 } from "lucide-react";
import { type JSX, useCallback, useEffect, useRef, useState } from "react";
import { getJob, listJobs, removeJob } from "../../jobs-client";
import { formatTimeAgo } from "../../ui-helpers";
import { LoadErrorState } from "../LoadErrorState";
import { viewButtonClass } from "../ui/button-classes";
import { confirmAction } from "../ui/ConfirmDialog";
import { PageShell } from "../ui/PageShell";
import { Section } from "../ui/Section";
import { CallFollowupDraft, CallFollowupForm } from "./CallFollowup";

const STATUS_WORDS: Record<AgentJobSummary["status"], string> = {
  running: "Working",
  ready: "Ready",
  failed: "Failed",
};

const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);

export function JobsView({ workspaceId }: { workspaceId: string | null }): JSX.Element {
  const [jobs, setJobs] = useState<AgentJobSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [open, setOpen] = useState<AgentJob | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  /** The newest click wins when two jobs load at once. */
  const wanted = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setJobs(await listJobs(workspaceId));
      setListError(null);
    } catch (cause) {
      setListError(message(cause, "Your jobs could not load."));
    }
  }, [workspaceId]);
  useEffect(() => void refresh(), [refresh]);

  async function show(id: string) {
    wanted.current = id;
    setOpenError(null);
    try {
      const job = await getJob(workspaceId, id);
      if (wanted.current === id) setOpen(job);
    } catch (cause) {
      if (wanted.current === id) setOpenError(message(cause, "This job could not open."));
    }
  }
  function close() {
    wanted.current = null;
    setOpen(null);
    setOpenError(null);
  }
  async function remove(job: AgentJobSummary) {
    const sure = await confirmAction({ title: `Delete “${job.title}”?`, description: "This deletes the draft for good.", confirmLabel: "Delete" });
    if (!sure) return;
    try {
      await removeJob(workspaceId, job.id);
      if (open?.id === job.id) close();
      await refresh();
    } catch (cause) {
      setOpenError(message(cause, "This job could not be deleted."));
    }
  }

  return (
    <PageShell bodyLabel="Jobs" maxWidth="narrow">
      <div className="flex flex-col gap-10">
        {open ? (
          <div className="flex flex-col gap-6">
            <div className="flex flex-col items-start gap-4">
              <button type="button" className={viewButtonClass} onClick={close}>Back to jobs</button>
              <div>
                <h1 className="text-xl font-semibold text-balance text-(--fg)">{open.title}</h1>
                <p className="mt-1 text-[13px] text-(--muted-foreground-2)">Call follow-up · {formatTimeAgo(open.createdAt)}</p>
              </div>
            </div>
            {open.result ? (
              <CallFollowupDraft key={open.id} result={open.result} />
            ) : (
              <p role="status" className="text-sm text-(--fg)">{open.error ?? "Shiba is still working on this one. Open it again in a minute."}</p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <div>
              <h1 className="text-xl font-semibold text-(--fg)">Call follow-up</h1>
              <p className="mt-1 max-w-prose text-sm leading-6 text-(--muted-foreground-2)">
                Paste a client call. Get a recap, a list of promises and an email to edit.
              </p>
            </div>
            <CallFollowupForm workspaceId={workspaceId} onDone={(job) => {
              if (job) {
                wanted.current = job.id;
                setOpen(job);
              }
              void refresh();
            }} />
          </div>
        )}
        {openError ? <p role="alert" className="text-sm text-(--destructive)">{openError}</p> : null}
        <Section title="Your jobs" description="Only you can see these.">
          {listError ? (
            <LoadErrorState message={listError} onRetry={() => void refresh()} />
          ) : jobs === null ? (
            <p role="status" className="text-sm text-(--muted-foreground-2)">Loading your jobs</p>
          ) : jobs.length === 0 ? (
            <p className="text-sm text-(--muted-foreground-2)">Your first draft will appear here.</p>
          ) : (
            <ul className="divide-y divide-(--border-1) rounded-(--radius-card) border border-(--border-1) bg-(--card)">
              {jobs.map((job) => (
                <li key={job.id} className="flex items-center gap-2 pr-2">
                  <button type="button" onClick={() => void show(job.id)} aria-current={open?.id === job.id ? "true" : undefined}
                    className="flex min-h-14 min-w-0 flex-1 flex-col justify-center px-4 py-2 text-left hover:bg-(--card-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring)">
                    <span className="truncate text-sm font-medium text-(--fg)">{job.title}</span>
                    <span className="text-[12px] text-(--muted-foreground-2)">{STATUS_WORDS[job.status]} · {formatTimeAgo(job.createdAt)}</span>
                  </button>
                  <button type="button" aria-label={`Delete ${job.title}`} onClick={() => void remove(job)}
                    className="flex size-11 shrink-0 items-center justify-center rounded-md text-(--icon-muted) hover:text-(--fg) focus-visible:outline-2 focus-visible:outline-(--ring)">
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </PageShell>
  );
}

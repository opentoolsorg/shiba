/** Ready-made jobs: start one with what you have, read the draft, and open earlier ones. */
import { type AgentJob, type AgentJobKind, type AgentJobSummary, BUSINESS_KITS, type TeamWorkspaceMember } from "@shiba/shared";
import { Trash2 } from "lucide-react";
import { type JSX, useCallback, useEffect, useRef, useState } from "react";
import { getJob, listJobs, removeJob } from "../../jobs-client";
import { useTeamAiGate } from "../../team-ai-gate";
import { readTeamStart } from "../../team-workspaces-client";
import { formatTimeAgo } from "../../ui-helpers";
import { takeLibraryTarget } from "../knowledge/library-open-intent";
import { ComposerModelGateProvider, ComposerModelNotice } from "../ComposerModelGate";
import { LoadErrorState } from "../LoadErrorState";
import { NextSetupStep, useTeamSetup } from "../NextSetupStep";
import { viewButtonClass } from "../ui/button-classes";
import { confirmAction } from "../ui/ConfirmDialog";
import { PageShell } from "../ui/PageShell";
import { Section } from "../ui/Section";
import { Tabs, TabsList, TabsPanel, TabsTab } from "../ui/Tabs";
import { AdReportForm, AdReportView } from "./AdReport";
import { AskFileForm, DataAnswer } from "./AskFile";
import { CallFollowupDraft, CallFollowupForm } from "./CallFollowup";
import { ContentDraftForm, ContentDraftView } from "./ContentDraft";
import { MeetingPrepForm, MeetingPrepView } from "./MeetingPrep";
import { SeoBriefView, SeoForms, SeoRefreshView } from "./Seo";

const STATUS_WORDS: Record<AgentJobSummary["status"], string> = {
  running: "Working",
  ready: "Ready",
  failed: "Failed",
};

const JOBS: Record<AgentJobKind, { label: string; about: string }> = {
  call_followup: {
    label: "Call follow-up",
    about: "Paste a client call. Get a recap, a list of promises and an email to edit.",
  },
  data_question: {
    label: "Ask a file",
    about: "Ask about an export, such as invoices or sales. Get a number with the rows behind it.",
  },
  content_draft: {
    label: "Content",
    about: "Give a brief and a few earlier pieces. Get a post, an article or a newsletter in your voice.",
  },
  ad_report: {
    label: "Ads",
    about: "Give an export from your ad account. See what changed in spend and results for each campaign.",
  },
  seo_brief: {
    label: "SEO",
    about: "Give a page and a search phrase. Get a brief with the question, an outline and the missing answers.",
  },
  meeting_prep: {
    label: "Meeting prep",
    about: "Give the invite and your notes. Get one page with the people, what is open and three questions.",
  },
  // This job starts from the SEO tab and has no tab of its own.
  seo_refresh: { label: "SEO", about: "" },
};
/** An open page can be older than the server, so a kind can be new to it. */
const labelOf = (kind: AgentJobKind) => JOBS[kind]?.label ?? "Job";
const TABS = (Object.keys(JOBS) as AgentJobKind[]).filter((kind) => kind !== "seo_refresh");

const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);

const NOBODY: readonly TeamWorkspaceMember[] = [];

/** What a business such as a clinic must not paste. A job takes the same private text as a chat. */
function useKeepOut(workspaceId: string | null): string | undefined {
  const [keepOut, setKeepOut] = useState<string>();
  useEffect(() => {
    if (!workspaceId) return;
    const abort = new AbortController();
    void readTeamStart(workspaceId, abort.signal).then(({ business }) => {
      if (!abort.signal.aborted) setKeepOut(business ? BUSINESS_KITS[business.type].keepOut : undefined);
    }).catch(() => {
      // The jobs work without this note, and Home shows it too.
    });
    return () => abort.abort();
  }, [workspaceId]);
  return keepOut;
}

export function JobsView({ workspaceId, initialKind = "call_followup", workspaceMembers = NOBODY, onOpenAiSettings }: {
  workspaceId: string | null;
  initialKind?: AgentJobKind;
  /** Names who can connect the AI key, for a member. */
  workspaceMembers?: readonly TeamWorkspaceMember[];
  onOpenAiSettings?: () => void;
}): JSX.Element {
  const { gate } = useTeamAiGate({ workspaceId, members: workspaceMembers, onOpenAiSettings, purpose: "start a job" });
  const setup = useTeamSetup();
  // The daily limit of replies does not count jobs, so only a missing key stops one.
  const noKey = Boolean(workspaceId) && gate.blocked && !gate.dailyLimit;
  const keepOut = useKeepOut(workspaceId);
  const [jobs, setJobs] = useState<AgentJobSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [open, setOpen] = useState<AgentJob | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [kind, setKind] = useState<AgentJobKind>(initialKind);
  const [fileId, setFileId] = useState("");
  const [pageUrl, setPageUrl] = useState("");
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

  // The Library opens one result here.
  const [fromLibrary] = useState(() => takeLibraryTarget("jobs")?.id);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it opens once.
  useEffect(() => {
    if (fromLibrary) void show(fromLibrary);
  }, []);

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

  function done(job: AgentJob | null) {
    if (job) {
      wanted.current = job.id;
      setOpen(job);
    }
    void refresh();
  }
  function result(job: AgentJob) {
    if (job.result?.kind === "call_followup") return <CallFollowupDraft key={job.id} result={job.result} />;
    if (job.result?.kind === "content_draft") return <ContentDraftView key={job.id} workspaceId={workspaceId} result={job.result} />;
    if (job.result?.kind === "ad_report") return <AdReportView key={job.id} result={job.result} />;
    if (job.result?.kind === "seo_brief") return <SeoBriefView key={job.id} workspaceId={workspaceId} result={job.result} />;
    if (job.result?.kind === "meeting_prep") return <MeetingPrepView key={job.id} workspaceId={workspaceId} title={job.title} result={job.result} />;
    if (job.result?.kind === "seo_refresh")
      return <SeoRefreshView key={job.id} result={job.result} onBrief={(url) => {
        setKind("seo_brief");
        setPageUrl(url);
        close();
      }} />;
    if (job.result?.kind === "data_question") {
      const { file } = job.result;
      return <DataAnswer key={job.id} result={job.result} onAskAgain={() => {
        setKind("data_question");
        setFileId(file.id);
        close();
      }} />;
    }
    return <p role="status" className="text-sm text-(--fg)">{job.error ?? (job.status === "ready" ? "Reload this page to see this job." : "Shiba is still working on this one. Open it again in a minute.")}</p>;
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
                <p className="mt-1 text-[13px] text-(--muted-foreground-2)">{labelOf(open.kind)} · {formatTimeAgo(open.createdAt)}</p>
              </div>
            </div>
            {result(open)}
            {open.status === "ready" ? <NextSetupStep /> : null}
          </div>
        ) : (
          <Tabs
            value={kind}
            onValueChange={(value) => setKind(value as AgentJobKind)}
            className="flex flex-col gap-6"
          >
            <TabsList aria-label="Choose a job" className="flex-wrap">
              {TABS.map((item) => (
                <TabsTab key={item} value={item} className="whitespace-nowrap">
                  {JOBS[item].label}
                </TabsTab>
              ))}
            </TabsList>
            <div>
              <h1 className="text-xl font-semibold text-(--fg)">{JOBS[kind].label}</h1>
              <p className="mt-1 max-w-prose text-sm leading-6 text-(--muted-foreground-2)">{JOBS[kind].about}</p>
              {keepOut ? <p role="note" className="mt-2 max-w-prose text-sm leading-6 text-(--fg)">{keepOut}</p> : null}
            </div>
            {workspaceId ? (
              <ComposerModelGateProvider value={gate}><ComposerModelNotice id="jobs-ai-notice" /></ComposerModelGateProvider>
            ) : null}
            <ComposerModelGateProvider value={{ blocked: noKey, onConnect: setup ? onOpenAiSettings : undefined }}>
              <TabsPanel value="call_followup"><CallFollowupForm workspaceId={workspaceId} onDone={done} /></TabsPanel>
              <TabsPanel value="data_question"><AskFileForm workspaceId={workspaceId} fileId={fileId} onFileId={setFileId} onDone={done} /></TabsPanel>
              <TabsPanel value="content_draft"><ContentDraftForm workspaceId={workspaceId} onDone={done} /></TabsPanel>
              <TabsPanel value="ad_report"><AdReportForm workspaceId={workspaceId} fileId={fileId} onFileId={setFileId} onDone={done} /></TabsPanel>
              <TabsPanel value="meeting_prep">
                <MeetingPrepForm workspaceId={workspaceId} calls={(jobs ?? []).filter((job) => job.kind === "call_followup" && job.status === "ready")} onDone={done} />
              </TabsPanel>
              <TabsPanel value="seo_brief"><SeoForms workspaceId={workspaceId} url={pageUrl} onUrl={setPageUrl} fileId={fileId} onFileId={setFileId} onDone={done} /></TabsPanel>
            </ComposerModelGateProvider>
          </Tabs>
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
                    <span className="text-[12px] text-(--muted-foreground-2)">{labelOf(job.kind)} · {STATUS_WORDS[job.status]} · {formatTimeAgo(job.createdAt)}</span>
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

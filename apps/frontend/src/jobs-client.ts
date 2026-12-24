import type { AdReportInput, AgentJob, AgentJobSummary, CallFollowupInput, ContentDraftInput, DataQuestionInput, EmployeeRuntimeErrorCode, KnowledgeFile, MeetingPrepInput, SeoBriefInput, SeoRefreshInput } from "@shiba/shared";
import { teamWorkspaceHeaders } from "./team-workspaces-client";

/** A failed job still has a row, so the list can show it with its reason. */
export class JobRequestError extends Error {
  constructor(message: string, readonly code?: EmployeeRuntimeErrorCode) {
    super(message);
  }
}

async function jobRequest<T>(path: string, workspaceId: string | null, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      ...teamWorkspaceHeaders(workspaceId ?? undefined),
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  const body = (await response.json().catch(() => ({}))) as T & { error?: unknown; code?: EmployeeRuntimeErrorCode };
  if (!response.ok)
    throw new JobRequestError(
      typeof body.error === "string" ? body.error : `The request failed (${response.status}).`,
      body.code,
    );
  return body;
}

export async function listJobs(workspaceId: string | null): Promise<AgentJobSummary[]> {
  return (await jobRequest<{ jobs: AgentJobSummary[] }>("/api/jobs", workspaceId)).jobs;
}

export async function getJob(workspaceId: string | null, id: string): Promise<AgentJob> {
  return (await jobRequest<{ job: AgentJob }>(`/api/jobs/${id}`, workspaceId)).job;
}

export async function removeJob(workspaceId: string | null, id: string): Promise<void> {
  await jobRequest(`/api/jobs/${id}`, workspaceId, { method: "DELETE" });
}

async function startJob(path: string, workspaceId: string | null, input: unknown): Promise<AgentJob> {
  return (await jobRequest<{ job: AgentJob }>(path, workspaceId, { method: "POST", body: JSON.stringify(input) })).job;
}

export const startCallFollowup = (workspaceId: string | null, input: CallFollowupInput): Promise<AgentJob> =>
  startJob("/api/jobs/call-followup", workspaceId, input);

export const startDataQuestion = (workspaceId: string | null, input: DataQuestionInput): Promise<AgentJob> =>
  startJob("/api/jobs/data-question", workspaceId, input);

export const startContentDraft = (workspaceId: string | null, input: ContentDraftInput): Promise<AgentJob> =>
  startJob("/api/jobs/content-draft", workspaceId, input);

export const startAdReport = (workspaceId: string | null, input: AdReportInput): Promise<AgentJob> =>
  startJob("/api/jobs/ad-report", workspaceId, input);

export const startSeoRefresh = (workspaceId: string | null, input: SeoRefreshInput): Promise<AgentJob> =>
  startJob("/api/jobs/seo-refresh", workspaceId, input);

export const startSeoBrief = (workspaceId: string | null, input: SeoBriefInput): Promise<AgentJob> =>
  startJob("/api/jobs/seo-brief", workspaceId, input);

export const startMeetingPrep = (workspaceId: string | null, input: MeetingPrepInput): Promise<AgentJob> =>
  startJob("/api/jobs/meeting-prep", workspaceId, input);

/** Saves a draft as a private note. The person finds it in Notes. */
export async function saveAsNote(workspaceId: string | null, note: { title: string; markdown: string }): Promise<void> {
  await jobRequest("/api/notes?scope=personal", workspaceId, { method: "POST", body: JSON.stringify(note) });
}

/** The newest CSV files this person can read: their own, then the shared ones of the workspace. */
export async function listQuestionFiles(workspaceId: string | null): Promise<KnowledgeFile[]> {
  const pages = await Promise.all(
    ["personal", "workspace"].map((scope) =>
      jobRequest<{ files: KnowledgeFile[] }>(`/api/files?${new URLSearchParams({ scope })}`, workspaceId),
    ),
  );
  return pages.flatMap((page) => page.files.filter((file) => file.mime === "text/csv" || /\.csv$/i.test(file.name)));
}

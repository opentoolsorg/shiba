import type { AgentJob, AgentJobSummary, CallFollowupInput } from "@shiba/shared";
import { teamWorkspaceHeaders } from "./team-workspaces-client";

/** A failed job still has a row, so the list can show it with its reason. */
export class JobRequestError extends Error {}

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
  const body = (await response.json().catch(() => ({}))) as T & { error?: unknown };
  if (!response.ok)
    throw new JobRequestError(
      typeof body.error === "string" ? body.error : `The request failed (${response.status}).`,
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

export async function startCallFollowup(workspaceId: string | null, input: CallFollowupInput): Promise<AgentJob> {
  const body = JSON.stringify(input);
  return (await jobRequest<{ job: AgentJob }>("/api/jobs/call-followup", workspaceId, { method: "POST", body })).job;
}

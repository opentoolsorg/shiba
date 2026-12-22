import {
  workspaceAppRequestResponseSchema,
  workspaceAppRequestsResponseSchema,
  type WorkspaceAppRequest,
  type WorkspaceAppRequestCreate,
  type WorkspaceAppRequestDecision,
} from "@shiba/shared";
import { teamWorkspaceHeaders } from "./team-workspaces-client";

const BASE = "/api/workspace-integrations/requests";

export class WorkspaceAppRequestError extends Error {
  constructor(public readonly status: number, public readonly code?: string) {
    super(code === "workspace_app_already_connected" ? "This app is already connected in your team."
      : code === "workspace_app_request_limit" ? "You asked for many apps already. Withdraw a request, or try again tomorrow."
      : status === 409 ? "Someone changed this request. The list is up to date now."
      : status === 429 ? "Too many tries. Wait a minute, then try again."
      : [401, 403].includes(status) ? "You cannot do this in this workspace. Refresh the page."
      : "We could not save this. Try again.");
  }
}

type Parser<T> = { parse(value: unknown): T };

async function request<T extends { workspaceId: string }>(workspaceId: string, path: string, schema: Parser<T>, signal?: AbortSignal, body?: unknown): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    method: body === undefined ? "GET" : "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
    headers: { ...teamWorkspaceHeaders(workspaceId), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const failure: unknown = await response.json().catch(() => null);
    const code = failure && typeof failure === "object" && "error" in failure && typeof failure.error === "string" ? failure.error : undefined;
    throw new WorkspaceAppRequestError(response.status, code);
  }
  let parsed: T;
  try { parsed = schema.parse(await response.json()); }
  catch { throw new Error("We could not read the answer. Refresh the page."); }
  if (parsed.workspaceId !== workspaceId) throw new Error("This answer belongs to another workspace. Refresh the page.");
  return parsed;
}

export function listWorkspaceAppRequests(workspaceId: string, signal?: AbortSignal) {
  return request(workspaceId, "", workspaceAppRequestsResponseSchema, signal);
}
export async function createWorkspaceAppRequest(workspaceId: string, input: WorkspaceAppRequestCreate, signal?: AbortSignal): Promise<WorkspaceAppRequest> {
  return (await request(workspaceId, "", workspaceAppRequestResponseSchema, signal, input)).request;
}
export async function withdrawWorkspaceAppRequest(workspaceId: string, id: string, signal?: AbortSignal): Promise<WorkspaceAppRequest> {
  return (await request(workspaceId, `/${encodeURIComponent(id)}/withdraw`, workspaceAppRequestResponseSchema, signal, {})).request;
}
export async function decideWorkspaceAppRequest(workspaceId: string, id: string, input: WorkspaceAppRequestDecision, signal?: AbortSignal): Promise<WorkspaceAppRequest> {
  return (await request(workspaceId, `/${encodeURIComponent(id)}/decision`, workspaceAppRequestResponseSchema, signal, input)).request;
}

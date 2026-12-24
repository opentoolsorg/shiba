import type { EmployeeChange, EmployeeChangeInput, EmployeeIdea, EmployeeTrialInput, EmployeeVersion, HireDraft, HireDraftInput } from "@shiba/shared";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "./team-workspaces-client";

const post = <T>(action: string, input: unknown, workspaceId?: string) =>
  teamWorkspaceRequest<T>(`/api/custom-agents/builder/${action}`, {
    method: "POST",
    headers: teamWorkspaceHeaders(workspaceId),
    body: JSON.stringify(input),
  });

/** Writes an employee from a person's words. Nothing is saved. */
export const draftHire = async (input: HireDraftInput, workspaceId?: string): Promise<HireDraft> =>
  (await post<{ draft: HireDraft }>("draft", input, workspaceId)).draft;

export const draftChange = async (input: EmployeeChangeInput, workspaceId?: string): Promise<EmployeeChange> =>
  (await post<{ change: EmployeeChange }>("change", input, workspaceId)).change;

/** Jobs that an employee could do in this business. */
export const suggestWork = async (business: string, workspaceId?: string): Promise<EmployeeIdea[]> =>
  (await post<{ ideas: EmployeeIdea[] }>("ideas", { business }, workspaceId)).ideas;

/** One answer from an employee that is not saved. It has no apps, files or memory. */
export const tryEmployee = async (input: EmployeeTrialInput, workspaceId?: string): Promise<string> =>
  (await post<{ reply: string }>("try", input, workspaceId)).reply;

export const listEmployeeVersions = async (employeeId: string, workspaceId?: string): Promise<EmployeeVersion[]> =>
  (await teamWorkspaceRequest<{ versions: EmployeeVersion[] }>(`/api/custom-agents/${encodeURIComponent(employeeId)}/versions`, {
    headers: teamWorkspaceHeaders(workspaceId),
  })).versions;

/** The words of a failure that a person can read. A lost connection has none of its own. */
export const failureText = (error: unknown, otherwise: string): string =>
  error instanceof Error && error.message && !(error instanceof TypeError) ? error.message : otherwise;

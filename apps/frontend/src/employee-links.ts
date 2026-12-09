import { useCallback, useEffect, useRef, useState } from "react";
import { isTeamWorkspaceId, type TeamWorkspaceSummary } from "@shiba/shared";
import { pathForView } from "./app-navigation";
import type { CustomAgentWire } from "./components/CustomAgentsView";

export interface EmployeeLink {
  employeeId: string;
  workspaceId: string | null;
}
export type EmployeeLinkIntent = EmployeeLink | "invalid" | null;

export const isEmployeeId = (value: unknown): value is string =>
  typeof value === "string" && /^cag-[a-f0-9]{24}$/.test(value);

/**
 * `?employee=` selects one employee on the Employees view; `workspace` names the
 * team scope it was copied from. Either half is only a request: the roster the
 * reader can already load decides whether the employee opens.
 */
export function readEmployeeLink(search: string): EmployeeLinkIntent {
  const params = new URLSearchParams(search);
  if (!params.has("employee")) return null;
  const ids = params.getAll("employee");
  const workspaces = params.getAll("workspace");
  if (ids.length !== 1 || !isEmployeeId(ids[0]) || workspaces.length > 1) return "invalid";
  const workspaceId = workspaces[0] ?? null;
  if (workspaceId !== null && !isTeamWorkspaceId(workspaceId)) return "invalid";
  return { employeeId: ids[0], workspaceId };
}

/** Root-relative link to one employee, or null when the id is not one the server mints. */
export function employeeLinkHref(link: EmployeeLink): string | null {
  if (!isEmployeeId(link.employeeId) || (link.workspaceId !== null && !isTeamWorkspaceId(link.workspaceId))) return null;
  const params = new URLSearchParams({ employee: link.employeeId });
  if (link.workspaceId) params.set("workspace", link.workspaceId);
  return `${pathForView("custom-agents")}?${params.toString()}`;
}

interface Directory {
  verified: boolean;
  loading: boolean;
  error: string | null;
  selectedWorkspaceId: string;
  workspaces: readonly TeamWorkspaceSummary[];
}

function isMember(directory: Directory, actorId: string | null, workspaceId: string): boolean {
  return Boolean(actorId && directory.verified && !directory.error &&
    directory.workspaces.some((workspace) => workspace.workspaceId === workspaceId &&
      workspace.membership.workspaceId === workspaceId && workspace.membership.userId === actorId));
}

export type EmployeeLinkTarget =
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "unavailable" }
  | { kind: "found"; employee: CustomAgentWire };

export interface EmployeeLinkContext {
  actorId: string | null;
  directory: Directory;
  /** False where the reader may not use the personal workspace. */
  personalAllowed: boolean;
  agents: { enabled: boolean; loading: boolean; error: string | null; records: readonly CustomAgentWire[] };
}

/**
 * Resolves a link against what the reader can already list. Unknown, archived,
 * unauthorized and other-workspace ids all collapse into one "unavailable"
 * answer, so the page never says which of them it was.
 */
export function resolveEmployeeLink(link: EmployeeLinkIntent, context: EmployeeLinkContext): EmployeeLinkTarget {
  if (link === null) return { kind: "none" };
  if (link === "invalid") return { kind: "unavailable" };
  const { directory, agents } = context;
  if (directory.loading) return { kind: "loading" };
  const target = link.workspaceId ?? "";
  if (target ? !isMember(directory, context.actorId, target) : !context.personalAllowed) return { kind: "unavailable" };
  if (directory.selectedWorkspaceId !== target) return directory.error ? { kind: "unavailable" } : { kind: "loading" };
  if (!agents.enabled) return directory.error ? { kind: "unavailable" } : { kind: "loading" };
  if (agents.loading) return { kind: "loading" };
  if (agents.error) return { kind: "failed" };
  const employee = agents.records.find((record) => record.id === link.employeeId);
  return employee ? { kind: "found", employee } : { kind: "unavailable" };
}

const linkKey = (link: EmployeeLink) => `${link.employeeId}|${link.workspaceId ?? ""}`;

function writeLocation(path: string, mode: "push" | "replace") {
  if (window.location.pathname + window.location.search + window.location.hash === path) return;
  (mode === "push" ? window.history.pushState : window.history.replaceState)
    .call(window.history, window.history.state, "", path);
}

/**
 * Owns `?employee=` on the Employees view. Opening pushes an entry so Back returns
 * to the roster; closing after a refusal or a workspace switch replaces it. A
 * linked team workspace is selected only through verified membership, and once
 * the link has settled a later workspace switch drops the employee.
 */
export function useEmployeeLinkRoute(actorId: string | null, directory: Directory & { selectWorkspace: (id: string) => void }) {
  const [link, setLink] = useState<EmployeeLinkIntent>(() =>
    typeof window === "undefined" ? null : readEmployeeLink(window.location.search));
  const settled = useRef<string | null>(null);
  useEffect(() => {
    const onPop = () => setLink(readEmployeeLink(window.location.search));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const open = useCallback((employeeId: string) => {
    const next = { employeeId, workspaceId: directory.selectedWorkspaceId || null };
    const href = employeeLinkHref(next);
    if (!href) return;
    settled.current = linkKey(next);
    setLink(next);
    writeLocation(href, "push");
  }, [directory.selectedWorkspaceId]);

  const close = useCallback((mode: "push" | "replace" = "push") => {
    settled.current = null;
    setLink(null);
    const url = new URL(window.location.href);
    if (!url.searchParams.has("employee")) return;
    url.searchParams.delete("employee");
    url.searchParams.delete("workspace");
    writeLocation(url.pathname + url.search + url.hash, mode);
  }, []);

  const clearIntent = useCallback(() => {
    settled.current = null;
    setLink(null);
  }, []);

  useEffect(() => {
    if (!link || link === "invalid" || directory.loading || directory.error || !directory.verified) return;
    const target = link.workspaceId ?? "";
    if (target && !isMember(directory, actorId, target)) return;
    const key = linkKey(link);
    if (settled.current === key) {
      if (directory.selectedWorkspaceId !== target) close("replace");
      return;
    }
    if (directory.selectedWorkspaceId === target) settled.current = key;
    else directory.selectWorkspace(target);
  }, [link, actorId, directory.loading, directory.error, directory.verified, directory.workspaces,
    directory.selectedWorkspaceId, directory.selectWorkspace, close]);

  return { link, open, close, clearIntent };
}

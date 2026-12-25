import { useCallback, useEffect, useRef, useState } from "react";
import { isTeamWorkspaceId, type TeamWorkspaceSummary } from "@shiba/shared";
import { pathForView, readNavigationView } from "./app-navigation";
import type { CustomAgentWire } from "./components/CustomAgentsView";

/** `chat` is the middle of the page. `result` is the Result tab, `work` and `goals` are in Tasks, `browser` is the Computer tab, and the others are the rows of Setup. */
export const EMPLOYEE_SECTIONS = ["profile", "chat", "result", "work", "goals", "tools", "browser", "slack", "access"] as const;
export type EmployeeSection = (typeof EMPLOYEE_SECTIONS)[number];
export const isEmployeeSection = (value: unknown): value is EmployeeSection =>
  EMPLOYEE_SECTIONS.some((section) => section === value);

/** The workspace that is open in this browser. The Worker writes it for an address without a workspace. */
const OPEN_WORKSPACE = "current";
/** The personal workspace, which has no id. An employee sends it when a person must open its page. */
const PERSONAL_WORKSPACE = "personal";

export interface EmployeeLink {
  employeeId: string;
  /** Null names no workspace: the one that is open. The dashboard's own links to a personal employee are null too. `personal` and `current` last until that workspace is open. */
  workspaceId: string | null;
  /** Absent means the chat. An unknown or repeated value is read as absent, never as a refusal. */
  section?: EmployeeSection;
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
  if (workspaceId !== null && workspaceId !== OPEN_WORKSPACE && workspaceId !== PERSONAL_WORKSPACE && !isTeamWorkspaceId(workspaceId)) return "invalid";
  const sections = params.getAll("section");
  const section = sections.length === 1 && isEmployeeSection(sections[0]) ? sections[0] : undefined;
  return { employeeId: ids[0], workspaceId, ...(section ? { section } : {}) };
}

/** Root-relative link to one employee, or null when the id is not one the server mints. */
export function employeeLinkHref(link: EmployeeLink): string | null {
  if (!isEmployeeId(link.employeeId) || (link.workspaceId !== null && !isTeamWorkspaceId(link.workspaceId))) return null;
  const params = new URLSearchParams({ employee: link.employeeId });
  if (link.workspaceId) params.set("workspace", link.workspaceId);
  if (link.section) params.set("section", link.section);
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
  const target = resolveListedEmployee(link, context);
  if (!context.directory.loading || link === null || link === "invalid") return target;
  // The directory is read again every 30 seconds and on focus. An employee that the last
  // verified answer opened stays, so its page keeps typed text. Every other answer waits.
  return target.kind === "found" && context.directory.verified ? target : { kind: "loading" };
}

function resolveListedEmployee(link: EmployeeLinkIntent, context: EmployeeLinkContext): EmployeeLinkTarget {
  if (link === null) return { kind: "none" };
  if (link === "invalid") return { kind: "unavailable" };
  const { directory, agents } = context;
  // The route below puts the open workspace here. A reader without an account has only the personal one.
  if (link.workspaceId === OPEN_WORKSPACE && context.actorId && !directory.error) return { kind: "loading" };
  // An older link names no workspace. It opens from the list of the open one, and says no more than "unavailable" about any other.
  const target = link.workspaceId === OPEN_WORKSPACE ? "" : linkedWorkspace(link, directory.selectedWorkspaceId);
  if (target && link.workspaceId === null && directory.error) return { kind: "unavailable" };
  if (target ? !isMember(directory, context.actorId, target) : !context.personalAllowed) return { kind: "unavailable" };
  if (directory.selectedWorkspaceId !== target) return directory.error ? { kind: "unavailable" } : { kind: "loading" };
  if (!agents.enabled) return directory.error ? { kind: "unavailable" } : { kind: "loading" };
  if (agents.loading) return { kind: "loading" };
  const employee = agents.records.find((record) => record.id === link.employeeId);
  if (employee) return { kind: "found", employee };
  return { kind: agents.error ? "failed" : "unavailable" };
}

/** The workspace that a link asks for, where empty means the personal one. */
const linkedWorkspace = (link: EmployeeLink, selected: string) =>
  link.workspaceId === PERSONAL_WORKSPACE ? "" : link.workspaceId ?? selected;
const linkKey = (link: EmployeeLink) => `${link.employeeId}|${link.workspaceId ?? ""}`;

const EDIT_ENTRY = "shibaEmployeeEdit";
const currentAddress = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;
/** Server rendering and minimal DOM fixtures have a window without history. */
const browserHistory = () =>
  typeof window === "undefined" ? null : (window as { history?: History }).history ?? null;
const readEditEntry = () => {
  const entry: unknown = browserHistory()?.state?.[EDIT_ENTRY];
  return typeof entry === "string" ? entry : null;
};

function writeLocation(path: string, mode: "push" | "replace") {
  const history = browserHistory();
  if (!history || currentAddress() === path) return;
  const state = { ...history.state };
  delete state[EDIT_ENTRY];
  (mode === "push" ? history.pushState : history.replaceState).call(history, state, "", path);
}

/** The selector belongs to the Employees view; any other route ignores it. */
export function readEmployeeLinkAt(pathname: string, search: string): EmployeeLinkIntent {
  return readNavigationView(pathname, search) === "custom-agents" ? readEmployeeLink(search) : null;
}

const readCurrentLink = (): EmployeeLinkIntent =>
  typeof window === "undefined" ? null : readEmployeeLinkAt(window.location.pathname, window.location.search);

/**
 * Owns `?employee=` on the Employees view. Opening pushes an entry so Back returns
 * to the roster; closing after a refusal or a workspace switch replaces it. A
 * linked workspace is requested once, only through verified membership and only
 * where the reader may use it. A link without a workspace never switches it. A workspace the reader picks always wins: the
 * picker calls `clearForWorkspaceSelection` before it switches, and any other
 * change of selection away from the link's workspace drops the employee instead
 * of being switched back.
 */
export function useEmployeeLinkRoute(
  actorId: string | null,
  directory: Directory & { selectWorkspace: (id: string) => void },
  personalAllowed = true,
) {
  const [link, setLink] = useState<EmployeeLinkIntent>(readCurrentLink);
  const [editEntry, setEditEntry] = useState(readEditEntry);
  const editKey = link && link !== "invalid" && typeof window !== "undefined"
    ? JSON.stringify([actorId, currentAddress()]) : null;
  const editing = Boolean(editKey && editKey === editEntry);
  const settled = useRef<string | null>(null);
  const requested = useRef<{ key: string; from: string } | null>(null);
  const reset = useCallback((next: EmployeeLinkIntent) => {
    settled.current = null;
    requested.current = null;
    setEditEntry(null);
    setLink(next);
  }, []);
  useEffect(() => {
    const onPop = () => {
      reset(readCurrentLink());
      setEditEntry(readEditEntry());
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [reset]);

  const startEdit = useCallback(() => {
    if (!editKey || readEditEntry() === editKey) return;
    window.history.pushState({ ...window.history.state, [EDIT_ENTRY]: editKey }, "", currentAddress());
    setEditEntry(editKey);
  }, [editKey]);

  const finishEdit = useCallback(() => {
    if (!editKey || readEditEntry() !== editKey) return false;
    window.history.back();
    return true;
  }, [editKey]);

  const open = useCallback((employeeId: string, section?: EmployeeSection) => {
    const next = { employeeId, workspaceId: directory.selectedWorkspaceId || null, ...(section ? { section } : {}) };
    const href = employeeLinkHref(next);
    if (!href) return;
    reset(next);
    settled.current = linkKey(next);
    writeLocation(href, "push");
  }, [directory.selectedWorkspaceId, reset]);

  const close = useCallback((mode: "push" | "replace" = "push") => {
    reset(null);
    const url = new URL(window.location.href);
    if (!url.searchParams.has("employee")) return;
    url.searchParams.delete("employee");
    url.searchParams.delete("workspace");
    url.searchParams.delete("section");
    writeLocation(url.pathname + url.search + url.hash, mode);
  }, [reset]);

  const clearIntent = useCallback(() => reset(null), [reset]);

  /** Moves between sections of the open employee. Replaces the entry, so Back still returns to the roster. */
  const selectSection = useCallback((section: EmployeeSection) => {
    if (!link || link === "invalid") return;
    const next = { ...link, section };
    const href = employeeLinkHref(next);
    if (!href) return;
    setLink(next);
    writeLocation(href, "replace");
  }, [link]);

  /** Call before a person-initiated workspace switch; the employee never outlives it. */
  const clearForWorkspaceSelection = useCallback((workspaceId: string) => {
    if (!link) return;
    if (link === "invalid" || linkedWorkspace(link, directory.selectedWorkspaceId) !== workspaceId) close("replace");
  }, [link, directory.selectedWorkspaceId, close]);

  useEffect(() => {
    if (!link || link === "invalid" || directory.loading || directory.error || !directory.verified) return;
    const selected = directory.selectedWorkspaceId;
    if (link.workspaceId === OPEN_WORKSPACE || (link.workspaceId === PERSONAL_WORKSPACE && !selected)) {
      const next = { ...link, workspaceId: selected || null };
      reset(next);
      writeLocation(employeeLinkHref(next) ?? pathForView("custom-agents"), "replace");
      return;
    }
    const target = linkedWorkspace(link, selected);
    if (target ? !isMember(directory, actorId, target) : !personalAllowed) return;
    const key = linkKey({ ...link, workspaceId: target });
    if (link.workspaceId === null) {
      // It belongs to the workspace in which it opened, so it does not outlive a switch either.
      if (settled.current === null) settled.current = key;
      else if (settled.current !== key) close("replace");
      return;
    }
    if (settled.current === key) {
      if (selected !== target) close("replace");
      return;
    }
    if (selected === target) {
      settled.current = key;
      requested.current = null;
      return;
    }
    const request = requested.current;
    if (request?.key === key) {
      // The selection moved somewhere the link did not ask for: someone else chose it.
      if (selected !== request.from) close("replace");
      return;
    }
    requested.current = { key, from: selected };
    directory.selectWorkspace(target);
  }, [link, actorId, personalAllowed, directory.loading, directory.error, directory.verified, directory.workspaces,
    directory.selectedWorkspaceId, directory.selectWorkspace, close, reset]);

  return { link, open, close, clearIntent, selectSection, clearForWorkspaceSelection, editing, startEdit, finishEdit };
}

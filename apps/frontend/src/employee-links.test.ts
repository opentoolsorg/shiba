// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TeamWorkspaceSummary } from "@shiba/shared";
import type { CustomAgentWire } from "./components/CustomAgentsView";
import {
  employeeLinkHref,
  readEmployeeLink,
  readEmployeeLinkAt,
  resolveEmployeeLink,
  useEmployeeLinkRoute,
  type EmployeeLinkContext,
} from "./employee-links";
import { readRoomLink } from "./room-links";
import { useTeamWorkspaceDirectory } from "./team-workspaces-client";

const actor = "member@example.test";
const workspaceId = `ws_${"a".repeat(24)}`;
const foreignWorkspaceId = `ws_${"f".repeat(24)}`;
const employeeId = `cag-${"1".repeat(24)}`;
const otherId = `cag-${"2".repeat(24)}`;
const workspace: TeamWorkspaceSummary = {
  workspaceId,
  name: "Team",
  version: 1,
  createdAt: 1,
  membership: { workspaceId, userId: actor, role: "member", version: 1, joinedAt: 1 },
};
const employee: CustomAgentWire = { id: employeeId, slug: "ledger", version: 1, config: { name: "Ledger", instructions: "Reconcile.", harness: "opencode" } };
const directory = (selectedWorkspaceId = "") => ({
  verified: true,
  loading: false,
  error: null as string | null,
  selectedWorkspaceId,
  workspaces: [workspace],
  selectWorkspace: vi.fn(),
});
const context = (patch: Partial<EmployeeLinkContext> = {}, selectedWorkspaceId = ""): EmployeeLinkContext => ({
  actorId: actor,
  directory: directory(selectedWorkspaceId),
  personalAllowed: true,
  agents: { enabled: true, loading: false, error: null, records: [employee] },
  ...patch,
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("employee link selector", () => {
  it("reads the employee and its optional workspace", () => {
    expect(readEmployeeLink(`?employee=${employeeId}`)).toEqual({ employeeId, workspaceId: null });
    expect(readEmployeeLink(`?employee=${employeeId}&workspace=${workspaceId}`)).toEqual({ employeeId, workspaceId });
    expect(readEmployeeLink("")).toBeNull();
    expect(readEmployeeLink("?tab=team")).toBeNull();
  });

  it("refuses ids and workspaces the server never mints", () => {
    for (const search of [
      "?employee=",
      "?employee=ledger",
      `?employee=${employeeId.toUpperCase()}`,
      `?employee=${employeeId}x`,
      `?employee=${employeeId}&employee=${otherId}`,
      `?employee=${employeeId}&workspace=Personal`,
      `?employee=${employeeId}&workspace=personal&workspace=${workspaceId}`,
      `?employee=${employeeId}&workspace=${workspaceId}&workspace=${foreignWorkspaceId}`,
    ]) expect(readEmployeeLink(search)).toBe("invalid");
  });

  it("serialises a link that reads back to itself", () => {
    const personal = employeeLinkHref({ employeeId, workspaceId: null });
    expect(personal).toBe(`/custom-agents/?employee=${employeeId}`);
    const team = employeeLinkHref({ employeeId, workspaceId });
    expect(team).toBe(`/custom-agents/?employee=${employeeId}&workspace=${workspaceId}`);
    expect(readEmployeeLink(new URL(team!, "https://shiba.test").search)).toEqual({ employeeId, workspaceId });
    expect(employeeLinkHref({ employeeId: "ledger", workspaceId: null })).toBeNull();
    expect(employeeLinkHref({ employeeId, workspaceId: "personal" })).toBeNull();
  });

  it("reads an optional section and ignores one it does not know", () => {
    expect(readEmployeeLink(`?employee=${employeeId}&section=work`)).toEqual({ employeeId, workspaceId: null, section: "work" });
    expect(readEmployeeLink(`?employee=${employeeId}&workspace=${workspaceId}&section=access`)).toEqual({ employeeId, workspaceId, section: "access" });
    for (const search of [`?employee=${employeeId}&section=memory`, `?employee=${employeeId}&section=`, `?employee=${employeeId}&section=work&section=tools`]) {
      expect(readEmployeeLink(search)).toEqual({ employeeId, workspaceId: null });
    }
    expect(employeeLinkHref({ employeeId, workspaceId, section: "tools" })).toBe(`/custom-agents/?employee=${employeeId}&workspace=${workspaceId}&section=tools`);
    expect(employeeLinkHref({ employeeId, workspaceId: null, section: "profile" })).toBe(`/custom-agents/?employee=${employeeId}&section=profile`);
    expect(employeeLinkHref({ employeeId, workspaceId: null })).toBe(`/custom-agents/?employee=${employeeId}`);
  });

  it("is not mistaken for a malformed room link", () => {
    expect(readRoomLink(`?employee=${employeeId}&workspace=${workspaceId}`)).toBeNull();
    expect(readRoomLink(`?workspace=${workspaceId}`)).toEqual({ workspaceId });
  });
});

describe("resolving an employee link", () => {
  const link = { employeeId, workspaceId: null };

  it("opens an employee the reader can already list", () => {
    expect(resolveEmployeeLink(null, context())).toEqual({ kind: "none" });
    expect(resolveEmployeeLink(link, context())).toEqual({ kind: "found", employee });
  });

  it("answers unknown, archived and malformed ids with one unavailable state that carries nothing", () => {
    // Archived employees are not in the active list the dashboard loads.
    expect(resolveEmployeeLink({ employeeId: otherId, workspaceId: null }, context())).toEqual({ kind: "unavailable" });
    expect(resolveEmployeeLink("invalid", context())).toEqual({ kind: "unavailable" });
  });

  it("denies a workspace the reader is not a member of without selecting it", () => {
    const ctx = context();
    expect(resolveEmployeeLink({ employeeId, workspaceId: foreignWorkspaceId }, ctx)).toEqual({ kind: "unavailable" });
    // Even an id present in the current list is refused when the link names another workspace.
    const membershipFor = { ...ctx, directory: { ...ctx.directory, workspaces: [{ ...workspace, membership: { ...workspace.membership, userId: "other@example.test" } }] } };
    expect(resolveEmployeeLink({ employeeId, workspaceId }, membershipFor)).toEqual({ kind: "unavailable" });
    expect(resolveEmployeeLink({ employeeId, workspaceId }, { ...ctx, actorId: null })).toEqual({ kind: "unavailable" });
  });

  it("waits for the directory, the workspace selection and the roster", () => {
    expect(resolveEmployeeLink(link, { ...context(), directory: { ...directory(), verified: false, loading: true } })).toEqual({ kind: "loading" });
    expect(resolveEmployeeLink({ employeeId, workspaceId }, context())).toEqual({ kind: "loading" });
    expect(resolveEmployeeLink({ employeeId, workspaceId }, context({}, workspaceId))).toEqual({ kind: "found", employee });
    expect(resolveEmployeeLink(link, context({ agents: { enabled: true, loading: true, error: null, records: [] } }))).toEqual({ kind: "loading" });
    expect(resolveEmployeeLink(link, context({ agents: { enabled: false, loading: false, error: null, records: [] } }))).toEqual({ kind: "loading" });
  });

  it("reads a link without a workspace as the open team, and says the same for every employee that is not in its list", () => {
    expect(resolveEmployeeLink(link, context({}, workspaceId))).toEqual({ kind: "found", employee });
    expect(resolveEmployeeLink(link, context({ personalAllowed: false }, workspaceId))).toEqual({ kind: "found", employee });
    const elsewhere = { employeeId: otherId, workspaceId: null };
    expect(resolveEmployeeLink(elsewhere, context({}, workspaceId))).toEqual({ kind: "unavailable" });
    expect(resolveEmployeeLink(link, context({}, foreignWorkspaceId))).toEqual({ kind: "unavailable" });
  });

  it("keeps an open employee while the directory is read again, and waits for every other answer", () => {
    const again = (patch: object = {}) => ({ ...context({}, workspaceId), directory: { ...directory(workspaceId), loading: true, ...patch } });
    const teamLink = { employeeId, workspaceId };
    expect(resolveEmployeeLink(teamLink, again())).toEqual({ kind: "found", employee });
    // A first read, or a read after a refusal, has no verified answer to keep.
    expect(resolveEmployeeLink(teamLink, again({ verified: false }))).toEqual({ kind: "loading" });
    expect(resolveEmployeeLink(teamLink, again({ workspaces: [] }))).toEqual({ kind: "loading" });
    expect(resolveEmployeeLink({ employeeId: otherId, workspaceId }, again())).toEqual({ kind: "loading" });
    expect(resolveEmployeeLink(teamLink, again({ loading: false, verified: false, workspaces: [], error: "revoked" }))).toEqual({ kind: "unavailable" });
  });

  it("reports a failed roster load separately from an unavailable employee", () => {
    expect(resolveEmployeeLink(link, context({ agents: { enabled: true, loading: false, error: "unavailable", records: [] } }))).toEqual({ kind: "failed" });
    expect(resolveEmployeeLink(link, context({ agents: { enabled: true, loading: false, error: "unavailable", records: [employee] } }))).toEqual({ kind: "found", employee });
    const broken = { ...context(), directory: { ...directory(workspaceId), error: "down" } };
    expect(resolveEmployeeLink(link, broken)).toEqual({ kind: "unavailable" });
  });

  it("refuses a personal link where the personal workspace is closed to the reader", () => {
    expect(resolveEmployeeLink(link, context({ personalAllowed: false }))).toEqual({ kind: "unavailable" });
  });
});

describe("the open employee page", () => {
  function Page() {
    const teams = useTeamWorkspaceDirectory({ actorId: actor, enabled: true });
    const target = resolveEmployeeLink({ employeeId, workspaceId }, { ...context(), directory: teams });
    return target.kind === "found" ? createElement("textarea", { "aria-label": "Instructions" }) : createElement("p", null, target.kind);
  }

  it("keeps typed text through a reload of the team list, and closes when that reload says that access was removed", async () => {
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, workspaceId);
    const reads: Array<(body: unknown) => void> = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { reads.push((body) => resolve(Response.json(body))); })));
    const answer = async (index: number, workspaces: unknown[]) => {
      await waitFor(() => expect(reads.length).toBe(index + 1));
      await act(async () => { reads[index]!({ workspaces }); });
    };
    render(createElement(Page));
    expect(screen.getByText("loading")).toBeTruthy();
    await answer(0, [workspace]);
    const field = await screen.findByLabelText<HTMLTextAreaElement>("Instructions");
    fireEvent.change(field, { target: { value: "half a sentence" } });

    fireEvent.focus(window);
    await waitFor(() => expect(reads.length).toBe(2));
    expect(screen.getByLabelText("Instructions")).toBe(field);
    await answer(1, [workspace]);
    expect(screen.getByLabelText("Instructions")).toBe(field);
    expect(field.value).toBe("half a sentence");

    fireEvent.focus(window);
    await answer(2, []);
    await waitFor(() => expect(screen.getByText("unavailable")).toBeTruthy());
    expect(screen.queryByLabelText("Instructions")).toBeNull();
  });
});

describe("employee link route", () => {
  it("opens a personal link from a team workspace, and only for a person who may use the personal workspace", async () => {
    const link = { employeeId, workspaceId: "personal", section: "browser" as const };
    window.history.replaceState(null, "", `/custom-agents/?employee=${employeeId}&workspace=personal&section=browser`);
    expect(readEmployeeLink(window.location.search)).toEqual(link);
    let value = directory(workspaceId);
    const { result, rerender } = renderHook(() => useEmployeeLinkRoute(actor, value));
    await waitFor(() => expect(value.selectWorkspace).toHaveBeenCalledWith(""));
    expect(resolveEmployeeLink(result.current.link, context({}, workspaceId))).toEqual({ kind: "loading" });
    value = { ...value, selectedWorkspaceId: "" };
    rerender();
    await waitFor(() => expect(result.current.link).toEqual({ ...link, workspaceId: null }));
    expect(resolveEmployeeLink(result.current.link, context())).toEqual({ kind: "found", employee });
    expect(value.selectWorkspace).toHaveBeenCalledTimes(1);

    window.history.replaceState(null, "", `/custom-agents/?employee=${employeeId}&workspace=personal`);
    const refused = directory(workspaceId);
    const other = renderHook(() => useEmployeeLinkRoute(actor, refused, false));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(refused.selectWorkspace).not.toHaveBeenCalled();
    expect(resolveEmployeeLink(other.result.current.link, context({ personalAllowed: false }, workspaceId))).toEqual({ kind: "unavailable" });
  });

  it("selects the linked workspace only through verified membership", async () => {
    window.history.replaceState(null, "", `/custom-agents/?employee=${employeeId}&workspace=${workspaceId}`);
    const value = directory();
    renderHook(() => useEmployeeLinkRoute(actor, value));
    await waitFor(() => expect(value.selectWorkspace).toHaveBeenCalledWith(workspaceId));
  });

  it("never selects a workspace the reader cannot open and keeps the link for the unavailable page", async () => {
    window.history.replaceState(null, "", `/custom-agents/?employee=${employeeId}&workspace=${foreignWorkspaceId}`);
    const value = directory();
    const { result } = renderHook(() => useEmployeeLinkRoute(actor, value));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(value.selectWorkspace).not.toHaveBeenCalled();
    expect(result.current.link).toEqual({ employeeId, workspaceId: foreignWorkspaceId });
  });

  it("never switches the workspace on a link that names none, and drops it when the reader switches", async () => {
    window.history.replaceState(null, "", `/custom-agents/?employee=${employeeId}&section=tools`);
    let value = directory(workspaceId);
    const { result, rerender } = renderHook(() => useEmployeeLinkRoute(actor, value));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(value.selectWorkspace).not.toHaveBeenCalled();
    expect(result.current.link).toEqual({ employeeId, workspaceId: null, section: "tools" });
    act(() => result.current.clearForWorkspaceSelection(workspaceId));
    expect(result.current.link).not.toBeNull();
    value = { ...value, selectedWorkspaceId: "" };
    rerender();
    await waitFor(() => expect(result.current.link).toBeNull());
    expect(value.selectWorkspace).not.toHaveBeenCalled();
  });

  it("opens an address without a workspace in the workspace that is open, and never switches it", async () => {
    window.history.replaceState(null, "", `/custom-agents/?employee=${employeeId}&workspace=current`);
    const value = directory(workspaceId);
    const { result } = renderHook(() => useEmployeeLinkRoute(actor, value));
    await waitFor(() => expect(result.current.link).toEqual({ employeeId, workspaceId }));
    expect(window.location.search).toBe(`?employee=${employeeId}&workspace=${workspaceId}`);
    expect(value.selectWorkspace).not.toHaveBeenCalled();
    const link = { employeeId, workspaceId: "current" };
    expect(resolveEmployeeLink(link, context({}, workspaceId))).toEqual({ kind: "loading" });
    expect(resolveEmployeeLink(link, context({ actorId: null }))).toEqual({ kind: "found", employee });
  });

  it("pushes on open so Back returns to the roster, and follows traversal", async () => {
    window.history.replaceState(null, "", "/custom-agents/");
    const value = directory(workspaceId);
    const { result } = renderHook(() => useEmployeeLinkRoute(actor, value));
    const before = window.history.length;
    act(() => result.current.open(employeeId));
    expect(window.location.pathname + window.location.search).toBe(`/custom-agents/?employee=${employeeId}&workspace=${workspaceId}`);
    expect(window.history.length).toBe(before + 1);
    expect(result.current.link).toEqual({ employeeId, workspaceId });
    await act(async () => {
      window.history.replaceState(null, "", "/custom-agents/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current.link).toBeNull();
    expect(value.selectWorkspace).not.toHaveBeenCalled();
  });

  it("changes section in place: the entry is replaced, so Back still returns to the roster", () => {
    window.history.replaceState(null, "", "/custom-agents/");
    const value = directory(workspaceId);
    const { result } = renderHook(() => useEmployeeLinkRoute(actor, value));
    act(() => result.current.open(employeeId));
    const before = window.history.length;
    act(() => result.current.selectSection("work"));
    expect(window.location.pathname + window.location.search).toBe(`/custom-agents/?employee=${employeeId}&workspace=${workspaceId}&section=work`);
    expect(window.history.length).toBe(before);
    expect(result.current.link).toEqual({ employeeId, workspaceId, section: "work" });
    expect(value.selectWorkspace).not.toHaveBeenCalled();
    act(() => result.current.close());
    expect(window.location.search).toBe("");
    expect(result.current.link).toBeNull();
  });

  it("reads the edit entry where the page has no history, as on the server", () => {
    window.history.replaceState(null, "", `/custom-agents/?employee=${employeeId}&workspace=${workspaceId}`);
    const original = window.history;
    Object.defineProperty(window, "history", { value: undefined, configurable: true });
    try {
      const { result } = renderHook(() => useEmployeeLinkRoute(actor, directory(workspaceId)));
      expect(result.current.editing).toBe(false);
    } finally {
      Object.defineProperty(window, "history", { value: original, configurable: true });
    }
  });

  it("does not open an id the server never mints", () => {
    window.history.replaceState(null, "", "/custom-agents/");
    const { result } = renderHook(() => useEmployeeLinkRoute(actor, directory()));
    act(() => result.current.open("ledger"));
    expect(result.current.link).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("lets a workspace the reader picks win over a link that has not settled yet", async () => {
    const other = `ws_${"c".repeat(24)}`;
    window.history.replaceState(null, "", `/custom-agents/?employee=${employeeId}&workspace=${workspaceId}`);
    let value = { ...directory(), workspaces: [workspace, { ...workspace, workspaceId: other, membership: { ...workspace.membership, workspaceId: other } }] };
    const { result, rerender } = renderHook(() => useEmployeeLinkRoute(actor, value));
    await waitFor(() => expect(value.selectWorkspace).toHaveBeenCalledWith(workspaceId));
    // The person picks another workspace before the link's request lands.
    value = { ...value, selectedWorkspaceId: other };
    rerender();
    await waitFor(() => expect(result.current.link).toBeNull());
    expect(value.selectWorkspace).toHaveBeenCalledTimes(1);
    expect(window.location.pathname + window.location.search).toBe("/custom-agents/");
  });

  it("drops the employee as soon as a workspace switch starts", () => {
    window.history.replaceState(null, "", `/custom-agents/?employee=${employeeId}&workspace=${workspaceId}`);
    const value = directory(workspaceId);
    const { result } = renderHook(() => useEmployeeLinkRoute(actor, value));
    act(() => result.current.clearForWorkspaceSelection(workspaceId));
    expect(result.current.link).toEqual({ employeeId, workspaceId });
    act(() => result.current.clearForWorkspaceSelection(""));
    expect(result.current.link).toBeNull();
    expect(window.location.pathname + window.location.search).toBe("/custom-agents/");
  });

  it("never leaves the current workspace for a personal link the reader may not use", async () => {
    window.history.replaceState(null, "", `/custom-agents/?employee=${employeeId}`);
    const value = directory(workspaceId);
    const { result } = renderHook(() => useEmployeeLinkRoute(actor, value, false));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(value.selectWorkspace).not.toHaveBeenCalled();
    expect(result.current.link).toEqual({ employeeId, workspaceId: null });
    const noneListed = { enabled: true, loading: false, error: null, records: [] };
    expect(resolveEmployeeLink(result.current.link, context({ personalAllowed: false, agents: noneListed }, workspaceId))).toEqual({ kind: "unavailable" });
  });

  it("reads the selector only on the Employees route", async () => {
    window.history.replaceState(null, "", `/threads/?employee=${employeeId}&workspace=${workspaceId}`);
    const value = directory();
    const { result } = renderHook(() => useEmployeeLinkRoute(actor, value));
    expect(result.current.link).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(value.selectWorkspace).not.toHaveBeenCalled();
    expect(readEmployeeLinkAt("/custom-agents/", `?employee=${employeeId}&tab=team`)).toBeNull();
    expect(readEmployeeLinkAt("/custom-agents/", `?employee=${employeeId}`)).toEqual({ employeeId, workspaceId: null });
  });

  it("restores the linked workspace on Back after leaving and re-entering the route", async () => {
    window.history.replaceState(null, "", `/custom-agents/?employee=${employeeId}&workspace=${workspaceId}`);
    let value = directory(workspaceId);
    const { result, rerender } = renderHook(() => useEmployeeLinkRoute(actor, value));
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Leave the route, then return to personal scope from elsewhere.
    await act(async () => {
      window.history.pushState(null, "", `/threads/?employee=${employeeId}&workspace=${workspaceId}`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current.link).toBeNull();
    value = { ...value, selectedWorkspaceId: "" };
    rerender();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(value.selectWorkspace).not.toHaveBeenCalled();
    // Native Back to the employee entry restores it instead of treating it as a stale switch.
    await act(async () => {
      window.history.replaceState(null, "", `/custom-agents/?employee=${employeeId}&workspace=${workspaceId}`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() => expect(value.selectWorkspace).toHaveBeenCalledWith(workspaceId));
    expect(result.current.link).toEqual({ employeeId, workspaceId });
    // Forward to the other route lets it go again.
    await act(async () => {
      window.history.replaceState(null, "", "/threads/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current.link).toBeNull();
  });

  it("closes to the roster and drops the employee when the reader switches workspace", async () => {
    window.history.replaceState(null, "", `/custom-agents/?employee=${employeeId}&workspace=${workspaceId}`);
    let value = directory(workspaceId);
    const { result, rerender } = renderHook(() => useEmployeeLinkRoute(actor, value));
    await new Promise((resolve) => setTimeout(resolve, 0));
    value = { ...value, selectedWorkspaceId: "" };
    rerender();
    await waitFor(() => expect(result.current.link).toBeNull());
    expect(window.location.pathname + window.location.search).toBe("/custom-agents/");

    window.history.replaceState(null, "", `/custom-agents/?employee=${employeeId}`);
    await act(async () => window.dispatchEvent(new PopStateEvent("popstate")));
    act(() => result.current.close());
    expect(result.current.link).toBeNull();
    expect(window.location.pathname + window.location.search).toBe("/custom-agents/");
  });
});

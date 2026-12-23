import { describe, expect, it } from "vitest";
import { employeeStatus, latestEmployeeWork, summarizeAgentStatus, type EmployeeStatusSources } from "./agent-status";
import type { TeamWorkItem } from "./team-work-items";
import type { WebThread } from "./agent-threads";

const thread = (id: string, status?: string): WebThread => ({
  id,
  name: id,
  agentName: "",
  updatedAt: 1,
  metadata: status ? { status } : undefined,
});

describe("summarizeAgentStatus", () => {
  it("has no headline when every thread is idle", () => {
    expect(summarizeAgentStatus([thread("a"), thread("b", "completed")])).toEqual({
      needsYou: 0,
      working: 0,
      headline: null,
    });
  });

  it("reports working threads from stored metadata", () => {
    const summary = summarizeAgentStatus([thread("a", "running"), thread("b", "live"), thread("c")]);
    expect(summary.headline).toEqual({ tone: "working", label: "2 working" });
  });

  it("prefers needs-you over working and counts both", () => {
    const summary = summarizeAgentStatus(
      [thread("a", "running"), thread("b", "waiting-approval"), thread("c", "waiting")],
    );
    expect(summary).toMatchObject({ needsYou: 2, working: 1 });
    expect(summary.headline).toEqual({ tone: "needs-you", label: "2 needs you" });
  });

  it("lets live thread state override stored metadata", () => {
    const summary = summarizeAgentStatus([thread("a", "running")], { a: "waiting" });
    expect(summary.headline?.tone).toBe("needs-you");
  });
});

const owned = (id: string, status?: string, updatedAt = 1): WebThread => ({ ...thread(id, status), updatedAt, metadata: { ...(status ? { status } : {}), customAgentId: "emp-1" } });
const task = (id: string, status: TeamWorkItem["status"], over: Partial<TeamWorkItem> = {}): TeamWorkItem => ({
  id, workspaceId: "ws", roomId: "", roomTitle: "", title: id, assigneeKind: "agent", assigneeActorId: "agent:emp-1", status, updatedAt: 1, ...over,
});
const personal = (threads: WebThread[]): EmployeeStatusSources => ({ threads: { state: "ready", items: threads }, tasks: { state: "hidden" } });
const team = (tasks: TeamWorkItem[]): EmployeeStatusSources => ({ threads: { state: "hidden" }, tasks: { state: "ready", items: tasks } });

describe("employeeStatus", () => {
  const employee = { id: "emp-1" };
  it("reads an employee's working and waiting threads in the personal workspace and ignores other employees", () => {
    const other: WebThread = { ...thread("x", "running"), metadata: { status: "running", customAgentId: "emp-2" } };
    expect(employeeStatus(employee, personal([owned("a", "running"), owned("b", "running"), other]))).toEqual({ kind: "working", count: 2 });
    expect(employeeStatus(employee, personal([owned("a", "running"), owned("b", "waiting")]))).toEqual({ kind: "needs-you", count: 1 });
  });
  it("lets the live state of the open thread override stored metadata", () => {
    expect(employeeStatus(employee, { ...personal([owned("a", "running")]), threadStates: { a: "waiting" } })).toEqual({ kind: "needs-you", count: 1 });
  });
  it("reads shared tasks in a team workspace: approval is needs-you, a run is working, queued is not", () => {
    expect(employeeStatus(employee, team([task("a", "needs-approval"), task("b", "running")]))).toEqual({ kind: "needs-you", count: 1 });
    expect(employeeStatus(employee, team([task("a", "running"), task("b", "in-progress", { roomId: "room" }), task("c", "queued"), task("d", "todo")]))).toEqual({ kind: "working", count: 2 });
    expect(employeeStatus(employee, team([task("a", "running", { assigneeActorId: "agent:emp-2" })]))).toMatchObject({ kind: "quiet" });
  });
  it("does not count a saved task that nobody asked the employee to do", () => {
    const saved = task("a", "in-progress", { ownerId: "agent:emp-1" });
    expect(employeeStatus(employee, team([saved]))).toEqual({ kind: "quiet", lastActiveAt: null });
    expect(latestEmployeeWork("emp-1", [], [saved])).toBeNull();
  });
  it("says there is no active work, with the last activity when known, and never claims idle or available", () => {
    expect(employeeStatus(employee, personal([owned("a", "completed", 50), owned("b", undefined, 90)]))).toEqual({ kind: "quiet", lastActiveAt: 90 });
    expect(employeeStatus(employee, team([task("a", "done", { updatedAt: 70 })]))).toEqual({ kind: "quiet", lastActiveAt: 70 });
    expect(employeeStatus(employee, personal([]))).toEqual({ kind: "quiet", lastActiveAt: null });
  });
  it("never turns an unreadable or pending source into quiet", () => {
    expect(employeeStatus(employee, { threads: { state: "unavailable" }, tasks: { state: "hidden" } })).toEqual({ kind: "unavailable" });
    expect(employeeStatus(employee, { threads: { state: "hidden" }, tasks: { state: "unavailable" } })).toEqual({ kind: "unavailable" });
    expect(employeeStatus(employee, { threads: { state: "loading" }, tasks: { state: "hidden" } })).toEqual({ kind: "loading" });
    expect(employeeStatus(employee, { threads: { state: "loading" }, tasks: { state: "unavailable" } })).toEqual({ kind: "unavailable" });
  });
  it("shows an archived employee as archived whatever its work says", () => {
    expect(employeeStatus({ id: "emp-1", archivedAt: 5 }, personal([owned("a", "running")]))).toEqual({ kind: "archived" });
  });
});

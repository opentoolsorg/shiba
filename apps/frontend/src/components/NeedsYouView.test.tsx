// @vitest-environment happy-dom
import type { OperationalInboxItem } from "@shiba/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildNeedsYouItems, type NeedsYouInput } from "../state/needs-you";
import type { TeamWorkItem } from "../team-work-items";
import type { StoredApproval } from "../types";
import { NeedsYouView, type NeedsYouViewProps } from "./NeedsYouView";

const WORKSPACE = `ws_${"a".repeat(24)}`;
const NOW = Date.now();
type Answer = (path: string, init?: RequestInit) => unknown;
let answer: Answer;

beforeEach(() => {
  answer = () => ({ entries: [] });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => Response.json(answer(String(input), init) ?? { entries: [] })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pending: StoredApproval = {
  approvalId: "ap-1",
  kind: "run",
  status: "pending",
  repoUrl: "https://github.com/acme/shop",
  task: "Ship the receipt fix",
  createdAt: NOW - 5_000,
  threadKey: "t1",
};
const problem = (item: Partial<OperationalInboxItem> & Pick<OperationalInboxItem, "id" | "kind" | "target">): OperationalInboxItem => ({
  severity: "critical", state: "no-progress", title: "Fix migrations", detail: "server words", createdAt: NOW - 9_000, updatedAt: NOW - 9_000, ...item,
});
const teamTask: TeamWorkItem = {
  id: "handoff-1", workspaceId: WORKSPACE, roomId: "room-1", roomTitle: "Launch", title: "Write the launch brief",
  assigneeKind: "agent", assigneeName: "Mira", status: "needs-approval", approvalRequired: true, viewerCanApprove: true, updatedAt: NOW - 1_000,
};
const items = (input: Partial<NeedsYouInput> = {}) => buildNeedsYouItems({
  actorId: "human:owner@example.test", toolApprovals: [], toolDecisions: {}, storedApprovals: [], storedDecisions: {}, tasks: [],
  sources: { requests: [], questions: [], problems: [] }, ...input,
});
const personal = (extra: Partial<NonNullable<NeedsYouViewProps["approvals"]>> = {}): NonNullable<NeedsYouViewProps["approvals"]> => ({
  decisions: {}, onDecide: vi.fn(), stored: { decisions: {}, conflicts: {}, receipts: {}, decide: vi.fn() }, decided: [], ...extra,
});

function setup(props: Partial<NeedsYouViewProps> = {}) {
  const handlers = { onRefresh: vi.fn(), onOpenProblem: vi.fn(), onOpenTask: vi.fn(), onOpenRun: vi.fn() };
  const view = render(<NeedsYouView items={[]} approvals={personal()} {...handlers} {...props} />);
  return { ...handlers, rerender: (next: Partial<NeedsYouViewProps>) => view.rerender(<NeedsYouView items={[]} approvals={personal()} {...handlers} {...props} {...next} />) };
}

describe("NeedsYouView", () => {
  it("has one title and says when nothing needs the viewer", () => {
    setup();
    expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["Needs you"]);
    expect(screen.getByText("Nothing needs you")).toBeTruthy();
    expect(screen.queryByText(/0 open/)).toBeNull();
  });

  it("does not claim that nothing waits while it loads, after a failed read, or when the list is cut", () => {
    const { rerender, onRefresh } = setup({ loading: true });
    expect(screen.queryByText("Nothing needs you")).toBeNull();
    rerender({ loading: false, failed: ["approvals", "questions", "problems"] });
    expect(screen.getByRole("alert").textContent).toContain("We could not load your approvals, questions and problems.");
    expect(screen.queryByText("Nothing needs you")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRefresh).toHaveBeenCalledOnce();
    rerender({ loading: false, failed: [], truncated: true });
    expect(screen.queryByText("Nothing needs you")).toBeNull();
  });

  it("lists approvals, questions and problems in one list, newest first, and counts them", () => {
    setup({ items: items({
      storedApprovals: [pending],
      sources: {
        requests: [],
        questions: [{ runId: "run-q", askId: "ask-1", prompt: "Which region?", updatedAt: NOW - 2_000 }],
        problems: [problem({ id: "orphaned-run:run_1", kind: "orphaned-run", target: { surface: "work", runId: "run_1" } })],
      },
    }) });
    const rows = within(screen.getByRole("list", { name: "Needs you" })).getAllByRole("listitem").filter((row) => row.parentElement?.getAttribute("aria-label") === "Needs you");
    expect(rows.map((row) => ["Which region?", "Ship the receipt fix", "Fix migrations"].find((text) => row.textContent?.includes(text)))).toEqual(["Which region?", "Ship the receipt fix", "Fix migrations"]);
    expect(screen.getByText("3 open")).toBeTruthy();
  });

  it("shows the exact approval content and keeps its result on screen", () => {
    const decide = vi.fn();
    const approvals = personal({ stored: { decisions: {}, conflicts: {}, receipts: {}, decide } });
    const { rerender } = setup({ items: items({ storedApprovals: [pending] }), approvals });
    const card = screen.getByRole("region", { name: "Run task approval" });
    expect(card.textContent).toContain("https://github.com/acme/shop");
    expect(card.textContent).toContain("Approve to start the run with the frozen payload above.");
    fireEvent.click(within(card).getByRole("button", { name: "Approve" }));
    expect(decide).toHaveBeenCalledExactlyOnceWith(pending, true);
    const decisions = { "ap-1": false };
    rerender({ items: items({ storedApprovals: [pending], storedDecisions: decisions }), approvals: personal({ stored: { decisions, conflicts: {}, receipts: {}, decide } }) });
    expect(screen.getByText("Rejected. This can't be undone.").getAttribute("role")).toBe("status");
    expect(screen.queryByText(/ open$/)).toBeNull();
  });

  it("links a publication to Work, its diff and its evidence", () => {
    const publication: StoredApproval = { ...pending, approvalId: "pr-publish:run-1", kind: "pr_publish", payload: { repoUrl: "https://github.com/acme/shop", baseBranch: "main", runId: "run-1", sha256: "abc", bytes: 1, fileCount: 1 } };
    const onOpenInWork = vi.fn();
    const onInspectRunDiff = vi.fn();
    const onOpenRunEvidence = vi.fn();
    setup({ items: items({ storedApprovals: [publication] }), approvals: personal({ onOpenInWork, onInspectRunDiff, onOpenRunEvidence }) });
    const card = screen.getByRole("region", { name: "Publish pull request approval" });
    fireEvent.click(within(card).getByRole("button", { name: "Open in All tasks" }));
    expect(onOpenInWork).toHaveBeenCalledExactlyOnceWith(publication);
    fireEvent.click(within(card).getByRole("button", { name: "Inspect diff" }));
    expect(onInspectRunDiff).toHaveBeenCalledExactlyOnceWith("run-1");
    fireEvent.click(within(card).getByRole("button", { name: "Evidence" }));
    expect(onOpenRunEvidence).toHaveBeenCalledExactlyOnceWith("run-1");
  });

  it("opens the place that owns a problem, in plain words", () => {
    const run = problem({ id: "orphaned-run:run_1", kind: "orphaned-run", target: { surface: "work", runId: "run_1", sessionId: "s1" } });
    const computer = problem({ id: "orphaned-process:sb_1", kind: "orphaned-process", title: "Sandbox sb_1", detail: "destroy failed", target: { surface: "activity" } });
    const { onOpenProblem } = setup({ items: items({ sources: { requests: [], questions: [], problems: [run, computer] } }) });
    expect(screen.getByText("This task stopped making progress.")).toBeTruthy();
    expect(screen.getByText("The cloud computer may still run. destroy failed")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/operational|orphan|triage|surface/i);
    fireEvent.click(screen.getByRole("button", { name: "Open task: Fix migrations" }));
    expect(onOpenProblem).toHaveBeenCalledExactlyOnceWith(run);
  });

  it("answers a question on its card and keeps the answer after the question leaves the list", async () => {
    const block = { version: 1, id: "ask-1", type: "quick_replies", prompt: "Which region?", options: [{ id: "eu", label: "EU" }] };
    const other = { version: 1, id: "ask-0", type: "quick_replies", prompt: "An older question", options: [{ id: "a", label: "A" }] };
    answer = (path) => path.endsWith("/ui-blocks") ? { questions: [
      { blockId: "ask-1", block, fallbackText: "Which region?", status: "pending" },
      { blockId: "ask-0", block: other, fallbackText: "An older question", status: "pending" },
    ] } : { ok: true, entries: [] };
    const { rerender } = setup({ items: items({ sources: { requests: [], problems: [], questions: [{ runId: "run-q", askId: "ask-1", prompt: "Which region?", updatedAt: NOW }] } }) });
    fireEvent.click(await screen.findByRole("button", { name: "EU" }));
    expect(screen.queryByText("An older question")).toBeNull();
    expect(await screen.findByText("Answered: EU")).toBeTruthy();
    rerender({ items: [] });
    expect(screen.getByText("Answered: EU")).toBeTruthy();
    expect(screen.queryByText("1 open")).toBeNull();
  });

  it("decides an employee's request with its exact content", async () => {
    const calls: unknown[] = [];
    answer = (_path, init) => { if (init?.method === "POST") calls.push(JSON.parse(String(init.body))); return { ok: true, entries: [] }; };
    const request = { approvalId: "eap-1", employeeId: "agent-1", actorId: "owner@example.test", action: "tasks_create", payload: { title: "Send the invoice" }, expiresAt: NOW + 60_000 };
    const { rerender, onRefresh } = setup({ items: items({ sources: { requests: [request], questions: [], problems: [] } }), employeeName: () => "Ledger" });
    expect(screen.getByLabelText("Exact request: tasks create").textContent).toContain("Send the invoice");
    fireEvent.click(screen.getByRole("button", { name: "Approve: tasks create" }));
    expect(await screen.findByText(/^Approved\. Nothing ran yet\. In the chat that asked for it, send "Go on"/)).toBeTruthy();
    expect(calls).toEqual([{ employeeId: "agent-1", approved: true }]);
    expect(onRefresh).toHaveBeenCalledOnce();
    rerender({ items: [] });
    expect(screen.getByText(/^Approved\. Nothing ran yet\./)).toBeTruthy();
  });

  it("filters decided rows, and searches every row without changing the count", () => {
    const decided: StoredApproval = { ...pending, approvalId: "ap-done", status: "rejected", task: "Old request" };
    setup({ items: items({ storedApprovals: [pending] }), approvals: personal({ decided: [decided] }) });
    fireEvent.click(screen.getByRole("button", { name: "approved" }));
    expect(screen.getByText(/No decided actions match/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search Needs you" }), { target: { value: "missing repository" } });
    expect(screen.getByText("Nothing matches your search")).toBeTruthy();
    expect(screen.getByText("1 open")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(screen.getByText("Ship the receipt fix")).toBeTruthy();
  });

  it("does not show a personal history or live session in a team", () => {
    setup({ workspaceId: WORKSPACE, approvals: null });
    expect(screen.queryByText("History")).toBeNull();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it("lets the requester approve a team run only after the exact content shows", async () => {
    const approval = { threadKey: "web:owner", approvalId: "approval-1", collaborationHandoffId: "handoff-1", repoUrl: "https://github.com/acme/project", task: "Write the exact launch brief.", baseBranch: "main", publishPullRequest: false, runtime: "sandbox", status: "pending", createdAt: NOW };
    const hash = "a".repeat(64);
    let release: () => void = () => {};
    const shown = new Promise<void>((resolve) => { release = resolve; });
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") return Response.json({ result: "approved", approvalId: "approval-1", inputHash: hash });
      await shown;
      return Response.json({ approval, inputHash: hash, requesterUserId: "owner@example.test", handoffId: "handoff-1" });
    }));
    const { rerender, onRefresh } = setup({ workspaceId: WORKSPACE, approvals: null, actorEmail: "Owner@example.test", items: items({ tasks: [teamTask] }) });
    expect(screen.getByText("Mira · Launch")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve run" })).toBeNull();
    release();
    const approve = await screen.findByRole<HTMLButtonElement>("button", { name: "Approve run" });
    expect(screen.getAllByText("Write the exact launch brief.").length).toBeGreaterThan(0);
    expect(approve.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /I reviewed this exact task/ }));
    fireEvent.click(approve);
    expect(await screen.findByText(/^Approval recorded\./)).toBeTruthy();
    await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce());
    rerender({ items: [] });
    expect(screen.getByText(/^Approval recorded\./)).toBeTruthy();
  });

  it("opens a team task that waits for the viewer, and leaves out another person's", () => {
    const review: TeamWorkItem = { ...teamTask, id: "task_1", roomId: "", title: "Pricing page copy", status: "in-review", approvalRequired: false, viewerCanApprove: false, reviewerId: "human:owner@example.test" };
    const { onOpenTask } = setup({ workspaceId: WORKSPACE, approvals: null, items: items({ tasks: [review, { ...review, id: "task_2", title: "Not mine", reviewerId: "human:other@example.test" }, { ...teamTask, id: "handoff-2", title: "Other approval", viewerCanApprove: false }] }) });
    expect(screen.getByText("The work is ready for your review.")).toBeTruthy();
    expect(screen.queryByText("Not mine")).toBeNull();
    expect(screen.queryByText("Other approval")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open task: Pricing page copy" }));
    expect(onOpenTask).toHaveBeenCalledExactlyOnceWith(review);
  });
});

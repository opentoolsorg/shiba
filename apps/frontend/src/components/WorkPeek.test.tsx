// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RetainedRun, StoredApproval } from "../types";
import type { PendingApproval } from "../ui-helpers";
import { WorkPeek } from "./WorkPeek";
import { WorkView } from "./WorkView";

vi.mock("./RunLivePanel", () => ({
  RunLivePanel: ({ runId, sessionId }: { runId: string; sessionId?: string }) => (
    <p>
      Live run {runId}, session {sessionId}
    </p>
  ),
}));

vi.mock("./BrowserPanel", () => ({
  BrowserPanel: ({ sessionId }: { sessionId: string }) => <p>Browser panel, session {sessionId}</p>,
}));

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/work/");
});

const run: RetainedRun = {
  runId: "run-one",
  task: "Inspect persisted evidence",
  status: "completed",
  generation: 1,
  repoUrl: "https://github.com/acme/service",
  sandboxId: "sandbox-one",
  baseBranch: "main",
  publishPullRequest: true,
  createdAt: 1794560000000,
  updatedAt: 1794561000000,
  hasDiff: true,
  pullUrl: "https://github.com/acme/service/pull/42",
};
const approval: StoredApproval = {
  approvalId: "gate-one",
  threadKey: "thread-one",
  task: "Review this exact input",
  status: "pending",
  createdAt: 1794560000000,
  repoUrl: "https://github.com/acme/service",
  payload: {
    repoUrl: "https://github.com/acme/service",
    task: "Frozen objective",
    testCommand: ["pnpm", "test:unit"],
    publishPullRequest: false,
  },
};
const pending: PendingApproval = {
  approvalId: "chat-gate",
  messageId: "message-one",
  toolCallId: "call-one",
  tool: "delegate_coding_task",
  input: {
    repoUrl: "https://github.com/acme/service",
    task: "Frozen chat objective",
    testCommand: ["pnpm", "test:unit"],
  },
};

function openRun() {
  const trigger = screen.getByRole("button", { name: /^Inspect persisted evidence/ });
  trigger.focus();
  fireEvent.click(trigger);
  return trigger;
}

describe("Work inspector", () => {
  it("keeps the first server render independent of browser-only deep-link state", () => {
    window.history.replaceState(null, "", "/work/?view=board&task=run-one&taskKind=run&tab=diff");
    const html = renderToString(<WorkView runs={[run]} />);
    expect(html).toContain('aria-label="List view"');
    expect(html).not.toContain("<dialog");
  });

  it("separates ready threads and queued runs from active and completed work", () => {
    render(
      <WorkView
        runs={[{ ...run, status: "pending" }]}
        sessions={[
          {
            id: "thread-ready",
            title: "Ready thread",
            repoName: "web chat",
            status: "ready",
            updatedAt: run.updatedAt,
          },
        ]}
      />,
    );
    const todo = screen.getByRole("region", { name: "Todo - 2" });
    expect(within(todo).getByText(run.task)).toBeTruthy();
    expect(within(todo).getByText("Ready thread")).toBeTruthy();
    expect(screen.getByRole("region", { name: "In progress - 0" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Done - 0" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Board" }));
    expect(screen.getByTestId("board-column-todo").textContent).toContain(run.task);
    expect(screen.getByTestId("board-column-todo").textContent).toContain("Ready thread");
    expect(screen.queryByRole("combobox")).toBeNull();
  });
  it("shows a budget-held run as paused instead of merely pending", () => {
    const held: RetainedRun = {
      ...run,
      status: "pending",
      pullUrl: undefined,
      budgetHold: { approvalId: "budget-override:run-one:1", blockedPeriods: ["daily", "run"], at: 1794560500000 },
    };
    render(<WorkView runs={[held]} />);
    expect(screen.getByText("Paused for budget approval")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Inspect persisted evidence/ }));
    const modal = screen.getByRole("dialog", { name: /Work inspector/ });
    expect(within(modal).getAllByText("Paused for budget approval").length).toBeGreaterThan(0);
    expect(modal.textContent).toContain("Execution is paused because continuing would exceed the daily and per-run spending limit");
    expect(modal.textContent).toContain("budget-override:run-one:1");
    expect(modal.textContent).toContain("must resolve before this run can continue");
  });

  it("opens over the board, remembers layout and restores focus after Escape", async () => {
    window.history.replaceState(
      { key: "router-entry" },
      "",
      "/work/?view=board&workspace=personal#anchor",
    );
    const onSelectTask = vi.fn();
    render(<WorkView runs={[run]} onSelectTask={onSelectTask} />);
    const trigger = openRun();
    const modal = screen.getByRole("dialog", { name: /Work inspector/ });
    expect(modal.getAttribute("aria-modal")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(within(modal).getByRole("button", { name: "Close task" })));
    expect(onSelectTask).not.toHaveBeenCalled();
    expect(new URLSearchParams(window.location.search).get("taskKind")).toBe("run");
    expect(window.history.state).toEqual({ key: "router-entry" });
    fireEvent.click(within(modal).getByRole("tab", { name: "Diff" }));
    expect(new URLSearchParams(window.location.search).get("tab")).toBe("diff");
    expect(screen.getByText(/A diff is retained/)).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(window.location.search).toBe("?view=board&workspace=personal");
    expect(window.location.hash).toBe("#anchor");
  });

  it.each([
    [undefined, "PR linked"],
    [{ state: "open" as const, draft: true }, "PR draft"],
    [{ state: "open" as const, draft: false }, "PR open"],
    [{ state: "merged" as const }, "PR merged"],
    [{ state: "closed" as const }, "PR closed"],
  ])("names the real pull request state in the inspector header (%j)", (observed, label) => {
    const withState: RetainedRun = { ...run, pullRequest: { owner: "acme", repo: "service", number: 42, url: run.pullUrl!, ...observed } };
    render(<WorkView runs={[withState]} />);
    openRun();
    expect(within(screen.getByRole("dialog")).getByText(new RegExp(`· ${label}\\b`))).toBeTruthy();
  });

  it.each([
    [1_000_000, "16m 40s"],
    [59_000, "59s"],
    [3_600_000, "1h"],
    [3_599_000, "59m 59s"],
    [90_000_000, "1d 1h"],
    [49 * 3_600_000 + 60_000, "2d 1h"],
  ])("states how long a finished run worked: %dms reads %s", (elapsed, text) => {
    render(<WorkView runs={[{ ...run, updatedAt: run.createdAt + elapsed }]} />);
    openRun();
    expect(within(screen.getByRole("dialog")).getByText(new RegExp(`Worked for ${text}$`))).toBeTruthy();
  });

  it("states no duration for a run still in flight or with no elapsed time", () => {
    const { unmount } = render(<WorkView runs={[{ ...run, status: "running" }]} />);
    openRun();
    expect(within(screen.getByRole("dialog")).queryByText(/Worked for/)).toBeNull();
    unmount();
    render(<WorkView runs={[{ ...run, updatedAt: run.createdAt }]} />);
    openRun();
    expect(within(screen.getByRole("dialog")).queryByText(/Worked for/)).toBeNull();
  });

  it("restores deep links and follows browser history for selection and tabs", () => {
    window.history.replaceState(
      null,
      "",
      "/work/?view=timeline&task=run-one&taskKind=run&tab=output",
    );
    render(<WorkView runs={[run]} />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Output" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("link", { name: "Open pull request" }).getAttribute("href")).toBe(
      run.pullUrl,
    );
    expect(screen.getByText(/do not establish test results or merge status/)).toBeTruthy();
    act(() => {
      window.history.replaceState(null, "", "/work/?view=list&task=run-one&taskKind=run&tab=diff");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByRole("region", { name: "List view" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Diff" }).getAttribute("aria-selected")).toBe("true");
    act(() => {
      window.history.replaceState(null, "", "/work/?view=board");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("region", { name: "Board view" })).toBeTruthy();
  });

  it("adopts a server-confirmed inspection request and still follows later browser history", () => {
    const { rerender } = render(<WorkView runs={[run]} />);
    rerender(<WorkView runs={[run]} requestedState={{ view: "board", task: run.runId, taskKind: "run", tab: "output" }} />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Output" }).getAttribute("aria-selected")).toBe("true");
    act(() => {
      window.history.replaceState(null, "", "/work/?view=list");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("region", { name: "List view" })).toBeTruthy();
  });

  it("keeps keyboard focus within the inspector and supports arrow tab navigation", async () => {
    render(<WorkView runs={[run]} onSelectTask={vi.fn()} />);
    openRun();
    const modal = screen.getByRole("dialog");
    const close = within(modal).getByRole("button", { name: "Close task" });
    const last = within(modal).getByRole("button", { name: "Open full thread" });
    await waitFor(() => expect(document.activeElement).toBe(close));
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    await waitFor(() => expect(document.activeElement).toBe(last));
    fireEvent.keyDown(last, { key: "Tab" });
    await waitFor(() => expect(document.activeElement).toBe(close));
    const steps = within(modal).getByRole("tab", { name: "Steps" });
    steps.focus();
    fireEvent.keyDown(steps, { key: "ArrowRight" });
    expect(document.activeElement).toBe(within(modal).getByRole("tab", { name: "Approval" }));
    expect(new URLSearchParams(window.location.search).get("tab")).toBe("approval");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "End" });
    expect(document.activeElement).toBe(within(modal).getByRole("tab", { name: "Output" }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Home" });
    expect(document.activeElement).toBe(steps);
    const globalShortcut = vi.fn();
    window.addEventListener("keydown", globalShortcut);
    fireEvent.keyDown(steps, { key: "j" });
    expect(globalShortcut).not.toHaveBeenCalled();
    window.removeEventListener("keydown", globalShortcut);
  });

  it("passes the original frozen stored approval object to the existing handler", () => {
    const onDecide = vi.fn();
    render(<WorkView storedApprovals={[approval]} storedApprovalDecisions={{ decisions: {}, conflicts: {}, receipts: {}, decide: onDecide }} />);
    fireEvent.click(screen.getByRole("button", { name: /^Review this exact input/ }));
    const modal = screen.getByRole("dialog");
    expect(onDecide).not.toHaveBeenCalled();
    expect(within(modal).getByText(/Frozen objective/)).toBeTruthy();
    fireEvent.click(within(modal).getByRole("button", { name: /^Approve/ }));
    expect(onDecide).toHaveBeenCalledExactlyOnceWith(approval, true);
    expect(onDecide.mock.calls[0]?.[0]).toBe(approval);
  });

  it("uses the existing chat approval card and decision state without editing its input", () => {
    const onDecide = vi.fn();
    const { rerender } = render(
      <WorkView pendingApprovals={[pending]} onDecideApproval={onDecide} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Approve tool:/ }));
    expect(screen.getByText(/Frozen chat objective/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(onDecide).toHaveBeenCalledExactlyOnceWith("chat-gate", false);
    rerender(
      <WorkView
        pendingApprovals={[pending]}
        onDecideApproval={onDecide}
        toolApprovalDecisions={{ "chat-gate": false }}
      />,
    );
    expect((screen.getByRole("button", { name: "Rejected" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(pending.input).toEqual({
      repoUrl: "https://github.com/acme/service",
      task: "Frozen chat objective",
      testCommand: ["pnpm", "test:unit"],
    });
  });

  it("uses task kind to disambiguate equal ids and never substitutes another approval", () => {
    window.history.replaceState(null, "", "/work/?task=run-one&taskKind=run&tab=approval");
    render(
      <WorkView
        runs={[run]}
        storedApprovals={[{ ...approval, approvalId: "run-one" }]}
        storedApprovalDecisions={{ decisions: {}, conflicts: {}, receipts: {}, decide: vi.fn() }}
      />,
    );
    const modal = screen.getByRole("dialog");
    expect(within(modal).getByRole("heading", { name: run.task })).toBeTruthy();
    expect(within(modal).queryByText(/Frozen objective/)).toBeNull();
    expect(within(modal).queryByRole("button", { name: /^Approve/ })).toBeNull();
  });

  it("shows only recorded milestones and scopes the reused live panel explicitly", () => {
    const recorded = {
      ...run,
      signals: [
        { kind: "clone.complete" as const, at: run.createdAt, detail: "Repository cloned" },
      ],
    };
    render(<WorkView runs={[recorded]} peekSessionId="session-exact" />);
    openRun();
    expect(screen.getByRole("list", { name: "Recorded run steps" }).textContent).toContain(
      "clone.complete",
    );
    expect(screen.queryByText(/tests passed/i)).toBeNull();
    expect(screen.queryByText(/merged/i)).toBeNull();
    expect(screen.getByText("Live run run-one, session session-exact")).toBeTruthy();
    expect(screen.queryByText(/^Browser panel, session/)).toBeNull();
  });

  it("keeps the thread-scoped live browser beside custom active-thread steps", () => {
    render(
      <WorkPeek
        task={{ id: "thread-ready", kind: "session", title: "Ready thread", repo: "", group: "running", stateLabel: "Running", updatedAt: 1 }}
        tab="steps"
        onTabChange={() => {}}
        onClose={() => {}}
        sessionId="thread-ready"
        renderContent={() => <p>Active thread timeline</p>}
      />,
    );
    expect(screen.getByText("Active thread timeline")).toBeTruthy();
    expect(screen.getByText("Browser panel, session thread-ready")).toBeTruthy();
  });

  it("does not expose the live browser without an explicit session scope", () => {
    render(<WorkView runs={[run]} />);
    openRun();
    expect(screen.queryByText(/Live run run-one, session/)).toBeNull();
    expect(screen.queryByText(/^Browser panel, session/)).toBeNull();
  });

  it("renders a captured diff and marks expected uncaptured deliverables honestly", () => {
    const diff =
      "diff --git a/file.txt b/file.txt\n--- a/file.txt\n+++ b/file.txt\n@@ -1 +1 @@\n-old\n+new\n";
    const { rerender } = render(
      <WorkView runs={[{ ...run, diff, expectedDeliverables: ["report.json"] }]} />,
    );
    openRun();
    fireEvent.click(screen.getByRole("tab", { name: "Diff" }));
    expect(screen.getByRole("tabpanel").textContent).toContain("file.txt");
    fireEvent.click(screen.getByRole("tab", { name: "Output" }));
    expect(screen.getByText("Not captured")).toBeTruthy();
    rerender(
      <WorkView runs={[{ ...run, status: "running", expectedDeliverables: ["report.json"] }]} />,
    );
    expect(screen.getByText("Awaiting captured file")).toBeTruthy();
  });

  it("clears a selected task when workspace scope changes", () => {
    const { rerender } = render(<WorkView runs={[run]} />);
    openRun();
    rerender(<WorkView workspaceId="workspace-one" runs={[run]} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(new URLSearchParams(window.location.search).has("task")).toBe(false);
    rerender(<WorkView runs={[run]} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps existing app feedback visible inside the modal and clears a resolved selection", () => {
    const { rerender } = render(
      <WorkView
        storedApprovals={[approval]}
        peekNotice="The approval could not be recorded. Try again."
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Review this exact input/ }));
    expect(within(screen.getByRole("dialog")).getByRole("status").textContent).toContain(
      "could not be recorded",
    );
    rerender(<WorkView storedApprovals={[]} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(new URLSearchParams(window.location.search).has("task")).toBe(false);
  });

  it("offers a dismissible empty state for an unavailable deep-linked item", () => {
    window.history.replaceState(null, "", "/work/?task=unavailable&taskKind=run&tab=diff");
    render(<WorkView />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain(
      "not in the currently loaded work list",
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(window.location.search).toBe("");
  });

  it("hands typed search changes to the router adapter", () => {
    const onSearchChange = vi.fn();
    render(<WorkView runs={[run]} onSearchChange={onSearchChange} />);
    openRun();
    expect(onSearchChange).toHaveBeenLastCalledWith({
      view: "list",
      task: run.runId,
      taskKind: "run",
      tab: "steps",
    });
    expect(window.location.search).toBe("");
  });

  it("restores focus to the Work surface if a history change removes the opening card", async () => {
    render(<WorkView runs={[run]} />);
    const trigger = openRun();
    act(() => {
      window.history.replaceState(null, "", "/work/?view=board&task=run-one&taskKind=run");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(trigger.isConnected).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Close task" }));
    await waitFor(() => expect(document.activeElement?.hasAttribute("data-work-surface")).toBe(true));
  });

  it("keeps caller-rendered thread content and handlers intact", () => {
    const task = {
      id: run.runId,
      kind: "run" as const,
      title: run.task,
      repo: "acme/service",
      group: "done" as const,
      stateLabel: "Completed",
      updatedAt: run.updatedAt,
    };
    const renderContent = vi.fn(() => <p>Existing thread steps</p>);
    const onClose = vi.fn();
    render(
      <WorkPeek
        task={task}
        run={run}
        tab="steps"
        onTabChange={vi.fn()}
        onClose={onClose}
        renderContent={renderContent}
      />,
    );
    expect(renderContent).toHaveBeenCalledWith(task, "steps");
    expect(screen.getByText("Existing thread steps")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("WorkPeek diff states", () => {
  const task = { id: "run-x", kind: "run" as const, title: "Diff states", repo: "", group: "done" as const, stateLabel: "Done", updatedAt: 1 };
  const base = { runId: "run-x", task: "Diff states", status: "completed", repoUrl: "", sandboxId: "sb", baseBranch: "main", publishPullRequest: false, generation: 1, createdAt: 1, updatedAt: 2 } as RetainedRun;
  const peek = (props: Partial<Parameters<typeof WorkPeek>[0]>) => render(<WorkPeek task={task} tab="diff" onTabChange={() => {}} onClose={() => {}} {...props} />);
  it("never presents an unloaded payload as a missing diff", () => {
    peek({ run: { ...base, hasDiff: true }, diffReady: false });
    expect(screen.getByText("Loading the retained diff…")).toBeTruthy();
  });
  it("does not claim a completed run changed no files when no patch was captured", () => {
    peek({ run: { ...base, hasDiff: false, deliverables: [{ path: "out/brief.md", mediaType: "text/markdown", bytes: 12, sha256: "0".repeat(64) }] } });
    expect(screen.getByText("No repository patch was captured for this run.")).toBeTruthy();
    expect(screen.queryByText(/without changing any files/)).toBeNull();
  });
  it("does not call an unfinished or failed run a no-change outcome", () => {
    peek({ run: { ...base, status: "running" } });
    expect(screen.getByText(/still in progress/)).toBeTruthy();
    cleanup();
    peek({ run: { ...base, status: "error" } });
    expect(screen.getByText(/without a captured patch/)).toBeTruthy();
    expect(screen.queryByText(/without changing any files/)).toBeNull();
  });
  it("reports a failed run load instead of an empty diff", () => {
    peek({ run: { ...base, hasDiff: true }, diffError: "Runs request failed: 503" });
    expect(screen.getByText("Run details could not be loaded: Runs request failed: 503")).toBeTruthy();
  });
  it("says when no run is linked", () => {
    peek({ task: { ...task, kind: "approval" } });
    expect(screen.getByText(/No run is linked to this item/)).toBeTruthy();
  });
  it("renders the exact captured patch", () => {
    peek({ run: { ...base, diff: "diff --git a/f.txt b/f.txt\n--- a/f.txt\n+++ b/f.txt\n@@ -1 +1 @@\n-old\n+EXACT_CAPTURED_LINE\n" } });
    expect(screen.getAllByText(/EXACT_CAPTURED_LINE/).length).toBeGreaterThan(0);
  });
  it("shows a failed run's technical details collapsed beneath its plain-language reason", () => {
    peek({ tab: "steps", run: { ...base, status: "error", error: "An internal error occurred.", errorDetail: "TypeError: x is undefined" } });
    expect(screen.getByRole("alert").textContent).toBe("An internal error occurred.");
    expect(screen.getByLabelText("Technical failure details").textContent).toBe("TypeError: x is undefined");
  });

});

describe("WorkPeek progress stepper", () => {
  const task = { id: "run-one", kind: "run", title: "t", repo: "", group: "running", stateLabel: "Running", updatedAt: 1 } as const;
  const base = { tab: "steps", onTabChange: () => {}, onClose: () => {} } as const;
  const steps = () => within(screen.getByRole("list", { name: "Request progress" })).getAllByRole("listitem").map((item) => item.textContent);

  it("marks a completed approved run as ready to review", () => {
    render(<WorkPeek {...base} task={task} run={{ ...run, status: "completed", approval: { approvalId: "a", decidedBy: "me", decidedAt: 1, inputHash: "h" } as RetainedRun["approval"] }} />);
    expect(steps()).toEqual(["RequestRecorded", "→ApprovalApproved", "→ExecutionCompleted", "→EvidenceReady to review"]);
  });

  it("shows a pending approval as waiting for the human, with nothing started", () => {
    render(<WorkPeek {...base} task={{ ...task, kind: "approval", id: "gate-one" }} storedApproval={approval} />);
    expect(steps()).toEqual(["RequestRecorded", "→ApprovalWaiting for you", "→ExecutionNot started", "→EvidenceAfter execution"]);
    expect(within(screen.getByRole("list", { name: "Request progress" })).getAllByRole("listitem")[1]?.getAttribute("aria-current")).toBe("step");
  });

  it("stops at a recorded rejection and omits the stepper for threads", () => {
    const { unmount } = render(<WorkPeek {...base} task={{ ...task, kind: "approval", id: "gate-one" }} storedApproval={{ ...approval, status: "rejected" }} />);
    expect(steps()).toEqual(["RequestRecorded", "→ApprovalRejected", "→ExecutionWill not run", "→EvidenceAfter execution"]);
    unmount();
    render(<WorkPeek {...base} task={{ ...task, kind: "session" }} />);
    expect(screen.queryByRole("list", { name: "Request progress" })).toBeNull();
  });
});

describe("WorkPeek publication links", () => {
  const publish: StoredApproval = { ...approval, approvalId: "pr-publish:run-one", kind: "pr_publish", payload: { repoUrl: "https://github.com/acme/service", baseBranch: "main", runId: "run-one", sha256: "abc", bytes: 1, fileCount: 1 } };
  const task = { id: publish.approvalId, kind: "approval", title: "Publish", repo: "", group: "needs-approval", stateLabel: "Waiting", updatedAt: 1 } as const;

  it("switches WorkPeek's own tabs and never decides", () => {
    const onTabChange = vi.fn();
    const onDecideStoredApproval = vi.fn();
    render(<WorkPeek task={task} run={run} storedApproval={publish} tab="approval" onTabChange={onTabChange} onClose={() => {}} onDecideStoredApproval={onDecideStoredApproval} />);
    fireEvent.click(screen.getByRole("button", { name: "Inspect diff" }));
    expect(onTabChange).toHaveBeenLastCalledWith("diff");
    fireEvent.click(screen.getByRole("button", { name: "Evidence" }));
    expect(onTabChange).toHaveBeenLastCalledWith("steps");
    expect(onDecideStoredApproval).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onDecideStoredApproval).toHaveBeenCalledExactlyOnceWith(publish, true);
  });

  it("opens the covered run by its frozen id when only the approval is selected, and never decides", () => {
    const onOpenRun = vi.fn();
    const onTabChange = vi.fn();
    const onDecideStoredApproval = vi.fn();
    // Production shape: an approval is selected, so the peek holds no run of its own.
    render(<WorkPeek task={task} storedApproval={publish} tab="approval" onTabChange={onTabChange} onOpenRun={onOpenRun} onClose={() => {}} onDecideStoredApproval={onDecideStoredApproval} />);
    fireEvent.click(screen.getByRole("button", { name: "Inspect diff" }));
    expect(onOpenRun).toHaveBeenLastCalledWith("run-one", "diff");
    fireEvent.click(screen.getByRole("button", { name: "Evidence" }));
    expect(onOpenRun).toHaveBeenLastCalledWith("run-one", "steps");
    expect(onTabChange).not.toHaveBeenCalled();
    expect(onDecideStoredApproval).not.toHaveBeenCalled();
  });

  it("hides the links instead of dead-ending when no run can be opened", () => {
    render(<WorkPeek task={task} storedApproval={publish} tab="approval" onTabChange={() => {}} onClose={() => {}} onDecideStoredApproval={() => {}} />);
    expect(screen.queryByRole("button", { name: "Inspect diff" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Evidence" })).toBeNull();
  });

  it("shows one stage rail, in the header", () => {
    render(<WorkPeek task={{ ...task, id: "gate-one" }} storedApproval={approval} tab="approval" onTabChange={() => {}} onClose={() => {}} onDecideStoredApproval={() => {}} />);
    expect(screen.getAllByRole("list", { name: "Request progress" })).toHaveLength(1);
  });
});

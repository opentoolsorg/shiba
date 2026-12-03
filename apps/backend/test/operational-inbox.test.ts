import { describe, expect, it } from "vitest";
import { OPERATIONAL_INBOX_ITEM_LIMIT, buildOperationalInbox, type OperationalInboxInput } from "../src/operational-inbox.js";

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60 * 1000;
const base: OperationalInboxInput = { now: NOW, approvals: [], automations: [], delegations: [], runs: [], processes: [] };

describe("buildOperationalInbox", () => {
  it("links pending approvals to the approvals queue without mutating them", () => {
    const out = buildOperationalInbox({ ...base, approvals: [{ approvalId: "appr_1", task: "Publish the fix", repoUrl: "https://github.com/o/r", createdAt: NOW - 1000 }] });
    expect(out.items).toEqual([expect.objectContaining({
      id: "approval:appr_1", kind: "approval", state: "pending",
      target: { surface: "approvals", approvalId: "appr_1" },
    })]);
    expect(out.counts.approval).toBe(1);
  });

  it("classifies failed and stalled automation occurrences but skips approval-owned rows", () => {
    const automation = {
      id: "auto_1", prompt: "Nightly repair", occurrences: [
        { id: "bad", scheduledAt: NOW - 2 * HOUR, updatedAt: NOW - HOUR, outcome: "error", error: "child exited" },
        { id: "stuck", scheduledAt: NOW - 2 * HOUR, updatedAt: NOW - HOUR, outcome: "running" },
        { id: "approval", scheduledAt: NOW - 2 * HOUR, updatedAt: NOW - HOUR, outcome: "approval-pending", approvalId: "appr_1" },
        { id: "fresh", scheduledAt: NOW - 1000, updatedAt: NOW - 1000, outcome: "running" },
      ],
    };
    const out = buildOperationalInbox({ ...base, automations: [automation] });
    expect(out.items.map((item) => item.refs?.occurrenceId)).toEqual(["bad", "stuck"]);
    expect(out.items[0]).toMatchObject({ kind: "automation", severity: "critical", state: "failed", target: { surface: "automations", automationId: "auto_1" } });
    expect(out.items[1]).toMatchObject({ state: "stalled", severity: "warning" });
  });

  it("surfaces active delegations whose budget is exhausted without progress", () => {
    const out = buildOperationalInbox({ ...base, delegations: [
      { handoffId: "h_bad", roomId: "room_1", recipientLabel: "Reviewer", status: "active", createdAt: NOW - 31 * 60 * 1000, currentRootBudget: 0, hasProgress: false },
      { handoffId: "h_progress", roomId: "room_1", status: "active", createdAt: NOW - 31 * 60 * 1000, currentRootBudget: 0, runId: "run_1", hasProgress: true },
      { handoffId: "h_cancelled", roomId: "room_1", status: "cancelled", createdAt: NOW - 31 * 60 * 1000, currentRootBudget: 0, hasProgress: false },
    ] });
    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toMatchObject({ kind: "delegation", state: "budget-exhausted", target: { surface: "threads", roomId: "room_1", handoffId: "h_bad" } });
  });

  it("marks active runs past their deadline and leaked containers as orphaned", () => {
    const out = buildOperationalInbox({ ...base,
      runs: [
        { runId: "run_old", task: "Fix migrations", status: "unknown", checkpoint: "executing", createdAt: NOW - 2 * HOUR, updatedAt: NOW - HOUR, sandboxId: "sb_live", sessionId: "session-1" },
        { runId: "run_terminal", task: "Cancelled handoff", status: "unknown", checkpoint: "terminal", createdAt: NOW - 2 * HOUR, updatedAt: NOW - HOUR, sessionId: "session-2" },
        { runId: "run_archived", task: "Archived unknown", status: "unknown", checkpoint: "terminal", archivedAt: NOW - 100, createdAt: NOW - 2 * HOUR, updatedAt: NOW - HOUR },
        { runId: "run_fresh", task: "Fresh", status: "running", createdAt: NOW - 1000, updatedAt: NOW - 1000 },
        { runId: "run_done", task: "Done", status: "completed", createdAt: NOW - 2 * HOUR, updatedAt: NOW - HOUR },
      ],
      processes: [{ sandboxId: "sb_leak", leakedAt: NOW - 500, error: "destroy failed", runId: "run_old", task: "Fix migrations" }],
    });
    expect(out.items.map((item) => item.kind)).toEqual(["orphaned-process", "orphaned-run", "orphaned-run"]);
    expect(out.items[0]).toMatchObject({ state: "leaked-container", refs: { sandboxId: "sb_leak", runId: "run_old" } });
    expect(out.items[1]).toMatchObject({ state: "outcome-unknown", target: { surface: "work", runId: "run_old", sessionId: "session-1" } });
    expect(out.items[2]).toMatchObject({ state: "outcome-unknown", target: { surface: "work", runId: "run_terminal", sessionId: "session-2" } });
    expect(out.items.some((item) => item.refs?.runId === "run_archived")).toBe(false);
  });

  it("keeps a hard item bound while counts describe the full scoped inventory", () => {
    const approvals = Array.from({ length: OPERATIONAL_INBOX_ITEM_LIMIT + 1 }, (_, index) => ({ approvalId: `appr_${index}`, createdAt: NOW - index }));
    const out = buildOperationalInbox({ ...base, approvals });
    expect(out.items).toHaveLength(OPERATIONAL_INBOX_ITEM_LIMIT);
    expect(out.counts.approval).toBe(OPERATIONAL_INBOX_ITEM_LIMIT + 1);
    expect(out.truncated).toBe(true);
  });
});

/**
 * T40 (PLAN.md §18.1): the run-lifecycle machine decided by a pure function.
 * No Worker runtime, no DO, no mocks — this file imports @shiba/shared and
 * nothing else, which is the test that proves the decider is really pure.
 * Every (state, command) pair below asserts accept-or-reject, plus the two
 * rules that make it a gate and not a state machine: a run never enters
 * `running` without approval evidence, and a replayed intent returns the
 * recorded outcome.
 */
import { describe, expect, it } from "vitest";
import { historicalInputs } from "./fixtures/historical-run-inputs.js";
import {
  applyRunEvents,
  approvalEvidenceFor,
  decideRunTransition,
  isTerminalStatus,
  runInputHash,
  storedApprovalInputHash,
} from "@shiba/shared";
import type {
  ApprovalEvidence,
  DelegatedRun,
  PendingApproval,
  QueuedRunInput,
  Receipt,
  ReceiptKind,
  RunCommand,
} from "@shiba/shared";

// Plain receipt constructor — the backend's redacting makeReceipt is the
// injected production version; purity only needs the shape.
const make = (kind: ReceiptKind, message: string, at: number): Receipt => ({ at, kind, message });

const INPUT: QueuedRunInput = {
  sandboxId: "sbx-1",
  repoUrl: "https://github.com/acme/widgets",
  task: "Add a widget",
  baseBranch: "main",
  publishPullRequest: true,
};

function pointer(over: Partial<PendingApproval> = {}): PendingApproval {
  return {
    threadKey: "default",
    approvalId: "ap-1",
    repoUrl: INPUT.repoUrl,
    task: INPUT.task,
    baseBranch: INPUT.baseBranch,
    publishPullRequest: INPUT.publishPullRequest,
    status: "approved",
    createdAt: 1_000,
    decidedBy: "prince",
    decidedAt: 2_000,
    ...over,
  };
}

function evidence(over: Partial<ApprovalEvidence> = {}): ApprovalEvidence {
  return {
    approvalId: "ap-1",
    decidedBy: "prince",
    decidedAt: 2_000,
    inputHash: runInputHash(INPUT),
    ...over,
  };
}

function apply(
  run: DelegatedRun | null,
  command: RunCommand,
  approval?: PendingApproval | null,
): { run: DelegatedRun | null; events: ReturnType<typeof eventsOf> } {
  const decision = decideRunTransition({ run, approval: approval ?? null }, command);
  if ("error" in decision) throw new Error(`unexpected rejection: ${decision.error.code} ${decision.error.message}`);
  return { run: applyRunEvents(run, decision.events, make), events: decision.events };
}

function eventsOf(d: ReturnType<typeof decideRunTransition>) {
  return "events" in d ? d.events : [];
}

function expectError(run: DelegatedRun | null, command: RunCommand, code: string, approval?: PendingApproval | null) {
  const decision = decideRunTransition({ run, approval: approval ?? null }, command);
  expect("error" in decision && decision.error.code).toBe(code);
  // A refused command must never mutate: apply nothing, assert the record is unchanged.
  expect(run === null ? null : applyRunEvents(run, [], make)).toEqual(run);
}

const queue = (over: Partial<Extract<RunCommand, { type: "queue" }>> = {}): RunCommand => ({
  type: "queue",
  commandId: "cmd-q1",
  runId: "r1",
  input: INPUT,
  at: 3_000,
  ...over,
});

const pendingRun = (over: Partial<DelegatedRun> = {}): DelegatedRun => ({
  ...apply(null, queue()).run!,
  ...over,
});

function runningRun(over: Partial<DelegatedRun> = {}): DelegatedRun {
  const queued = apply(null, queue({ approval: evidence() })).run!;
  const started = apply(
    queued,
    { type: "start", commandId: "cmd-s1", runId: "r1", approvalEvidence: evidence(), at: 4_000 },
    pointer(),
  ).run!;
  return { ...started, ...over };
}

describe("captured deliverable event folding", () => {
  it("persists cloned bounded metadata without private bodies or storage keys", () => {
    const metadata = { path: "deliverables/report.md", mediaType: "text/markdown", bytes: 7, sha256: "a".repeat(64) };
    const artifact = { ...metadata, content: "private body", storageKey: "private key" };
    const completed = applyRunEvents(runningRun(), [{ type: "run.completed", commandId: "finish-artifacts", at: 3_000, patch: { deliverables: [artifact] } }], make)!;
    expect(completed.deliverables).toEqual([metadata]);
    artifact.path = "changed.md";
    expect(completed.deliverables?.[0]?.path).toBe(metadata.path);
    expect(completed.deliverables?.[0]).not.toHaveProperty("content");
    expect(completed.deliverables?.[0]).not.toHaveProperty("storageKey");
  });
});

describe("decideRunTransition — queue", () => {
  it.each(historicalInputs)("queues and starts historical $name evidence", ({ approval, runHash }) => {
    const input = {
      ...approval, sandboxId: INPUT.sandboxId, baseBranch: approval.baseBranch ?? "main",
      publishPullRequest: approval.publishPullRequest ?? false,
    };
    const approved = evidence({ inputHash: runHash });
    const queued = apply(null, queue({ input, approval: approved })).run!;
    expect(queued.status).toBe("pending");
    const retained: DelegatedRun = {
      ...input, runId: "r1", status: "pending", generation: 0, createdAt: 3_000, updatedAt: 3_000, approval: approved,
    };
    for (const run of [queued, retained]) {
      const started = apply(run, { type: "start", runId: "r1", commandId: "start", at: 4_000, approvalEvidence: approved });
      expect(started.run?.status).toBe("running");
    }
  });

  it("checks the continuation conflict before the evidence mismatch", () => {
    const input = { ...INPUT, continuesKey: "previous", continuationKey: "other" };
    expectError(null, queue({ input, approval: evidence({ inputHash: "stale" }) }), "input_conflict");
  });

  it("binds the den and original child budget at queue, replay and start", () => {
    const input = { ...INPUT, denId: "den-1", subagentBudget: 0, testCommand: [] };
    const approved = evidence({ inputHash: runInputHash(input) });
    const queued = apply(null, queue({ input, approval: approved })).run!;
    expect(queued).toMatchObject({ denId: "den-1", subagentBudget: 0 });
    for (const change of [{ denId: "den-2" }, { subagentBudget: 1 }]) {
      expectError(null, queue({ input: { ...input, ...change }, approval: approved }), "approval_mismatch");
      expectError(queued, queue({ input: { ...input, ...change } }), "input_conflict");
      expectError({ ...queued, ...change }, { type: "start", runId: "r1", commandId: "start", at: 4_000 }, "approval_mismatch");
    }
  });

  it("queues a fresh run as pending with the init receipt", () => {
    const { run, events } = apply(null, queue());
    expect(events[0]).toMatchObject({ type: "run.queued", commandId: "cmd-q1" });
    expect(run).toMatchObject({ runId: "r1", status: "pending", generation: 0, sandboxId: "sbx-1" });
    expect(run!.receipts).toHaveLength(1);
    expect(run!.receipts![0]).toMatchObject({ kind: "init" });
  });

  it("replays queue for the same runId + input (stable answer, no mutation)", () => {
    const run = pendingRun();
    const decision = decideRunTransition({ run }, queue());
    expect("events" in decision && decision.events[0]).toMatchObject({ type: "run.queued", replayed: true });
    const next = applyRunEvents(run, "events" in decision ? decision.events : [], make);
    expect(next).toEqual(run);
  });

  it("replays only the identical collaboration handoff identity", () => {
    const run = pendingRun({ collaborationHandoffId: "handoff-a" });
    const same = decideRunTransition({ run }, queue({ input: { ...INPUT, collaborationHandoffId: "handoff-a" } }));
    expect("events" in same && same.events[0]).toMatchObject({ replayed: true });
    for (const input of [INPUT, { ...INPUT, collaborationHandoffId: "handoff-b" }]) {
      expectError(run, queue({ input }), "input_conflict");
    }
    expectError(pendingRun(), queue({ input: { ...INPUT, collaborationHandoffId: "handoff-a" } }), "input_conflict");
  });

  it("rejects queue for an existing runId with different input", () => {
    expectError(
      pendingRun(),
      queue({ input: { ...INPUT, task: "sneakier task" } }),
      "input_conflict",
    );
  });

  it("rejects a replay that re-targets a local run to another machine", () => {
    expectError(
      pendingRun({ runtime: "local", targetMachineId: "m-a" }),
      queue({ input: { ...INPUT, runtime: "local", targetMachineId: "m-b" } }),
      "input_conflict",
    );
  });

  it("hashes the machine pin: evidence for machine A does not cover a run for machine B", () => {
    const approvedForA = evidence({ inputHash: runInputHash({ ...INPUT, runtime: "local", targetMachineId: "m-a" }) });
    expectError(
      null,
      queue({ input: { ...INPUT, runtime: "local", targetMachineId: "m-b" }, approval: approvedForA }),
      "approval_mismatch",
    );
    const { run } = apply(null, queue({ input: { ...INPUT, runtime: "local", targetMachineId: "m-a" }, approval: approvedForA }));
    expect(run!.targetMachineId).toBe("m-a");
  });

  it("rejects a replay that changes the approved test command", () => {
    expectError(
      pendingRun({ testCommand: ["pnpm", "test"] }),
      queue({ input: { ...INPUT, testCommand: ["pnpm", "lint"] } }),
      "input_conflict",
    );
  });

  it("rejects a replay that diverges on route, identity, or continuation fields", () => {
    const route = {
      purpose: "coding" as const,
      connectionId: "conn-1",
      modelId: "anthropic/claude-sonnet-4-6",
      harness: "claude-code",
      policyVersion: 1,
    };
    // A different approved route is a different run, not a replay.
    expectError(
      pendingRun({ route }),
      queue({ input: { ...INPUT, route: { ...route, modelId: "anthropic/claude-opus-4-6" } } }),
      "input_conflict",
    );
    // …and dropping the route (or adding one) diverges the same way.
    expectError(pendingRun({ route }), queue(), "input_conflict");
    expectError(pendingRun(), queue({ input: { ...INPUT, route } }), "input_conflict");
    // queuedBy is the MCP intake principal — a different one is a new intent.
    expectError(
      pendingRun({ queuedBy: "agent-a" }),
      queue({ input: { ...INPUT, queuedBy: "agent-b" } }),
      "input_conflict",
    );
    // Account-scoped auth + continuation keys pin the conversation home.
    expectError(
      pendingRun({ authAccount: "acct-1", continuationKey: "claude:home:x" }),
      queue({ input: { ...INPUT, authAccount: "acct-2", continuationKey: "claude:home:x" } }),
      "input_conflict",
    );
    // continuesKey never lands on the record — a replayed resume may only
    // name the stored continuationKey.
    expectError(
      pendingRun({ continuationKey: "claude:home:x" }),
      queue({ input: { ...INPUT, continuesKey: "claude:home:y" } }),
      "input_conflict",
    );
  });

  it("replays when every frozen field — route included — matches", () => {
    const route = {
      purpose: "coding" as const,
      connectionId: "conn-1",
      modelId: "anthropic/claude-sonnet-4-6",
      harness: "claude-code",
      policyVersion: 1,
    };
    const run = pendingRun({
      queuedBy: "agent-a",
      authAccount: "acct-1",
      continuationKey: "claude:home:x",
      route,
    });
    const decision = decideRunTransition(
      { run },
      queue({
        input: {
          ...INPUT,
          queuedBy: "agent-a",
          authAccount: "acct-1",
          continuationKey: "claude:home:x",
          continuesKey: "claude:home:x",
          route: { ...route },
        },
      }),
    );
    expect("events" in decision && decision.events[0]).toMatchObject({
      type: "run.queued",
      replayed: true,
    });
  });

  it("rejects queue evidence whose hash does not cover the queued input", () => {
    expectError(null, queue({ approval: evidence({ inputHash: "deadbeef" }) }), "approval_mismatch");
  });

  it("stamps approval evidence on the record when carried", () => {
    const { run } = apply(null, queue({ approval: evidence() }));
    expect(run!.approval).toEqual(evidence());
  });
});

describe("decideRunTransition — the gate (start)", () => {
  it("refuses start with no evidence at all", () => {
    expectError(pendingRun(), { type: "start", commandId: "c1", runId: "r1", at: 4_000 }, "approval_required");
  });

  it("starts a pending run whose stored evidence matches the command", () => {
    const run = apply(null, queue({ approval: evidence() })).run!;
    const { run: next, events } = apply(run, {
      type: "start",
      commandId: "c1",
      runId: "r1",
      approvalEvidence: evidence(),
      at: 4_000,
    });
    expect(events[0]).toMatchObject({ type: "run.started" });
    expect(next!.status).toBe("running");
    expect(next!.generation).toBe(1);
  });

  it("starts an unevidenced pending run only when the pointer reads approved and the evidence covers the input", () => {
    const run = pendingRun();
    const { run: next } = apply(
      run,
      { type: "start", commandId: "c1", runId: "r1", approvalEvidence: evidence(), at: 4_000 },
      pointer(),
    );
    expect(next!.status).toBe("running");
    // The pointer-only authorization is stamped onto the run.
    expect(next!.approval).toEqual(evidence());
  });

  it("refuses start when the pointer is still pending", () => {
    expectError(
      pendingRun(),
      { type: "start", commandId: "c1", runId: "r1", approvalEvidence: evidence(), at: 4_000 },
      "approval_required",
      pointer({ status: "pending", decidedBy: undefined, decidedAt: undefined }),
    );
  });

  it("refuses start when the pointer names a different approval", () => {
    expectError(
      pendingRun(),
      { type: "start", commandId: "c1", runId: "r1", approvalEvidence: evidence(), at: 4_000 },
      "approval_required",
      pointer({ approvalId: "ap-other" }),
    );
  });

  it("refuses start when the evidence hash does not cover the frozen input", () => {
    expectError(
      pendingRun(),
      {
        type: "start",
        commandId: "c1",
        runId: "r1",
        approvalEvidence: evidence({ inputHash: runInputHash({ ...INPUT, task: "mutated task" }) }),
        at: 4_000,
      },
      "approval_mismatch",
      pointer(),
    );
  });

  it("refuses start whose evidence disagrees with the run's stored evidence", () => {
    const run = apply(null, queue({ approval: evidence() })).run!;
    expectError(
      run,
      { type: "start", commandId: "c1", runId: "r1", approvalEvidence: evidence({ decidedBy: "mallory" }), at: 4_000 },
      "approval_mismatch",
      pointer(),
    );
  });

  it("replays start on an already-running run with matching evidence", () => {
    const run = runningRun();
    const decision = decideRunTransition(
      { run, approval: pointer() },
      { type: "start", commandId: "c2", runId: "r1", approvalEvidence: evidence(), at: 5_000 },
    );
    expect("events" in decision && decision.events[0]).toMatchObject({ type: "run.started", replayed: true });
    const next = applyRunEvents(run, "events" in decision ? decision.events : [], make);
    expect(next).toEqual(run); // generation unchanged — nothing re-applied
  });

  it("refuses start on a running run under different evidence", () => {
    expectError(
      runningRun(),
      { type: "start", commandId: "c2", runId: "r1", approvalEvidence: evidence({ decidedBy: "mallory" }), at: 5_000 },
      "illegal_transition",
      pointer(),
    );
  });

  it("refuses start on a terminal run", () => {
    const done = apply(runningRun(), { type: "finish", commandId: "c9", runId: "r1", patch: { summary: "ok" }, at: 6_000 }).run!;
    expectError(done, { type: "start", commandId: "c3", runId: "r1", approvalEvidence: evidence(), at: 7_000 }, "terminal");
  });

  it("refuses start on a missing run", () => {
    expectError(null, { type: "start", commandId: "c1", runId: "nope", at: 1_000 }, "run_not_found");
  });
});

describe("decideRunTransition — approve", () => {
  it("attaches evidence to a pending run when the pointer reads approved", () => {
    const run = pendingRun();
    const { run: next, events } = apply(
      run,
      { type: "approve", commandId: "c1", runId: "r1", approval: evidence(), at: 3_500 },
      pointer(),
    );
    expect(events[0]).toMatchObject({ type: "run.approved" });
    expect(next!.approval).toEqual(evidence());
    expect(next!.status).toBe("pending"); // approve does not start the run
  });

  it("refuses approve when the pointer is still pending", () => {
    expectError(
      pendingRun(),
      { type: "approve", commandId: "c1", runId: "r1", approval: evidence(), at: 3_500 },
      "approval_required",
      pointer({ status: "pending", decidedBy: undefined }),
    );
  });

  it("refuses approve whose hash does not cover the frozen input", () => {
    expectError(
      pendingRun(),
      { type: "approve", commandId: "c1", runId: "r1", approval: evidence({ inputHash: "00000000" }), at: 3_500 },
      "approval_mismatch",
      pointer(),
    );
  });

  it("replays approve when the run already carries the same evidence", () => {
    const run = apply(null, queue({ approval: evidence() })).run!;
    const decision = decideRunTransition(
      { run, approval: pointer() },
      { type: "approve", commandId: "c2", runId: "r1", approval: evidence(), at: 3_600 },
    );
    expect("events" in decision && decision.events[0]).toMatchObject({ type: "run.approved", replayed: true });
  });

  it("refuses approve with different evidence on an evidenced run", () => {
    const run = apply(null, queue({ approval: evidence() })).run!;
    expectError(
      run,
      { type: "approve", commandId: "c2", runId: "r1", approval: evidence({ approvalId: "ap-2", inputHash: runInputHash(INPUT) }), at: 3_600 },
      "approval_mismatch",
      pointer({ approvalId: "ap-2" }),
    );
  });
});

describe("decideRunTransition — settle commands", () => {
  it("completes a running run and writes the submit receipt", () => {
    const { run, events } = apply(runningRun(), {
      type: "finish",
      commandId: "c1",
      runId: "r1",
      patch: { summary: "opened https://github.com/acme/widgets/pull/1", pullUrl: "https://github.com/acme/widgets/pull/1" },
      at: 9_000,
    });
    expect(events[0]).toMatchObject({ type: "run.completed" });
    expect(run).toMatchObject({ status: "completed", summary: "opened https://github.com/acme/widgets/pull/1", pullUrl: "https://github.com/acme/widgets/pull/1" });
    expect(run!.receipts!.at(-1)).toMatchObject({ kind: "submit" });
  });

  it("refuses finish on a pending run — no skipping the start gate", () => {
    expectError(pendingRun({ approval: evidence() }), { type: "finish", commandId: "c1", runId: "r1", patch: {}, at: 5_000 }, "illegal_transition");
  });

  it.each([
    ["executor_failed", "error", false],
    ["server_error", "error", true],
    ["outcome_unknown", "unknown", false],
    ["container_lost", "unknown", true],
  ] as const)("fail(%s) lands the run as %s with an error receipt", (errorCode, status, projected) => {
    const { run } = apply(runningRun(), {
      type: "fail",
      commandId: "c1",
      runId: "r1",
      patch: { error: "boom", errorCode },
      at: 9_000,
    });
    // Write-time projection applies to raw-text classifications only: the
    // user-facing error becomes the plain-language sentence and the raw text is
    // preserved in errorDetail. Composed/default-bucket codes keep their text.
    // The audit receipt keeps the raw text either way.
    expect(run).toMatchObject({ status, errorCode });
    if (projected) {
      expect(run!.error).not.toBe("boom");
      expect(run!.errorDetail).toBe("boom");
    } else {
      expect(run!.error).toBe("boom");
      expect(run!.errorDetail).toBeUndefined();
    }
    expect(run!.receipts!.at(-1)).toMatchObject({ kind: "error", message: "boom" });
  });

  it("fail(cancelled) emits run.cancelled — same status, no error receipt", () => {
    const { run, events } = apply(runningRun(), {
      type: "fail",
      commandId: "c1",
      runId: "r1",
      patch: { error: "cancelled by operator", errorCode: "cancelled" },
      at: 9_000,
    });
    expect(events[0]).toMatchObject({ type: "run.cancelled" });
    expect(run).toMatchObject({ status: "cancelled", errorCode: "cancelled" });
    expect(run!.receipts!.every((receipt) => receipt.kind !== "error")).toBe(true);
  });

  it.each(["pending", "running"] as const)("cancel settles a %s run as cancelled", (status) => {
    const run = status === "pending" ? pendingRun() : runningRun();
    // Production cancelRun always carries the errorCode patch.
    const { run: next } = apply(run, {
      type: "cancel",
      commandId: "c1",
      runId: "r1",
      patch: { errorCode: "cancelled" },
      at: 9_000,
    });
    expect(next).toMatchObject({ status: "cancelled", errorCode: "cancelled" });
  });

  it("cancel on a terminal run is a replayed no-op, not an error", () => {
    const done = apply(runningRun(), { type: "finish", commandId: "c0", runId: "r1", patch: {}, at: 8_000 }).run!;
    const decision = decideRunTransition({ run: done }, { type: "cancel", commandId: "c1", runId: "r1", at: 9_000 });
    expect("events" in decision && decision.events[0]).toMatchObject({ type: "run.cancelled", replayed: true });
    expect(applyRunEvents(done, "events" in decision ? decision.events : [], make)).toEqual(done);
  });

  it("abort settles a running run as aborted with an error receipt", () => {
    const { run } = apply(runningRun(), { type: "abort", commandId: "c1", runId: "r1", reason: "operator killed it", at: 9_000 });
    expect(run).toMatchObject({ status: "aborted", error: "operator killed it" });
    expect(run!.receipts!.at(-1)).toMatchObject({ kind: "error" });
  });

  it.each(["pending", "running"] as const)("reclaims a stale %s run as unknown", (status) => {
    const run = status === "pending" ? pendingRun() : runningRun();
    const staleAt = run.updatedAt + 46 * 60_000;
    const { run: next, events } = apply(run, { type: "reclaim", commandId: "c1", runId: "r1", deadlineMs: 45 * 60_000, at: staleAt });
    expect(events[0]).toMatchObject({ type: "run.reclaimed" });
    expect(next).toMatchObject({ status: "unknown", errorCode: "outcome_unknown" });
    expect(next!.receipts!.at(-1)).toMatchObject({ kind: "error" });
  });

  it("refuses reclaim on a run inside its deadline", () => {
    expectError(runningRun(), { type: "reclaim", commandId: "c1", runId: "r1", deadlineMs: 45 * 60_000, at: 5_000 }, "not_stale");
  });

  it.each(["finish", "fail", "abort", "reclaim"] as const)("refuses %s on a terminal run", (type) => {
    const done = apply(runningRun(), { type: "finish", commandId: "c0", runId: "r1", patch: {}, at: 8_000 }).run!;
    const command: RunCommand =
      type === "finish"
        ? { type, commandId: "c1", runId: "r1", patch: {}, at: 9_000 }
        : type === "fail"
          ? { type, commandId: "c1", runId: "r1", patch: { errorCode: "executor_failed" }, at: 9_000 }
          : type === "abort"
            ? { type, commandId: "c1", runId: "r1", reason: "late", at: 9_000 }
            : { type, commandId: "c1", runId: "r1", deadlineMs: 1, at: 9_000_000 };
    expectError(done, command, "terminal");
  });

  it("refuses every command on a missing run", () => {
    for (const command of [
      { type: "approve", commandId: "c", runId: "x", approval: evidence(), at: 1 },
      { type: "finish", commandId: "c", runId: "x", patch: {}, at: 1 },
      { type: "fail", commandId: "c", runId: "x", patch: { errorCode: "executor_failed" }, at: 1 },
      { type: "abort", commandId: "c", runId: "x", reason: "r", at: 1 },
      { type: "cancel", commandId: "c", runId: "x", at: 1 },
      { type: "reclaim", commandId: "c", runId: "x", deadlineMs: 1, at: 1 },
    ] satisfies RunCommand[]) {
      expectError(null, command, "run_not_found");
    }
  });
});

describe("applyRunEvents — invariants", () => {
  it("bumps generation once per applied event, never on replays", () => {
    const queued = apply(null, queue({ approval: evidence() })).run!;
    expect(queued.generation).toBe(0);
    const started = apply(queued, { type: "start", commandId: "c1", runId: "r1", at: 4_000 }, pointer()).run!;
    expect(started.generation).toBe(1);
    const replayedDecision = decideRunTransition(
      { run: started, approval: pointer() },
      { type: "start", commandId: "c2", runId: "r1", at: 5_000 },
    );
    expect(applyRunEvents(started, eventsOf(replayedDecision), make)!.generation).toBe(1);
  });

  it("terminal statuses stay terminal through the type", () => {
    const done = apply(runningRun(), { type: "finish", commandId: "c1", runId: "r1", patch: {}, at: 9_000 }).run!;
    expect(isTerminalStatus(done.status)).toBe(true);
  });

  it("caps the receipt log rather than growing forever", () => {
    const run = runningRun();
    for (let i = 0; i < 300; i++) {
      run.receipts = [...(run.receipts ?? []), { at: i, kind: "code", message: `note ${i}` }];
    }
    const { run: next } = apply(run, { type: "finish", commandId: "c1", runId: "r1", patch: { summary: "done" }, at: 9_000 });
    expect(next!.receipts!.length).toBeLessThanOrEqual(256);
    expect(next!.receipts!.at(-1)).toMatchObject({ kind: "submit" });
  });
});

describe("approvalEvidenceFor + runInputHash", () => {
  it("hashes the frozen input canonically — key order and defaults stable", () => {
    const a = runInputHash(INPUT);
    const b = runInputHash({ ...INPUT });
    expect(a).toBe(b);
    expect(runInputHash({ ...INPUT, task: "different" })).not.toBe(a);
    expect(runInputHash({ ...INPUT, route: { purpose: "coding", connectionId: null, modelId: "m", harness: "opencode", policyVersion: 1 } })).not.toBe(a);
  });

  it("hashes a non-empty test command but preserves legacy hashes when absent or empty", () => {
    const legacy = runInputHash(INPUT);
    expect(runInputHash({ ...INPUT, testCommand: ["pnpm", "test"] })).not.toBe(legacy);
    expect(runInputHash({ ...INPUT, testCommand: [] })).toBe(legacy);
    expect(runInputHash({ ...INPUT, testCommand: undefined })).toBe(legacy);
  });

  it("hashes the pinned machine: a changed target changes the hash, absent stays legacy", () => {
    const local = { ...INPUT, runtime: "local" as const };
    const legacy = runInputHash(local);
    const pinned = runInputHash({ ...local, targetMachineId: "m-1" });
    expect(pinned).not.toBe(legacy);
    expect(runInputHash({ ...local, targetMachineId: "m-2" })).not.toBe(pinned);
    expect(runInputHash({ ...local, targetMachineId: undefined })).toBe(legacy);
  });

  it("pins the exact reviewed skill versions into the approval hash and queued run", () => {
    const skillPins = [{ skillId: `skill-${"a".repeat(24)}`, version: 3, name: "Security", sourceUrl: "https://example.test/security" }];
    const withSkill = { ...INPUT, skillPins };
    expect(runInputHash(withSkill)).not.toBe(runInputHash(INPUT));
    expect(runInputHash({ ...withSkill, skillPins: [{ ...skillPins[0]!, version: 4 }] })).not.toBe(runInputHash(withSkill));
    const queued = apply(null, queue({ input: withSkill, approval: evidence({ inputHash: runInputHash(withSkill) }) })).run!;
    expect(queued.skillPins).toEqual(skillPins);
    expect(queued.approval?.inputHash).toBe(runInputHash(withSkill));
  });

  it("keeps a skill-attached run gated: the skill is template input, never execution authority", () => {
    const skillPins = [{ skillId: `skill-${"b".repeat(24)}`, version: 1, name: "Recorded workflow" }];
    const withSkill = { ...INPUT, skillPins };
    const queued = apply(null, queue({ input: withSkill })).run!;
    expectError(queued, { type: "start", commandId: "skill-start", runId: "r1", at: 4_000 }, "approval_required");
    const approved = apply(
      queued,
      { type: "approve", commandId: "skill-approve", runId: "r1", approval: evidence({ inputHash: runInputHash(withSkill) }), at: 4_100 },
      pointer(),
    ).run!;
    const started = apply(approved, { type: "start", commandId: "skill-start", runId: "r1", at: 4_200 }, pointer());
    expect(started.events[0]).toMatchObject({ type: "run.started" });
  });

  it("gates a fully populated run on the same hash the approval card, resolver and mint store", () => {
    const full = {
      ...INPUT,
      captainId: "den-1",
      verifierKind: "repository_evidence",
      attachments: [{ name: "brief.md", sha256: "a".repeat(64), size: 42 }],
      envNames: ["API_TOKEN"],
      envDigest: "b".repeat(64),
      customAgentId: "agent-1",
      customAgentVersion: 2,
      employeeToolPolicyVersion: 3,
      collaborationHandoffId: "handoff-1",
      authAccount: "acct-1",
      runtime: "local",
      targetMachineId: "m-a",
      testCommand: ["npm", "test"],
      expectedDeliverables: ["report.md"],
      parentRunId: "r0",
      subagentPath: "1",
      reviewAfterPublish: true,
      runSetup: true,
      computer: true,
      skillPins: [{ skillId: `skill-${"c".repeat(24)}`, version: 1, name: "Security" }],
    } as QueuedRunInput;
    const approvalHash = storedApprovalInputHash({
      ...full, approvalId: "ap-full", threadKey: "default", status: "pending", createdAt: 1_000,
    });
    if (approvalHash === null) throw new Error("Expected a frozen run hash");
    expect(approvalHash).toBe(runInputHash(full));
    const fullEvidence = evidence({ approvalId: "ap-full", inputHash: approvalHash });
    const queued = apply(null, queue({ input: full, approval: fullEvidence })).run!;
    expect(runInputHash(queued)).toBe(approvalHash);
    const started = apply(
      queued,
      { type: "start", commandId: "full-start", runId: "r1", approvalEvidence: fullEvidence, at: 4_000 },
      pointer({ approvalId: "ap-full" }),
    );
    expect(started.events[0]).toMatchObject({ type: "run.started" });
  });

  it("start/approve reject evidence hashed for a different target; queue replay rejects a mismatched target", () => {
    const local = { ...INPUT, runtime: "local" as const };
    const run = apply(null, queue({ input: { ...local, targetMachineId: "m-1" } })).run!;
    const wrong = evidence({ inputHash: runInputHash({ ...local, targetMachineId: "m-2" }) });
    expectError(run, { type: "approve", commandId: "c1", runId: "r1", approval: wrong, at: 3_500 }, "approval_mismatch");
    const right = evidence({ inputHash: runInputHash({ ...local, targetMachineId: "m-1" }) });
    expect(apply(run, { type: "approve", commandId: "c2", runId: "r1", approval: right, at: 3_500 }, pointer()).events[0]).toMatchObject({ type: "run.approved" });
    expectError(run, queue({ input: { ...local, targetMachineId: "m-2" } }), "input_conflict");
  });

  it("derives evidence from the decided record", () => {
    const record = pointer();
    const ev = approvalEvidenceFor(record, INPUT);
    expect(ev).toEqual({ approvalId: "ap-1", decidedBy: "prince", decidedAt: 2_000, inputHash: runInputHash(INPUT) });
  });
});

describe("write-time failure projection at the reducer seam", () => {
  it("a fail command's raw error becomes the plain sentence, raw preserved in errorDetail", () => {
    const raw = '{"error":{"code":400,"message":"User location is not supported for the API call."}}';
    const failed = apply(
      runningRun(),
      { type: "fail", commandId: "cmd-f1", runId: "r1", at: 5_000, patch: { error: raw, errorCode: "model_region_blocked" } },
    ).run!;
    expect(failed.status).toBe("error");
    expect(failed.error).toBe("This model is not available in the region your Shiba server runs in — choose a different model or provider in Settings.");
    expect(failed.errorDetail).toContain("User location is not supported");
  });

  it("non-user-facing classifications degrade to the generic honest sentence", () => {
    const failed = apply(
      runningRun(),
      { type: "fail", commandId: "cmd-f2", runId: "r1", at: 5_000, patch: { error: "opaque crash", errorCode: "internal_error" } },
    ).run!;
    expect(failed.error).toBe("Something went wrong before the run could finish. The technical details are kept with the run.");
    expect(failed.errorDetail).toBe("opaque crash");
  });

  it("completed runs are never projected", () => {
    const done = apply(
      runningRun(),
      { type: "finish", commandId: "cmd-c1", runId: "r1", at: 5_000, patch: { summary: "All good, technical details galore" } },
    ).run!;
    expect(done.summary).toBe("All good, technical details galore");
    expect(done.errorDetail).toBeUndefined();
  });
});

describe("composed corrective guidance survives projection", () => {
  it("executor_failed without attested detail keeps the composed text", () => {
    const guidance = "The agent changed files the repo setup also changed (src/a.ts); keep .shiba/setup.json from editing tracked files.";
    const failed = apply(
      runningRun(),
      { type: "fail", commandId: "cmd-g1", runId: "r1", at: 5_000, patch: { error: guidance, errorCode: "executor_failed" } },
    ).run!;
    expect(failed.error).toBe(guidance);
    expect(failed.errorDetail).toBeUndefined();
  });

  it("raw-text classifications still project without attestation, preserving text in detail", () => {
    const rawBlob = "connect ECONNREFUSED 10.0.0.1:443";
    const failed = apply(
      runningRun(),
      { type: "fail", commandId: "cmd-g2", runId: "r1", at: 5_000, patch: { error: rawBlob, errorCode: "provider_unreachable" } },
    ).run!;
    expect(failed.error).not.toBe(rawBlob);
    expect(failed.errorDetail).toBe(rawBlob);
  });
});

describe("production-shaped patch — both summary and error present", () => {
  it("composed guidance survives in BOTH fields; raw transcript preserved in detail", () => {
    const guidance = "The agent changed files the repo setup also changed (src/a.ts); keep .shiba/setup.json from editing tracked files.";
    const failed = apply(
      runningRun(),
      { type: "fail", commandId: "cmd-p1", runId: "r1", at: 5_000, patch: { summary: guidance, error: guidance, errorDetail: "RAW TRANSCRIPT noise noise", errorCode: "executor_failed" } },
    ).run!;
    expect(failed.error).toBe(guidance);
    expect(failed.summary).toBe(guidance);
    expect(failed.errorDetail).toBe("RAW TRANSCRIPT noise noise");
  });

  it("raw-text classification projects both fields, detail preserved", () => {
    const rawBlob = '{"error":{"message":"User location is not supported"}}';
    const failed = apply(
      runningRun(),
      { type: "fail", commandId: "cmd-p2", runId: "r1", at: 5_000, patch: { summary: rawBlob, error: rawBlob, errorCode: "model_region_blocked" } },
    ).run!;
    expect(failed.error).not.toBe(rawBlob);
    expect(failed.summary).not.toBe(rawBlob);
    expect(failed.errorDetail).toBe(rawBlob);
  });

  it("errorDetail never triggers projection for non-raw codes (attestation is not a trigger)", () => {
    const failed = apply(
      runningRun(),
      { type: "fail", commandId: "cmd-p3", runId: "r1", at: 5_000, patch: { error: "inspect the mailbox before re-sending", errorDetail: "raw detail", errorCode: "outcome_unknown" } },
    ).run!;
    expect(failed.error).toBe("inspect the mailbox before re-sending");
    expect(failed.errorDetail).toBe("raw detail");
  });
});

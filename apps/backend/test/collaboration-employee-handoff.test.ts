import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleApprovals } from "../src/approvals-routes.js";
import { handleCollaboration } from "../src/collaboration-routes.js";
import { createCustomAgent, updateCustomAgent } from "../src/custom-agents-store.js";
import type { Env } from "../src/env.js";
import { handleRuns, queueCollaborationRun } from "../src/runs-routes.js";
import type { ExecutionTarget } from "@shiba/shared";
import { cancelCollaborationHandoff, cancelCreatedCollaborationHandoff, COLLAB_TENANT_ID, COLLAB_WORKSPACE_ID, createCollaborationSlackLink, isCollaborationHandoffDispatchable, listCollaborationHandoffs, observeCollaborationSlackThread } from "../src/collaboration-store.js";
import { replaceEmployeeToolGrants } from "../src/employee-tool-store.js";
import { setEmployeeToolLevel } from "../src/employee-tool-levels.js";
import { isCollaborationApprovalDispatchable, isCollaborationContextCurrent } from "../src/collaboration-context.js";
import { revokeCollaborationMemory } from "../src/collaboration-memory.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const state = vi.hoisted(() => ({
  userId: "owner@example.test",
  approvalStatus: "",
  onQueue: null as null | (() => Promise<void>),
  onRunFetch: null as null | (() => Promise<void>),
  cancelledHandoffs: [] as string[],
  executorCancellationPending: false,
  run: null as null | {
    runId?: string;
    status: string;
    summary?: string;
    error?: string;
    pullUrl?: string;
    customAgentId?: string;
    customAgentVersion?: number;
    approval?: { approvalId: string };
    deliverables?: Array<{
      path: string;
      artifactId?: string;
      version?: number;
      sha256?: string;
    }>;
  },
  queued: null as null | {
    task: string;
    repoUrl?: string;
    executionTarget?: ExecutionTarget;
    customAgentId: string;
    profileVersion: number;
    commandId: string;
  },
  queueReceipts: new Map<string, { approvalId: string; task: string }>(),
}));

vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  resolveRequestIdentity: async () => ({ authorized: true, userId: state.userId }), isAuthorizedRequest: vi.fn(async () => true),
  resolveUserId: vi.fn(async () => state.userId),
}));
vi.mock("../src/runs-routes.js", () => ({
  handleRuns: vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname.startsWith("/api/runs/")) {
      return state.run
        ? Response.json({ run: state.run })
        : Response.json({ error: "Run not found." }, { status: 404 });
    }
    if (request.method === "DELETE" && url.pathname.startsWith("/api/runs/")) {
      if (!state.run || !["pending", "running"].includes(state.run.status)) {
        return Response.json({ error: "Run not found." }, { status: 404 });
      }
      state.run = { status: "cancelled" };
      return Response.json({ run: state.run });
    }
    return null;
  }),
  queueCollaborationRun: vi.fn(async (_request: Request, _env: Env, input: typeof state.queued) => {
    state.queued = input;
    const prior = input ? state.queueReceipts.get(input.commandId) : undefined;
    if (prior) return Response.json({ ok: true, ...prior, deduped: true });
    const receipt = { approvalId: "approval-employee-1", task: input?.task ?? "" };
    if (input) state.queueReceipts.set(input.commandId, receipt);
    state.approvalStatus = "pending";
    state.run = null;
    const onQueue = state.onQueue;
    state.onQueue = null;
    await onQueue?.();
    return Response.json({ ok: true, ...receipt });
  }),
}));
vi.mock("../src/approvals-routes.js", () => ({
  handleApprovals: vi.fn(async (request: Request) => {
    const body = (await request.json()) as { approvalId?: string; approved?: boolean };
    if (body.approved === true) {
      state.approvalStatus = "approved";
      state.run = { status: "pending" };
    } else if (state.approvalStatus === "pending") {
      state.approvalStatus = "rejected";
    }
    return Response.json({ result: state.approvalStatus });
  }),
}));
vi.mock("agents/routing", () => ({
  getAgentByName: vi.fn(async () => ({
    fetch: vi.fn(async (request: Request | string) => {
      const url = new URL(typeof request === "string" ? request : request.url);
      if (url.pathname === "/internal/collaboration-handoff-cancel") {
        if (typeof request !== "string") {
          const body = await request.clone().json().catch(() => ({})) as { handoffId?: string };
          if (body.handoffId) state.cancelledHandoffs.push(body.handoffId);
        }
        if (state.approvalStatus === "pending") state.approvalStatus = "rejected";
        return Response.json({
          cancelled: !state.executorCancellationPending,
          executorCancellationPending: state.executorCancellationPending,
          outcomeUnknown: false,
        });
      }
      if (url.pathname === "/api/approvals/approval-employee-1") {
        return Response.json({ approval: { approvalId: "approval-employee-1", status: state.approvalStatus } });
      }
      if (
        url.pathname.startsWith("/api/runs/") &&
        decodeURIComponent(url.pathname.slice("/api/runs/".length)) ===
          "agent-tool:approval-employee-1"
      ) {
        const onRunFetch = state.onRunFetch;
        state.onRunFetch = null;
        await onRunFetch?.();
        return state.run
          ? Response.json({ run: state.run })
          : Response.json({ error: "Run not found." }, { status: 404 });
      }
      return Response.json({ error: "Not found." }, { status: 404 });
    }),
  })),
}));

function fixture() {
  const { database, sqlite } = customAgentD1();
  const env = { AGENT_AUDIT: database, WorkOrchestrator: {} } as unknown as Env;
  const send = async (path: string, method = "GET", body?: unknown) =>
    handleCollaboration(
      new Request(`https://worker.test/api/collaboration${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(method === "GET" ? {} : { origin: "https://worker.test" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
  return { env, sqlite, send };
}

async function json<T>(response: Response | null): Promise<T> {
  if (!response) throw new Error("route not handled");
  return (await response.json()) as T;
}

beforeEach(() => {
  state.userId = "owner@example.test";
  state.approvalStatus = "";
  state.onQueue = null;
  state.onRunFetch = null;
  state.cancelledHandoffs = [];
  state.executorCancellationPending = false;
  state.run = null;
  state.queued = null;
  state.queueReceipts.clear();
  vi.mocked(queueCollaborationRun).mockClear();
  vi.mocked(handleRuns).mockClear();
  vi.mocked(handleApprovals).mockClear();
});

describe("approval-gated employee handoffs", () => {
  it.each([
    ["selected-note", false], ["selected-note", true],
    ["slack-source", false], ["slack-source", true],
  ] as const)("hides %s-derived execution revoked during a manifest lookup (cached reply: %s)", async (source, cached) => {
    const f = fixture();
    const scope = { tenantId: COLLAB_TENANT_ID, workspaceId: COLLAB_WORKSPACE_ID, userId: state.userId };
    const employee = await createCustomAgent(f.env, "self-hosted", "revocation-writer", {
      name: "Revocation Writer", instructions: "Use only selected shared context.", harness: "opencode",
      defaultRepoUrl: "https://github.com/example/repo",
    });
    const { room } = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "Revocable result" }));
    const roomId = room.roomId;
    const { member } = await json<{ member: { actorId: string } }>(await f.send(`/rooms/${roomId}/agents`, "POST", {
      profileId: employee.id, profileVersion: employee.version,
    }));
    const { memory } = await json<{ memory: { id: string; version: number; sha256: string } }>(
      await f.send(`/rooms/${roomId}/memory`, "POST", { id: "ctx_revoke", title: "Shared source", content: "The private launch code is bluebird." }),
    );
    if (source === "slack-source") {
      f.env.SLACK_CANVAS_OWNERS = JSON.stringify([{ teamId: "T1", channelId: "C1", ownerId: state.userId, viewerIds: [] }]);
      await observeCollaborationSlackThread(f.env, { teamId: "T1", channelId: "C1", threadTs: "123.000001", eventId: "Ev1", userId: "U1", seenAt: 1 });
      expect(await createCollaborationSlackLink(f.env, scope, {
        linkId: "link_revocable", roomId, teamId: "T1", channelId: "C1", threadTs: "123.000001", createdAt: 2,
      })).not.toBeNull();
    }
    const { handoff } = await json<{ handoff: { handoffId: string; approvalId: string; runId: string } }>(
      await f.send(`/rooms/${roomId}/handoffs`, "POST", {
        handoffId: "handoff-revocation", taskId: "revocable-task", recipientActorId: member.actorId,
        task: "Prepare the selected report.", memoryRefs: source === "selected-note" ? [memory] : [],
      }),
    );
    const summary = "DERIVED-RESULT-THAT-MUST-BE-HIDDEN";
    state.approvalStatus = "approved";
    state.run = { runId: handoff.runId, status: "completed", summary,
      customAgentId: employee.id, customAgentVersion: employee.version, approval: { approvalId: handoff.approvalId } };
    if (cached) {
      const visible = await f.send(`/rooms/${roomId}`);
      expect(visible?.status).toBe(200);
      expect(await visible?.text()).toContain(summary);
      expect(f.sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages WHERE source_handoff_id=?").get(handoff.handoffId)?.count).toBe(1);
    }
    let revokedDuringLookup = false;
    state.onRunFetch = async () => {
      // The route has passed its initial source check and is awaiting the
      // executor manifest. Revoke before that asynchronous lookup returns.
      revokedDuringLookup = true;
      if (source === "selected-note") {
        expect(await revokeCollaborationMemory(f.env, scope, roomId, memory)).toBe(true);
      } else {
        f.env.SLACK_CANVAS_OWNERS = "[]";
      }
    };
    const response = await f.send(`/rooms/${roomId}`);
    expect(revokedDuringLookup).toBe(true);
    expect(source === "selected-note" ? [200] : [403, 404]).toContain(response?.status);
    const hidden = await response?.text();
    expect(hidden).not.toContain(summary);
    expect(hidden).not.toContain(`agent_reply_${handoff.handoffId}`);
    if (!cached) {
      expect(f.sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages WHERE source_handoff_id=?").get(handoff.handoffId)?.count).toBe(0);
    }
    const reloaded = await f.send(`/rooms/${roomId}`);
    expect(source === "selected-note" ? [200] : [403, 404]).toContain(reloaded?.status);
    expect(await reloaded?.text()).not.toContain(summary);
  });

  it.each(["before-bind", "after-bind"] as const)("recovers a shared-context approval after an injected %s crash without minting twice", async (phase) => {
    const f = fixture();
    const employee = await createCustomAgent(f.env, "self-hosted", "recovery-writer", {
      name: "Recovery Writer", instructions: "Write only the selected report.", harness: "opencode",
      defaultRepoUrl: "https://github.com/example/repo",
    });
    const { room } = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "Context recovery" }));
    const roomId = room.roomId;
    const { member } = await json<{ member: { actorId: string } }>(await f.send(`/rooms/${roomId}/agents`, "POST", {
      profileId: employee.id, profileVersion: employee.version,
    }));
    const { memory } = await json<{ memory: { id: string; version: number; sha256: string } }>(
      await f.send(`/rooms/${roomId}/memory`, "POST", { id: "ctx_recovery", title: "Shared fact", content: "Release on Tuesday." }),
    );
    const handoffId = `handoff-recovery-${phase}`;
    const body = { handoffId, taskId: "recover-context", recipientActorId: member.actorId,
      task: "Prepare the release report.", memoryRefs: [{ id: memory.id, version: memory.version, sha256: memory.sha256 }] };
    // Initialize the private snapshot table, then fail one SQL boundary after
    // the durable mocked approval queue has accepted the exact request.
    await isCollaborationContextCurrent(f.env, "initialize-context-table");
    const target = phase === "before-bind" ? "collaboration_context_snapshots" : "collaboration_handoffs";
    f.sqlite.exec(`CREATE TRIGGER injected_context_crash BEFORE UPDATE OF approval_id ON ${target}
      WHEN NEW.handoff_id='${handoffId}' BEGIN SELECT RAISE(ABORT,'injected context handoff crash'); END;`);
    expect((await f.send(`/rooms/${roomId}/handoffs`, "POST", body))?.status).toBe(503);
    expect(state.queueReceipts.size).toBe(1);
    const receipt = state.queueReceipts.get(handoffId)!;
    expect(receipt.task).toContain("Release on Tuesday.");
    expect(f.sqlite.prepare("SELECT approval_id FROM collaboration_handoffs WHERE handoff_id=?").get(handoffId))
      .toEqual({ approval_id: null });
    expect(f.sqlite.prepare("SELECT approval_id FROM collaboration_context_snapshots WHERE handoff_id=?").get(handoffId))
      .toEqual({ approval_id: phase === "before-bind" ? null : receipt.approvalId });
    const authority = { handoffId, approvalId: receipt.approvalId, employeeId: employee.id, employeeVersion: employee.version, task: receipt.task };
    expect(await isCollaborationApprovalDispatchable(f.env, authority)).toBe(false);
    f.sqlite.exec("DROP TRIGGER injected_context_crash");
    const retried = await f.send(`/rooms/${roomId}/handoffs`, "POST", body);
    expect(retried?.status, JSON.stringify(await retried?.clone().json())).toBe(201);
    expect((await json<{ handoff: { approvalId: string; runId: string } }>(retried)).handoff)
      .toMatchObject({ approvalId: receipt.approvalId, runId: `agent-tool:${receipt.approvalId}` });
    expect(state.queueReceipts.size).toBe(1);
    expect(vi.mocked(queueCollaborationRun)).toHaveBeenCalledTimes(2);
    expect(await isCollaborationApprovalDispatchable(f.env, authority)).toBe(true);
    expect(state.approvalStatus).toBe("pending");
    expect(state.run).toBeNull();
  });

  it("carries the pinned employee version through a human-to-human-to-employee continuation", async () => {
    const f = fixture();
    const employee = await createCustomAgent(f.env, "self-hosted", "planner", {
      name: "Release Planner",
      instructions: "Plan the release.",
      harness: "opencode",
      defaultRepoUrl: "https://github.com/example/repo",
    });
    const room = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Continuation" }),
    );
    const roomId = room.room.roomId;
    expect((await f.send(`/rooms/${roomId}/members`, "POST", { userId: "bob@example.test" }))?.status).toBe(201);
    const employeeMember = await json<{ member: { actorId: string; profileVersion: number } }>(
      await f.send(`/rooms/${roomId}/agents`, "POST", {
        profileId: employee.id,
        profileVersion: employee.version,
      }),
    );
    expect(employeeMember.member.profileVersion).toBe(employee.version);
    expect((await f.send(`/rooms/${roomId}/handoffs`, "POST", {
      handoffId: "human-root-1",
      taskId: "continuation-task",
      recipientActorId: "human:bob@example.test",
      budget: 1,
    }))?.status).toBe(201);

    state.userId = "bob@example.test";
    const continuation = await f.send(`/rooms/${roomId}/handoffs`, "POST", {
      handoffId: "human-to-employee-1",
      taskId: "continuation-task",
      parentHandoffId: "human-root-1",
      recipientActorId: employeeMember.member.actorId,
      task: "Review the release notes.",
    });
    expect(continuation?.status).toBe(201);
    const saved = await json<{ handoff: { profileVersion: number; depth: number; rootHandoffId: string } }>(continuation);
    expect(saved.handoff).toMatchObject({ profileVersion: employee.version, depth: 1, rootHandoffId: "human-root-1" });
    expect(state.queued).toMatchObject({ profileVersion: employee.version, customAgentId: employee.id });
  });

  it("queues a pinned employee request, waits for human approval, shows run results, then cancels and reloads", async () => {
    const f = fixture();
    const employeeV1 = await createCustomAgent(f.env, "self-hosted", "reviewer", {
      name: "Release Reviewer",
      instructions: "Review only the requested repository.",
      harness: "opencode",
      defaultRepoUrl: "https://github.com/example/repo",
    });
    const room = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Release" }),
    );
    const roomId = room.room.roomId;
    const member = await json<{
      member: { actorId: string; profileVersion: number; displayName: string };
    }>(
      await f.send(`/rooms/${roomId}/agents`, "POST", {
        profileId: employeeV1.id,
        profileVersion: employeeV1.version,
      }),
    );
    expect(member.member).toMatchObject({
      actorId: `agent:${employeeV1.id}`,
      profileVersion: 1,
      displayName: "Release Reviewer",
    });

    // A later profile edit does not rewrite this room's membership pin.
    await updateCustomAgent(
      f.env,
      "self-hosted",
      employeeV1.id,
      {
        name: "Release Reviewer v2",
        instructions: "New instructions that do not apply to the existing room binding.",
        harness: "opencode",
        defaultRepoUrl: "https://github.com/example/repo",
      },
      1,
    );

    const handoff = await json<{
      handoff: { handoffId: string; approvalId: string; runId: string; profileVersion: number };
    }>(
      await f.send(`/rooms/${roomId}/handoffs`, "POST", {
        handoffId: "room-handoff-001",
        taskId: "release-42",
        recipientActorId: member.member.actorId,
        task: "Review the release notes and identify blockers.",
      }),
    );
    expect(handoff.handoff).toMatchObject({
      approvalId: "approval-employee-1",
      runId: "agent-tool:approval-employee-1",
      profileVersion: 1,
    });
    expect(state.queued).toMatchObject({
      task: "Review the release notes and identify blockers.",
      repoUrl: "https://github.com/example/repo",
      customAgentId: employeeV1.id,
      profileVersion: 1,
      commandId: "room-handoff-001",
    });
    expect(state.run).toBeNull(); // Queueing creates an approval only.

    const beforeApproval = await json<{
      handoffs: Array<{ execution?: { approvalStatus?: string; runStatus?: string } }>;
    }>(await f.send(`/rooms/${roomId}`));
    expect(beforeApproval.handoffs[0]?.execution).toMatchObject({ approvalStatus: "pending" });
    expect(beforeApproval.handoffs[0]?.execution?.runStatus).toBeUndefined();

    await handleApprovals(
      new Request("https://worker.test/api/approvals", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://worker.test" },
        body: JSON.stringify({
          threadKey: state.userId,
          approvalId: handoff.handoff.approvalId,
          approved: true,
        }),
      }),
      f.env,
    );
    expect(state.run).toEqual({ status: "pending" });
    state.run = {
      runId: handoff.handoff.runId,
      status: "completed",
      summary: "No release blockers found.",
      pullUrl: "https://github.com/example/repo/pull/7",
      customAgentId: employeeV1.id,
      customAgentVersion: employeeV1.version,
      approval: { approvalId: handoff.handoff.approvalId },
      deliverables: [{
        path: "reports/release-review.md",
        artifactId: "artifact-release-review",
        version: 1,
        sha256: "a".repeat(64),
      }],
    };
    const result = await json<{
      handoffs: Array<{
        execution?: {
          approvalStatus?: string;
          runStatus?: string;
          summary?: string;
          pullUrl?: string;
        };
      }>;
    }>(await f.send(`/rooms/${roomId}`));
    expect(result.handoffs[0]?.execution).toMatchObject({
      approvalStatus: "approved",
      runStatus: "completed",
      summary: "No release blockers found.",
      pullUrl: "https://github.com/example/repo/pull/7",
    });
    const replyView = await json<{
      messages: Array<{
        senderActorId: string;
        senderKind: string;
        sourceRunId?: string;
        sourceHandoffId?: string;
        sourceArtifactRefs?: Array<{ index: number; path: string; artifactId?: string }>;
        body: string;
      }>;
    }>(await f.send(`/rooms/${roomId}`));
    expect(replyView.messages).toHaveLength(1);
    expect(replyView.messages[0]).toMatchObject({
      senderActorId: `agent:${employeeV1.id}`,
      senderKind: "agent",
      sourceRunId: handoff.handoff.runId,
      sourceHandoffId: handoff.handoff.handoffId,
      sourceArtifactRefs: [{
        index: 0,
        path: "reports/release-review.md",
        artifactId: "artifact-release-review",
      }],
    });
    expect(replyView.messages[0]?.body).toContain("No release blockers found.");
    // A repeated read replays the same completion observation without duplication.
    expect((await json<{ messages: unknown[] }>(await f.send(`/rooms/${roomId}`))).messages).toHaveLength(1);

    expect(
      (await f.send(`/handoffs/${handoff.handoff.handoffId}/cancel`, "POST", {}))?.status,
    ).toBe(200);
    const reloaded = await json<{
      handoffs: Array<{
        status: string;
        approvalId?: string;
        execution?: { runStatus?: string; summary?: string };
      }>;
    }>(await f.send(`/rooms/${roomId}`));
    expect(reloaded.handoffs[0]).toMatchObject({
      status: "cancelled",
      approvalId: "approval-employee-1",
      execution: { unavailable: true, runStatus: "unknown" },
    });
    expect((await json<{ messages: Array<{ sourceRunId?: string }> }>(await f.send(`/rooms/${roomId}`)))
      .messages.filter((message) => message.sourceRunId === handoff.handoff.runId)).toHaveLength(0);
    expect(
      f.sqlite
        .prepare(
          "SELECT approval_id,run_id FROM collaboration_handoffs WHERE handoff_id='room-handoff-001'",
        )
        .get(),
    ).toEqual({ approval_id: "approval-employee-1", run_id: "agent-tool:approval-employee-1" });
  });

  it.each(["sandbox", "local"] as const)("queues a repo-free %s artifact handoff through approval and persists its completed employee reply", async (runtime) => {
    const f = fixture();
    const employee = await createCustomAgent(f.env, "self-hosted", "writer", {
      name: "Report Writer",
      instructions: "Write the requested report.",
      harness: "opencode",
      defaultRepoUrl: "https://github.com/example/default-repo",
    });
    const room = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Repo-free report" }),
    );
    const roomId = room.room.roomId;
    const member = await json<{ member: { actorId: string } }>(
      await f.send(`/rooms/${roomId}/agents`, "POST", {
        profileId: employee.id,
        profileVersion: employee.version,
      }),
    );
    const handoff = await json<{
      handoff: { handoffId: string; approvalId: string; runId: string };
    }>(await f.send(`/rooms/${roomId}/handoffs`, "POST", {
      handoffId: "repo-free-room-handoff",
      taskId: "repo-free-room-task",
      recipientActorId: member.member.actorId,
      task: "Summarize the provided meeting notes into a short report.",
      executionTarget: {
        kind: "artifact-workspace",
        expectedDeliverables: ["reports/room-summary.md"],
      },
      runtime,
      ...(runtime === "local" ? { targetMachineId: "paired-fixture" } : {}),
    }));

    expect(state.queued).toMatchObject({
      runtime,
      ...(runtime === "local" ? { targetMachineId: "paired-fixture" } : {}),
      task: "Summarize the provided meeting notes into a short report.",
      executionTarget: {
        kind: "artifact-workspace",
        expectedDeliverables: ["reports/room-summary.md"],
      },
      customAgentId: employee.id,
      profileVersion: employee.version,
      commandId: "repo-free-room-handoff",
    });
    expect(state.queued?.repoUrl).toBeUndefined();
    expect(state.run).toBeNull();

    await handleApprovals(
      new Request("https://worker.test/api/approvals", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://worker.test" },
        body: JSON.stringify({
          threadKey: state.userId,
          approvalId: handoff.handoff.approvalId,
          approved: true,
        }),
      }),
      f.env,
    );
    state.run = {
      runId: handoff.handoff.runId,
      status: "completed",
      summary: "The notes cover launch timing and two open decisions.",
      customAgentId: employee.id,
      customAgentVersion: employee.version,
      approval: { approvalId: handoff.handoff.approvalId },
      deliverables: [{
        path: "reports/room-summary.md",
        artifactId: "artifact-room-summary",
        version: 1,
        sha256: "b".repeat(64),
      }],
    };
    const reloaded = await json<{
      messages: Array<{ senderKind: string; sourceRunId?: string; sourceArtifactRefs?: Array<{ path: string }> ; body: string }>;
      handoffs: Array<{ execution?: { approvalStatus?: string; runStatus?: string } }>;
    }>(await f.send(`/rooms/${roomId}`));
    expect(reloaded.handoffs[0]?.execution).toMatchObject({
      approvalStatus: "approved",
      runStatus: "completed",
    });
    expect(reloaded.messages[0]).toMatchObject({
      senderKind: "agent",
      sourceRunId: handoff.handoff.runId,
      sourceArtifactRefs: [{ path: "reports/room-summary.md" }],
    });
    expect(reloaded.messages[0]?.body).toContain("launch timing and two open decisions");
    expect((await json<{ messages: unknown[] }>(await f.send(`/rooms/${roomId}`))).messages)
      .toHaveLength(1);
  });

  it("asks for a shared computer only with cloud work", async () => {
    const f = fixture();
    const employee = await createCustomAgent(f.env, "self-hosted", "writer", {
      name: "Report Writer", instructions: "Write the requested report.", harness: "opencode", defaultRepoUrl: "https://github.com/example/repo",
    });
    const { room: { roomId } } = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "Computer" }));
    const { member } = await json<{ member: { actorId: string } }>(
      await f.send(`/rooms/${roomId}/agents`, "POST", { profileId: employee.id, profileVersion: employee.version }),
    );
    const ask = (handoffId: string, extra: object) => f.send(`/rooms/${roomId}/handoffs`, "POST", {
      handoffId, taskId: handoffId, recipientActorId: member.actorId, task: "Read the pricing page.", ...extra,
    });
    expect((await ask("computer-local", { computer: true, runtime: "local", targetMachineId: "machine-1" }))?.status).toBe(400);
    expect((await ask("computer-text", { computer: "yes" }))?.status).toBe(400);
    expect(vi.mocked(queueCollaborationRun)).not.toHaveBeenCalled();
    expect((await ask("computer-cloud", { computer: true }))?.status).toBe(201);
    expect(state.queued).toMatchObject({ computer: true, runtime: "sandbox" });
    expect((await ask("computer-none", {}))?.status).toBe(201);
    expect(state.queued).not.toHaveProperty("computer");
  });

  it("cancels a newly queued approval if lineage cancellation wins before the room link is written", async () => {
    const f = fixture();
    const employee = await createCustomAgent(f.env, "self-hosted", "writer", {
      name: "Report Writer",
      instructions: "Write the requested report.",
      harness: "opencode",
      defaultRepoUrl: "https://github.com/example/repo",
    });
    const room = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Cancellation while queueing" }),
    );
    const roomId = room.room.roomId;
    const member = await json<{ member: { actorId: string } }>(
      await f.send(`/rooms/${roomId}/agents`, "POST", {
        profileId: employee.id,
        profileVersion: employee.version,
      }),
    );
    state.onQueue = async () => {
      await cancelCollaborationHandoff(f.env, {
        tenantId: COLLAB_TENANT_ID,
        workspaceId: COLLAB_WORKSPACE_ID,
        userId: state.userId,
      }, "room-queue-cancel-race", Date.now());
    };

    const response = await f.send(`/rooms/${roomId}/handoffs`, "POST", {
      handoffId: "room-queue-cancel-race",
      taskId: "queue-cancel-race",
      recipientActorId: member.member.actorId,
      task: "Write a short report.",
      repoUrl: "https://github.com/example/repo",
      runtime: "sandbox",
    });

    expect(response?.status).toBe(409);
    expect(state.approvalStatus).toBe("rejected");
    expect(state.cancelledHandoffs).toContain("room-queue-cancel-race");
    const handoffs = await listCollaborationHandoffs(f.env, {
      tenantId: COLLAB_TENANT_ID,
      workspaceId: COLLAB_WORKSPACE_ID,
      userId: state.userId,
    }, roomId);
    expect(handoffs[0]?.status).toBe("cancelled");
    expect(handoffs[0]?.approvalId ?? null).toBeNull();
    expect(handoffs[0]?.runId ?? null).toBeNull();
  });

  it.each(["auto", "off"] as const)("allows only recognized app-tool scopes into rooms and keeps missing grants fail-closed (level %s)", async (level) => {
    const f = fixture();
    const supported = await createCustomAgent(f.env, "self-hosted", "reader", {
      name: "Run Reader",
      instructions: "Read a run status when authorized.",
      harness: "opencode",
      toolScopes: ["mcp:shiba:run_status"],
    });
    const unsupported = await createCustomAgent(f.env, "self-hosted", "unknown", {
      name: "Unknown Tool Employee",
      instructions: "This is not a supported Worker app action.",
      harness: "opencode",
      toolScopes: ["mcp:external:unreviewed"],
    });
    const room = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Policy boundary" }),
    );
    const roomId = room.room.roomId;
    const supportedMember = await f.send(`/rooms/${roomId}/agents`, "POST", {
      profileId: supported.id,
      profileVersion: supported.version,
    });
    expect(supportedMember?.status).toBe(201);
    const supportedMemberBody = await json<{ member: { actorId: string } }>(supportedMember);
    await setEmployeeToolLevel(f.env, {
      orgId: "self-hosted", employeeId: supported.id, capabilityId: "mcp:shiba:run_status", level, setBy: state.userId,
    });
    const denied = await f.send(`/rooms/${roomId}/handoffs`, "POST", {
      handoffId: "policy-without-grants",
      taskId: "policy-task",
      recipientActorId: supportedMemberBody.member.actorId,
      task: "Read this run status.",
      repoUrl: "https://github.com/example/repo",
    });
    expect(denied?.status).toBe(403);
    expect(state.queued).toBeNull();
    await replaceEmployeeToolGrants(f.env, {
      orgId: "self-hosted",
      employeeId: supported.id,
      employeeVersion: supported.version,
      actorId: state.userId,
      role: "operator",
      capabilityIds: ["mcp:shiba:run_status"],
      resourcesByCapability: { "mcp:shiba:run_status": ["agent-tool:existing-run"] },
    });
    const permitted = await f.send(`/rooms/${roomId}/handoffs`, "POST", {
      handoffId: "policy-with-current-grants",
      taskId: "policy-task-granted",
      recipientActorId: supportedMemberBody.member.actorId,
      task: "Read this run status.",
      repoUrl: "https://github.com/example/repo",
    });
    expect(permitted?.status).toBe(201);
    expect(state.queued?.customAgentId).toBe(supported.id);
    expect(state.approvalStatus).toBe("pending");
    expect(state.run).toBeNull();
    expect(handleApprovals).not.toHaveBeenCalled();
    expect((await f.send(`/rooms/${roomId}/agents`, "POST", {
      profileId: unsupported.id,
      profileVersion: unsupported.version,
    }))?.status).toBe(409);
  });

  it("fences the linked approval when the root handoff is cancelled", async () => {
    const f = fixture();
    const employee = await createCustomAgent(f.env, "self-hosted", "writer", {
      name: "Room Writer",
      instructions: "Write the report.",
      harness: "opencode",
    });
    const room = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Cancelled lineage" }),
    );
    const roomId = room.room.roomId;
    const member = await json<{ member: { actorId: string } }>(
      await f.send(`/rooms/${roomId}/agents`, "POST", {
        profileId: employee.id,
        profileVersion: employee.version,
      }),
    );
    const handoff = await json<{ handoff: { handoffId: string; approvalId: string } }>(
      await f.send(`/rooms/${roomId}/handoffs`, "POST", {
        handoffId: "cancel-before-dispatch",
        taskId: "cancel-before-dispatch-task",
        recipientActorId: member.member.actorId,
        task: "Write a brief report.",
        repoUrl: "https://github.com/example/repo",
      }),
    );
    const fenceInput = {
      handoffId: handoff.handoff.handoffId,
      approvalId: handoff.handoff.approvalId,
      employeeId: employee.id,
      employeeVersion: employee.version,
    };
    expect(await isCollaborationHandoffDispatchable(f.env, fenceInput)).toBe(true);
    expect((await f.send(`/handoffs/${handoff.handoff.handoffId}/cancel`, "POST", {}))?.status)
      .toBe(200);
    expect(await isCollaborationHandoffDispatchable(f.env, fenceInput)).toBe(false);
  });

  it("cancels every linked employee approval in a nested human handoff lineage", async () => {
    const f = fixture();
    const employee = await createCustomAgent(f.env, "self-hosted", "writer", {
      name: "Lineage Writer",
      instructions: "Write a report.",
      harness: "opencode",
      defaultRepoUrl: "https://github.com/example/repo",
    });
    const room = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Nested cancellation" }),
    );
    const roomId = room.room.roomId;
    for (const userId of ["bob@example.test", "carol@example.test"]) {
      expect((await f.send(`/rooms/${roomId}/members`, "POST", { userId }))?.status).toBe(201);
    }
    const agentMember = await json<{ member: { actorId: string } }>(
      await f.send(`/rooms/${roomId}/agents`, "POST", { profileId: employee.id, profileVersion: employee.version }),
    );
    const bob = "human:bob@example.test";
    const carol = "human:carol@example.test";
    expect((await f.send(`/rooms/${roomId}/handoffs`, "POST", {
      handoffId: "nested-root",
      taskId: "nested-cancel-task",
      recipientActorId: bob,
      budget: 3,
    }))?.status).toBe(201);
    state.userId = "bob@example.test";
    expect((await f.send(`/rooms/${roomId}/handoffs`, "POST", {
      handoffId: "nested-human-child",
      taskId: "nested-cancel-task",
      recipientActorId: carol,
      parentHandoffId: "nested-root",
      actorId: bob,
    }))?.status).toBe(201);
    state.userId = "carol@example.test";
    const child = await json<{ handoff: { approvalId: string } }>(
      await f.send(`/rooms/${roomId}/handoffs`, "POST", {
        handoffId: "nested-employee-child",
        taskId: "nested-cancel-task",
        recipientActorId: agentMember.member.actorId,
        parentHandoffId: "nested-human-child",
        actorId: carol,
        task: "Write the report.",
      }),
    );
    expect(child.handoff.approvalId).toBeTruthy();
    expect(await isCollaborationHandoffDispatchable(f.env, {
      handoffId: "nested-employee-child",
      approvalId: child.handoff.approvalId,
      employeeId: employee.id,
      employeeVersion: employee.version,
    })).toBe(true);

    state.userId = "owner@example.test";
    expect((await f.send("/handoffs/nested-root/cancel", "POST", {}))?.status).toBe(200);
    const rows = await listCollaborationHandoffs(f.env, {
      tenantId: "self-hosted", workspaceId: "default", userId: state.userId,
    }, roomId);
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.status === "cancelled")).toBe(true);
    expect(await isCollaborationHandoffDispatchable(f.env, {
      handoffId: "nested-employee-child",
      approvalId: child.handoff.approvalId,
      employeeId: employee.id,
      employeeVersion: employee.version,
    })).toBe(false);
  });

  it("cancels an old root's linked executor even when newer room history exceeds the UI page", async () => {
    const f = fixture();
    const employee = await createCustomAgent(f.env, "self-hosted", "writer", {
      name: "Old Root Writer", instructions: "Write a report.", harness: "opencode",
      defaultRepoUrl: "https://github.com/example/repo",
    });
    const room = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "History bound" }));
    const roomId = room.room.roomId;
    expect((await f.send(`/rooms/${roomId}/members`, "POST", { userId: "other@example.test" }))?.status).toBe(201);
    const member = await json<{ member: { actorId: string } }>(
      await f.send(`/rooms/${roomId}/agents`, "POST", { profileId: employee.id, profileVersion: employee.version }),
    );
    const old = await json<{ handoff: { handoffId: string; approvalId: string } }>(
      await f.send(`/rooms/${roomId}/handoffs`, "POST", {
        handoffId: "old-linked-root", taskId: "old-linked-task", recipientActorId: member.member.actorId,
        task: "Write the old report.",
      }),
    );
    f.sqlite.prepare("UPDATE collaboration_handoffs SET created_at=0 WHERE handoff_id=?").run(old.handoff.handoffId);
    for (let index = 0; index < 105; index += 1) {
      const response = await f.send(`/rooms/${roomId}/handoffs`, "POST", {
        handoffId: `newer-root-${String(index).padStart(3, "0")}`,
        taskId: `newer-task-${index}`,
        recipientActorId: "human:other@example.test",
      });
      expect(response?.status).toBe(201);
    }
    expect((await listCollaborationHandoffs(f.env, {
      tenantId: "self-hosted", workspaceId: "default", userId: state.userId,
    }, roomId)).some((handoff) => handoff.handoffId === old.handoff.handoffId)).toBe(false);

    state.executorCancellationPending = true;
    const response = await f.send(`/handoffs/${old.handoff.handoffId}/cancel`, "POST", {});
    expect(response?.status).toBe(202);
    expect(await response?.json()).toMatchObject({ cancelled: false, executorCancellationPending: true });
    expect(state.cancelledHandoffs).toContain(old.handoff.handoffId);
  });

  it("removal cleanup reaches a pending executor behind more than 100 newer roots", async () => {
    const f = fixture();
    const employee = await createCustomAgent(f.env, "self-hosted", "writer", {
      name: "Old Member Writer", instructions: "Write a report.", harness: "opencode",
      defaultRepoUrl: "https://github.com/example/repo",
    });
    const room = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "Removal history bound" }));
    const roomId = room.room.roomId;
    expect((await f.send(`/rooms/${roomId}/members`, "POST", { userId: "old-member@example.test" }))?.status).toBe(201);
    expect((await f.send(`/rooms/${roomId}/members`, "POST", { userId: "other@example.test" }))?.status).toBe(201);
    const member = await json<{ member: { actorId: string } }>(
      await f.send(`/rooms/${roomId}/agents`, "POST", { profileId: employee.id, profileVersion: employee.version }),
    );
    state.userId = "old-member@example.test";
    const old = await json<{ handoff: { handoffId: string; approvalId: string } }>(
      await f.send(`/rooms/${roomId}/handoffs`, "POST", {
        handoffId: "old-member-linked-root", taskId: "old-member-linked-task",
        recipientActorId: member.member.actorId, task: "Write the pending report.",
      }),
    );
    state.userId = "owner@example.test";
    f.sqlite.prepare("UPDATE collaboration_handoffs SET created_at=0 WHERE handoff_id=?").run(old.handoff.handoffId);
    for (let index = 0; index < 105; index += 1) {
      expect((await f.send(`/rooms/${roomId}/handoffs`, "POST", {
        handoffId: `member-newer-root-${String(index).padStart(3, "0")}`,
        taskId: `member-newer-task-${index}`,
        recipientActorId: "human:other@example.test",
      }))?.status).toBe(201);
    }
    expect((await listCollaborationHandoffs(f.env, {
      tenantId: "self-hosted", workspaceId: "default", userId: state.userId,
    }, roomId)).some((handoff) => handoff.handoffId === old.handoff.handoffId)).toBe(false);

    const response = await f.send(`/rooms/${roomId}/members/${encodeURIComponent("human:old-member@example.test")}`, "DELETE");
    expect(response?.status).toBe(200);
    expect(state.cancelledHandoffs).toContain(old.handoff.handoffId);
    expect(state.approvalStatus).toBe("rejected");
  });

  it("cleans up a handoff linked immediately before the durable member-removal fence", async () => {
    const f = fixture();
    const room = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "Removal interleaving" }));
    const roomId = room.room.roomId;
    expect((await f.send(`/rooms/${roomId}/members`, "POST", { userId: "racing-member@example.test" }))?.status).toBe(201);

    // This insert models a queue/link operation that commits after the old
    // route's pre-removal root snapshot but immediately before the member
    // removal transaction fences the lineage.
    f.sqlite.exec(`
      CREATE TRIGGER link_handoff_before_removal_fence
      AFTER UPDATE OF status ON collaboration_memberships
      WHEN NEW.actor_id='human:racing-member@example.test' AND NEW.status='removed'
      BEGIN
        INSERT INTO collaboration_handoffs (
          handoff_id,tenant_id,workspace_id,room_id,task_id,sender_user_id,sender_actor_id,
          recipient_user_id,recipient_actor_id,parent_handoff_id,root_handoff_id,depth,
          ancestor_handoff_ids_json,remaining_budget,granted_capabilities_json,profile_version,
          status,created_at,cancelled_at,approval_id,run_id,executor_agent_name
        ) VALUES (
          'racing-linked-handoff','self-hosted','default','${roomId}','racing-task',
          'racing-member@example.test','human:racing-member@example.test',
          'owner@example.test','human:owner@example.test',NULL,'racing-linked-handoff',0,
          '[]',0,'[]',NULL,'active',1,NULL,'approval-racing','agent-tool:approval-racing','racing-member@example.test'
        );
      END;
    `);
    state.approvalStatus = "pending";

    const response = await f.send(
      `/rooms/${roomId}/members/${encodeURIComponent("human:racing-member@example.test")}`,
      "DELETE",
    );
    expect(response?.status).toBe(200);
    expect(state.cancelledHandoffs).toContain("racing-linked-handoff");
    expect(state.approvalStatus).toBe("rejected");
    expect(f.sqlite.prepare("SELECT status,cancelled_at FROM collaboration_handoffs WHERE handoff_id='racing-linked-handoff'").get())
      .toMatchObject({ status: "cancelled" });
  });

  it("cancels a waiting employee approval when its requesting human is removed", async () => {
    const f = fixture();
    const employee = await createCustomAgent(f.env, "self-hosted", "writer", {
      name: "Removal Writer",
      instructions: "Write a report.",
      harness: "opencode",
      defaultRepoUrl: "https://github.com/example/repo",
    });
    const room = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Member removal fences work" }),
    );
    const roomId = room.room.roomId;
    expect((await f.send(`/rooms/${roomId}/members`, "POST", { userId: "teammate@example.test" }))?.status).toBe(201);
    const member = await json<{ member: { actorId: string } }>(
      await f.send(`/rooms/${roomId}/agents`, "POST", { profileId: employee.id, profileVersion: employee.version }),
    );
    state.userId = "teammate@example.test";
    const handoff = await json<{ handoff: { handoffId: string; approvalId: string } }>(
      await f.send(`/rooms/${roomId}/handoffs`, "POST", {
        handoffId: "member-removal-fence",
        taskId: "member-removal-task",
        recipientActorId: member.member.actorId,
        task: "Write a brief report.",
      }),
    );
    const fenceInput = {
      handoffId: handoff.handoff.handoffId,
      approvalId: handoff.handoff.approvalId,
      employeeId: employee.id,
      employeeVersion: employee.version,
    };
    expect(await isCollaborationHandoffDispatchable(f.env, fenceInput)).toBe(true);
    state.userId = "owner@example.test";
    expect((await f.send(`/rooms/${roomId}/members/${encodeURIComponent("human:teammate@example.test")}`, "DELETE"))?.status).toBe(200);
    expect(await isCollaborationHandoffDispatchable(f.env, fenceInput)).toBe(false);
    expect(state.queued?.commandId).toBe(handoff.handoff.handoffId);
    expect(f.sqlite.prepare("SELECT status FROM collaboration_handoffs WHERE handoff_id=?").get(handoff.handoff.handoffId))
      .toEqual({ status: "cancelled" });
  });

  it("does not append a completed employee reply after that employee is removed", async () => {
    const f = fixture();
    const employee = await createCustomAgent(f.env, "self-hosted", "reviewer", {
      name: "Release Reviewer",
      instructions: "Review the requested task.",
      harness: "opencode",
      defaultRepoUrl: "https://github.com/example/repo",
    });
    const room = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Revoked employee" }),
    );
    const roomId = room.room.roomId;
    const member = await json<{ member: { actorId: string } }>(
      await f.send(`/rooms/${roomId}/agents`, "POST", {
        profileId: employee.id,
        profileVersion: employee.version,
      }),
    );
    const created = await json<{ handoff: { handoffId: string; runId: string } }>(
      await f.send(`/rooms/${roomId}/handoffs`, "POST", {
        handoffId: "revoked-employee-handoff",
        taskId: "revoked-task",
        recipientActorId: member.member.actorId,
        task: "Review the change.",
      }),
    );
    state.approvalStatus = "approved";
    state.run = {
      runId: created.handoff.runId,
      status: "completed",
      summary: "Completed after removal.",
      customAgentId: employee.id,
      customAgentVersion: employee.version,
      approval: { approvalId: "approval-employee-1" },
    };
    expect(
      (
        await f.send(
          `/rooms/${roomId}/members/${encodeURIComponent(member.member.actorId)}`,
          "DELETE",
        )
      )?.status,
    ).toBe(200);
    const detail = await json<{ messages: unknown[] }>(await f.send(`/rooms/${roomId}`));
    expect(detail.messages).toEqual([]);
  });

  it("surfaces failed and unknown outcomes without writing employee completion replies", async () => {
    for (const status of ["error", "unknown"] as const) {
      const f = fixture();
      const employee = await createCustomAgent(f.env, "self-hosted", `employee-${status}`, {
        name: `Employee ${status}`,
        instructions: "Perform the approved task.",
        harness: "opencode",
        defaultRepoUrl: "https://github.com/example/repo",
      });
      const room = await json<{ room: { roomId: string } }>(
        await f.send("/rooms", "POST", { title: `Run ${status}` }),
      );
      const member = await json<{ member: { actorId: string } }>(
        await f.send(`/rooms/${room.room.roomId}/agents`, "POST", {
          profileId: employee.id,
          profileVersion: employee.version,
        }),
      );
      const handoff = await json<{ handoff: { runId: string } }>(
        await f.send(`/rooms/${room.room.roomId}/handoffs`, "POST", {
          handoffId: `outcome-${status}-handoff`,
          taskId: `outcome-${status}`,
          recipientActorId: member.member.actorId,
          task: "Perform the approved task.",
        }),
      );
      state.approvalStatus = "approved";
      state.run = {
        runId: handoff.handoff.runId,
        status,
        ...(status === "error" ? { error: "Local stand-in failed." } : {}),
        customAgentId: employee.id,
        customAgentVersion: employee.version,
        approval: { approvalId: "approval-employee-1" },
      };
      const detail = await json<{
        handoffs: Array<{ execution?: { runStatus?: string; error?: string } }>;
        messages: unknown[];
      }>(await f.send(`/rooms/${room.room.roomId}`));
      expect(detail.handoffs[0]?.execution).toMatchObject({ runStatus: status });
      expect(detail.handoffs[0]?.execution?.error).toBeTruthy();
      expect(detail.messages).toEqual([]);
    }
  });

  it("lets the assigning human continue an employee handoff to the next employee, and only that human", async () => {
    const f = fixture();
    const researcher = await createCustomAgent(f.env, "self-hosted", "researcher", {
      name: "Researcher", instructions: "Gather evidence.", harness: "opencode",
      defaultRepoUrl: "https://github.com/example/repo",
    });
    const drafter = await createCustomAgent(f.env, "self-hosted", "drafter", {
      name: "Drafter", instructions: "Draft the brief.", harness: "opencode",
      defaultRepoUrl: "https://github.com/example/repo",
    });
    const room = await json<{ room: { roomId: string } }>(
      await f.send("/rooms", "POST", { title: "Comparison" }),
    );
    const roomId = room.room.roomId;
    expect((await f.send(`/rooms/${roomId}/members`, "POST", { userId: "bob@example.test" }))?.status).toBe(201);
    const researchMember = await json<{ member: { actorId: string } }>(
      await f.send(`/rooms/${roomId}/agents`, "POST", { profileId: researcher.id, profileVersion: researcher.version }),
    );
    const draftMember = await json<{ member: { actorId: string } }>(
      await f.send(`/rooms/${roomId}/agents`, "POST", { profileId: drafter.id, profileVersion: drafter.version }),
    );
    expect((await f.send(`/rooms/${roomId}/handoffs`, "POST", {
      handoffId: "research-handoff",
      taskId: "comparison-task",
      recipientActorId: researchMember.member.actorId,
      budget: 1,
      task: "Collect the evidence.",
    }))?.status).toBe(201);

    // An uninvolved room member cannot continue the chain.
    state.userId = "bob@example.test";
    expect((await f.send(`/rooms/${roomId}/handoffs`, "POST", {
      handoffId: "draft-handoff-denied",
      taskId: "comparison-task",
      parentHandoffId: "research-handoff",
      recipientActorId: draftMember.member.actorId,
      task: "Draft the brief.",
    }))?.status).toBe(404);

    state.userId = "owner@example.test";
    const childRequest = {
      taskId: "comparison-task",
      parentHandoffId: "research-handoff",
      recipientActorId: draftMember.member.actorId,
      task: "Draft the brief from the evidence.",
    };
    const sendChild = (handoffId: string, overrides = {}) =>
      f.send(`/rooms/${roomId}/handoffs`, "POST", { ...childRequest, handoffId, ...overrides });
    expect((await sendChild("draft-handoff", { task: "" }))?.status).toBe(400);
    expect((await sendChild("draft-handoff", { contextMessageIds: ["missing-message"] }))?.status).toBe(409);
    expect(vi.mocked(queueCollaborationRun)).toHaveBeenCalledTimes(1);

    vi.mocked(queueCollaborationRun).mockResolvedValueOnce(Response.json({ error: "Temporarily unavailable" }, { status: 503 }));
    expect((await sendChild("rejected-reservation"))?.status).toBe(503);
    expect((await sendChild("draft-handoff"))?.status).toBe(409);
    const scope = { tenantId: COLLAB_TENANT_ID, workspaceId: COLLAB_WORKSPACE_ID, userId: state.userId };
    expect(await cancelCreatedCollaborationHandoff(f.env, scope, "rejected-reservation", Date.now())).toBe(true);
    expect(await cancelCreatedCollaborationHandoff(f.env, scope, "rejected-reservation", Date.now())).toBe(false);

    // Corrected work uses the one available slot and a duplicate does not spend it again.
    const continued = await json<{
      handoff: {
        handoffId: string; senderActorId: string; recipientActorId: string;
        parentHandoffId: string; rootHandoffId: string; depth: number;
        remainingBudget: number; approvalId: string;
      };
    }>(await sendChild("draft-handoff"));
    expect(continued.handoff).toMatchObject({
      senderActorId: "human:owner@example.test",
      recipientActorId: draftMember.member.actorId,
      parentHandoffId: "research-handoff",
      rootHandoffId: "research-handoff",
      depth: 1,
      remainingBudget: 0,
    });
    expect(continued.handoff.approvalId).toBeTruthy();
    expect(state.queued).toMatchObject({ profileVersion: drafter.version, customAgentId: drafter.id });
    expect((await sendChild("draft-handoff"))?.status).toBe(201);
    expect(await cancelCreatedCollaborationHandoff(f.env, scope, "draft-handoff", Date.now())).toBe(false);
    expect((await sendChild("no-spare-budget"))?.status).toBe(409);
    const roomAfterContinuation = await json<{
      handoffs: Array<{ handoffId: string; remainingBudget: number; currentRootBudget: number }>;
    }>(await f.send(`/rooms/${roomId}`));
    expect(roomAfterContinuation.handoffs).toEqual(expect.arrayContaining([
      expect.objectContaining({ handoffId: "research-handoff", remainingBudget: 1, currentRootBudget: 0 }),
      expect.objectContaining({ handoffId: "draft-handoff", remainingBudget: 0, currentRootBudget: 0 }),
    ]));
  });
});

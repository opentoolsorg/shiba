// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { JSX } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CollaborationView } from "./components/CollaborationView";
import { HarnessSessionPanel } from "./components/HarnessSessionPanel";
import { NotesEditor } from "./components/knowledge/NotesEditor";
import { PersonalExecutionControls } from "./components/PersonalExecutionControls";
import { PersonalExecutionSetup } from "./components/PersonalExecutionSetup";
import { NotificationsPanel } from "./components/notifications/NotificationsPanel";
import { RemoteAccessView } from "./components/RemoteAccessView";
import { RoomApprovalReview } from "./components/RoomApprovalReview";
import { useRoutines } from "./components/RoutinesView";
import { SlackImportSection } from "./components/settings/SlackImportSection";
import { SlackSyncSection } from "./components/settings/SlackSyncSection";
import { TeamsSyncSection } from "./components/settings/TeamsSyncSection";
import { TeamModelSessions } from "./components/TeamModelSessions";
import { TeamWorkspaceView } from "./components/TeamWorkspaceView";
import { UiBlockQuestions } from "./components/UiBlockQuestions";
import { useEmployeeSurfaces } from "./employee-surfaces";
import { PERSONAL_ACTOR, PERSONAL_WORKSPACE, personalFixture } from "./personal-execution-fixtures";
import { POLL_REQUEST_TIMEOUT_MS } from "./polling";
import { useApprovalsState } from "./state/approvals";
import { useNeedsYouSources } from "./state/needs-you";
import { usePendingQuestions } from "./state/pending-questions";
import { useTaskHistory } from "./state/task-history";
import { TEAM_MODEL_ACTOR, TEAM_MODEL_ROOM, TEAM_MODEL_WORKSPACE, teamModelFixture } from "./team-model-fixtures";
import { useTeamWorkItems } from "./team-work-client";
import { useTeamWorkspaceDirectory } from "./team-workspaces-client";

const workspaceId = `ws_${"a".repeat(24)}`;
const roomId = `room_${"b".repeat(24)}`;
const actorId = "owner@example.com";

function Routines(): null {
  useRoutines(true);
  return null;
}

function Directory(): JSX.Element {
  const { workspaces, error } = useTeamWorkspaceDirectory({ actorId, enabled: true });
  return <>{error}{workspaces.map((workspace) => <p key={workspace.workspaceId}>{workspace.name}</p>)}</>;
}

const noop = () => {};
/** Shows the state of a hook that has no view of its own here. */
const stateOf = (useState: () => unknown) => function State(): JSX.Element { return <pre>{JSON.stringify(useState())}</pre>; };
const Questions = stateOf(() => usePendingQuestions(true));
const NeedsYou = stateOf(() => useNeedsYouSources(true, workspaceId, actorId, true));
const Surfaces = stateOf(() => useEmployeeSurfaces(workspaceId));
const Approvals = stateOf(() => useApprovalsState(0, true));
const History = stateOf(() => useTaskHistory({ refreshToken: 0, selectedSessionId: "default", sessionApiAvailable: false, privateDataEnabled: true, mainView: "threads", threadOpening: false, refreshRuns: noop, setNotice: noop }));
const SharedWork = stateOf(() => useTeamWorkItems(actorId, workspaceId, true));

beforeEach(() => {
  vi.useFakeTimers();
  // A socket that never opens leaves a room on its poll.
  vi.stubGlobal("WebSocket", class extends EventTarget { static OPEN = 1; close(): void {} });
  // The real timeout signal runs on a clock that fake timers do not move.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("The request timed out.", "TimeoutError")), ms);
    return controller.signal;
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const views: [string, () => JSX.Element][] = [
  ["/api/computers/harness", () => <HarnessSessionPanel enabled />],
  ["/api/computers", () => <RemoteAccessView />],
  ["/api/automations", () => <Routines />],
  ["/api/slack/sync", () => <SlackSyncSection workspaceId="ws_1" />],
  ["/api/teams/sync", () => <TeamsSyncSection workspaceId="ws_1" />],
  ["/api/workspaces", () => <Directory />],
  [`/api/workspaces/${workspaceId}`, () => <TeamWorkspaceView actorId={actorId} workspaceId={workspaceId} />],
  [`/api/collaboration/rooms/${roomId}`, () => <CollaborationView initialRoomId={roomId} />],
  [`/api/collaboration/rooms/${roomId}/handoffs/handoff-1/approval`, () => <RoomApprovalReview workspaceId={workspaceId} roomId={roomId} handoffId="handoff-1" actorId={actorId} />],
  [`/api/team-model-sessions/state?roomId=${roomId}`, () => <TeamModelSessions workspaceId={workspaceId} roomId={roomId} actorId={actorId} messages={[]} notes={[]} />],
  ["/api/personal-execution/computers", () => <PersonalExecutionSetup workspaceId={workspaceId} actorId={actorId} onSelectionChange={() => {}} />],
  ["/api/personal-execution/harness", () => <PersonalExecutionControls workspaceId={workspaceId} actorId={actorId} />],
  ["/api/needs-you", () => <Questions />],
  ["/api/operational-inbox", () => <NeedsYou />],
  ["/api/custom-agents/surfaces", () => <Surfaces />],
  ["/api/approvals", () => <Approvals />],
  ["/api/tasks?refresh=0", () => <History />],
  ["/api/runs/run-1/ui-blocks", () => <UiBlockQuestions runId="run-1" />],
  [`/api/workspaces/${workspaceId}/work`, () => <SharedWork />],
];

/** Counts the reads of one address. Only the first can get an answer, and the others end when their caller gives up. */
function stubUnansweredReads(path: string, others: Record<string, unknown> = {}, first?: unknown): () => number {
  let reads = 0;
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    if (url !== path) return Promise.resolve(Response.json(others[url] ?? { agents: [], computers: [], grants: [], rooms: [], runs: [] }));
    reads += 1;
    if (first && reads === 1) return Promise.resolve(Response.json(first));
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
  }));
  return () => reads;
}

it.each(views)("reads %s again after a request that never answers", async (path, view) => {
  const reads = stubUnansweredReads(path);
  render(view());
  await act(async () => { await vi.advanceTimersByTimeAsync(POLL_REQUEST_TIMEOUT_MS - 1); });
  expect(reads()).toBe(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(60_001); });
  expect(reads()).toBeGreaterThan(1);
});

it("shows an error when the first workspace read never answers", async () => {
  stubUnansweredReads("/api/workspaces");
  render(<Directory />);
  await act(async () => { await vi.advanceTimersByTimeAsync(POLL_REQUEST_TIMEOUT_MS); });
  expect(screen.queryByText("Workspace directory unavailable.")).not.toBeNull();
});

it("keeps the notifications when the time limit ends an answer in the middle", async () => {
  const kept = { notificationId: "n1", kind: "mention", title: "Ana mentioned you", body: "Hello", createdAt: 1 };
  let reads = 0;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    reads += 1;
    if (reads === 1) return Response.json({ notifications: [kept] });
    return new Response(new ReadableStream({ start(stream) { init?.signal?.addEventListener("abort", () => stream.error(init.signal?.reason)); } }));
  }));
  render(<NotificationsPanel />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  fireEvent.click(screen.getByRole("button", { name: /notifications/i }));
  expect(screen.queryByText("Ana mentioned you")).not.toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(POLL_REQUEST_TIMEOUT_MS); });
  expect(reads).toBe(2);
  expect(screen.queryByText("Ana mentioned you")).not.toBeNull();
  expect(screen.queryByText("Could not load notifications.")).not.toBeNull();
});

it("reads an open room also in a hidden tab, because that read saves an employee's result", async () => {
  const path = `/api/collaboration/rooms/${roomId}`;
  const reads = stubUnansweredReads(path);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  render(<CollaborationView initialRoomId={roomId} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(POLL_REQUEST_TIMEOUT_MS + 5_001); });
  expect(reads()).toBe(2);
});

it("reads personal accounts also in a hidden tab, because an account without a fresh read loses its selection", async () => {
  const reads = stubUnansweredReads("/api/personal-execution/computers");
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  render(<PersonalExecutionSetup workspaceId={workspaceId} actorId={actorId} onSelectionChange={() => {}} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(POLL_REQUEST_TIMEOUT_MS + 5_001); });
  expect(reads()).toBe(2);
});

const readsWhileHidden = [`/api/collaboration/rooms/${roomId}`, "/api/personal-execution/computers"];
it.each(views.filter(([path]) => !readsWhileHidden.includes(path)))("does not read %s in a hidden tab, and reads it once on return", async (path, view) => {
  const reads = stubUnansweredReads(path);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  render(view());
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  visibility.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  await act(async () => { await vi.advanceTimersByTimeAsync(POLL_REQUEST_TIMEOUT_MS + 60_000); });
  expect(reads()).toBe(1);
  visibility.mockReturnValue("visible");
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
  });
  expect(reads()).toBe(2);
});

const membership = { workspaceId, userId: actorId, role: "owner", version: 1, joinedAt: 1 };
const workspace = { workspaceId, name: "Acme team", version: 1, createdAt: 1, membership, members: [membership], invitations: [] };
const personal = personalFixture();
const permission = { requestId: "permission-1", kind: "tool", title: "Read a file", detail: "Read README.md.", createdAt: 1, actionHash: "a".repeat(64), expiresAt: 2, reviewIncomplete: false };
const run = { sandboxId: "run-1", events: [], diff: "", grantVersion: 2, machineRevision: 3, canAllow: true, canDeny: true, canInterrupt: true, approvals: [permission] };
/** The address, the view, its first answer, and a text that shows only with that answer. */
const answered: [string, () => JSX.Element, unknown, string | RegExp][] = [
  ["/api/workspaces", () => <Directory />, { workspaces: [workspace] }, "Acme team"],
  [`/api/workspaces/${workspaceId}`, () => <TeamWorkspaceView actorId={actorId} workspaceId={workspaceId} />, { workspace }, "Acme team"],
  [`/api/team-model-sessions/state?roomId=${TEAM_MODEL_ROOM}`, () => <TeamModelSessions workspaceId={TEAM_MODEL_WORKSPACE} roomId={TEAM_MODEL_ROOM} actorId={TEAM_MODEL_ACTOR} messages={[]} notes={[]} />, teamModelFixture().state, "My text-session funding grant"],
  ["/api/personal-execution/computers", () => <PersonalExecutionSetup workspaceId={PERSONAL_WORKSPACE} actorId={PERSONAL_ACTOR} onSelectionChange={() => {}} />, { computers: [personal.computer] }, "Personal account grant for this room task"],
  ["/api/personal-execution/harness", () => <PersonalExecutionControls workspaceId={PERSONAL_WORKSPACE} actorId={PERSONAL_ACTOR} />, { runs: [run] }, "Allow this request"],
  [`/api/workspaces/${workspaceId}/work`, () => <SharedWork />, { workspaceId, tasks: [{ id: "task-1", workspaceId, title: "Plan the launch", status: "todo", updatedAt: 1 }] }, /Plan the launch/],
];

it.each(answered)("keeps the answer of %s when a later read never answers", async (path, view, answer, text) => {
  const reads = stubUnansweredReads(path, { "/api/personal-execution/grants": { grants: [personal.grant] } }, answer);
  render(view());
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.queryAllByText(text)).not.toHaveLength(0);
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000 + POLL_REQUEST_TIMEOUT_MS); });
  expect(reads()).toBeGreaterThan(1);
  expect(screen.queryAllByText(text)).not.toHaveLength(0);
});

it("reads the notes again one at a time, and not in a hidden tab", async () => {
  const reads = stubUnansweredReads("/api/notes?scope=personal", {}, { notes: [] });
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  render(<NotesEditor />);
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000 + POLL_REQUEST_TIMEOUT_MS - 1); });
  expect(reads()).toBe(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(5_001); });
  expect(reads()).toBe(3);
  visibility.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  await act(async () => { await vi.advanceTimersByTimeAsync(POLL_REQUEST_TIMEOUT_MS + 60_000); });
  expect(reads()).toBe(3);
});

it("follows a Slack import with one read at a time", async () => {
  const job = { jobId: "job-1", status: "running", importedCount: 0 };
  const reads = stubUnansweredReads("/api/slack-import/job-1", {
    "/api/collaboration/rooms": { rooms: [{ roomId, title: "Launch" }] },
    "/api/slack-import": { job },
  });
  render(<SlackImportSection workspaceId={workspaceId} />);
  await act(async () => {});
  fireEvent.change(screen.getByLabelText("Slack team ID"), { target: { value: "T1" } });
  fireEvent.change(screen.getByLabelText("Slack channel ID"), { target: { value: "C1" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Start Slack import" })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(3_000 + POLL_REQUEST_TIMEOUT_MS - 1); });
  expect(reads()).toBe(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(3_001); });
  expect(reads()).toBe(2);
});

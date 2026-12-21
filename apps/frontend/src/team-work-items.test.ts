import { expect, it } from "vitest";
import { selectTeamWorkItems, type TeamWorkItem, teamWorkNeedsYouReason, teamWorkViewerMayComplete } from "./team-work-items";

const ws = "ws_a";
const item = (id: string, over: Partial<TeamWorkItem> = {}): TeamWorkItem => ({
  id,
  workspaceId: ws,
  roomId: "r",
  roomTitle: "R",
  title: id,
  assigneeKind: "human",
  status: "queued",
  updatedAt: 1,
  ...over,
});

const rows = [
  item("mine", { assigneeActorId: "human:me", updatedAt: 2 }),
  item("approve", { status: "needs-approval", approvalRequired: true, viewerCanApprove: true }),
  item("cannot-approve", {
    status: "needs-approval",
    approvalRequired: true,
    viewerCanApprove: false,
  }),
  item("agent", { assigneeKind: "agent", assigneeActorId: "human:me", updatedAt: 3 }),
  item("other-ws", { workspaceId: "ws_b", updatedAt: 9 }),
];

it("drops other workspaces and sorts newest first with a stable id tiebreak", () => {
  expect(selectTeamWorkItems(rows, ws, "all").map((t) => t.id)).toEqual([
    "agent",
    "mine",
    "approve",
    "cannot-approve",
  ]);
});

it("filters to human tasks assigned to the viewer", () => {
  expect(selectTeamWorkItems(rows, ws, "assigned", "human:me").map((t) => t.id)).toEqual(["mine"]);
  expect(selectTeamWorkItems(rows, ws, "assigned")).toEqual([]);
});

it("needs-you only includes approvals the server says the viewer may grant", () => {
  expect(selectTeamWorkItems(rows, ws, "needs-you").map((t) => t.id)).toEqual(["approve"]);
});

const reviewRows = [
  item("review-mine", { status: "in-review", reviewerId: "human:me" }),
  item("review-theirs", { status: "in-review", reviewerId: "human:you" }),
  item("review-done", { status: "done", reviewerId: "human:me" }),
  item("blocked-owned", { status: "in-progress", blocked: true, ownerId: "human:me" }),
  item("blocked-reviewed", { status: "in-review", blocked: true, ownerId: "human:you", reviewerId: "human:me" }),
  item("blocked-theirs", { status: "in-progress", blocked: true, ownerId: "human:you", reviewerId: "human:you" }),
  item("blocked-closed", { status: "cancelled", blocked: true, ownerId: "human:me" }),
  item("unblocked-owned", { status: "in-progress", ownerId: "human:me" }),
  item("proposal-mine", { status: "proposed", reviewerId: "human:me" }),
  item("proposal-theirs", { status: "proposed", reviewerId: "human:you" }),
  item("proposal-done", { status: "done", reviewerId: "human:me" }),
];

it("needs-you lists in-review tasks the viewer reviews and blocked tasks they own or review", () => {
  expect(selectTeamWorkItems(reviewRows, ws, "needs-you", "human:me").map((t) => t.id).sort()).toEqual([
    "blocked-owned",
    "blocked-reviewed",
    "proposal-mine",
    "review-mine",
  ]);
  expect(selectTeamWorkItems(reviewRows, ws, "needs-you")).toEqual([]);
});

it("names why a task needs the viewer", () => {
  const reason = (id: string) => teamWorkNeedsYouReason(reviewRows.find((t) => t.id === id)!, "human:me");
  expect(reason("review-mine")).toBe("review");
  expect(reason("proposal-mine")).toBe("proposal");
  expect(reason("proposal-theirs")).toBeNull();
  expect(reason("blocked-owned")).toBe("blocked");
  expect(reason("blocked-reviewed")).toBe("review");
  expect(reason("review-theirs")).toBeNull();
  expect(teamWorkNeedsYouReason(rows[1]!, "human:me")).toBe("approval");
});


it("assigned-to-me includes owned and reviewed work", () => {
  const assigned = [
    item("owned", { ownerId: "human:me", assigneeActorId: undefined }),
    item("reviewed", { reviewerId: "human:me", assigneeActorId: undefined }),
    item("other", { ownerId: "human:you", reviewerId: "human:you", assigneeActorId: undefined }),
  ];
  expect(selectTeamWorkItems(assigned, ws, "assigned", "human:me").map((t) => t.id).sort()).toEqual(["owned", "reviewed"]);
});

it("uses the human creator as the review fallback", () => {
  const created = item("created", { status: "in-review", createdBy: "human:me" });
  const agentCreated = item("agent-created", { status: "in-review", createdBy: "agent:coder" });
  expect(teamWorkNeedsYouReason(created, "human:me")).toBe("review");
  expect(teamWorkNeedsYouReason(agentCreated, "human:me")).toBeNull();
});

it("lets only a reviewer or workspace admin complete a reviewed task", () => {
  const reviewed = item("r", { reviewerId: "human:you" });
  expect(teamWorkViewerMayComplete(item("free"), "human:me")).toBe(true);
  expect(teamWorkViewerMayComplete(reviewed, "human:me")).toBe(false);
  expect(teamWorkViewerMayComplete(reviewed)).toBe(false);
  expect(teamWorkViewerMayComplete(reviewed, "human:you")).toBe(true);
  expect(teamWorkViewerMayComplete({ ...reviewed, viewerIsAdmin: true }, "human:me")).toBe(true);
  expect(teamWorkViewerMayComplete({ ...reviewed, viewerIsAdmin: false }, "human:me")).toBe(false);
});

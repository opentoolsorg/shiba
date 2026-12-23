/** A membership-authorized projection of shared handoffs, never personal history. */
export interface TeamWorkItem {
  id: string;
  workspaceId: string;
  roomId: string;
  roomTitle: string;
  title: string;
  assigneeUserId?: string;
  assigneeActorId?: string;
  assigneeKind: "human" | "agent";
  assigneeName?: string;
  status:
    | "proposed"
    | "backlog"
    | "todo"
    | "in-progress"
    | "in-review"
    | "done"
    | "queued"
    | "needs-approval"
    | "running"
    | "completed"
    | "blocked"
    | "cancelled"
    | "unknown";
  updatedAt: number;
  version?: number;
  /** Persistent board/list ordering within a planning status. */
  rank?: number;
  createdAt?: number;
  runId?: string;
  approvalRequired?: boolean;
  /** Current-viewer permission projected by the server; this UI never decides approvals. */
  viewerCanApprove?: boolean;
  /** False when the authorized source or result is no longer available. */
  resultAvailable?: boolean;
  priority?: TeamWorkPriority;
  ownerId?: string;
  reviewerId?: string;
  startDate?: string;
  endDate?: string;
  parentId?: string;
  blocked?: boolean;
  objective?: string;
  waitingOn?: string[];
  context?: string[];
  doneWhen?: string[];
  activity?: TeamWorkActivity[];
  archived?: boolean;
  /** Server projection: the viewer is a workspace owner or admin. */
  viewerIsAdmin?: boolean;
  /** Agent/human actor that created the stored task. */
  createdBy?: string;
  /** Why an agent proposed the task; kept after approval so the history stays readable. */
  proposalReason?: string;
  proposalConversationId?: string;
  /** Server projection: the owner is an employee this viewer may chat with. Never inferred client-side. */
  ownerConversation?: { ownerId: string; employeeId: string };
}

export type TeamWorkPriority = "none" | "low" | "medium" | "high" | "urgent";

export interface TeamWorkReviewerCandidate { id: string; name: string }

export interface TeamWorkActivity {
  id: string;
  at: number;
  actorId?: string;
  kind: "comment" | "change" | "created";
  text: string;
}

export type TeamWorkFilter = "all" | "assigned" | "needs-you";

/** Work that was handed over in a chat. It lives in that chat, and the Work routes refuse every change of it. */
export function isRoomTask(task: Pick<TeamWorkItem, "roomId">): boolean {
  return Boolean(task.roomId);
}

export function isTeamWorkAssignedToViewer(task: TeamWorkItem, currentActorId?: string): boolean {
  return Boolean(
    currentActorId && (
      task.ownerId === currentActorId ||
      task.reviewerId === currentActorId ||
      (task.assigneeKind === "human" && task.assigneeActorId === currentActorId)
    ),
  );
}

export function teamWorkNeedsViewer(task: TeamWorkItem): boolean {
  return (
    task.status === "needs-approval" &&
    task.approvalRequired === true &&
    task.viewerCanApprove === true
  );
}

/** Mirrors the server rule: a reviewed task is marked done only by its reviewer or a workspace admin. */
export function teamWorkViewerMayComplete(task: TeamWorkItem, currentActorId?: string): boolean {
  return !task.reviewerId || task.viewerIsAdmin === true || task.reviewerId === currentActorId;
}

/** The employee to open, only while the owner still matches what the server authorized. */
export function teamWorkOwnerConversationEmployeeId(task: TeamWorkItem): string | null {
  const link = task.ownerConversation;
  return link && task.ownerId === link.ownerId ? link.employeeId : null;
}

const NOT_STARTED: ReadonlySet<TeamWorkItem["status"]> = new Set(["backlog", "todo", "in-progress"]);

/** A saved task that belongs to an AI employee. The owner is only a name on it: no code starts the employee, whatever its planning status says. */
export function teamWorkWaitsForAsk(task: TeamWorkItem): boolean {
  return !task.roomId && !task.runId && !task.archived && NOT_STARTED.has(task.status) &&
    Boolean((task.ownerId ?? task.assigneeActorId)?.startsWith("agent:"));
}

export type TeamWorkNeedsReason = "approval" | "proposal" | "review" | "blocked";

/** Treat the human creator as the reviewer when no explicit reviewer was chosen. */
export function teamWorkReviewerActor(task: Pick<TeamWorkItem, "reviewerId" | "createdBy">): string | undefined {
  return task.reviewerId ?? (task.createdBy?.startsWith("human:") ? task.createdBy : undefined);
}

const isOpenTask = (task: TeamWorkItem) => task.status !== "done" && task.status !== "completed" && task.status !== "cancelled";

/** Why a task is on the viewer's Needs you list, or null when it is not. */
export function teamWorkNeedsYouReason(task: TeamWorkItem, currentActorId?: string): TeamWorkNeedsReason | null {
  if (teamWorkNeedsViewer(task)) return "approval";
  if (!currentActorId || !isOpenTask(task)) return null;
  const reviewer = teamWorkReviewerActor(task);
  if (task.status === "proposed" && reviewer === currentActorId) return "proposal";
  if (task.status === "in-review" && reviewer === currentActorId) return "review";
  if (task.blocked === true && (task.ownerId === currentActorId || reviewer === currentActorId)) return "blocked";
  return null;
}

/** Reject stale workspace rows before rendering, including during navigation fetches. */
export function selectTeamWorkItems(
  items: readonly TeamWorkItem[],
  workspaceId: string,
  filter: TeamWorkFilter,
  currentActorId?: string,
): TeamWorkItem[] {
  return items
    .filter(
      (task) =>
        task.workspaceId === workspaceId &&
        (filter === "assigned"
          ? isTeamWorkAssignedToViewer(task, currentActorId)
          : filter === "needs-you"
            ? teamWorkNeedsYouReason(task, currentActorId) !== null
            : true),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
}

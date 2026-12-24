import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkspaceEvent, WorkspaceTaskPatch } from "@shiba/shared";
import { createCompletionDrivenPoll, documentVisibilityPause, POLL_REQUEST_TIMEOUT_MS, readErrorText } from "./polling";
import { useWorkspaceEvents } from "./state/workspace-events";
import type { TeamWorkItem, TeamWorkReviewerCandidate } from "./team-work-items";
import { isTemporaryFailure, teamWorkspaceHeaders, teamWorkspaceRequest, TeamWorkspaceRequestError } from "./team-workspaces-client";

interface State {
  key: string;
  tasks: TeamWorkItem[];
  reviewerCandidates: TeamWorkReviewerCandidate[];
  viewerIsAdmin?: boolean;
  readRevision: number;
  loading: boolean;
  error: string | null;
  /** The last read failed for a moment, so `tasks` is the answer before it. */
  stale: boolean;
  truncated: boolean;
}
const EMPTY: State = { key: "", tasks: [], reviewerCandidates: [], readRevision: 0, loading: false, error: null, stale: false, truncated: false };

function taskPatch(event: WorkspaceEvent, workspaceId: string): WorkspaceTaskPatch | null {
  if (event.workspaceId !== workspaceId || !["task.created", "task.updated"].includes(event.kind)) return null;
  const patch = event.payload?.task as WorkspaceTaskPatch | undefined;
  if (!patch || patch.id !== event.entityId || patch.workspaceId !== workspaceId || typeof patch.title !== "string" ||
    !["proposed", "backlog", "todo", "in-progress", "in-review", "done", "cancelled"].includes(patch.status) ||
    !Number.isFinite(patch.updatedAt) || !Number.isSafeInteger(patch.version)) return null;
  return patch;
}

/** Merge board metadata without replacing already-fetched task details. */
function patchTeamWorkItems(items: TeamWorkItem[], patch: WorkspaceTaskPatch, viewerIsAdmin: boolean | undefined): TeamWorkItem[] {
  const previous = items.find((item) => item.id === patch.id);
  if (previous && (previous.updatedAt > patch.updatedAt || (previous.version ?? 0) >= patch.version)) return items;
  if (patch.archived) return items.filter((item) => item.id !== patch.id);
  const next: TeamWorkItem = {
    ...previous, id: patch.id, workspaceId: patch.workspaceId, roomId: previous?.roomId ?? "", roomTitle: previous?.roomTitle ?? "",
    title: patch.title, status: patch.status, priority: patch.priority, blocked: patch.blocked,
    archived: patch.archived, updatedAt: patch.updatedAt, rank: patch.rank,
    ownerId: patch.ownerId ?? undefined, reviewerId: patch.reviewerId ?? undefined,
    startDate: patch.startDate ?? undefined, endDate: patch.endDate ?? undefined, parentId: patch.parentId ?? undefined,
    assigneeActorId: patch.ownerId ?? undefined,
    assigneeKind: patch.ownerId?.startsWith("agent:") ? "agent" : "human",
    assigneeUserId: patch.ownerId?.startsWith("human:") ? patch.ownerId.slice(6) : undefined,
    createdBy: patch.createdBy ?? previous?.createdBy,
    proposalReason: patch.proposalReason ?? previous?.proposalReason,
    proposalConversationId: patch.proposalConversationId ?? previous?.proposalConversationId,
    viewerCanApprove: false,
    viewerIsAdmin: viewerIsAdmin ?? previous?.viewerIsAdmin,
  };
  return [...items.filter((item) => item.id !== patch.id), next].sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
}

/** Shared work is fetched independently from the user's private run registry. */
export function useTeamWorkItems(
  actorId: string | null,
  workspaceId: string,
  enabled: boolean,
  liveEventsConnected = false,
) {
  const key = enabled && actorId && workspaceId ? JSON.stringify([actorId, workspaceId]) : "";
  const current = useRef(key); current.current = key;
  const [state, setState] = useState<State>(EMPTY);
  const loadRef = useRef<() => Promise<void>>(async () => {});
  const accessDenied = useRef(false);
  const buffered = useRef({ key, patches: new Map<string, WorkspaceTaskPatch>() });
  if (buffered.current.key !== key) { buffered.current = { key, patches: new Map() }; accessDenied.current = false; }
  const connected = useWorkspaceEvents({
    workspaceId, enabled: Boolean(key),
    onReconnect: () => { void loadRef.current(); },
    onEvent: (event) => {
      const patch = taskPatch(event, workspaceId);
      if (!key || !patch || accessDenied.current) return;
      const previous = buffered.current.patches.get(patch.id);
      if (previous && previous.version >= patch.version) return;
      buffered.current.patches.set(patch.id, patch);
      setState((state) => state.key !== key ? state : { ...state, tasks: patchTeamWorkItems(state.tasks, patch, state.viewerIsAdmin) });
    },
  });
  const live = useRef(connected || liveEventsConnected); live.current = connected || liveEventsConnected;
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    let denied = false;
    let generation = 0;
    let lastLoadAt = 0;
    let openReads = 0;
    const load = async () => {
      if (denied || current.current !== key || controller.signal.aborted) return;
      const requestGeneration = ++generation;
      lastLoadAt = Date.now();
      openReads += 1;
      try {
        const body = await teamWorkspaceRequest<{
          workspaceId: string; tasks: TeamWorkItem[]; truncated: boolean;
          reviewerCandidates?: TeamWorkReviewerCandidate[]; viewerIsAdmin?: boolean;
        }>(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/work`,
          { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS)]), headers: teamWorkspaceHeaders(workspaceId) },
        );
        if (body.workspaceId !== workspaceId || !Array.isArray(body.tasks)) throw new Error("Invalid shared work response.");
        if (current.current === key && !controller.signal.aborted && requestGeneration === generation) {
          let tasks = body.tasks.filter(item => item.workspaceId === workspaceId);
          const viewerIsAdmin = body.viewerIsAdmin === true;
          for (const patch of buffered.current.patches.values()) tasks = patchTeamWorkItems(tasks, patch, viewerIsAdmin);
          setState((state) => ({
            key, tasks, viewerIsAdmin, readRevision: state.readRevision + 1, loading: false, error: null, stale: false,
            truncated: body.truncated === true, reviewerCandidates: body.reviewerCandidates ?? [],
          }));
        }
      } catch (error) {
        if (requestGeneration === generation && error instanceof TeamWorkspaceRequestError && [401, 403, 404].includes(error.status)) {
          denied = true; accessDenied.current = true; poll.stop();
        }
        if (current.current === key && !controller.signal.aborted && requestGeneration === generation) {
          setState((state) => {
            if (state.key === key && !state.error && isTemporaryFailure(error)) return { ...state, stale: true };
            return { ...EMPTY, key, readRevision: state.readRevision, error: readErrorText(error, "Shared work is unavailable.") };
          });
        }
      } finally {
        openReads -= 1;
      }
    };
    // A live socket sends the changes itself. Without one, a read waits until the last one, also a manual one, is 5 seconds old
    // and has its answer: a newer read would drop that answer.
    const poll = createCompletionDrivenPoll({
      intervalMs: 5000,
      pause: documentVisibilityPause(),
      load: () => { if (!openReads && Date.now() - lastLoadAt >= (live.current ? 120_000 : 5000)) return load(); },
    });
    loadRef.current = load;
    // The first read also runs in a hidden tab, so the work is there when the person returns.
    poll.refresh();
    return () => { controller.abort(); poll.stop(); loadRef.current = async () => {}; };
  }, [key, workspaceId]);
  const reload = useCallback(() => loadRef.current(), []);
  return {
    ...(state.key === key && key ? state : { ...EMPTY, loading: Boolean(key) }),
    reload,
  };
}

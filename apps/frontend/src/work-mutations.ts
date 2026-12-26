/** Writable Work API. Each mutation applies optimistically and resolves to the server task, or null on failure
 *  (rolled back, `mutationError` set). `error` is reserved for list and access failures.
 *  Endpoints: POST /api/workspaces/:id/work {title, ...patch}; PATCH .../work/:taskId {patch};
 *  POST .../:taskId/archive; POST .../:taskId/comments {text};
 *  POST .../:taskId/decision {decision: "approve"} | {decision: "send-back", reason} (reviewer or admin only). All respond {task}.
 *  `tasks` merges server rows with local changes and excludes archived rows. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTeamWorkItems } from "./team-work-client";
import type { TeamWorkItem } from "./team-work-items";
import { teamWorkspaceHeaders, teamWorkspaceRequest } from "./team-workspaces-client";

type ClearableWorkField = "startDate" | "endDate" | "parentId" | "objective";
type ClearableWorkPatch = { [K in ClearableWorkField]?: TeamWorkItem[K] | null };
export type WorkTaskPatch = { reviewerId?: TeamWorkItem["reviewerId"] | null; ownerId?: TeamWorkItem["ownerId"] | null } & ClearableWorkPatch & Partial<
  Pick<
    TeamWorkItem,
    | "title"
    | "status"
    | "priority"
    | "blocked"
    | "waitingOn"
    | "context"
    | "doneWhen"
  >
> & { afterId?: string | null; beforeId?: string | null };

function applyTaskPatch(task: TeamWorkItem, { reviewerId, ownerId, startDate, endDate, parentId, objective, afterId: _afterId, beforeId: _beforeId, ...patch }: WorkTaskPatch): TeamWorkItem {
  return {
    ...task,
    ...patch,
    reviewerId: reviewerId === undefined ? task.reviewerId : reviewerId ?? undefined,
    ownerId: ownerId === undefined ? task.ownerId : ownerId ?? undefined,
    startDate: startDate === undefined ? task.startDate : startDate ?? undefined,
    endDate: endDate === undefined ? task.endDate : endDate ?? undefined,
    parentId: parentId === undefined ? task.parentId : parentId ?? undefined,
    objective: objective === undefined ? task.objective : objective ?? undefined,
  };
}


const MOVE_RANK_STEP = 1024;
const orderValue = (task: TeamWorkItem) => task.rank ?? task.createdAt ?? task.updatedAt ?? 0;

/** Mirrors the server's neighbour calculation closely enough to keep a dragged card in place while the write is in flight. */
function optimisticMoveRank(tasks: readonly TeamWorkItem[], id: string, patch: WorkTaskPatch, current: TeamWorkItem): number | undefined {
  const targetStatus = patch.status ?? current.status;
  const moveRequested = patch.afterId !== undefined || patch.beforeId !== undefined;
  const statusChanged = patch.status !== undefined && patch.status !== current.status;
  if (!moveRequested && !statusChanged) return undefined;
  const column = tasks
    .filter((task) => task.id !== id && task.status === targetStatus)
    .sort((a, b) => orderValue(a) - orderValue(b) || a.id.localeCompare(b.id));
  const after = patch.afterId ? column.find((task) => task.id === patch.afterId) : undefined;
  const before = patch.beforeId ? column.find((task) => task.id === patch.beforeId) : undefined;
  if (!after && !before) return (column.at(-1) ? orderValue(column.at(-1)!) : 0) + MOVE_RANK_STEP;
  if (after && !before) return orderValue(after) + MOVE_RANK_STEP;
  if (!after && before) return orderValue(before) - MOVE_RANK_STEP;
  return orderValue(after!) + (orderValue(before!) - orderValue(after!)) / 2;
}

/** Whether a read has everything that the saved row has. A live event raises `updatedAt` but not `version`, because it carries no details such as the activity. */
export const readHas = (read: TeamWorkItem, saved: TeamWorkItem) =>
  saved.version === undefined ? read.updatedAt >= saved.updatedAt : (read.version ?? 0) >= saved.version;

/** The details of the saved row, with the board fields of a live event that is newer. */
export function withSavedDetails(shown: TeamWorkItem, saved: TeamWorkItem): TeamWorkItem {
  if (shown.updatedAt <= saved.updatedAt) return { ...shown, ...saved };
  const { version, objective, waitingOn, context, doneWhen, activity } = saved;
  return { ...shown, version, objective, waitingOn, context, doneWhen, activity };
}

const base = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}/work`;
const send = async (workspaceId: string, path: string, method: string, body: unknown) => {
  const { task } = await teamWorkspaceRequest<{ task: TeamWorkItem }>(
    `${base(workspaceId)}${path}`,
    {
      method,
      headers: teamWorkspaceHeaders(workspaceId),
      body: JSON.stringify(body),
    },
  );
  if (!task || task.workspaceId !== workspaceId) throw new Error("Invalid work response.");
  return task;
};
export const createTaskRequest = (ws: string, title: string, patch: WorkTaskPatch = {}) =>
  send(ws, "", "POST", { title, ...patch });
export const updateTaskRequest = (ws: string, id: string, patch: WorkTaskPatch, expectedVersion?: number) =>
  send(ws, `/${encodeURIComponent(id)}`, "PATCH", { patch, ...(expectedVersion === undefined ? {} : { expectedVersion }) });
export const archiveTaskRequest = (ws: string, id: string) =>
  send(ws, `/${encodeURIComponent(id)}/archive`, "POST", {});
export type TaskReviewDecision = { decision: "approve" } | { decision: "send-back"; reason: string };
export const decideTaskReviewRequest = (ws: string, id: string, decision: TaskReviewDecision, expectedVersion?: number) =>
  send(ws, `/${encodeURIComponent(id)}/decision`, "POST", { ...decision, expectedVersion });
export const addCommentRequest = (ws: string, id: string, text: string) =>
  send(ws, `/${encodeURIComponent(id)}/comments`, "POST", { text });

export function useWorkTasks(actorId: string | null, workspaceId: string, enabled: boolean) {
  const polled = useTeamWorkItems(actorId, workspaceId, enabled);
  const [optimistic, setOptimistic] = useState<{ scope: string; items: Record<string, TeamWorkItem> }>({
    scope: "",
    items: {},
  });
  const [refusal, setRefusal] = useState<{ scope: string; readRevision: number; message: string } | null>(null);
  const readRevision = useRef(polled.readRevision);
  readRevision.current = polled.readRevision;
  const scope = `${actorId}|${workspaceId}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const items = optimistic.scope === scope ? optimistic.items : {};
  const itemsRef = useRef(items);
  itemsRef.current = items;
  // In-flight ids keep their optimistic row even if an older poll lands meanwhile.
  const inFlight = useRef(new Map<string, number>());
  const seq = useRef(0);

  /** `owner` is the scope that the change started in. An answer that comes after a switch never lands in the next workspace. */
  const put = useCallback(
    (task: TeamWorkItem | null, id: string, owner: string) =>
      setOptimistic((prev) => {
        if (prev.scope !== owner && scopeRef.current !== owner) return prev;
        const next = { ...(prev.scope === owner ? prev.items : {}) };
        if (task) next[id] = task;
        else delete next[id];
        return { scope: owner, items: next };
      }),
    [],
  );

  // Drop confirmed optimistic rows once a read has them, or once their task has left the list.
  const listed = useRef(polled.tasks);
  useEffect(() => {
    const before = listed.current;
    listed.current = polled.tasks;
    const caughtUp = Object.values(items).filter((o) => {
      if (inFlight.current.has(o.id)) return false;
      const read = polled.tasks.find((p) => p.id === o.id);
      return read ? readHas(read, o) : before.some((p) => p.id === o.id);
    });
    if (caughtUp.length)
      setOptimistic((prev) => {
        const next = { ...prev.items };
        for (const o of caughtUp) delete next[o.id];
        return { scope: prev.scope, items: next };
      });
  }, [polled.tasks, items]);

  const merged = useMemo(() => {
    if (polled.error) return [];
    const byId = new Map(polled.tasks.map((t) => [t.id, t]));
    for (const o of Object.values(items)) {
      const shown = byId.get(o.id);
      byId.set(o.id, shown && !inFlight.current.has(o.id) ? withSavedDetails(shown, o) : { ...shown, ...o });
    }
    return [...byId.values()].filter((t) => !t.archived);
  }, [polled.tasks, polled.error, items]);
  const mergedRef = useRef(merged);
  mergedRef.current = merged;

  const run = useCallback(
    async (
      id: string,
      optimistic: ((current: TeamWorkItem) => TeamWorkItem) | TeamWorkItem,
      call: () => Promise<TeamWorkItem>,
    ) => {
      const before = itemsRef.current[id];
      const current = mergedRef.current.find((t) => t.id === id);
      const myScope = scopeRef.current;
      const track = (delta: number) => {
        const n = (inFlight.current.get(id) ?? 0) + delta;
        if (n > 0) inFlight.current.set(id, n);
        else inFlight.current.delete(id);
      };
      setRefusal(null);
      if (typeof optimistic !== "function") put(optimistic, id, myScope);
      else if (current) put(optimistic(current), id, myScope);
      track(1);
      try {
        const task = await call();
        put(task, id, myScope);
        return task;
      } catch (error) {
        put(before ?? null, id, myScope);
        if (scopeRef.current === myScope) {
          setRefusal({ scope: myScope, readRevision: readRevision.current, message: error instanceof Error ? error.message : "Could not save the change." });
        }
        return null;
      } finally {
        track(-1);
      }
    },
    [put],
  );

  const create = useCallback(
    async (title: string, patch: WorkTaskPatch = {}) => {
      const id = `pending-${++seq.current}`;
      const owner = scopeRef.current;
      const draft = applyTaskPatch({
        id,
        workspaceId,
        roomId: "",
        roomTitle: "",
        title,
        assigneeKind: patch.ownerId?.startsWith("agent:") ? "agent" : "human",
        assigneeActorId: patch.ownerId ?? undefined,
        status: patch.status ?? "todo",
        updatedAt: Date.now(),
        createdAt: Date.now(),
      }, patch);
      const task = await run(id, draft, () => createTaskRequest(workspaceId, title, patch));
      if (task) {
        put(null, id, owner);
        put(task, task.id, owner);
      }
      return task;
    },
    [workspaceId, run, put],
  );
  const update = useCallback(
    (id: string, patch: WorkTaskPatch, expectedVersion?: number) =>
      run(
        id,
        (t) => {
          const updated = applyTaskPatch(t, patch);
          const rank = optimisticMoveRank(mergedRef.current, id, patch, t);
          return rank === undefined ? updated : { ...updated, rank };
        },
        () => updateTaskRequest(workspaceId, id, patch, expectedVersion),
      ),
    [workspaceId, run],
  );
  const archive = useCallback(
    (id: string) =>
      run(
        id,
        (t) => ({ ...t, archived: true }),
        () => archiveTaskRequest(workspaceId, id),
      ),
    [workspaceId, run],
  );
  const comment = useCallback(
    (id: string, text: string) =>
      run(
        id,
        (t) => ({
          ...t,
          activity: [
            ...(t.activity ?? []),
            {
              id: `pending-${++seq.current}`,
              at: Date.now(),
              actorId: actorId ?? undefined,
              kind: "comment",
              text,
            },
          ],
        }),
        () => addCommentRequest(workspaceId, id, text),
      ),
    [workspaceId, actorId, run],
  );
  const dismissError = useCallback(() => setRefusal(null), []);

  return {
    ...polled,
    tasks: merged,
    mutationError: refusal?.scope === scope && refusal.readRevision === polled.readRevision ? refusal.message : null,
    dismissError,
    create,
    update,
    archive,
    comment,
  };
}

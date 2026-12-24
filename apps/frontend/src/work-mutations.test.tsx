// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { WorkspaceTaskPatch } from "@shiba/shared";
import type { UseWorkspaceEventsOptions } from "./state/workspace-events";
import type { TeamWorkActivity, TeamWorkItem } from "./team-work-items";
import { useWorkTasks } from "./work-mutations";

const live = vi.hoisted(() => ({ options: null as UseWorkspaceEventsOptions | null }));
vi.mock("./state/workspace-events", () => ({ useWorkspaceEvents: (options: UseWorkspaceEventsOptions) => {
  live.options = options; return true;
} }));

const ws = `ws_${"a".repeat(24)}`;
const row = (over: Partial<TeamWorkItem> = {}) => ({
  workspaceId: ws,
  id: "t1",
  roomId: "r",
  roomTitle: "R",
  title: "One",
  assigneeKind: "human",
  status: "queued",
  updatedAt: 1,
  ...over,
});
const ok = (body: unknown) => Response.json(body);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stub(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const f = vi.fn((url: string, init?: RequestInit) => {
    if (!init?.method || init.method === "GET")
      return Promise.resolve(ok({ workspaceId: ws, tasks: [row()] }));
    return Promise.resolve(handler(url, init));
  });
  vi.stubGlobal("fetch", f);
  return f;
}

it("optimistically updates, then keeps the server row", async () => {
  const f = stub(() => ok({ task: row({ status: "completed", updatedAt: 5 }) }));
  const { result } = renderHook(() => useWorkTasks("a@x.co", ws, true));
  await waitFor(() => expect(result.current.tasks).toHaveLength(1));
  await act(async () => {
    await result.current.update("t1", { status: "completed" });
  });
  expect(result.current.tasks[0]?.status).toBe("completed");
  const call = f.mock.calls.find((c) => c[1]?.method === "PATCH");
  expect(call?.[0]).toContain("/work/t1");
  expect(JSON.parse(call?.[1]?.body as string)).toEqual({ patch: { status: "completed" } });
});

it("rolls back and surfaces the error when update fails", async () => {
  stub(() => Response.json({ error: "nope" }, { status: 400 }));
  const { result } = renderHook(() => useWorkTasks("a@x.co", ws, true));
  await waitFor(() => expect(result.current.tasks).toHaveLength(1));
  let out: unknown;
  await act(async () => {
    out = await result.current.update("t1", { status: "completed" });
  });
  expect(out).toBeNull();
  expect(result.current.tasks[0]?.status).toBe("queued");
  expect(result.current.error).toBeNull();
  expect(result.current.mutationError).toBe("nope");
  await act(async () => { await result.current.reload(); });
  expect(result.current.mutationError).toBeNull();
});

it("creates a task and swaps the placeholder for the server row", async () => {
  stub(() => ok({ task: row({ id: "t2", title: "New", updatedAt: 9 }) }));
  const { result } = renderHook(() => useWorkTasks("a@x.co", ws, true));
  await waitFor(() => expect(result.current.tasks).toHaveLength(1));
  await act(async () => {
    await result.current.create("New");
  });
  expect(result.current.tasks.map((t) => t.id).sort()).toEqual(["t1", "t2"]);
});

it("hides archived tasks and posts comments", async () => {
  const f = stub((url) =>
    url.endsWith("/archive")
      ? ok({ task: row({ archived: true, updatedAt: 3 }) })
      : ok({ task: row({ updatedAt: 4 }) }),
  );
  const { result } = renderHook(() => useWorkTasks("a@x.co", ws, true));
  await waitFor(() => expect(result.current.tasks).toHaveLength(1));
  await act(async () => {
    await result.current.comment("t1", "hi");
  });
  expect(f.mock.calls.some((c) => String(c[0]).endsWith("/t1/comments"))).toBe(true);
  await act(async () => {
    await result.current.archive("t1");
  });
  expect(result.current.tasks).toEqual([]);
});

it("shows the change before the server answers without reordering by a fake timestamp", async () => {
  let answer!: (r: Response) => void;
  stub(
    () =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
  );
  const { result } = renderHook(() => useWorkTasks("a@x.co", ws, true));
  await waitFor(() => expect(result.current.tasks).toHaveLength(1));
  let pending!: Promise<unknown>;
  act(() => {
    pending = result.current.update("t1", { priority: "urgent" });
  });
  expect(result.current.tasks[0]?.priority).toBe("urgent");
  expect(result.current.tasks[0]?.updatedAt).toBe(1);
  await act(async () => {
    answer(ok({ task: row({ priority: "urgent", updatedAt: 7 }) }));
    await pending;
  });
  expect(result.current.tasks[0]).toMatchObject({ priority: "urgent", updatedAt: 7 });
});

it("appends a comment optimistically and removes it if posting fails", async () => {
  let answer!: (r: Response) => void;
  stub(
    () =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
  );
  const { result } = renderHook(() => useWorkTasks("a@x.co", ws, true));
  await waitFor(() => expect(result.current.tasks).toHaveLength(1));
  let pending!: Promise<unknown>;
  act(() => {
    pending = result.current.comment("t1", "on it");
  });
  expect(result.current.tasks[0]?.activity).toEqual([
    expect.objectContaining({ kind: "comment", text: "on it", actorId: "a@x.co" }),
  ]);
  await act(async () => {
    answer(Response.json({ error: "Comment rejected." }, { status: 403 }));
    await pending;
  });
  expect(result.current.tasks[0]?.activity).toBeUndefined();
  expect(result.current.error).toBeNull();
  expect(result.current.mutationError).toBe("Comment rejected.");
  act(() => result.current.dismissError());
  expect(result.current.mutationError).toBeNull();
});

it("keeps a new task in its own workspace when the person switches before the answer", async () => {
  const other = `ws_${"b".repeat(24)}`;
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => init?.method === "POST"
    ? new Promise<Response>((resolve) => { finish = resolve; })
    : Promise.resolve(ok({ workspaceId: url.includes(other) ? other : ws, tasks: [] }))));
  const { result, rerender } = renderHook(({ id }) => useWorkTasks("a@x.co", id, true), { initialProps: { id: ws } });
  await act(async () => {});
  let created!: Promise<unknown>;
  act(() => { created = result.current.create("Task of the first team"); });
  rerender({ id: other });
  await act(async () => { finish(ok({ task: row({ title: "Task of the first team" }) })); await created; });
  expect(result.current.tasks).toEqual([]);
  rerender({ id: ws });
  await act(async () => {});
  expect(result.current.tasks.map((task) => task.id)).toEqual(["t1"]);
});

/** What the server publishes after a change: the board fields, without the details of the task. */
const publish = (fields: Partial<WorkspaceTaskPatch>) => act(() => {
  const task: WorkspaceTaskPatch = {
    id: "t1", workspaceId: ws, title: "One", status: "todo", priority: "none", ownerId: null, reviewerId: null,
    startDate: null, endDate: null, parentId: null, blocked: false, archived: false, updatedAt: 1, version: 1, ...fields,
  };
  live.options?.onEvent({ id: `event_${task.version}`, workspaceId: ws, entityId: "t1", at: task.updatedAt, kind: "task.updated", payload: { task } });
});

it("keeps a saved comment and other details after the live event, until a read has them", async () => {
  const created: TeamWorkActivity = { id: "act_1", at: 1, kind: "created", text: "Created the task" };
  const comment: TeamWorkActivity = { id: "act_2", at: 5, kind: "comment", text: "on it" };
  let stored = row({ status: "todo", version: 1, activity: [created], context: [] });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") stored = { ...stored, updatedAt: 5, version: 2, activity: [created, comment] };
    if (init?.method === "PATCH") stored = { ...stored, updatedAt: 6, version: 3, context: ["The brief"] };
    return init?.method === "POST" || init?.method === "PATCH" ? ok({ task: stored }) : ok({ workspaceId: ws, tasks: [stored] });
  }));
  const { result } = renderHook(() => useWorkTasks("a@x.co", ws, true));
  await waitFor(() => expect(result.current.tasks).toHaveLength(1));
  await act(async () => { await result.current.comment("t1", "on it"); });
  publish({ updatedAt: 5, version: 2 });
  expect(result.current.tasks[0]?.activity).toEqual([created, comment]);
  await act(async () => { await result.current.update("t1", { context: ["The brief"] }); });
  publish({ updatedAt: 6, version: 3 });
  expect(result.current.tasks[0]).toMatchObject({ activity: [created, comment], context: ["The brief"] });

  // Another person moves the task: the new status shows, and the comment stays.
  stored = { ...stored, status: "in-progress", updatedAt: 9, version: 4, activity: [created, comment, { id: "act_3", at: 9, kind: "change", text: "Changed status to in-progress" }] };
  publish({ status: "in-progress", updatedAt: 9, version: 4 });
  expect(result.current.tasks[0]).toMatchObject({ status: "in-progress", activity: [created, comment] });

  await act(async () => { await result.current.reload(); });
  expect(result.current.tasks).toHaveLength(1);
  expect(result.current.tasks[0]).toEqual(stored);
});

it("removes a task that another person archives after your comment", async () => {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => init?.method === "POST"
    ? ok({ task: row({ status: "todo", updatedAt: 5, version: 2 }) })
    : ok({ workspaceId: ws, tasks: [row({ status: "todo", version: 1 })] })));
  const { result } = renderHook(() => useWorkTasks("a@x.co", ws, true));
  await waitFor(() => expect(result.current.tasks).toHaveLength(1));
  await act(async () => { await result.current.comment("t1", "on it"); });
  publish({ updatedAt: 5, version: 2 });
  publish({ archived: true, updatedAt: 6, version: 3 });
  expect(result.current.tasks).toEqual([]);
});

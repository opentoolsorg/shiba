import type { PublicStreamEvent } from "@shiba/sdk";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AppCoreClient,
  ShibaAppCoreProvider,
  useApprovals,
  useEmployees,
  useRunStream,
  useThread,
} from "../src/index.js";

afterEach(cleanup);

function client(overrides: Partial<AppCoreClient> = {}): AppCoreClient {
  return {
    threads: {
      create: vi.fn(),
      list: vi.fn(),
      get: vi.fn(async () => ({ threadId: "t1", title: "Thread" })),
      send: vi.fn(async () => ({ approvalId: "a1" })),
      interrupt: vi.fn(async () => ({ thread: { threadId: "t1" } })),
      stream: vi.fn(),
    } as never,
    approvals: {
      list: vi.fn(async () => ({ approvals: [{ approvalId: "a1" }], decided: [] })),
      decide: vi.fn(async () => ({ ok: true })),
    },
    employees: {
      list: vi.fn(async () => ({ agents: [{ id: "e1" }] })) as unknown as AppCoreClient["employees"]["list"],
    },
    ...overrides,
  };
}

function wrapper(clientValue: AppCoreClient) {
  return ({ children }: { children: React.ReactNode }) => (
    <ShibaAppCoreProvider client={clientValue}>{children}</ShibaAppCoreProvider>
  );
}

describe("app-core headless hooks", () => {
  it("loads a thread through the injected SDK seam", async () => {
    const c = client();
    const hook = renderHook(() => useThread("t1"), { wrapper: wrapper(c) });
    await waitFor(() => expect(hook.result.current.state.status).toBe("ready"));
    expect(hook.result.current.state.data).toMatchObject({ threadId: "t1" });
    expect(c.threads.get).toHaveBeenCalledWith("t1");
  });

  it("loads approvals and delegates exact decisions", async () => {
    const c = client();
    const hook = renderHook(() => useApprovals(), { wrapper: wrapper(c) });
    await waitFor(() => expect(hook.result.current.state.status).toBe("ready"));
    await hook.result.current.decide("a1", {
      threadKey: "thread",
      approved: true,
      claimAction: "queue",
    });
    expect(c.approvals.decide).toHaveBeenCalledWith("a1", {
      threadKey: "thread",
      approved: true,
      claimAction: "queue",
    });
  });

  it("scopes employee lists by workspace", async () => {
    const c = client();
    const hook = renderHook(() => useEmployees({ workspaceId: "ws1" }), { wrapper: wrapper(c) });
    await waitFor(() => expect(hook.result.current.state.status).toBe("ready"));
    expect(c.employees.list).toHaveBeenCalledWith("ws1");
  });

  it("collects bounded run stream events without DOM EventSource", async () => {
    async function* events(): AsyncGenerator<PublicStreamEvent> {
      yield { id: "1", type: "run.started", data: {} };
      yield { id: "2", type: "run.completed", data: {} };
    }
    const c = client();
    (c.threads.stream as ReturnType<typeof vi.fn>).mockReturnValue(events());
    const hook = renderHook(() => useRunStream("t1", { reconnect: false }), {
      wrapper: wrapper(c),
    });
    await waitFor(() => expect(hook.result.current.status).toBe("closed"));
    expect(hook.result.current.events.map((event) => event.id)).toEqual(["1", "2"]);
  });
});

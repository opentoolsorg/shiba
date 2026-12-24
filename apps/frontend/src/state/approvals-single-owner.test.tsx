// @vitest-environment happy-dom
import { act, renderHook, waitFor } from "@testing-library/react";
import { storedApprovalInputHash } from "@shiba/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoredApproval } from "../types";
import { PERSONAL_APPROVAL_SCOPE, useApprovalsState, type ApprovalScope, type ClaimConflict } from "./approvals";

const teamScope: ApprovalScope = { kind: "team", workspaceId: "ws_team" };
const pending: StoredApproval = {
  approvalId: "ap-1",
  kind: "run",
  status: "pending",
  repoUrl: "https://github.com/acme/shop",
  task: "Ship the receipt fix",
  createdAt: 1_000,
  threadKey: "t1",
};
const conflict: ClaimConflict = { actorId: "maya", branch: "main", repo: "acme/shop", runId: "run-9" };

type Lists = { approvals: StoredApproval[]; decided: StoredApproval[] };

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Serves GET /api/approvals from `lists`; POSTs are answered by `post`, numbered from 1. */
function stubApprovalsFetch(
  post: (call: number) => Response | Promise<Response> = () => Response.json({ result: "approved" }),
  lists: () => Lists = () => ({ approvals: [pending], decided: [] }),
) {
  let posts = 0;
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts += 1;
      return post(posts);
    }
    return Response.json(lists());
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function postsOf(fetchMock: ReturnType<typeof stubApprovalsFetch>) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
}

function postAt(posts: ReturnType<typeof postsOf>, index: number) {
  const post = posts[index];
  if (!post) throw new Error(`expected a decision POST at index ${index}`);
  return post;
}

function bodyOf(call: unknown[]) {
  return JSON.parse(String((call[1] as RequestInit).body)) as Record<string, unknown>;
}

describe("approvals single owner", () => {
  it("loads stored approvals once for shared surfaces", async () => {
    const fetchMock = vi.fn(async () => Response.json({ approvals: [{ approvalId: "a1", status: "pending" }], decided: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useApprovalsState(1, true, true));
    await waitFor(() => expect(result.current.approvals.length).toBe(1));
    expect(fetchMock).toHaveBeenCalledWith("/api/approvals", { credentials: "same-origin", cache: "no-store", headers: {}, signal: expect.any(AbortSignal) });
    vi.unstubAllGlobals();
  });

  it("sends exactly one read per mount and per refresh", async () => {
    const fetchMock = vi.fn(async () => Response.json({ approvals: [{ approvalId: "a1", status: "pending" }], decided: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { result, rerender } = renderHook(({ token }) => useApprovalsState(token, true, false), { initialProps: { token: 1 } });
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    rerender({ token: 2 });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("shares the mount read between two surfaces, then never lets one surface's refresh join the other's", async () => {
    let version = 0;
    const fetchMock = vi.fn(async () => Response.json({ approvals: [{ ...pending, task: `v${version}` }], decided: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const first = renderHook(({ token }) => useApprovalsState(token, true, false), { initialProps: { token: 0 } });
    const second = renderHook(({ token }) => useApprovalsState(token, true, false), { initialProps: { token: 0 } });
    await waitFor(() => expect(first.result.current.loaded && second.result.current.loaded).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    first.rerender({ token: 1 });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(first.result.current.approvals[0]?.task).toBe("v0"));
    version = 1;
    second.rerender({ token: 1 });
    await waitFor(() => expect(second.result.current.approvals[0]?.task).toBe("v1"));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("shows the post-decision list when the refresh after a write lands while an older read is still in flight", async () => {
    let lists: Lists = { approvals: [pending], decided: [] };
    let releaseStale!: () => void;
    let gets = 0;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") return Response.json({ result: "approved" });
      gets += 1;
      const body = { approvals: lists.approvals, decided: lists.decided };
      if (gets !== 2) return Response.json(body);
      await new Promise<void>((resolve) => { releaseStale = resolve; });
      return Response.json(body);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result, rerender } = renderHook(({ token }) => useApprovalsState(token, true, false), { initialProps: { token: 1 } });
    await waitFor(() => expect(result.current.approvals).toHaveLength(1));
    rerender({ token: 2 });
    await waitFor(() => expect(gets).toBe(2));
    await act(async () => { await result.current.decisions.decide(pending, true); });
    lists = { approvals: [], decided: [{ ...pending, status: "approved" }] };
    rerender({ token: 3 });
    await waitFor(() => expect(gets).toBe(3));
    await waitFor(() => expect(result.current.approvals).toEqual([]));
    await act(async () => { releaseStale(); });
    expect(result.current.approvals).toEqual([]);
  });

  it("sends one team-scoped decision for two rapid decide calls and ignores the second", async () => {
    const fetchMock = stubApprovalsFetch();
    const { result } = renderHook(() => useApprovalsState(1, true, false, { scope: teamScope }));
    await waitFor(() => expect(result.current.approvals.length).toBe(1));
    const first = result.current.decisions.decide(pending, true);
    const second = await result.current.decisions.decide(pending, true);
    expect(second).toEqual({ status: "ignored" });
    await first;
    const posts = postsOf(fetchMock);
    expect(posts).toHaveLength(1);
    expect((postAt(posts, 0)[1] as RequestInit).headers).toEqual({ "Content-Type": "application/json", "X-Shiba-Workspace": "ws_team" });
    expect(storedApprovalInputHash(pending)).toEqual(expect.any(String));
    expect(bodyOf(postAt(posts, 0))).toMatchObject({
      threadKey: "t1",
      approvalId: "ap-1",
      approved: true,
      expectedInputHash: storedApprovalInputHash(pending),
    });
  });

  it("stores the receipt and reports a recorded outcome", async () => {
    stubApprovalsFetch();
    const onDecisionOutcome = vi.fn();
    const { result } = renderHook(() => useApprovalsState(1, true, false, { scope: teamScope, onDecisionOutcome }));
    await waitFor(() => expect(result.current.approvals.length).toBe(1));
    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.decisions.decide(pending, true);
    });
    expect(outcome).toEqual({ status: "recorded", result: "approved" });
    expect(result.current.decisions.receipts["ap-1"]).toEqual({ kind: "run", result: "approved" });
    expect(onDecisionOutcome).toHaveBeenCalledExactlyOnceWith({ status: "recorded", result: "approved" }, pending, true);
  });

  it("keeps a repo claim conflict until a claim action is chosen, then sends that action", async () => {
    const fetchMock = stubApprovalsFetch((call) => call === 1
      ? Response.json({ error: "Branch is claimed.", code: "repo_claim_conflict", conflict }, { status: 409 })
      : Response.json({ result: "approved" }));
    const onDecisionOutcome = vi.fn();
    const { result } = renderHook(() => useApprovalsState(1, true, false, { scope: teamScope, onDecisionOutcome }));
    await waitFor(() => expect(result.current.approvals.length).toBe(1));
    await act(async () => {
      expect(await result.current.decisions.decide(pending, true)).toEqual({ status: "conflict", conflict });
    });
    expect(result.current.decisions.conflicts["ap-1"]).toEqual(conflict);
    expect(result.current.decisions.decisions["ap-1"]).toBeUndefined();
    expect(onDecisionOutcome).toHaveBeenLastCalledWith({ status: "conflict", conflict }, pending, true);
    await act(async () => {
      expect(await result.current.decisions.decide(pending, true, "queue")).toEqual({ status: "recorded", result: "approved" });
    });
    const posts = postsOf(fetchMock);
    expect(posts).toHaveLength(2);
    expect(bodyOf(postAt(posts, 1))).toMatchObject({ approvalId: "ap-1", approved: true, claimAction: "queue" });
    expect(result.current.decisions.conflicts["ap-1"]).toBeUndefined();
  });

  it("sends one POST for two rapid conflict-choice clicks", async () => {
    const fetchMock = stubApprovalsFetch((call) => call === 1
      ? Response.json({ error: "Branch is claimed.", code: "repo_claim_conflict", conflict }, { status: 409 })
      : Response.json({ result: "approved" }));
    const { result } = renderHook(() => useApprovalsState(1, true, false, { scope: teamScope }));
    await waitFor(() => expect(result.current.approvals.length).toBe(1));
    await act(async () => {
      await result.current.decisions.decide(pending, true);
    });
    let first: Promise<unknown> | undefined;
    await act(async () => {
      first = result.current.decisions.decide(pending, true, "queue");
      expect(await result.current.decisions.decide(pending, true, "new_branch")).toEqual({ status: "ignored" });
      await first;
    });
    const posts = postsOf(fetchMock);
    expect(posts).toHaveLength(2);
    expect(bodyOf(postAt(posts, 1))).toMatchObject({ claimAction: "queue" });
  });

  it("sends no workspace header for a personal scope and reads with no-store", async () => {
    const fetchMock = stubApprovalsFetch();
    const { result } = renderHook(() => useApprovalsState(1, true, false, { scope: PERSONAL_APPROVAL_SCOPE }));
    await waitFor(() => expect(result.current.approvals.length).toBe(1));
    expect(fetchMock).toHaveBeenCalledWith("/api/approvals", { credentials: "same-origin", cache: "no-store", headers: {}, signal: expect.any(AbortSignal) });
    await act(async () => {
      await result.current.decisions.decide(pending, true);
    });
    expect((postAt(postsOf(fetchMock), 0)[1] as RequestInit).headers).toEqual({ "Content-Type": "application/json" });
  });

  it("drops decision bookkeeping for an approval that left both lists", async () => {
    let lists: Lists = { approvals: [pending], decided: [] };
    stubApprovalsFetch(undefined, () => lists);
    const { result } = renderHook(() => useApprovalsState(1, true, false));
    await waitFor(() => expect(result.current.approvals.length).toBe(1));
    await act(async () => {
      await result.current.decisions.decide(pending, true);
    });
    expect(result.current.decisions.receipts["ap-1"]).toBeDefined();
    lists = { approvals: [], decided: [] };
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.approvals.length).toBe(0));
    expect(result.current.decisions.decisions["ap-1"]).toBeUndefined();
    expect(result.current.decisions.receipts["ap-1"]).toBeUndefined();
  });

  it("keeps decision bookkeeping for a retained approval that left both lists", async () => {
    let lists: Lists = { approvals: [pending], decided: [] };
    stubApprovalsFetch(undefined, () => lists);
    const { result } = renderHook(() => useApprovalsState(1, true, false, { isRetained: (id) => id === "ap-1" }));
    await waitFor(() => expect(result.current.approvals.length).toBe(1));
    await act(async () => {
      await result.current.decisions.decide(pending, true);
    });
    lists = { approvals: [], decided: [] };
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.approvals.length).toBe(0));
    expect(result.current.decisions.decisions["ap-1"]).toBe(true);
    expect(result.current.decisions.receipts["ap-1"]).toEqual({ kind: "run", result: "approved" });
  });
});

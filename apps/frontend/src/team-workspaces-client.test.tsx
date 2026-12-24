// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TeamWorkspaceSummary } from "@shiba/shared";
import {
  teamWorkspaceHeaders,
  teamWorkspaceInvitationUrl,
  teamWorkspaceRequest,
  useTeamWorkspaceDirectory,
  useTeamWorkspaceMembers,
} from "./team-workspaces-client";

const id = `ws_${"a".repeat(24)}`;
const workspace = (userId = "a@example.com"): TeamWorkspaceSummary => ({
  workspaceId: id,
  name: "Team A",
  version: 1,
  createdAt: 1,
  membership: { workspaceId: id, userId, role: "owner", version: 1, joinedAt: 1 },
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("team workspace client", () => {
  it("does not carry display names across scope changes or accept mismatched detail responses", async () => {
    const actor = "a@example.com";
    const otherId = `ws_${"b".repeat(24)}`;
    const oldWorkspace = workspace(actor);
    const oldDetail = { workspace: { ...oldWorkspace, members: [{ ...oldWorkspace.membership, displayName: "Team A name" }] } };
    let finishOld: (value: Response) => void = () => { throw new Error("Expected a pending directory response."); };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json(oldDetail))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { finishOld = resolve; }))
      .mockResolvedValueOnce(Response.json(oldDetail));
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(({ workspaceId, actorId }) => useTeamWorkspaceMembers(workspaceId, actorId, true),
      { initialProps: { workspaceId: id, actorId: actor } });
    await waitFor(() => expect(hook.result.current[0]?.displayName).toBe("Team A name"));
    hook.rerender({ workspaceId: id, actorId: "different@example.com" });
    expect(hook.result.current).toEqual([]);
    hook.rerender({ workspaceId: otherId, actorId: actor });
    expect(hook.result.current).toEqual([]);
    await act(async () => { finishOld(Response.json(oldDetail)); });
    expect(fetcher).toHaveBeenLastCalledWith(`/api/workspaces/${otherId}`, expect.objectContaining({ cache: "no-store" }));
    expect(hook.result.current).toEqual([]);
  });

  it("places the invitation secret only in the URL fragment", () => {
    const url = new URL(
      teamWorkspaceInvitationUrl("raw+token/with?query", "https://shiba.example"),
    );
    expect(url.pathname).toBe("/app/");
    expect(url.search).toBe("?view=team&invite=1");
    expect(decodeURIComponent(url.hash.slice("#invite=".length))).toBe("raw+token/with?query");
    expect(teamWorkspaceHeaders()).toEqual({});
    expect(teamWorkspaceHeaders(id)).toEqual({ "X-Shiba-Workspace": id });
  });
  it("preserves a server refusal without logging or persisting its body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { error: "Member change denied, stale, or would remove the last owner." },
          { status: 409 },
        ),
      ),
    );
    await expect(teamWorkspaceRequest("/api/workspaces")).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("last owner"),
    });
    expect(localStorage.length).toBe(0);
  });
  it.each([
    [200, { name: "TimeoutError" }],
    [403, { status: 403 }],
  ])("ends a %s answer whose body stops at the time limit", async (status, failure) => {
    const limit = new AbortController();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream({
      start(stream) { limit.signal.addEventListener("abort", () => stream.error(limit.signal.reason)); },
    }), { status })));
    const request = teamWorkspaceRequest("/api/workspaces", { signal: limit.signal });
    const ended = expect(request).rejects.toMatchObject(failure);
    await new Promise((resolve) => setTimeout(resolve));
    limit.abort(new DOMException("signal timed out", "TimeoutError"));
    await ended;
  });
  it("selects only server-listed memberships and restores selection for that actor", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ workspaces: [workspace()] })),
    );
    const first = renderHook(() =>
      useTeamWorkspaceDirectory({ actorId: "a@example.com", enabled: true }),
    );
    await waitFor(() => expect(first.result.current.loading).toBe(false));
    expect(first.result.current.selectedWorkspaceId).toBe(id);
    act(() => first.result.current.selectWorkspace("ws_unknown"));
    expect(first.result.current.selectedWorkspaceId).toBe(id);
    act(() => first.result.current.selectWorkspace(id));
    expect(first.result.current.selectedWorkspaceId).toBe(id);
    first.unmount();
    const second = renderHook(() =>
      useTeamWorkspaceDirectory({ actorId: "a@example.com", enabled: true }),
    );
    await waitFor(() => expect(second.result.current.selectedWorkspaceId).toBe(id));
  });
  it("keeps an explicit personal choice personal instead of auto-selecting an organization", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ workspaces: [workspace()] })),
    );
    const first = renderHook(() =>
      useTeamWorkspaceDirectory({ actorId: "a@example.com", enabled: true }),
    );
    await waitFor(() => expect(first.result.current.selectedWorkspaceId).toBe(id));
    act(() => first.result.current.selectWorkspace(""));
    expect(first.result.current.selectedWorkspaceId).toBe("");
    first.unmount();

    const second = renderHook(() =>
      useTeamWorkspaceDirectory({ actorId: "a@example.com", enabled: true }),
    );
    await waitFor(() => expect(second.result.current.loading).toBe(false));
    expect(second.result.current.selectedWorkspaceId).toBe("");
    expect(second.result.current.verified).toBe(true);
    expect(localStorage.getItem("shiba:personal-workspace:a%40example.com")).toBe("1");
  });
  it("never leaves an invited account without a team while one exists", async () => {
    const other = `ws_${"b".repeat(24)}`;
    const second = { ...workspace(), workspaceId: other, membership: { ...workspace().membership, workspaceId: other } };
    localStorage.setItem("shiba:personal-workspace:a%40example.com", "1");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ workspaces: [workspace(), second] })));
    const { result } = renderHook(() => useTeamWorkspaceDirectory({ actorId: "a@example.com", enabled: true, personalAllowed: false }));
    expect(result.current.verified).toBe(false);
    await waitFor(() => expect(result.current.selectedWorkspaceId).toBe(id));
    act(() => result.current.selectWorkspace(other));
    act(() => result.current.selectWorkspace(""));
    expect(result.current.selectedWorkspaceId).toBe(other);
  });
  it("synchronously hides old actor data and ignores an old late response", async () => {
    let resolveOld!: (response: Response) => void;
    const fetcher = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValueOnce(Response.json({ workspaces: [] }));
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(
      ({ actorId }) => useTeamWorkspaceDirectory({ actorId, enabled: true }),
      { initialProps: { actorId: "a@example.com" } },
    );
    hook.rerender({ actorId: "b@example.com" });
    expect(hook.result.current.workspaces).toEqual([]);
    expect(hook.result.current.selectedWorkspaceId).toBe("");
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    await act(async () => {
      resolveOld(Response.json({ workspaces: [workspace()] }));
    });
    expect(hook.result.current.workspaces).toEqual([]);
    const oldSignal = fetcher.mock.calls[0]?.[1]?.signal as AbortSignal;
    expect(oldSignal.aborted).toBe(true);
  });
  it("clears a revoked selection and never lends it to another actor", async () => {
    let items = [workspace()];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ workspaces: items })),
    );
    const hook = renderHook(
      ({ actorId }) => useTeamWorkspaceDirectory({ actorId, enabled: true }),
      { initialProps: { actorId: "a@example.com" } },
    );
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    act(() => hook.result.current.selectWorkspace(id));
    items = [];
    await act(async () => hook.result.current.refresh());
    expect(hook.result.current.selectedWorkspaceId).toBe(id);
    expect(hook.result.current.error).toContain("removed");
    expect(localStorage.getItem("shiba:team-workspace:a%40example.com")).toBeNull();
    expect(localStorage.getItem("shiba:last-team-workspace:a%40example.com")).toBeNull();
    expect(localStorage.getItem("shiba:team-workspace-revoked:a%40example.com")).toBe(id);
    hook.unmount();
    const reloaded = renderHook(() =>
      useTeamWorkspaceDirectory({ actorId: "a@example.com", enabled: true }),
    );
    await waitFor(() => expect(reloaded.result.current.loading).toBe(false));
    expect(reloaded.result.current.selectedWorkspaceId).toBe("");
    expect(reloaded.result.current.verified).toBe(false);
    expect(reloaded.result.current.error).toContain("removed");
    act(() => reloaded.result.current.selectWorkspace(""));
    expect(reloaded.result.current.selectedWorkspaceId).toBe("");
    expect(reloaded.result.current.error).toBeNull();
    expect(localStorage.getItem("shiba:team-workspace-revoked:a%40example.com")).toBeNull();
    reloaded.unmount();
    const otherActor = renderHook(() =>
      useTeamWorkspaceDirectory({ actorId: "b@example.com", enabled: true }),
    );
    expect(otherActor.result.current.selectedWorkspaceId).toBe("");
    otherActor.unmount();
  });
  it("lets a person change the workspace after a refresh that got no answer in time", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ workspaces: [workspace()] })));
    const hook = renderHook(() => useTeamWorkspaceDirectory({ actorId: "a@example.com", enabled: true }));
    await waitFor(() => expect(hook.result.current.selectedWorkspaceId).toBe(id));
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(AbortSignal.abort(new DOMException("signal timed out", "TimeoutError")));
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => { init?.signal?.throwIfAborted(); }));
    await act(async () => hook.result.current.refresh());
    expect(hook.result.current).toMatchObject({ loading: false, verified: true, selectedWorkspaceId: id });
  });
  it("hides all data when disabled and reports failed refreshes without cached authority", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ workspaces: [workspace()] }))
      .mockResolvedValueOnce(Response.json({ error: "Session expired" }, { status: 401 }));
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(
      ({ enabled }) => useTeamWorkspaceDirectory({ actorId: "a@example.com", enabled }),
      { initialProps: { enabled: true } },
    );
    await waitFor(() => expect(hook.result.current.workspaces).toHaveLength(1));
    await act(async () => hook.result.current.refresh());
    expect(hook.result.current.workspaces).toEqual([]);
    expect(hook.result.current.error).toBe("Session expired");
    hook.rerender({ enabled: false });
    expect(hook.result.current.workspaces).toEqual([]);
    expect(hook.result.current.error).toBeNull();
  });

  it("keeps the open workspace after a network or server error, and closes it after a refusal", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ workspaces: [workspace()] }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ error: "Not a member" }, { status: 403 }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(() => useTeamWorkspaceDirectory({ actorId: "a@example.com", enabled: true }));
    await waitFor(() => expect(hook.result.current.selectedWorkspaceId).toBe(id));
    for (let failed = 0; failed < 2; failed++) {
      await act(async () => hook.result.current.refresh());
      expect(hook.result.current).toMatchObject({ verified: true, loading: false, error: null, selectedWorkspaceId: id });
      expect(hook.result.current.workspaces).toHaveLength(1);
    }
    await act(async () => hook.result.current.refresh());
    expect(hook.result.current).toMatchObject({ verified: false, error: "Not a member", workspaces: [] });
    // Nothing confirms the access any more, so a network error does not open the page again.
    await act(async () => hook.result.current.refresh());
    expect(hook.result.current).toMatchObject({ verified: false, workspaces: [] });
  });

  it("opens another workspace while the background check runs", async () => {
    const otherId = `ws_${"b".repeat(24)}`;
    const other = { ...workspace(), workspaceId: otherId, membership: { ...workspace().membership, workspaceId: otherId } };
    let finish!: (response: Response) => void;
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ workspaces: [workspace(), other] }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(() => useTeamWorkspaceDirectory({ actorId: "a@example.com", enabled: true }));
    await waitFor(() => expect(hook.result.current.workspaces).toHaveLength(2));
    act(() => hook.result.current.selectWorkspace(id));
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(hook.result.current.loading).toBe(true);
    act(() => hook.result.current.selectWorkspace(otherId));
    expect(hook.result.current.selectedWorkspaceId).toBe(otherId);
    await act(async () => { finish(Response.json({ workspaces: [workspace(), other] })); });
    expect(hook.result.current).toMatchObject({ verified: true, loading: false, selectedWorkspaceId: otherId });
  });
});

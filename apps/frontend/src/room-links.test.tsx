// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TeamWorkspaceSummary } from "@shiba/shared";
import { readRoomLink, roomLinkUrl, useRoomLinkRoute } from "./room-links";
import { TEAM_WORKSPACE_REVOKED_ERROR } from "./team-workspaces-client";

const actor = "member@example.test";
const workspaceId = `ws_${"a".repeat(24)}`;
const roomId = `room_${"b".repeat(24)}`;
const link = { workspaceId, roomId };
const workspace: TeamWorkspaceSummary = { workspaceId, name: "Team", version: 1, createdAt: 1,
  membership: { workspaceId, userId: actor, role: "member", version: 1, joinedAt: 1 } };
const directory = () => ({ verified: true, loading: false, error: null as string | null,
  selectedWorkspaceId: "", workspaces: [workspace], selectWorkspace: vi.fn() });
afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); });
function openLink() { window.history.replaceState(null, "", roomLinkUrl(link, window.location.origin)); }

describe("canonical workspace room links", () => {
  it("round trips a root conversation route without invite tokens or access grants", () => {
    const url = new URL(roomLinkUrl(link, "https://shiba.example/app/?invite=secret#invite=secret"));
    expect(url.pathname).toBe("/threads/");
    expect(url.hash).toBe("");
    expect([...url.searchParams.keys()]).toEqual(["workspace", "room"]);
    expect(readRoomLink(url.search)).toEqual(link);
    expect(() => roomLinkUrl({ ...link, workspaceId: "personal" }, url.origin)).toThrow();
  });
  it.each(["?room=x", "?workspace=personal", "?workspace=", `?workspace=${workspaceId}&workspace=${workspaceId}`, `?workspace=${workspaceId}&room=`, `?workspace=personal&room=${roomId}`,
    `?workspace=${workspaceId}&room=${roomId}&room=${roomId}`, `?workspace=${workspaceId}&room=../private`])("blocks malformed selectors rather than treating them as personal: %s", (search) => {
    expect(readRoomLink(search)).toBe("invalid");
  });
  it("opens a workspace link without a room, only for a member", async () => {
    window.history.replaceState(null, "", `/?workspace=${workspaceId}`);
    const value = directory();
    const { result, rerender } = renderHook(({ value }) => useRoomLinkRoute(actor, value), { initialProps: { value } });
    await waitFor(() => expect(value.selectWorkspace).toHaveBeenCalledWith(workspaceId));
    expect(result.current).toMatchObject({ ready: false, problem: null });
    rerender({ value: { ...value, selectedWorkspaceId: workspaceId } });
    expect(result.current).toMatchObject({ ready: true, problem: null, roomId: undefined });
    act(() => result.current.onRoomChange(roomId));
    expect(readRoomLink(window.location.search)).toEqual(link);
    expect(result.current.roomId).toBe(roomId);
  });
  it("says why a link cannot open, only after the directory answered", () => {
    window.history.replaceState(null, "", `/threads/?workspace=${workspaceId}`);
    const waiting = { ...directory(), workspaces: [], verified: false, loading: true };
    const { result, rerender } = renderHook(({ value }) => useRoomLinkRoute(actor, value), { initialProps: { value: waiting } });
    expect(result.current.problem).toBeNull();
    rerender({ value: { ...waiting, verified: true, loading: false } });
    expect(result.current).toMatchObject({ ready: false, problem: "no-access" });
    expect(waiting.selectWorkspace).not.toHaveBeenCalled();
    act(() => { window.history.replaceState(null, "", "/threads/?room=broken"); window.dispatchEvent(new PopStateEvent("popstate")); });
    expect(result.current.problem).toBe("invalid");
    act(() => result.current.clear());
    expect(result.current).toMatchObject({ ready: true, problem: null });
  });
  it("ignores unrelated view parameters", () => expect(readRoomLink("?view=work")).toBeNull());
  it("leaves a project deep link's workspace selector to the project route", () => {
    expect(readRoomLink(`?workspace=${workspaceId}&project=p1`)).toBeNull();
    // A room selector still claims the link, even when a project param rides along.
    expect(readRoomLink(`?workspace=${workspaceId}&room=${roomId}&project=p1`)).toEqual(link);
  });
  it("blocks a loaded room when browser navigation selects malformed room selectors", () => {
    openLink();
    const value = { ...directory(), selectedWorkspaceId: workspaceId };
    const { result } = renderHook(() => useRoomLinkRoute(actor, value));
    expect(result.current.ready).toBe(true);
    expect(result.current.roomId).toBe(roomId);

    window.history.pushState(null, "", `/threads/?workspace=${workspaceId}&room=invalid`);
    act(() => window.dispatchEvent(new PopStateEvent("popstate")));

    expect(result.current.ready).toBe(false);
    expect(result.current.roomId).toBeUndefined();
    expect(window.location.search).toBe(`?workspace=${workspaceId}&room=invalid`);
  });
  it("waits for verified membership before selecting, then waits for the selected workspace before exposing the room", async () => {
    openLink(); const initial = { ...directory(), verified: false, loading: true };
    const { result, rerender } = renderHook(({ value }) => useRoomLinkRoute(actor, value), { initialProps: { value: initial } });
    expect(result.current.ready).toBe(false);
    expect(result.current.roomId).toBeUndefined();
    expect(initial.selectWorkspace).not.toHaveBeenCalled();
    const verified = { ...initial, verified: true, loading: false };
    rerender({ value: verified });
    await waitFor(() => expect(initial.selectWorkspace).toHaveBeenCalledWith(workspaceId));
    expect(result.current.ready).toBe(false);
    rerender({ value: { ...verified, selectedWorkspaceId: workspaceId } });
    expect(result.current.ready).toBe(true);
    expect(result.current.roomId).toBe(roomId);
  });
  it.each(["missing", "other-actor", "error", "revoked"])("does not select or expose data for %s membership", (condition) => {
    openLink(); const value = directory();
    if (condition === "missing" || condition === "revoked") value.workspaces = [];
    if (condition === "other-actor") value.workspaces = [{ ...workspace, membership: { ...workspace.membership, userId: "other@example.test" } }];
    if (condition === "error") value.error = "Directory unavailable";
    if (condition === "revoked") value.selectedWorkspaceId = workspaceId;
    const { result } = renderHook(() => useRoomLinkRoute(actor, value));
    expect(result.current.ready).toBe(false);
    expect(result.current.roomId).toBeUndefined();
    expect(value.selectWorkspace).not.toHaveBeenCalled();
  });
  it("keeps an already verified room mounted during directory refresh but blocks a different actor", () => {
    openLink(); const value = { ...directory(), selectedWorkspaceId: workspaceId };
    const { result, rerender } = renderHook(({ actorId, value }) => useRoomLinkRoute(actorId, value), { initialProps: { actorId: actor, value } });
    rerender({ actorId: actor, value: { ...value, loading: true } });
    expect(result.current.ready).toBe(true);
    expect(result.current.roomId).toBe(roomId);
    rerender({ actorId: "other@example.test", value });
    expect(result.current.ready).toBe(false);
    expect(result.current.roomId).toBeUndefined();
  });
  it("selects a valid linked workspace despite a persisted revocation notice", async () => {
    openLink();
    const value = { ...directory(), verified: false, error: TEAM_WORKSPACE_REVOKED_ERROR as string | null };
    const { result, rerender } = renderHook(({ value }) => useRoomLinkRoute(actor, value), { initialProps: { value } });
    await waitFor(() => expect(value.selectWorkspace).toHaveBeenCalledWith(workspaceId));
    expect(result.current.ready).toBe(false);
    rerender({ value: { ...value, verified: true, error: null, selectedWorkspaceId: workspaceId } });
    expect(result.current.ready).toBe(true);
    expect(result.current.roomId).toBe(roomId);
  });
  it("offers explicit recovery rather than pending when a different remembered workspace was revoked", () => {
    openLink(); const value = { ...directory(), verified: false, selectedWorkspaceId: `ws_${"d".repeat(24)}`,
      error: "Access to the selected workspace was removed." };
    const { result } = renderHook(() => useRoomLinkRoute(actor, value));
    expect(result.current.ready).toBe(false);
    expect(result.current.pending).toBe(false);
    expect(result.current.roomId).toBeUndefined();
    expect(value.selectWorkspace).not.toHaveBeenCalled();
    act(() => result.current.clear());
    expect(window.location.search).toBe("");
    expect(result.current.roomId).toBeUndefined();
  });
  it("clears a project selector when explicit navigation clears its workspace", () => {
    window.history.replaceState(null, "", `/projects/?workspace=${workspaceId}&project=team-project`);
    const value = { ...directory(), selectedWorkspaceId: workspaceId };
    const { result } = renderHook(() => useRoomLinkRoute(actor, value));

    act(() => result.current.clear());

    expect(window.location.search).toBe("");
  });
  it("clears an inaccessible room link when the personal selection is unchanged", () => {
    openLink();
    const value = { ...directory(), workspaces: [] };
    const { result } = renderHook(() => useRoomLinkRoute(actor, value));
    expect(result.current.ready).toBe(false);

    act(() => result.current.clearForWorkspaceSelection(""));

    expect(window.location.search).toBe("");
    expect(result.current.ready).toBe(true);
  });
  it("keeps a valid room link when the active team selection is unchanged", () => {
    openLink();
    const value = { ...directory(), selectedWorkspaceId: workspaceId };
    const { result } = renderHook(() => useRoomLinkRoute(actor, value));
    expect(result.current.ready).toBe(true);
    const search = window.location.search;

    act(() => result.current.clearForWorkspaceSelection(workspaceId));

    expect(window.location.search).toBe(search);
    expect(result.current.roomId).toBe(roomId);
  });
  it("clears a bare personal project selector when navigation changes workspace", () => {
    window.history.replaceState(null, "", "/projects/?project=personal-project");
    const value = directory();
    const { result } = renderHook(() => useRoomLinkRoute(actor, value));

    act(() => result.current.clearForWorkspaceSelection(workspaceId));

    expect(window.location.search).toBe("");
  });
  it("keeps a bare personal project selector when the personal selection is unchanged", () => {
    window.history.replaceState(null, "", "/projects/?project=personal-project");
    const value = directory();
    const { result } = renderHook(() => useRoomLinkRoute(actor, value));

    act(() => result.current.clearForWorkspaceSelection(""));

    expect(window.location.search).toBe("?project=personal-project");
  });
  it("keeps a team project selector when that team selection is unchanged", () => {
    window.history.replaceState(null, "", `/projects/?workspace=${workspaceId}&project=team-project`);
    const value = { ...directory(), selectedWorkspaceId: workspaceId };
    const { result } = renderHook(() => useRoomLinkRoute(actor, value));

    act(() => result.current.clearForWorkspaceSelection(workspaceId));

    expect(window.location.search).toBe(`?workspace=${workspaceId}&project=team-project`);
  });

  it("does not resurrect an old linked room after explicitly switching workspace and a popstate", () => {
    openLink(); const value = { ...directory(), selectedWorkspaceId: workspaceId };
    const { result, rerender } = renderHook(({ value }) => useRoomLinkRoute(actor, value), { initialProps: { value } });
    act(() => result.current.clear());
    const nextWorkspace = `ws_${"d".repeat(24)}`;
    rerender({ value: { ...value, selectedWorkspaceId: nextWorkspace } });
    act(() => window.dispatchEvent(new PopStateEvent("popstate")));
    expect(result.current.ready).toBe(true);
    expect(result.current.roomId).toBeUndefined();
    expect(window.location.search).toBe("");
    expect(value.selectWorkspace).not.toHaveBeenCalled();
  });
  it("rechecks membership after revocation and requires an explicit personal switch", () => {
    openLink(); const value = { ...directory(), selectedWorkspaceId: workspaceId };
    const { result, rerender } = renderHook(({ value }) => useRoomLinkRoute(actor, value), { initialProps: { value } });
    expect(result.current.ready).toBe(true);
    rerender({ value: { ...value, workspaces: [] } });
    expect(result.current.ready).toBe(false);
    act(() => result.current.clear());
    expect(result.current.ready).toBe(true);
    expect(window.location.search).toBe("");
  });
  it("handles same-view back/forward and explicit workspace switching", () => {
    openLink(); const value = { ...directory(), selectedWorkspaceId: workspaceId };
    const { result } = renderHook(() => useRoomLinkRoute(actor, value));
    const nextRoom = `room_${"c".repeat(24)}`;
    act(() => { window.history.replaceState(null, "", roomLinkUrl({ ...link, roomId: nextRoom }, window.location.origin)); window.dispatchEvent(new PopStateEvent("popstate")); });
    expect(result.current.roomId).toBe(nextRoom);
    act(() => result.current.clear());
    expect(result.current.roomId).toBeUndefined();
    expect(window.location.search).toBe("");
  });
  it("updates the canonical URL and route intent for a verified member room change", () => {
    const value = { ...directory(), selectedWorkspaceId: workspaceId };
    const { result } = renderHook(() => useRoomLinkRoute(actor, value));
    const nextRoomId = `room_${"c".repeat(24)}`;

    act(() => result.current.onRoomChange(nextRoomId));

    expect(window.location.pathname + window.location.search).toBe(roomLinkUrl({ workspaceId, roomId: nextRoomId }, window.location.origin).replace(window.location.origin, ""));
    expect(result.current.roomId).toBe(nextRoomId);
  });
  it("can push a room transition instead of replacing the current entry", () => {
    const value = { ...directory(), selectedWorkspaceId: workspaceId };
    const { result } = renderHook(() => useRoomLinkRoute(actor, value));
    const nextRoomId = `room_${"c".repeat(24)}`;
    const push = vi.spyOn(window.history, "pushState");
    const replace = vi.spyOn(window.history, "replaceState");

    act(() => result.current.onRoomChange(nextRoomId, { push: true }));

    expect(push).toHaveBeenCalledOnce();
    expect(replace).not.toHaveBeenCalled();
    expect(readRoomLink(window.location.search)).toEqual({ workspaceId, roomId: nextRoomId });
    push.mockRestore();
    replace.mockRestore();
  });
  it("synchronizes a room selected during directory refresh after membership is reverified", () => {
    openLink();
    const value = { ...directory(), selectedWorkspaceId: workspaceId };
    const nextRoomId = `room_${"c".repeat(24)}`;
    const { result, rerender } = renderHook(({ value }) => useRoomLinkRoute(actor, value), { initialProps: { value } });

    rerender({ value: { ...value, loading: true } });
    act(() => result.current.onRoomChange(nextRoomId));
    expect(result.current.roomId).toBe(roomId);
    expect(readRoomLink(window.location.search)).toEqual(link);

    rerender({ value });
    expect(result.current.roomId).toBe(nextRoomId);
    expect(readRoomLink(window.location.search)).toEqual({ workspaceId, roomId: nextRoomId });
  });
  it("drops a pending room selection if refreshed membership is revoked", () => {
    openLink();
    const value = { ...directory(), selectedWorkspaceId: workspaceId };
    const nextRoomId = `room_${"c".repeat(24)}`;
    const { result, rerender } = renderHook(({ value }) => useRoomLinkRoute(actor, value), { initialProps: { value } });

    rerender({ value: { ...value, loading: true } });
    act(() => result.current.onRoomChange(nextRoomId));
    rerender({ value: { ...value, verified: false, workspaces: [], error: "Access revoked" } });

    expect(result.current.ready).toBe(false);
    expect(readRoomLink(window.location.search)).toEqual(link);
  });
  it.each(["unverified", "invalid-room"] as const)("does not update URL or route intent for %s room changes", (condition) => {
    const value = { ...directory(), selectedWorkspaceId: workspaceId };
    if (condition === "unverified") value.verified = false;
    window.history.replaceState(null, "", "/threads/?keep=1");
    const { result } = renderHook(() => useRoomLinkRoute(actor, value));

    act(() => result.current.onRoomChange(condition === "invalid-room" ? "not-a-room" : roomId));

    expect(window.location.search).toBe("?keep=1");
    expect(result.current.roomId).toBeUndefined();
  });
});

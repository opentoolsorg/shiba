// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TeamWorkspaceSummary } from "@shiba/shared";
import { readProjectLink, useProjectWorkspaceRoute } from "./project-links";

const actor = "member@example.test";
const workspaceId = `ws_${"a".repeat(24)}`;
const workspace: TeamWorkspaceSummary = {
  workspaceId,
  name: "Team",
  version: 1,
  createdAt: 1,
  membership: { workspaceId, userId: actor, role: "member", version: 1, joinedAt: 1 },
};
const directory = () => ({
  verified: true,
  loading: false,
  error: null as string | null,
  selectedWorkspaceId: "",
  workspaces: [workspace],
  selectWorkspace: vi.fn(),
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("project deep links", () => {
  it("reads the project selector and its workspace half", () => {
    expect(readProjectLink(`?project=p1&workspace=${workspaceId}`)).toEqual({
      projectId: "p1",
      workspaceId,
    });
    expect(readProjectLink("?project=p1")).toEqual({ projectId: "p1", workspaceId: null });
    expect(readProjectLink("?view=projects")).toBeNull();
    expect(readProjectLink("?project=p1&workspace=personal")).toEqual({
      projectId: "p1",
      workspaceId: null,
    });
  });

  it("selects the link's workspace once membership is verified", async () => {
    window.history.replaceState(null, "", `/projects/?project=p1&workspace=${workspaceId}`);
    const value = directory();
    renderHook(() => useProjectWorkspaceRoute(value));
    await waitFor(() => expect(value.selectWorkspace).toHaveBeenCalledWith(workspaceId));
  });

  it("does not select a workspace the reader is not a member of and strips the dead link", async () => {
    const foreign = `ws_${"f".repeat(24)}`;
    window.history.replaceState(null, "", `/projects/?project=p1&workspace=${foreign}`);
    const value = directory();
    renderHook(() => useProjectWorkspaceRoute(value));
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).get("workspace")).toBeNull(),
    );
    expect(value.selectWorkspace).not.toHaveBeenCalled();
    expect(new URLSearchParams(window.location.search).get("project")).toBeNull();
  });

  it("never competes with a room link over the workspace selector", async () => {
    const roomId = `room_${"b".repeat(24)}`;
    window.history.replaceState(
      null,
      "",
      `/threads/?workspace=${workspaceId}&room=${roomId}&project=p1`,
    );
    const value = directory();
    renderHook(() => useProjectWorkspaceRoute(value));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(value.selectWorkspace).not.toHaveBeenCalled();
    expect(new URLSearchParams(window.location.search).get("workspace")).toBe(workspaceId);
  });

  it("restores the personal workspace for a personal project link", async () => {
    window.history.replaceState(null, "", "/projects/?project=personal-project");
    const value = { ...directory(), selectedWorkspaceId: workspaceId };
    renderHook(() => useProjectWorkspaceRoute(value));
    window.dispatchEvent(new PopStateEvent("popstate"));
    await waitFor(() => expect(value.selectWorkspace).toHaveBeenCalledWith(""));
  });

  it("leaves the current selection alone when it already matches the link", async () => {
    window.history.replaceState(null, "", `/projects/?project=p1&workspace=${workspaceId}`);
    const value = { ...directory(), selectedWorkspaceId: workspaceId };
    renderHook(() => useProjectWorkspaceRoute(value));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(value.selectWorkspace).not.toHaveBeenCalled();
  });
});

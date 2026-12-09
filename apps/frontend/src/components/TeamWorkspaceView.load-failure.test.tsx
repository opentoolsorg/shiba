// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { TeamWorkspaceDetail } from "@shiba/shared";
import { TeamWorkspaceView } from "./TeamWorkspaceView";

const id = `ws_${"a".repeat(24)}`;
const actorId = "owner@example.com";
const membership = { workspaceId: id, userId: actorId, role: "owner" as const, version: 2, joinedAt: 1 };
const workspace: TeamWorkspaceDetail = { workspaceId: id, name: "Acme team", version: 7, createdAt: 1, membership, members: [membership], invitations: [] };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("offers a retry instead of a lost-access message when the workspace read fails on the server", async () => {
  let failing = true;
  const onChanged = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async () => (failing
    ? Response.json({ error: "Internal error." }, { status: 500 })
    : Response.json({ workspace }))));
  render(<TeamWorkspaceView actorId={actorId} workspaceId={id} onChanged={onChanged} />);

  await screen.findByRole("heading", { name: "Couldn't load this workspace" });
  expect(screen.queryByRole("heading", { name: "Workspace unavailable" })).toBeNull();
  expect(onChanged).not.toHaveBeenCalled();

  failing = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("heading", { name: "Acme team" });
  expect(screen.queryByRole("heading", { name: "Couldn't load this workspace" })).toBeNull();
});

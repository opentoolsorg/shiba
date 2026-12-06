// @vitest-environment happy-dom
import { cleanup, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { storedApprovalInputHash } from "@shiba/shared";
import type { StoredApproval } from "../types";
import { RoomApprovalReview } from "./RoomApprovalReview";
import { StoredApprovalCard } from "./WorkspacePanel";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function semanticFields(container: HTMLElement): string[][] {
  return Array.from(container.querySelectorAll('[data-testid="approval-semantic-fields"] > div')).map((row) => [
    row.querySelector("dt")?.textContent ?? "",
    row.querySelector("dd")?.textContent ?? "",
  ]);
}

describe("approval card semantic parity", () => {
  it("renders one payload with identical fields in Home and the room review", async () => {
    const createdAt = Date.now() - 60_000;
    const stored: StoredApproval = {
      threadKey: "requester@example.com",
      approvalId: "approval-1",
      repoUrl: "https://github.com/acme/project",
      task: "Prepare the reviewed launch brief.",
      baseBranch: "main",
      publishPullRequest: true,
      runtime: "sandbox",
      status: "pending",
      createdAt,
      kind: "run",
    };
    const inputHash = storedApprovalInputHash(stored);
    expect(inputHash).toMatch(/^[a-f0-9]{64}$/);

    const home = render(<StoredApprovalCard approval={stored} decided={false} onDecide={vi.fn()} />);
    const homeFields = semanticFields(home.container);
    home.unmount();

    const roomApproval = {
      ...stored,
      collaborationHandoffId: "handoff-1",
    };
    // Microtask-only responses: Response.json() reads its body through a web
    // ReadableStream in happy-dom, and that read can queue behind other work on a
    // loaded CI worker. RoomApprovalReview treats a failed body read as an error
    // card, so the approval never rendered within the wait. A fresh object per
    // call keeps repeated loads (mount, interval, focus) independent.
    const jsonResponse = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as Response;
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({
      approval: roomApproval,
      inputHash,
      requesterUserId: "requester@example.com",
      handoffId: "handoff-1",
    })));
    const room = render(<RoomApprovalReview
      workspaceId={`ws_${"a".repeat(24)}`}
      roomId="room-1"
      handoffId="handoff-1"
      actorId="requester@example.com"
    />);
    await within(room.container).findByRole("button", { name: "Approve run" });

    expect(semanticFields(room.container)).toEqual(homeFields);
    expect(homeFields.map(([label]) => label)).toEqual(["Actor", "Target", "Action", "Frozen input hash", "Expires"]);
    expect(homeFields[3]?.[1]).toBe(inputHash?.slice(0, 12));
  });
});

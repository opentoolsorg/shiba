// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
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
    const createdAt = Date.UTC(2026, 11, 3, 12, 0, 0);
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
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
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
    await screen.findByRole("button", { name: "Approve run" });

    expect(semanticFields(room.container)).toEqual(homeFields);
    expect(homeFields.map(([label]) => label)).toEqual(["Actor", "Target", "Action", "Frozen input hash", "Expires"]);
    expect(homeFields[3]?.[1]).toBe(inputHash?.slice(0, 12));
  });
});

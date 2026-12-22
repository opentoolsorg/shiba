// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ConversationRoomPresence, RemoteAgentStream } from "./ConversationRoomPresence";

describe("conversation room status", () => {
  it("shows active viewers, typing, and another viewer's live agent text", () => {
    render(
      <>
        <ConversationRoomPresence
          status="connected"
          viewerId="self"
          viewers={[
            { viewerId: "self", joinedAt: 1, typing: false, label: "owner@example.test" },
            { viewerId: "other", joinedAt: 2, typing: true, label: "owner@example.test", cursor: { x: 0.5, y: 0.25 } },
          ]}
        />
        <RemoteAgentStream stream={{ streamId: "stream-1", viewerId: "other", text: "Working through it" }} />
      </>,
    );

    expect(screen.getAllByRole("status")[0]?.textContent).toContain("2 viewers here");
    expect(screen.getAllByRole("status")[0]?.textContent).toContain("Another viewer is typing");
    expect(screen.getAllByTitle("owner@example.test").map((item) => item.textContent)).toEqual(["owner (this tab)", "owner (another tab)"]);
    expect(screen.getByRole("status", { name: "Live agent response from another viewer" }).textContent)
      .toContain("Working through it");
  });
});

describe("conversation viewer names", () => {
  const viewer = (viewerId: string, label: string, typing = false) => ({ viewerId, joinedAt: 1, typing, label });
  it("names another person who types, and gives the whole address when two would read the same", () => {
    const { container } = render(<ConversationRoomPresence status="connected" viewerId="self" viewers={[
      viewer("self", "asha@a.test"), viewer("v2", "ben@a.test", true), viewer("v3", "asha@b.test"),
    ]} />);
    expect(container.textContent).toContain("ben is typing");
    expect([...container.querySelectorAll("li")].map((item) => item.textContent)).toEqual(["asha@a.test (this tab)", "ben", "asha@b.test"]);
  });
});

describe("presence chips composition (chain-review regression)", () => {
  it("keeps legacy /presence agent chips when no server agent viewers exist (flag off)", async () => {
    const { presenceChipsFor } = await import("./collab/PresenceStack");
    const chips = presenceChipsFor(
      [
        { actorId: "human:owner@example.test", label: "owner@example.test", state: "online" },
        { actorId: "agent:writer", label: "Writer", state: "working" },
      ],
      [{ viewerId: "self", label: "owner@example.test", status: "online" }],
    );
    expect(chips.some((chip) => chip.actorId === "agent:writer" && chip.state === "working")).toBe(true);
    expect(chips.some((chip) => chip.actorId === "human:owner@example.test")).toBe(true);
  });


  it("does not collapse two agents that share a display label", async () => {
    const { PresenceStack } = await import("./collab/PresenceStack");
    const viewers = [
      { viewerId: "v-agent-1", label: "agent:Riley", status: "working" as const, actorKind: "agent" as const, typing: false },
      { viewerId: "v-agent-2", label: "agent:Riley", status: "online" as const, actorKind: "agent" as const, typing: false },
    ];
    const { container } = render(<PresenceStack viewers={viewers as never} selfViewerId={null} />);
    expect(container.querySelectorAll("li")).toHaveLength(2);
  });

  it("still groups the same human across devices by label", async () => {
    const { PresenceStack } = await import("./collab/PresenceStack");
    const viewers = [
      { viewerId: "v-tab-1", label: "human:owner@example.test", status: "online" as const, actorKind: "human" as const, typing: false },
      { viewerId: "v-tab-2", label: "human:owner@example.test", status: "away" as const, actorKind: "human" as const, typing: false },
    ];
    const { container } = render(<PresenceStack viewers={viewers as never} selfViewerId={null} />);
    expect(container.querySelectorAll("li")).toHaveLength(1);
  });

  it("replaces legacy agent chips with realtime agent viewers when the server emits them (flag on)", async () => {
    const { presenceChipsFor } = await import("./collab/PresenceStack");
    const chips = presenceChipsFor(
      [{ actorId: "agent:writer", label: "Writer", state: "working" }],
      [{ viewerId: "v1", label: "Writer", status: "working", actorKind: "agent" }],
    );
    expect(chips.some((chip) => chip.actorId === "agent:writer")).toBe(false);
    expect(chips.some((chip) => chip.actorId === "realtime:v1" && chip.state === "working")).toBe(true);
  });
});

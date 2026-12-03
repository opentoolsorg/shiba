import { describe, expect, it } from "vitest";
import type { TokenRecord } from "../src/agent-tokens.js";
import {
  COLLAB_TENANT_ID,
  COLLAB_WORKSPACE_ID,
  createCollaborationMessage,
  createCollaborationRoom,
  humanActorId,
  type CollaborationScope,
} from "../src/collaboration-store.js";
import type { Env } from "../src/env.js";
import { createToolRegistry, visibleToolsForPrincipal } from "../src/mcp-gateway.js";
import { registerRunTools } from "../src/mcp-run-tools.js";
import { registerMcpServeTools, roomUserIdForMcpPrincipal } from "../src/mcp-serve.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const owner: TokenRecord = {
  principal: "owner@example.test",
  scopes: ["rooms:read", "runs:read", "sandbox:exec"],
  created: 1,
  revoked: false,
};

function fixture() {
  const d1 = customAgentD1();
  const env = { AGENT_AUDIT: d1.database } as unknown as Env;
  const registry = createToolRegistry(env);
  registerMcpServeTools(registry, env);
  registerRunTools(registry, env);
  return { env, registry, sqlite: d1.sqlite };
}

function scope(userId = owner.principal): CollaborationScope {
  return { tenantId: COLLAB_TENANT_ID, workspaceId: COLLAB_WORKSPACE_ID, userId };
}

async function seedRoom(env: Env) {
  const ownerScope = scope();
  const room = await createCollaborationRoom(env, ownerScope, {
    roomId: "room_0123456789abcdef01234567",
    title: "Launch room",
    visibility: "private",
    createdAt: 1,
  });
  for (const [messageId, body, createdAt] of [
    ["msg-1", "First human update", 2],
    ["msg-2", "Second human update", 3],
  ] as const) {
    const inserted = await createCollaborationMessage(env, ownerScope, {
      messageId,
      tenantId: ownerScope.tenantId,
      workspaceId: ownerScope.workspaceId,
      roomId: room.roomId,
      senderUserId: ownerScope.userId,
      senderActorId: humanActorId(ownerScope.userId),
      senderKind: "human",
      body,
      profileVersion: null,
      createdAt,
    });
    if (!inserted) throw new Error("message fixture was not inserted");
  }
  return room;
}

const data = (result: { structuredContent?: unknown }) => result.structuredContent as Record<string, unknown>;

describe("MCP server room tools", () => {
  it("lists the server-mode tools for a scoped principal and no approve verb", () => {
    const { registry } = fixture();
    const names = visibleToolsForPrincipal(registry.tools(), owner).map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["list_rooms", "read_messages", "queue_run"]));
    expect(names.filter((name) => /approve|decide|resolve/i.test(name))).toEqual([]);
    const withoutRooms = visibleToolsForPrincipal(registry.tools(), { ...owner, scopes: ["runs:read"] }).map((tool) => tool.name);
    expect(withoutRooms).not.toContain("list_rooms");
    expect(withoutRooms).not.toContain("read_messages");
  });

  it("lists only membership-visible rooms and reads a bounded ascending message page", async () => {
    const { env, registry, sqlite } = fixture();
    using _db = sqlite;
    const room = await seedRoom(env);

    const rooms = await registry.invoke("list_rooms", {}, owner);
    expect(rooms.isError).toBeUndefined();
    expect(data(rooms).rooms).toEqual([
      expect.objectContaining({ roomId: room.roomId, title: "Launch room", visibility: "private", memberCount: 1 }),
    ]);

    const read = await registry.invoke("read_messages", { roomId: room.roomId, limit: 1 }, owner);
    expect(read.isError).toBeUndefined();
    const body = data(read);
    expect(body.securityNotice).toContain("untrusted collaboration content");
    expect(body.messages).toEqual([
      expect.objectContaining({
        messageId: "msg-2",
        body: "Second human update",
        untrusted: true,
        sender: expect.objectContaining({ kind: "human", actorId: "human:owner@example.test" }),
      }),
    ]);
    expect(body.retainedMessages).toBe(2);
  });

  it("does not disclose another user's room or message content", async () => {
    const { env, registry, sqlite } = fixture();
    using _db = sqlite;
    const room = await seedRoom(env);
    const outsider: TokenRecord = { ...owner, principal: "outsider@example.test" };

    const rooms = await registry.invoke("list_rooms", {}, outsider);
    expect(data(rooms).rooms).toEqual([]);
    const read = await registry.invoke("read_messages", { roomId: room.roomId }, outsider);
    expect(read.isError).toBe(true);
    expect(JSON.stringify(read)).not.toContain("Second human update");
  });

  it("binds OAuth room reads to the consenting owner and refuses machine-owner identities", async () => {
    const { env, registry, sqlite } = fixture();
    using _db = sqlite;
    const room = await seedRoom(env);
    const oauthOwner: TokenRecord = {
      ...owner,
      principal: "oauth:shc_0123456789abcdef0123456789abcdef:owner@example.test",
    };
    expect(roomUserIdForMcpPrincipal(oauthOwner)).toBe("owner@example.test");
    const rooms = await registry.invoke("list_rooms", {}, oauthOwner);
    expect((data(rooms).rooms as Array<{ roomId: string }>).map((item) => item.roomId)).toEqual([room.roomId]);

    const machineOwner: TokenRecord = { ...owner, principal: "oauth:shc_0123456789abcdef0123456789abcdef:owner:ops" };
    expect(roomUserIdForMcpPrincipal(machineOwner)).toBeNull();
    expect(data(await registry.invoke("list_rooms", {}, machineOwner)).rooms).toEqual([]);
  });

  it("refuses approve-over-MCP as an unknown tool rather than executing a decision", async () => {
    const { registry } = fixture();
    const result = await registry.invoke("approve", { approvalId: "approval-1", approved: true }, owner);
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain('Unknown tool "approve"');
  });

  it("rejects invalid message-read input before any room lookup", async () => {
    const { registry } = fixture();
    const result = await registry.invoke("read_messages", { roomId: "room_0123456789abcdef01234567", limit: 101 }, owner);
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("Invalid arguments");
  });
});

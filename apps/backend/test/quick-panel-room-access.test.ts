import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleCollaboration } from "../src/collaboration-routes.js";
import type { Env } from "../src/env.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const state = vi.hoisted(() => ({ userId: "owner@example.test" }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  resolveRequestIdentity: async () => ({ authorized: true, userId: state.userId }),
  isAuthorizedRequest: vi.fn(async () => true),
  resolveUserId: vi.fn(async () => state.userId),
}));

const OWNER = "owner@example.test";
const MEMBER = "member@example.test";
const OUTSIDER = "outsider@example.test";

beforeEach(() => {
  state.userId = OWNER;
});

/** The desktop quick panel's requests: room list, message, then attachment, each scoped by X-Shiba-Workspace. */
async function fixture() {
  const { database } = customAgentD1();
  const env = { AGENT_AUDIT: database } as unknown as Env;
  const workspace = await createTeamWorkspace(env, OWNER, { name: "Product team" });
  const invitation = await createTeamWorkspaceInvitation(env, workspace.workspaceId, OWNER, { email: MEMBER, role: "member" });
  await acceptTeamWorkspaceInvitation(env, MEMBER, invitation.token);
  const other = await createTeamWorkspace(env, OUTSIDER, { name: "Elsewhere" });
  const send = async (as: string, path: string, selected: string, init: { method?: string; json?: unknown; form?: FormData } = {}) => {
    state.userId = as;
    const method = init.method ?? "GET";
    const response = await handleCollaboration(
      new Request(`https://worker.test/api/collaboration${path}`, {
        method,
        headers: {
          ...(init.json === undefined ? {} : { "Content-Type": "application/json" }),
          ...(method === "GET" ? {} : { Origin: "https://worker.test" }),
          "X-Shiba-Workspace": selected,
        },
        ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
        ...(init.form ? { body: init.form } : {}),
      }),
      env,
    );
    if (!response) throw new Error(`No collaboration route answered ${method} ${path}`);
    return response;
  };
  const created = await (await send(OWNER, "/rooms", workspace.workspaceId, { method: "POST", json: { title: "General", visibility: "shared" } })).json() as {
    room: { roomId: string };
  };
  expect((await send(OWNER, `/rooms/${created.room.roomId}/members`, workspace.workspaceId, { method: "POST", json: { userId: MEMBER } })).status).toBe(201);
  return { workspace, other, roomId: created.room.roomId, send };
}

const screenshotForm = () => {
  const form = new FormData();
  form.set("file", new File([new Uint8Array([137, 80, 78, 71])], "screenshot-20261210-090507.png", { type: "image/png" }));
  return form;
};

describe("quick panel room access", () => {
  it("lets a workspace member list group chats and post into one", async () => {
    const f = await fixture();
    const listed = await f.send(MEMBER, "/rooms?kind=room", f.workspace.workspaceId);
    expect(listed.status).toBe(200);
    expect(((await listed.json()) as { rooms: Array<{ roomId: string }> }).rooms.map((room) => room.roomId)).toContain(f.roomId);
    const posted = await f.send(MEMBER, `/rooms/${f.roomId}/messages`, f.workspace.workspaceId, {
      method: "POST",
      json: { body: "Release is green", messageId: `msg_${"c".repeat(32)}` },
    });
    expect(posted.status).toBe(201);
  });

  it("denies another workspace's member selecting this workspace", async () => {
    const f = await fixture();
    const listed = await f.send(OUTSIDER, "/rooms?kind=room", f.workspace.workspaceId);
    expect(listed.status).toBe(404);
    expect(JSON.stringify(await listed.json())).not.toContain(f.roomId);
    const posted = await f.send(OUTSIDER, `/rooms/${f.roomId}/messages`, f.workspace.workspaceId, {
      method: "POST",
      json: { body: "let me in", messageId: `msg_${"d".repeat(32)}` },
    });
    expect(posted.status).toBe(404);
  });

  it("denies a room from one workspace when the request selects the sender's own workspace", async () => {
    const f = await fixture();
    const posted = await f.send(OUTSIDER, `/rooms/${f.roomId}/messages`, f.other.workspaceId, {
      method: "POST",
      json: { body: "cross-workspace", messageId: `msg_${"e".repeat(32)}` },
    });
    expect(posted.status).toBe(404);
  });

  it("denies a screenshot upload onto a message in a workspace the sender does not belong to", async () => {
    const f = await fixture();
    const messageId = `msg_${"f".repeat(32)}`;
    const posted = await f.send(MEMBER, `/rooms/${f.roomId}/messages`, f.workspace.workspaceId, {
      method: "POST",
      json: { body: "see attached", messageId },
    });
    expect(posted.status).toBe(201);
    for (const selected of [f.workspace.workspaceId, f.other.workspaceId]) {
      const upload = await f.send(OUTSIDER, `/rooms/${f.roomId}/messages/${messageId}/attachments`, selected, {
        method: "POST",
        form: screenshotForm(),
      });
      expect(upload.status).toBe(404);
    }
  });
});

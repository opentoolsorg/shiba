import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GuestInvitation } from "@shiba/shared";
import type { Env } from "../src/env.js";
import { archiveFile, createEmptyTextFile, updateTextFileContent } from "../src/files/files-store.js";
import { handleGovernance } from "../src/governance-routes.js";
import { updateWorkspaceSharingPolicy } from "../src/governance/governance-store.js";
import { handleGuestLink } from "../src/governance/guest-link-routes.js";
import { inviteWorkspaceGuest, openGuestLink } from "../src/governance/guests-store.js";
import { createNote } from "../src/notes/notes-store.js";
import { acceptTeamWorkspaceInvitation, changeTeamWorkspaceMember, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { governanceD1Fixture } from "./fixtures/governance-d1.js";

const OWNER = "owner@example.test";
const MEMBER = "member@example.test";
const GUEST = "guest@example.test";
const DAY = 86_400_000;

const actor = vi.hoisted(() => ({ email: "" }));
vi.mock("../src/request-auth.js", async (original) => ({ ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true, resolveUserId: async () => actor.email,
}));
beforeEach(() => { actor.email = OWNER; });

async function fixture() {
  const { env: base, sqlite } = await governanceD1Fixture();
  const objects = new Map<string, Uint8Array>();
  const send = vi.fn(async (_mail: unknown) => ({}));
  const env = {
    ...base,
    BETTER_AUTH_URL: "https://shiba.test", BETTER_AUTH_VERIFICATION_FROM: "auth@example.test", SEND_EMAIL: { send },
    FILES: {
      put: async (key: string, bytes: Uint8Array) => { objects.set(key, new Uint8Array(bytes)); return {}; },
      get: async (key: string) => {
        const bytes = objects.get(key);
        return bytes ? new Response(bytes.slice()) : null;
      },
      delete: async (key: string) => { objects.delete(key); },
    },
  } as unknown as Env;
  const { workspaceId } = await createTeamWorkspace(env, OWNER, { name: "Acme" });
  const join = await createTeamWorkspaceInvitation(env, workspaceId, OWNER, { email: MEMBER, role: "member" });
  await acceptTeamWorkspaceInvitation(env, MEMBER, join.token);
  const { file } = await createEmptyTextFile(env, { workspaceId, scope: "workspace", name: "plan.html", createdBy: OWNER });
  await updateTextFileContent(env, file.id, { content: "<script>1</script>", expectedVersion: file.version });
  const note = await createNote(env, { workspaceId, scope: "workspace", title: "Launch", markdown: "# Launch plan", createdBy: OWNER });
  const headers = { Origin: "https://shiba.test", "Content-Type": "application/json" };
  const guests = async (method = "GET", body?: unknown, path = "") => (await handleGovernance(new Request(
    `https://shiba.test/api/governance/${workspaceId}/guests${path}`,
    { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) },
  ), env))!;
  const open = async (token: string, action = "open") => (await handleGuestLink(new Request(
    `https://shiba.test/api/guest/${action}`, { method: "POST", headers, body: JSON.stringify({ token }) },
  ), env))!;
  const list = async () => (await (await guests()).json() as { guests: GuestInvitation[] }).guests;
  /** The other person becomes an owner and takes the role of the inviter. */
  const demoteInviter = async () => {
    await changeTeamWorkspaceMember(env, workspaceId, OWNER, MEMBER, { role: "owner", expectedVersion: 1 });
    await changeTeamWorkspaceMember(env, workspaceId, MEMBER, OWNER, { role: "member", expectedVersion: 1 });
    actor.email = MEMBER;
  };
  return { env, sqlite, send, workspaceId, file, note, guests, open, list, demoteInviter };
}

describe("workspace guests", () => {
  it("emails a link that opens one note and tells the owner that it was opened", async () => {
    const f = await fixture();
    const invited = await f.guests("POST", { email: GUEST, resourceKind: "note", resourceId: f.note.id });
    expect(invited.status).toBe(201);
    const { token, guestId, emailed } = await invited.json() as { token: string; guestId: string; emailed: boolean };
    expect(emailed).toBe(true);
    expect(f.send.mock.calls[0]?.[0]).toMatchObject({ text: expect.stringContaining(`https://shiba.test/guest/#${token}`) });
    expect(JSON.stringify(f.sqlite.prepare("SELECT * FROM workspace_guests").all())).not.toContain(token);

    expect(await f.list()).toEqual([{ guestId, email: GUEST, itemName: "Launch", formerInviter: null, openedAt: null, expiresAt: expect.any(Number) }]);
    const opened = await f.open(token);
    expect(await opened.json()).toMatchObject({ kind: "note", name: "Launch", markdown: "# Launch plan", invitedBy: OWNER, workspaceName: "Acme" });
    expect((await f.open(token, "file")).status).toBe(404);
    expect(await f.list()).toMatchObject([{ openedAt: expect.any(Number) }]);
  });

  it("gives a file only as a download that cannot run in the browser", async () => {
    const f = await fixture();
    const { token } = await inviteWorkspaceGuest(f.env, f.workspaceId, OWNER, { email: GUEST, resourceKind: "file", resourceId: f.file.id });
    expect(await (await f.open(token)).json()).toMatchObject({ kind: "file", name: "plan.html", size: 18 });
    const download = await f.open(token, "file");
    expect(await download.text()).toBe("<script>1</script>");
    expect(download.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(download.headers.get("Content-Disposition")).toMatch(/^attachment; filename="plan.html"/);
  });

  it.each<[string, (f: Awaited<ReturnType<typeof fixture>>, guestId: string) => Promise<unknown>]>([
    ["an owner removes the guest", (f, guestId) => f.guests("DELETE", undefined, `/${guestId}`)],
    ["guest invites are turned off", (f) => updateWorkspaceSharingPolicy(f.env, f.workspaceId, OWNER, { guestInvitesAllowed: false, expectedVersion: 0 })],
    ["the file is archived", (f) => archiveFile(f.env, f.file.id)],
    ["the inviter is no longer an owner or admin", (f) => f.demoteInviter()],
  ])("stops the link when %s", async (_reason, change) => {
    const f = await fixture();
    const { token, guestId } = await inviteWorkspaceGuest(f.env, f.workspaceId, OWNER, { email: GUEST, resourceKind: "file", resourceId: f.file.id });
    expect((await f.open(token)).status).toBe(200);
    await change(f, guestId);
    expect((await f.open(token)).status).toBe(404);
    expect((await f.open(token, "file")).status).toBe(404);
  });

  it("does not count an opening when the content is missing", async () => {
    const f = await fixture();
    const { token } = await inviteWorkspaceGuest(f.env, f.workspaceId, OWNER, { email: GUEST, resourceKind: "note", resourceId: f.note.id });
    expect((await f.open(token, "file")).status).toBe(404);
    await f.env.FILES!.delete(f.note.r2Key);
    expect((await f.open(token)).status).toBe(404);
    expect(await f.list()).toMatchObject([{ openedAt: null }]);
  });

  it("shows an owner why a link does not open, and lets the owner remove it", async () => {
    const f = await fixture();
    const { guestId } = await inviteWorkspaceGuest(f.env, f.workspaceId, OWNER, { email: GUEST, resourceKind: "file", resourceId: f.file.id });
    await f.demoteInviter();
    expect(await f.list()).toMatchObject([{ guestId, itemName: "plan.html", formerInviter: OWNER }]);
    await archiveFile(f.env, f.file.id);
    expect(await f.list()).toMatchObject([{ guestId, itemName: null }]);
    expect((await f.guests("DELETE", undefined, `/${guestId}`)).status).toBe(200);
    expect(await f.list()).toEqual([]);
  });

  it("stops the link after 7 days, also a link of the older version with a longer life", async () => {
    const f = await fixture();
    const { token } = await inviteWorkspaceGuest(f.env, f.workspaceId, OWNER, { email: GUEST, resourceKind: "file", resourceId: f.file.id }, 1000);
    expect(await openGuestLink(f.env, token, 1000 + 7 * DAY - 1)).toMatchObject({ item: { name: "plan.html" } });
    expect(await openGuestLink(f.env, token, 1000 + 7 * DAY)).toBeNull();
    f.sqlite.prepare("UPDATE workspace_guests SET expires_at=?").run(1000 + 365 * DAY);
    expect(await openGuestLink(f.env, token, 2000)).toBeNull();
  });

  it("refuses items that the workspace does not share, and people who cannot invite", async () => {
    const f = await fixture();
    const personal = await createNote(f.env, { workspaceId: f.workspaceId, scope: "personal", title: "Private", markdown: "", createdBy: MEMBER });
    const other = await createTeamWorkspace(f.env, OWNER, { name: "Other" });
    const foreign = await createNote(f.env, { workspaceId: other.workspaceId, scope: "workspace", title: "Foreign", markdown: "", createdBy: OWNER });
    for (const resourceId of [personal.id, foreign.id])
      expect((await f.guests("POST", { email: GUEST, resourceKind: "note", resourceId })).status).toBe(404);
    actor.email = MEMBER;
    expect((await f.guests("POST", { email: GUEST, resourceKind: "note", resourceId: f.note.id })).status).toBe(403);
    expect((await f.guests()).status).toBe(403);
    expect(f.send).not.toHaveBeenCalled();
  });

  it("stops at 100 invites in 7 days", async () => {
    const f = await fixture();
    f.sqlite.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<100)
      INSERT INTO workspace_guests(tenant_id,workspace_id,guest_id,email,invited_by,token_hash,created_at)
      SELECT 'self-hosted',?,'wgst_'||i,'g@example.test',?,'hash'||i,? FROM n`).run(f.workspaceId, OWNER, Date.now());
    expect((await f.guests("POST", { email: GUEST, resourceKind: "note", resourceId: f.note.id })).status).toBe(429);
    expect(f.sqlite.prepare("SELECT COUNT(*) AS count FROM workspace_resource_grants").get()).toEqual({ count: 0 });
    expect(f.send).not.toHaveBeenCalled();
  });

  it("puts a long title with line breaks into the email as one short line", async () => {
    const f = await fixture();
    const note = await createNote(f.env, { workspaceId: f.workspaceId, scope: "workspace", title: `Plan\r\nBcc: ${"x".repeat(1000)}`, markdown: "", createdBy: MEMBER });
    expect((await f.guests("POST", { email: GUEST, resourceKind: "note", resourceId: note.id })).status).toBe(201);
    expect(f.send.mock.calls[0]?.[0]).toMatchObject({ subject: `${OWNER} shared "Plan Bcc: ${"x".repeat(90)}" with you` });
  });
});

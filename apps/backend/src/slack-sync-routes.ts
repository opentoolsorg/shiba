import { z } from "zod";
import { slackSyncBackfillSchema, slackSyncConnectSchema, slackSyncLinkCreateSchema, slackSyncMemberBeginSchema, slackSyncMemberDecisionSchema, slackSyncDmConsentSchema, slackSyncImportCreateSchema, slackSyncSettingsSchema } from "@shiba/shared";
import { resolveOrgForApiRequest } from "./org-request-auth.js";
import { resolveWorkspaceNativeMember, type WorkspaceNativeMember } from "./workspace-native-authority.js";
import { rejectCrossOriginMutation, rejectNonJsonMutation } from "./dashboard-mutation.js";
import { SlackInstallationError } from "./slack-installations-crypto.js";
import { ensureSlackInstallations, type SlackInstallationEnv } from "./slack-installations-store.js";
import { assertWorkspaceMemberCurrent } from "./workspace-integrations-store.js";
import { activeLinkForChannel, connectWorkspaceSlackInstallation, connectionForWorkspace, createChannelLink, disconnectMemberAccount, listChannelLinks, listDmLinksForUser, listOutboundForUser, memberAccountForUser, setDmConsent, pauseLinksForConnection, resumeLinksForConnection, unlinkChannel, updateChannelLink, updateConnection } from "./sync-store.js";
import { startSlackSyncMemberOAuth } from "./slack-sync-member-oauth.js";
import { runSlackBackfill } from "./slack-sync-backfill.js";
import { endSlackImport, listSlackImports, startSlackImport } from "./slack-import/store.js";
import { COLLAB_TENANT_ID, humanActorId } from "./collaboration-store.js";
import type { Env } from "./env.js";

const prefix = "/api/slack/sync";
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });
async function nativeMember(request: Request, env: Env): Promise<{ tenantId: string; member: WorkspaceNativeMember; canManage: boolean } | Response> {
  const auth = await resolveOrgForApiRequest(request, env, { allowMemberWrite: true });
  if (auth instanceof Response || auth.principal || !auth.workspace) return json({ error: "slack_sync_workspace_required" }, 403);
  const member = await resolveWorkspaceNativeMember(request, env, auth.workspace);
  if (!member) return json({ error: "slack_sync_native_member_required" }, 403);
  const tenantId = COLLAB_TENANT_ID;
  return { tenantId, member, canManage: member.role === "owner" || member.role === "admin" };
}
async function input(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > 8192) throw new SlackInstallationError("slack_sync_request_too_large", 413);
  try { return JSON.parse(text || "{}"); } catch { throw new SlackInstallationError("slack_sync_request_invalid", 400); }
}
async function activeInstallation(env: SlackInstallationEnv, workspaceId: string) {
  await ensureSlackInstallations(env);
  return await env.AGENT_AUDIT.prepare("SELECT * FROM slack_installations WHERE workspace_id=? AND state='active' ORDER BY created_at DESC LIMIT 1").bind(workspaceId).first<{ id: string; team_id: string }>() ?? null;
}
async function roomExists(env: Env, tenantId: string, workspaceId: string, roomId: string, userId: string) {
  return Boolean(await env.AGENT_AUDIT.prepare(
    "SELECT 1 FROM collaboration_rooms r JOIN collaboration_memberships m ON m.tenant_id=r.tenant_id AND m.workspace_id=r.workspace_id AND m.room_id=r.room_id WHERE r.tenant_id=? AND r.workspace_id=? AND r.room_id=? AND m.actor_id=? AND m.status='active'",
  ).bind(tenantId, workspaceId, roomId, humanActorId(userId)).first());
}
export async function handleSlackSync(request: Request, env: Env, execution?: { waitUntil(promise: Promise<unknown>): void }): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== prefix && !url.pathname.startsWith(prefix + "/")) return null;
  try {
    if (!request.headers.has("X-Shiba-Workspace")) return json({ error: "workspace_selector_required" }, 400);
    if (request.method !== "GET") { const denied = rejectCrossOriginMutation(request) ?? rejectNonJsonMutation(request); if (denied) return denied; }
    const resolved = await nativeMember(request, env);
    if (resolved instanceof Response) return resolved;
    const { tenantId, member, canManage } = resolved;
    const connection = await connectionForWorkspace(env, tenantId, member.workspaceId);
    if (request.method === "GET" && url.pathname === prefix) {
      return json({
        workspaceId: member.workspaceId, actorId: member.userId, canManage, connection,
        links: connection ? await listChannelLinks(env, tenantId, member.workspaceId, connection.connectionId) : [],
        imports: canManage ? await listSlackImports(env, tenantId, member.workspaceId) : [],
        memberAccount: await memberAccountForUser(env, tenantId, member.workspaceId, member.userId),
        outbound: await listOutboundForUser(env, tenantId, member.workspaceId, member.userId),
        dmLinks: await listDmLinksForUser(env, tenantId, member.workspaceId, member.userId, "slack"),
        health: connection ? await (await import("./sync-health.js")).syncHealthSummary(env, tenantId, member.workspaceId, "slack").catch(() => undefined) : undefined,
      });
    }
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const body = await input(request);
    if (url.pathname === prefix + "/connect") {
      if (!canManage) throw new SlackInstallationError("slack_sync_manage_required", 403);
      const parsed = slackSyncConnectSchema.parse(body);
      const installation = await activeInstallation(env, member.workspaceId);
      if (!installation) throw new SlackInstallationError("slack_sync_installation_required", 409);
      await assertWorkspaceMemberCurrent(env, member, true);
      const next = await connectWorkspaceSlackInstallation(env, { tenantId, workspaceId: member.workspaceId, userId: member.userId, installationId: installation.id, teamId: installation.team_id, autoLink: parsed.autoLink, now: Date.now() });
      await resumeLinksForConnection(env, next.connectionId, Date.now());
      return json({ ok: true, connection: next });
    }
    if (!connection) throw new SlackInstallationError("slack_sync_connection_required", 409);
    if (url.pathname === prefix + "/disconnect") {
      if (!canManage) throw new SlackInstallationError("slack_sync_manage_required", 403);
      const now = Date.now();
      await updateConnection(env, tenantId, member.workspaceId, connection.connectionId, { status: "disconnected", disconnectedAt: now, now });
      await pauseLinksForConnection(env, connection.connectionId, now);
      return json({ ok: true });
    }
    if (url.pathname === prefix + "/settings") {
      if (!canManage) throw new SlackInstallationError("slack_sync_manage_required", 403);
      const parsed = slackSyncSettingsSchema.parse(body);
      await updateConnection(env, tenantId, member.workspaceId, connection.connectionId, { autoLink: parsed.autoLink, now: Date.now() });
      return json({ ok: true });
    }
    if (url.pathname === prefix + "/links") {
      if (!canManage) throw new SlackInstallationError("slack_sync_manage_required", 403);
      const parsed = slackSyncLinkCreateSchema.parse(body);
      if (connection.status !== "connected") throw new SlackInstallationError("slack_sync_connection_disconnected", 409);
      if (!await roomExists(env, tenantId, member.workspaceId, parsed.roomId, member.userId)) throw new SlackInstallationError("slack_sync_room_unavailable", 404);
      const link = await createChannelLink(env, { tenantId, workspaceId: member.workspaceId, connectionId: connection.connectionId, channelId: parsed.channelId, channelName: parsed.channelName ?? null, roomId: parsed.roomId, userId: member.userId, history: parsed.history, now: Date.now() });
      const work = runSlackBackfill(env, tenantId, member.workspaceId, link.linkId).catch(() => {});
      if (execution) execution.waitUntil(work); else await work;
      return json({ ok: true, link }, 201);
    }
    const linkAction = /^\/api\/slack\/sync\/links\/([A-Za-z0-9_-]{1,128})\/(unlink|backfill)$/.exec(url.pathname);
    if (linkAction) {
      if (!canManage) throw new SlackInstallationError("slack_sync_manage_required", 403);
      if (linkAction[2] === "unlink") { await unlinkChannel(env, tenantId, member.workspaceId, linkAction[1]!, Date.now()); return json({ ok: true }); }
      slackSyncBackfillSchema.parse(body);
      const work = runSlackBackfill(env, tenantId, member.workspaceId, linkAction[1]!).catch(() => {});
      if (execution) execution.waitUntil(work); else await work;
      return json({ ok: true }, 202);
    }
    if (url.pathname === prefix + "/imports") {
      if (!canManage) throw new SlackInstallationError("slack_sync_manage_required", 403);
      const parsed = slackSyncImportCreateSchema.parse(body);
      if (connection.status !== "connected") throw new SlackInstallationError("slack_sync_connection_disconnected", 409);
      if (!await roomExists(env, tenantId, member.workspaceId, parsed.roomId, member.userId)) throw new SlackInstallationError("slack_sync_room_unavailable", 404);
      const link = await activeLinkForChannel(env, tenantId, member.workspaceId, connection.connectionId, parsed.channelId);
      if (link?.roomId === parsed.roomId) throw new SlackInstallationError("slack_import_channel_linked");
      await startSlackImport(env, { tenantId, workspaceId: member.workspaceId, roomId: parsed.roomId, slackTeamId: connection.externalWorkspaceId, slackChannelId: parsed.channelId, userId: member.userId, now: Date.now() });
      return json({ ok: true }, 201);
    }
    const importCancel = /^\/api\/slack\/sync\/imports\/(sij_[a-f0-9]{20})\/cancel$/.exec(url.pathname);
    if (importCancel) {
      if (!canManage) throw new SlackInstallationError("slack_sync_manage_required", 403);
      if (!await endSlackImport(env, { tenantId, workspaceId: member.workspaceId, jobId: importCancel[1]! }, "cancelled")) throw new SlackInstallationError("slack_import_not_running");
      return json({ ok: true });
    }
    if (url.pathname === prefix + "/member/begin") {
      if (connection.status !== "connected") throw new SlackInstallationError("slack_sync_connection_disconnected", 409);
      const parsed = slackSyncMemberBeginSchema.parse(body);
      const result = await startSlackSyncMemberOAuth(env, member, tenantId, connection.connectionId, parsed);
      return json({ ok: true, ...result });
    }
    if (url.pathname === prefix + "/member/dm/begin") {
      if (connection.status !== "connected") throw new SlackInstallationError("slack_sync_connection_disconnected", 409);
      const parsed = slackSyncDmConsentSchema.parse(body);
      if (!parsed.enabled) throw new SlackInstallationError("slack_sync_dm_consent_required", 400);
      const result = await startSlackSyncMemberOAuth(env, member, tenantId, connection.connectionId, { requestId: parsed.requestId, consent: true, dmConsent: true });
      return json({ ok: true, ...result });
    }
    if (url.pathname === prefix + "/member/dm") {
      const parsed = slackSyncDmConsentSchema.parse(body);
      if (parsed.enabled) {
        const account = await memberAccountForUser(env, tenantId, member.workspaceId, member.userId, "slack");
        if (!account || account.status !== "active") throw new SlackInstallationError("slack_sync_member_required", 409);
        if ((await import("./slack-sync-advanced.js")).checkSlackDmScopes(account.scopes).requiresReauthorization) throw new SlackInstallationError("slack_sync_dm_reauthorization_required", 409);
      }
      await setDmConsent(env, { tenantId, workspaceId: member.workspaceId, userId: member.userId, provider: "slack", enabled: parsed.enabled, now: Date.now() });
      return json({ ok: true, dmOptIn: parsed.enabled });
    }
    if (url.pathname === prefix + "/member/disconnect") {
      slackSyncMemberDecisionSchema.parse(body);
      await disconnectMemberAccount(env, tenantId, member.workspaceId, member.userId, Date.now());
      return json({ ok: true });
    }
    return json({ error: "not_found" }, 404);
  } catch (error) {
    if (error instanceof SlackInstallationError) return json({ error: error.code }, error.status);
    if (error instanceof z.ZodError) return json({ error: "slack_sync_request_invalid" }, 400);
    return json({ error: "slack_sync_unavailable" }, 503);
  }
}

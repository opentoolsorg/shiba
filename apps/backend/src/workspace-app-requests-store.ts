import { WORKSPACE_APP_REQUEST_OPEN_LIMIT, type WorkspaceAppRequest, type WorkspaceAppRequestCreate, type WorkspaceAppRequestDecision, type WorkspaceAppRequestStatus } from "@shiba/shared";
import type { Env } from "./env.js";
import { COLLAB_TENANT_ID } from "./collaboration-store.js";
import { createWorkspaceNotification } from "./notifications/notifications-store.js";
import { nativeWorkspaceAccountSql, type WorkspaceNativeMember } from "./workspace-native-authority.js";
import { WorkspaceIntegrationError, assertWorkspaceMemberCurrent, connectorAppKeys, ensureWorkspaceIntegrationSchema, insertGuarded, membershipSql, updateGuarded } from "./workspace-integrations-store.js";

/** Requests one member can create in 24 hours, withdrawn ones included. */
const WORKSPACE_APP_REQUEST_DAILY_LIMIT = 20;
const DAY_MS = 24 * 60 * 60_000, CLOSED_VISIBLE_MS = 30 * DAY_MS, LIST_LIMIT = 100, NOTIFY_LIMIT = 100;
interface RequestRow {
  id: string; workspace_id: string; request_key: string; provider_key: string | null; name: string; reason: string; status: WorkspaceAppRequestStatus;
  note: string | null; version: number; created_by: string; decided_by: string | null; created_at: number; updated_at: number; votes: number; mine: number;
}
/** Votes of current members only: a removed person no longer counts and is no longer named. */
const CURRENT_VOTES = `workspace_app_request_votes v JOIN team_workspace_memberships m ON m.tenant_id='${COLLAB_TENANT_ID}' AND m.workspace_id=v.workspace_id AND m.user_id=v.user_id AND m.status='active'`;
const FIELDS = `r.*, (SELECT COUNT(*) FROM ${CURRENT_VOTES} WHERE v.request_id=r.id) AS votes,
  EXISTS(SELECT 1 FROM workspace_app_request_votes v WHERE v.request_id=r.id AND v.user_id=?) AS mine`;
const isManager = (member: Pick<WorkspaceNativeMember, "role">) => member.role === "owner" || member.role === "admin";
/** Workspace text is plain text: no control characters and no text-direction characters. */
const plain = (value: string) => value.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n]/gu, " ").replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "").trim();
const isBlank = (value: string) => value.replace(/[\p{Cf}\p{Z}\u115F\u1160\u3164\uFFA0]/gu, "") === "";
const oneLine = (value: string) => plain(value).replace(/\s+/g, " ").trim();

function dto(row: RequestRow, requesters: string[] | null): WorkspaceAppRequest {
  return { id: row.id, version: row.version, providerKey: row.provider_key, name: row.name, reason: row.reason, status: row.status, voteCount: row.votes,
    requestedByMe: row.mine === 1, requesters, note: row.note, createdAt: row.created_at, updatedAt: row.updated_at };
}
interface Voter { request_id: string; user_id: string }
/** Only managers see who asked. */
const withVoters = (member: Pick<WorkspaceNativeMember, "role">, rows: RequestRow[], voters: Voter[]) =>
  rows.map((row) => dto(row, isManager(member) ? voters.filter((vote) => vote.request_id === row.id).map((vote) => vote.user_id) : null));
async function toDtos(env: Env, member: WorkspaceNativeMember, rows: RequestRow[]): Promise<WorkspaceAppRequest[]> {
  if (!isManager(member)) return withVoters(member, rows, []);
  const votes = await env.AGENT_AUDIT.prepare(`SELECT v.request_id,v.user_id FROM ${CURRENT_VOTES} WHERE v.workspace_id=? AND v.request_id IN (SELECT value FROM json_each(?)) ORDER BY v.created_at,v.user_id`)
    .bind(member.workspaceId, JSON.stringify(rows.map((row) => row.id))).all<Voter>();
  return withVoters(member, rows, votes.results);
}
async function readRequest(env: Env, member: WorkspaceNativeMember, id: string): Promise<RequestRow> {
  const row = await env.AGENT_AUDIT.prepare(`SELECT ${FIELDS} FROM workspace_app_requests r WHERE r.workspace_id=? AND r.id=?`)
    .bind(member.userId, member.workspaceId, id).first<RequestRow>();
  if (!row) throw new WorkspaceIntegrationError("workspace_app_request_not_found", 404);
  return row;
}
const response = async (env: Env, member: WorkspaceNativeMember, id: string) =>
  ({ ok: true as const, workspaceId: member.workspaceId, request: (await toDtos(env, member, [await readRequest(env, member, id)]))[0]! });

/** Every current member sees open requests and those closed in the last 30 days. */
const LISTED = `SELECT ${FIELDS} FROM workspace_app_requests r WHERE r.workspace_id=? AND ((r.status='open' AND votes>0) OR (r.status<>'open' AND r.updated_at>=?))
    ORDER BY r.status='open' DESC, votes DESC, r.created_at DESC, r.id LIMIT ${LIST_LIMIT}`;
/** The list, then who asked. The second statement checks the reader itself: only an owner or admin gets rows. */
function listStatements(env: Env, { workspaceId, userId }: Pick<WorkspaceNativeMember, "workspaceId" | "userId">): [D1PreparedStatement, D1PreparedStatement] {
  const values = [userId, workspaceId, Date.now() - CLOSED_VISIBLE_MS];
  return [env.AGENT_AUDIT.prepare(LISTED).bind(...values),
    env.AGENT_AUDIT.prepare(`SELECT v.request_id,v.user_id FROM ${CURRENT_VOTES} WHERE v.workspace_id=? AND v.request_id IN (SELECT id FROM (${LISTED}))
      AND EXISTS(SELECT 1 FROM team_workspace_memberships reader WHERE reader.tenant_id=? AND reader.workspace_id=? AND reader.user_id=? AND reader.status='active' AND reader.role IN ('owner','admin'))
      ORDER BY v.created_at,v.user_id`).bind(workspaceId, ...values, COLLAB_TENANT_ID, workspaceId, userId)];
}
const listAnswer = (member: Pick<WorkspaceNativeMember, "workspaceId" | "role">, rows: D1Result | undefined, voters: D1Result | undefined) =>
  ({ ok: true as const, workspaceId: member.workspaceId, canManage: isManager(member), requests: withVoters(member, (rows?.results ?? []) as RequestRow[], (voters?.results ?? []) as Voter[]) });

export async function listWorkspaceAppRequests(env: Env, member: WorkspaceNativeMember) {
  await ensureWorkspaceIntegrationSchema(env);
  await assertWorkspaceMemberCurrent(env, member);
  const [rows, voters] = await env.AGENT_AUDIT.batch(listStatements(env, member));
  return listAnswer(member, rows, voters);
}
/**
 * The list and the reader's authority from one D1 transaction, so nobody can lose access between the two.
 * Null when the reader is not a current member with a current verified account.
 */
export async function readWorkspaceAppRequests(env: Env, reader: Pick<WorkspaceNativeMember, "workspaceId" | "userId" | "accountId">) {
  await ensureWorkspaceIntegrationSchema(env);
  const native = nativeWorkspaceAccountSql(reader);
  const [current, rows, voters] = await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(`SELECT role,version FROM team_workspace_memberships WHERE tenant_id=? AND workspace_id=? AND user_id=? AND status='active' AND ${native.sql}`)
      .bind(COLLAB_TENANT_ID, reader.workspaceId, reader.userId, ...native.values),
    ...listStatements(env, reader),
  ]);
  const membership = current?.results[0] as Pick<WorkspaceNativeMember, "role" | "version"> | undefined;
  if (!membership) return null;
  const member = { workspaceId: reader.workspaceId, userId: reader.userId, ...membership };
  return { member, answer: listAnswer(member, rows, voters) };
}

/** Conditions every vote must meet, checked inside the write. */
function voteGuard(member: WorkspaceNativeMember, providerKey: string | null) {
  const authority = membershipSql(member), keys = providerKey ? connectorAppKeys(providerKey) : [];
  const connected = keys.length ? { sql: `EXISTS(SELECT 1 FROM workspace_app_connections WHERE workspace_id=? AND state='active' AND lower(provider_key) IN (${keys.map(() => "?").join(",")}))`, values: [member.workspaceId, ...keys] } : null;
  const full = { sql: `(SELECT COUNT(*) FROM workspace_app_request_votes v JOIN workspace_app_requests o ON o.id=v.request_id AND o.status='open' WHERE v.workspace_id=? AND v.user_id=?)>=${WORKSPACE_APP_REQUEST_OPEN_LIMIT}`,
    values: [member.workspaceId, member.userId] };
  return { connected, full, sql: `${authority.sql} AND NOT ${full.sql}${connected ? ` AND NOT ${connected.sql}` : ""}`, values: [...authority.values, ...full.values, ...(connected?.values ?? [])] };
}
/** Creates a request, or adds this member's vote to the open one for the same app. The first name and reason stay. */
export async function createWorkspaceAppRequest(env: Env, member: WorkspaceNativeMember, input: WorkspaceAppRequestCreate) {
  await ensureWorkspaceIntegrationSchema(env);
  const name = oneLine(input.name), reason = plain(input.reason ?? "");
  if (isBlank(name)) throw new WorkspaceIntegrationError("workspace_request_invalid", 400);
  const requestKey = input.providerKey ? `app:${connectorAppKeys(input.providerKey).sort()[0]}` : `name:${oneLine(name.normalize("NFKC")).toLowerCase()}`;
  const guard = voteGuard(member, input.providerKey);
  const created = { sql: `(SELECT COUNT(*) FROM workspace_app_requests WHERE workspace_id=? AND created_by=? AND created_at>?)>=${WORKSPACE_APP_REQUEST_DAILY_LIMIT}`,
    values: [member.workspaceId, member.userId, Date.now() - DAY_MS] };
  const holds = async (check: { sql: string; values: unknown[] } | null) => Boolean(check && await env.AGENT_AUDIT.prepare(`SELECT 1 AS held WHERE ${check.sql}`).bind(...check.values).first());
  // A lost race (another create, withdraw or decision) is retried as a join or a fresh create.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const now = Date.now();
    await assertWorkspaceMemberCurrent(env, member);
    if (await holds(guard.connected)) throw new WorkspaceIntegrationError("workspace_app_already_connected");
    const open = await env.AGENT_AUDIT.prepare(`SELECT ${FIELDS} FROM workspace_app_requests r WHERE r.workspace_id=? AND r.request_key=? AND r.status='open'`)
      .bind(member.userId, member.workspaceId, requestKey).first<RequestRow>();
    if (open?.mine) return { created: false, body: await response(env, member, open.id) };
    if (open) {
      const joined = await env.AGENT_AUDIT.prepare(`INSERT INTO workspace_app_request_votes (request_id,workspace_id,user_id,created_at)
        SELECT r.id,r.workspace_id,?,? FROM workspace_app_requests r WHERE r.id=? AND r.workspace_id=? AND r.status='open' AND ${guard.sql} ON CONFLICT(request_id,user_id) DO NOTHING`)
        .bind(member.userId, now, open.id, member.workspaceId, ...guard.values).run();
      if (joined.meta.changes === 1) return { created: false, body: await response(env, member, open.id) };
    } else {
      const id = `war_${crypto.randomUUID().replaceAll("-", "")}`;
      const data = { id, workspace_id: member.workspaceId, request_key: requestKey, provider_key: input.providerKey, name, reason, status: "open", note: null, version: 1,
        created_by: member.userId, decided_by: null, created_at: now, updated_at: now };
      const results = await env.AGENT_AUDIT.batch([
        insertGuarded(env, "workspace_app_requests", data, { sql: `${guard.sql} AND NOT ${created.sql}`, values: [...guard.values, ...created.values] }),
        insertGuarded(env, "workspace_app_request_votes", { request_id: id, workspace_id: member.workspaceId, user_id: member.userId, created_at: now },
          { sql: "EXISTS(SELECT 1 FROM workspace_app_requests WHERE id=?)", values: [id] }),
      ]).catch(async (error: unknown) => {
        // The unique open index rejects the second of two creates; anything else is a storage failure.
        if (await holds({ sql: "EXISTS(SELECT 1 FROM workspace_app_requests WHERE workspace_id=? AND request_key=? AND status='open')", values: [member.workspaceId, requestKey] })) return null;
        throw error;
      });
      if (results?.[0]?.meta.changes === 1) {
        await notify(env, member, await managersOf(env, member).catch(() => []), "app_request", { id, name, provider_key: input.providerKey }, `App request: ${name}`,
          `${member.userId} asked to connect ${name}.${reason ? ` Reason: ${reason}` : ""}`);
        return { created: true, body: await response(env, member, id) };
      }
      if (results && await holds(created)) throw new WorkspaceIntegrationError("workspace_app_request_limit", 429);
    }
    if (await holds(guard.full)) throw new WorkspaceIntegrationError("workspace_app_request_limit", 429);
  }
  throw new WorkspaceIntegrationError("workspace_app_request_changed");
}
/** Removes this member's vote. The last vote closes the request in the same transaction. */
export async function withdrawWorkspaceAppRequest(env: Env, member: WorkspaceNativeMember, id: string) {
  await ensureWorkspaceIntegrationSchema(env);
  await assertWorkspaceMemberCurrent(env, member);
  await readRequest(env, member, id);
  const authority = membershipSql(member);
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(`DELETE FROM workspace_app_request_votes WHERE request_id=? AND workspace_id=? AND user_id=?
      AND EXISTS(SELECT 1 FROM workspace_app_requests WHERE id=? AND workspace_id=? AND status='open') AND ${authority.sql}`)
      .bind(id, member.workspaceId, member.userId, id, member.workspaceId, ...authority.values),
    env.AGENT_AUDIT.prepare(`UPDATE workspace_app_requests SET status='withdrawn',version=version+1,updated_at=? WHERE id=? AND workspace_id=? AND status='open'
      AND NOT EXISTS(SELECT 1 FROM ${CURRENT_VOTES} WHERE v.request_id=?) AND ${authority.sql}`)
      .bind(Date.now(), id, member.workspaceId, id, ...authority.values),
  ]);
  await assertWorkspaceMemberCurrent(env, member);
  const row = await readRequest(env, member, id);
  if (row.status === "added" || row.status === "declined") throw new WorkspaceIntegrationError("workspace_app_request_closed");
  return response(env, member, id);
}
/** A manager answers an open request. It connects nothing and grants nothing. */
export async function decideWorkspaceAppRequest(env: Env, member: WorkspaceNativeMember, id: string, input: WorkspaceAppRequestDecision) {
  await ensureWorkspaceIntegrationSchema(env);
  if (!isManager(member)) throw new WorkspaceIntegrationError("workspace_manager_required", 403);
  await assertWorkspaceMemberCurrent(env, member, true);
  const row = await readRequest(env, member, id), note = plain(input.note ?? "") || null, authority = membershipSql(member, true);
  if (row.status !== "open") throw new WorkspaceIntegrationError("workspace_app_request_closed");
  const result = await updateGuarded(env, "workspace_app_requests", { status: input.status, note, decided_by: member.userId, version: input.expectedVersion + 1, updated_at: Date.now() },
    `id=? AND workspace_id=? AND version=? AND status='open' AND ${authority.sql}`, [id, member.workspaceId, input.expectedVersion, ...authority.values]).run();
  if (result.meta.changes !== 1) {
    await assertWorkspaceMemberCurrent(env, member, true);
    throw new WorkspaceIntegrationError("workspace_app_request_changed");
  }
  await notifyVoters(env, member, row, input.status, note);
  return response(env, member, id);
}
/** Best effort after a connection is active: closes open requests for that app. Never fails the connection; a repeat finds nothing open. */
export async function closeAppRequestsForConnection(env: Env, member: WorkspaceNativeMember, connection: { id: string; provider_key: string }): Promise<void> {
  try {
    const keys = connectorAppKeys(connection.provider_key);
    const closed = await env.AGENT_AUDIT.prepare(`UPDATE workspace_app_requests SET status='added',decided_by=?,version=version+1,updated_at=?
      WHERE workspace_id=? AND status='open' AND lower(provider_key) IN (${keys.map(() => "?").join(",")})
        AND EXISTS(SELECT 1 FROM workspace_app_connections WHERE id=? AND workspace_id=? AND state='active') RETURNING id,name,provider_key`)
      .bind(member.userId, Date.now(), member.workspaceId, ...keys, connection.id, member.workspaceId).all<Pick<RequestRow, "id" | "name" | "provider_key">>();
    for (const row of closed.results) await notifyVoters(env, member, row, "added", null);
  } catch (error) { console.error("App request close failed", error instanceof Error ? error.message.slice(0, 160) : "unknown"); }
}

async function managersOf(env: Env, member: WorkspaceNativeMember): Promise<string[]> {
  const rows = await env.AGENT_AUDIT.prepare(`SELECT user_id FROM team_workspace_memberships WHERE tenant_id=? AND workspace_id=? AND status='active' AND role IN ('owner','admin') AND user_id<>? ORDER BY user_id LIMIT ${NOTIFY_LIMIT}`)
    .bind(COLLAB_TENANT_ID, member.workspaceId, member.userId).all<{ user_id: string }>();
  return rows.results.map((row) => row.user_id);
}
async function votersOf(env: Env, member: WorkspaceNativeMember, id: string): Promise<string[]> {
  const rows = await env.AGENT_AUDIT.prepare(`SELECT v.user_id FROM workspace_app_request_votes v JOIN team_workspace_memberships m ON m.tenant_id=? AND m.workspace_id=v.workspace_id AND m.user_id=v.user_id AND m.status='active'
    WHERE v.request_id=? AND v.workspace_id=? AND v.user_id<>? ORDER BY v.created_at,v.user_id LIMIT ${NOTIFY_LIMIT}`)
    .bind(COLLAB_TENANT_ID, id, member.workspaceId, member.userId).all<{ user_id: string }>();
  return rows.results.map((row) => row.user_id);
}
async function notifyVoters(env: Env, member: WorkspaceNativeMember, request: Pick<RequestRow, "id" | "name" | "provider_key">, status: "added" | "declined", note: string | null) {
  await notify(env, member, await votersOf(env, member, request.id).catch(() => []), "app_request_update", request,
    status === "added" ? `${request.name} was added` : `${request.name} was declined`,
    `${status === "added" ? "The app you asked for was added to this workspace. You may still need access to use it." : "A workspace manager declined this app request."}${note ? ` Note: ${note}` : ""}`, status);
}
/** Best effort: a request or decision stands even when nobody could be told. */
async function notify(env: Env, member: WorkspaceNativeMember, userIds: string[], kind: "app_request" | "app_request_update", request: Pick<RequestRow, "id" | "name" | "provider_key">, title: string, body: string, status: WorkspaceAppRequestStatus = "open") {
  const createdAt = Date.now();
  await Promise.allSettled(userIds.map((userId) => createWorkspaceNotification(env, { tenantId: COLLAB_TENANT_ID, workspaceId: member.workspaceId, userId, kind, title, body, createdAt,
    metadata: { requestId: request.id, providerKey: request.provider_key, status } })));
}

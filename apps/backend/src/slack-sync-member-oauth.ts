import type { SlackSyncMemberBegin } from "@shiba/shared";
import { randomHex } from "./mailbox-store.js";
import { hashToolArgs } from "./mcp-gateway.js";
import {
  openSlackSecret,
  SlackInstallationError,
  sealSlackSecret,
} from "./slack-installations-crypto.js";
import { slackStateHash } from "./slack-installations-oauth.js";
import { type SlackInstallationEnv, slackOAuthConfiguration } from "./slack-installations-store.js";
import { SLACK_DM_SYNC_SCOPES } from "./slack-sync-advanced.js";
import {
  resumeDmLinksForMember,
  syncConnectionInstallationActive,
  upsertMemberAccount,
} from "./sync-store.js";
import { membershipSql } from "./workspace-integrations-store.js";
import type { WorkspaceNativeMember } from "./workspace-native-authority.js";

export interface SlackMemberOAuthRow {
  id: string;
  state_hash: string;
  tenant_id: string;
  workspace_id: string;
  user_id: string;
  native_account_id: string;
  connection_id: string;
  request_id: string;
  input_hash: string;
  scopes_json: string;
  verifier_key_id: string;
  verifier_cipher: string;
  state: string;
  created_at: number;
  expires_at: number;
}
const encode = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const BASE_SCOPES = ["chat:write"] as const;
const DM_SCOPES = SLACK_DM_SYNC_SCOPES;
export function slackMemberScopesFor(input: Pick<SlackSyncMemberBegin, "dmConsent">): string[] {
  return [...new Set([...BASE_SCOPES, ...(input.dmConsent === true ? DM_SCOPES : [])])];
}
export function slackMemberHasDmScopes(scopes: readonly string[]): boolean {
  return DM_SCOPES.every((scope) => scopes.includes(scope));
}
export interface SlackSyncMemberOAuthDeps {
  fetch?: typeof fetch;
}

async function oauthAccess(
  body: URLSearchParams,
  deps: SlackSyncMemberOAuthDeps,
): Promise<Record<string, unknown>> {
  const response = await (deps.fetch ?? fetch)("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(8_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const value = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || !value || value.ok !== true)
    throw new SlackInstallationError("slack_oauth_outcome_unconfirmed", 503);
  return value;
}
export async function startSlackSyncMemberOAuth(
  env: SlackInstallationEnv,
  member: WorkspaceNativeMember,
  tenantId: string,
  connectionId: string,
  input: SlackSyncMemberBegin,
) {
  const config = slackOAuthConfiguration(env);
  const scopes = slackMemberScopesFor(input);
  const inputHash = await hashToolArgs(input),
    state = encode(crypto.getRandomValues(new Uint8Array(32))),
    verifier = encode(crypto.getRandomValues(new Uint8Array(64)));
  const id = `smo_${randomHex(12)}`,
    scope = {
      workspaceId: member.workspaceId,
      subject: id,
      purpose: `sync-member-pkce:${member.accountId}`,
    };
  const sealed = await sealSlackSecret(env, scope, verifier),
    now = Date.now();
  const challenge = encode(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
  );
  const native = membershipSql(member, false);
  const inserted = await env.AGENT_AUDIT.prepare(
    `INSERT INTO sync_member_oauth (id,state_hash,tenant_id,workspace_id,user_id,native_account_id,connection_id,request_id,input_hash,scopes_json,verifier_key_id,verifier_cipher,state,created_at,expires_at)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,? WHERE ${native.sql} AND NOT EXISTS(SELECT 1 FROM sync_member_oauth WHERE workspace_id=? AND user_id=? AND state IN ('pending','exchanging') AND expires_at>?)`,
  )
    .bind(
      id,
      await slackStateHash(state),
      tenantId,
      member.workspaceId,
      member.userId,
      member.accountId,
      connectionId,
      input.requestId,
      inputHash,
      JSON.stringify(scopes),
      sealed.keyId,
      sealed.cipher,
      now,
      now + 600_000,
      ...native.values,
      member.workspaceId,
      member.userId,
      now,
    )
    .run();
  if (inserted.meta.changes !== 1)
    throw new SlackInstallationError("slack_sync_member_oauth_unavailable", 409);
  const url = new URL("https://slack.com/oauth/v2/authorize");
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    user_scope: scopes.join(","),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return { authorizationUrl: url.href, expiresAt: now + 600_000 };
}
export async function findSlackSyncMemberOAuthState(
  env: SlackInstallationEnv,
  state: string,
): Promise<SlackMemberOAuthRow | null> {
  slackOAuthConfiguration(env);
  if (!/^[A-Za-z0-9_-]{43}$/.test(state)) return null;
  return (
    (await env.AGENT_AUDIT.prepare(
      "SELECT * FROM sync_member_oauth WHERE state_hash=? AND state='pending' AND expires_at>?",
    )
      .bind(await slackStateHash(state), Date.now())
      .first<SlackMemberOAuthRow>()) ?? null
  );
}
export async function cancelSlackSyncMemberOAuth(
  env: SlackInstallationEnv,
  member: WorkspaceNativeMember,
  pending: SlackMemberOAuthRow,
) {
  if (
    pending.user_id !== member.userId ||
    pending.native_account_id !== member.accountId ||
    pending.workspace_id !== member.workspaceId
  )
    throw new SlackInstallationError("slack_oauth_original_member_required", 403);
  const native = membershipSql(member, false);
  const changed = await env.AGENT_AUDIT.prepare(
    "UPDATE sync_member_oauth SET state='cancelled',verifier_cipher='' WHERE id=? AND state='pending' AND user_id=? AND native_account_id=? AND " +
      native.sql,
  )
    .bind(pending.id, member.userId, member.accountId, ...native.values)
    .run();
  if (changed.meta.changes !== 1)
    throw new SlackInstallationError("slack_oauth_state_consumed", 403);
}
export async function completeSlackSyncMemberOAuth(
  env: SlackInstallationEnv,
  member: WorkspaceNativeMember,
  pending: SlackMemberOAuthRow,
  code: string,
  deps: SlackSyncMemberOAuthDeps = {},
) {
  if (
    pending.user_id !== member.userId ||
    pending.native_account_id !== member.accountId ||
    pending.workspace_id !== member.workspaceId ||
    !code ||
    code.length > 4096
  )
    throw new SlackInstallationError("slack_oauth_original_member_required", 403);
  const verifier = await openSlackSecret(
    env,
    {
      workspaceId: member.workspaceId,
      subject: pending.id,
      purpose: `sync-member-pkce:${member.accountId}`,
    },
    { keyId: pending.verifier_key_id, cipher: pending.verifier_cipher },
  );
  const native = membershipSql(member, false);
  const claimed = await env.AGENT_AUDIT.prepare(
    "UPDATE sync_member_oauth SET state='exchanging' WHERE id=? AND state='pending' AND user_id=? AND native_account_id=? AND " +
      native.sql,
  )
    .bind(pending.id, member.userId, member.accountId, ...native.values)
    .run();
  if (claimed.meta.changes !== 1)
    throw new SlackInstallationError("slack_oauth_state_consumed", 403);
  try {
    const config = slackOAuthConfiguration(env);
    const value = await oauthAccess(
      new URLSearchParams({
        client_id: config.clientId,
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: config.redirectUri,
      }),
      deps,
    );
    const user = value.authed_user as
      | { id?: unknown; access_token?: unknown; scope?: unknown }
      | undefined;
    const team = value.team as { id?: unknown } | undefined;
    if (
      value.app_id !== config.appId ||
      !user ||
      typeof user.id !== "string" ||
      typeof user.access_token !== "string" ||
      typeof user.scope !== "string" ||
      !team ||
      typeof team.id !== "string"
    )
      throw new SlackInstallationError("slack_sync_member_oauth_invalid", 400);
    const granted = user.scope.split(",").filter(Boolean).sort();
    const expected = JSON.parse(String(pending.scopes_json || "[]")) as string[];
    if (JSON.stringify(granted) !== JSON.stringify(expected.sort()))
      throw new SlackInstallationError("slack_oauth_unreviewed_scopes", 403);
    const connection = await env.AGENT_AUDIT.prepare(
      "SELECT * FROM sync_connections WHERE connection_id=? AND tenant_id=? AND workspace_id=? AND provider='slack' AND external_workspace_id=? AND status='connected'",
    )
      .bind(pending.connection_id, pending.tenant_id, pending.workspace_id, team.id)
      .first<Record<string, unknown>>();
    if (!connection || !(await syncConnectionInstallationActive(env, pending.connection_id)))
      throw new SlackInstallationError("slack_sync_connection_changed", 403);
    const memberAccountId = `smem_${randomHex(12)}`;
    const sealed = await sealSlackSecret(
      env,
      {
        workspaceId: member.workspaceId,
        subject: memberAccountId,
        purpose: `member:${pending.connection_id}:${user.id}`,
      },
      JSON.stringify({ accessToken: user.access_token }),
    );
    const now = Date.now();
    await upsertMemberAccount(env, {
      memberAccountId,
      tenantId: pending.tenant_id,
      workspaceId: pending.workspace_id,
      connectionId: pending.connection_id,
      externalWorkspaceId: team.id,
      userId: member.userId,
      nativeAccountId: member.accountId,
      externalUserId: user.id,
      scopes: granted,
      tokenKeyId: sealed.keyId,
      tokenCipher: sealed.cipher,
      now,
    });
    if (slackMemberHasDmScopes(granted)) {
      await env.AGENT_AUDIT.prepare(
        "UPDATE sync_member_accounts SET dm_opt_in=1,dm_consent_at=COALESCE(dm_consent_at,?),dm_revoked_at=NULL,updated_at=? WHERE tenant_id=? AND workspace_id=? AND provider='slack' AND user_id=?",
      )
        .bind(now, now, pending.tenant_id, pending.workspace_id, member.userId)
        .run();
      await resumeDmLinksForMember(
        env,
        pending.tenant_id,
        pending.workspace_id,
        "slack",
        member.userId,
        now,
      );
    }
    await env.AGENT_AUDIT.prepare(
      "UPDATE sync_member_oauth SET state='completed',verifier_cipher='' WHERE id=? AND state='exchanging'",
    )
      .bind(pending.id)
      .run();
  } catch (error) {
    await env.AGENT_AUDIT.prepare(
      "UPDATE sync_member_oauth SET state='unknown',verifier_cipher='' WHERE id=? AND state='exchanging'",
    )
      .bind(pending.id)
      .run();
    if (error instanceof SlackInstallationError) throw error;
    throw new SlackInstallationError("slack_oauth_outcome_unconfirmed", 503);
  }
}

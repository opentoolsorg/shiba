/** Authoritative account provenance. Cookies and claimed email addresses never grant this policy. */
export interface BetterAuthAccountPolicy {
  accountId: string;
  email: string;
  kind: "bootstrap" | "invited";
  invitationId: string | null;
  workspaceId: string | null;
}

interface PolicyRow {
  account_id: string;
  email: string;
  kind: "bootstrap" | "invited";
  invitation_id: string | null;
  workspace_id: string | null;
}

function toPolicy(row: PolicyRow): BetterAuthAccountPolicy {
  return { accountId: row.account_id, email: row.email, kind: row.kind,
    invitationId: row.invitation_id, workspaceId: row.workspace_id };
}

export async function readBetterAuthAccountPolicy(db: D1Database, accountId: string): Promise<BetterAuthAccountPolicy | null> {
  const row = await db.prepare(`SELECT account_id,email,kind,invitation_id,workspace_id
    FROM shiba_auth_account_policy WHERE account_id=?`).bind(accountId).first<PolicyRow>();
  return row ? toPolicy(row) : null;
}

/** One session with its user and account policy, as D1 holds them now. */
export interface CurrentSession {
  sessionId: string;
  expiresAt: string | number;
  email: string;
  emailVerified: number;
  policy: BetterAuthAccountPolicy;
}

/** Null when the session, its user or its account policy is missing. */
export async function readCurrentSession(db: D1Database, key: "id" | "token", value: string): Promise<CurrentSession | null> {
  const row = await db.prepare(`SELECT s.id AS session_id,s.expiresAt,u.email AS user_email,u.emailVerified,
      p.account_id,p.email,p.kind,p.invitation_id,p.workspace_id
    FROM "session" s JOIN "user" u ON u.id=s.userId JOIN shiba_auth_account_policy p ON p.account_id=u.id
    WHERE s.${key}=?`).bind(value)
    .first<PolicyRow & { session_id: string; expiresAt: string | number; user_email: string; emailVerified: number }>();
  return row ? { sessionId: row.session_id, expiresAt: row.expiresAt, email: row.user_email,
    emailVerified: row.emailVerified, policy: toPolicy(row) } : null;
}

export async function recordBetterAuthAccountPolicy(db: D1Database, policy: BetterAuthAccountPolicy): Promise<void> {
  // An orphan policy after a failed account insert is harmless and cannot be
  // reassigned. The unique bootstrap slot also closes concurrent-first-signup races.
  await db.prepare(`INSERT INTO shiba_auth_account_policy(account_id,email,kind,invitation_id,workspace_id)
    VALUES(?,?,?,?,?)`).bind(policy.accountId, policy.email, policy.kind, policy.invitationId, policy.workspaceId).run();
}

/**
 * Removes an invited account that never confirmed its address, with its password and sessions. Its reset and
 * confirmation links name the account id, so they stop too. False when the account is confirmed, is not an invited
 * one, or another request removed it first: only one of two requests goes on.
 */
export async function removeUnconfirmedAccount(db: D1Database, accountId: string): Promise<boolean> {
  const unconfirmed = `(SELECT u.id FROM "user" u JOIN shiba_auth_account_policy p ON p.account_id=u.id
    WHERE u.id=? AND u.emailVerified=0 AND p.kind='invited')`;
  const results = await db.batch([
    db.prepare(`DELETE FROM "session" WHERE userId IN ${unconfirmed}`).bind(accountId),
    db.prepare(`DELETE FROM "account" WHERE userId IN ${unconfirmed}`).bind(accountId),
    db.prepare(`DELETE FROM "user" WHERE id IN ${unconfirmed}`).bind(accountId),
    db.prepare(`DELETE FROM shiba_auth_account_policy WHERE account_id=? AND kind='invited'
      AND NOT EXISTS(SELECT 1 FROM "user" WHERE id=?)`).bind(accountId, accountId),
  ]);
  return results[2]?.meta.changes === 1;
}

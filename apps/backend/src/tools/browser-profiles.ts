import type { CookieParam } from "@cloudflare/puppeteer";
import type { Env } from "../env.js";
import { decryptSecret, encryptSecret, type VaultEnv } from "../vault.js";
import { browserSite } from "./browser-url.js";

export interface BrowserProfileRef {
  orgId: string;
  employeeId: string;
}

export interface BrowserProfileState {
  version: 1;
  origin: string;
  cookies: CookieParam[];
  capturedAt: number;
}

type ProfileEnv = Pick<Env, "AGENT_AUDIT"> & VaultEnv;
const purpose = "browser-profile";
const MAX_COOKIES = 100;
const MAX_COOKIE_VALUE = 4096;
const MAX_STATE_BYTES = 48_000;

function aad(profile: BrowserProfileRef, origin: string) {
  return { aad: new TextEncoder().encode(JSON.stringify([purpose, profile.orgId, profile.employeeId, origin])) };
}

export function isBrowserProfileTool(name: string): boolean {
  return ["browser_open", "browser_read", "browser_snapshot", "browser_click", "browser_type", "browser_screenshot", "browser_run_steps", "browser_close"].includes(name);
}

export function normalizeBrowserProfileState(origin: string, cookies: CookieParam[], capturedAt = Date.now()): BrowserProfileState | null {
  const clean = cookies.slice(0, MAX_COOKIES).flatMap((cookie) => {
    if (!cookie.name || typeof cookie.value !== "string" || cookie.value.length > MAX_COOKIE_VALUE) return [];
    const next: CookieParam = {
      name: cookie.name,
      value: cookie.value,
      url: origin,
      ...(cookie.domain?.startsWith(".") ? { domain: cookie.domain } : {}),
      ...(cookie.path ? { path: cookie.path } : {}),
      ...(cookie.secure !== undefined ? { secure: cookie.secure } : {}),
      ...(cookie.httpOnly !== undefined ? { httpOnly: cookie.httpOnly } : {}),
      ...(cookie.sameSite ? { sameSite: cookie.sameSite } : {}),
      ...(cookie.expires !== undefined && Number.isFinite(cookie.expires) && cookie.expires > 0 ? { expires: cookie.expires } : {}),
    };
    return [next];
  });
  const state: BrowserProfileState = { version: 1, origin, cookies: clean, capturedAt };
  if (new TextEncoder().encode(JSON.stringify(state)).byteLength > MAX_STATE_BYTES) return null;
  return state;
}

/** The row that marks a revoke of everything. It also counts for a site that has no row yet. */
const ALL_SITES = "*";
// Every revoke advances this revision in the same D1 batch, including two in the same millisecond.
const REVOCATION_EPOCH = "**";
const isMarker = (row: ProfileRow) => row.origin === ALL_SITES || row.origin === REVOCATION_EPOCH;
const epochRevision = (rows: ProfileRow[]) => rows.find((row) => row.origin === REVOCATION_EPOCH)?.revision ?? 0;
const unchangedEpoch = `COALESCE((SELECT revision FROM browser_profile_states WHERE org_id = ? AND employee_id = ? AND origin = '**'), 0) = ?`;

interface ProfileRow {
  origin: string;
  revision: number;
  updated_at: number;
  revoked_at: number | null;
  state_ciphertext?: string;
}

async function readRows(db: D1Database, profile: BrowserProfileRef, extra = ""): Promise<ProfileRow[]> {
  const { results } = await db.prepare(
    `SELECT origin, revision, updated_at, revoked_at${extra} FROM browser_profile_states WHERE org_id = ? AND employee_id = ? ORDER BY updated_at, origin`,
  ).bind(profile.orgId, profile.employeeId).all<ProfileRow>();
  return results;
}

/**
 * The addresses of a site share cookies, so a revoke of one counts for all of them.
 * `revoked_at` stays when a person allows the site again. A row is live only when
 * it is newer than the last revoke of its site.
 */
function siteState(rows: ProfileRow[], origin: string) {
  const site = browserSite(new URL(origin).hostname);
  const own = rows.filter((row) => !isMarker(row) && browserSite(new URL(row.origin).hostname) === site);
  const revokedAt = Math.max(0, ...own.map((row) => row.revoked_at ?? 0));
  return { own, revokedAt, live: own.filter((row) => row.updated_at > revokedAt) };
}

function liveRows(rows: ProfileRow[]): ProfileRow[] {
  return rows.filter((row) => !isMarker(row) && siteState(rows, row.origin).live.includes(row));
}

/**
 * The saved sign-ins for the site of `origin`, oldest first, so that the newest
 * cookie wins. Each cookie keeps its own address. A revoked site gets nothing.
 */
export async function loadBrowserProfileStates(env: ProfileEnv, profile: BrowserProfileRef, origin: string): Promise<BrowserProfileState[]> {
  if (!env.AGENT_AUDIT) return [];
  const { live } = siteState(await readRows(env.AGENT_AUDIT, profile, ", state_ciphertext"), origin);
  const states = await Promise.all(live.filter((row) => row.origin.startsWith("https:")).map(async (row) => {
    try {
      const parsed = JSON.parse(await decryptSecret(row.state_ciphertext!, env, purpose, aad(profile, row.origin))) as BrowserProfileState;
      return parsed.version === 1 && parsed.origin === row.origin && Array.isArray(parsed.cookies) ? [parsed] : [];
    } catch {
      return [];
    }
  }));
  return states.flat();
}

/** `openedAt` is when the browser opened. One that opened before a revoke can still hold the revoked cookies, so it saves nothing. */
export async function saveBrowserProfileState(env: ProfileEnv, profile: BrowserProfileRef, state: BrowserProfileState, openedAt: number): Promise<boolean> {
  if (!env.AGENT_AUDIT) return false;
  const rows = await readRows(env.AGENT_AUDIT, profile);
  const { revokedAt, live } = siteState(rows, state.origin);
  const allRevokedAt = rows.find((row) => row.origin === ALL_SITES)?.revoked_at ?? 0;
  if (openedAt <= Math.max(revokedAt, allRevokedAt)) return false;
  if (revokedAt && !live.length) return false;
  const ciphertext = await encryptSecret(JSON.stringify(state), env, purpose, aad(profile, state.origin));
  // A revoke that arrives after the read above must win, even at the same clock timestamp.
  const result = await env.AGENT_AUDIT.prepare(
    `INSERT INTO browser_profile_states (org_id, employee_id, origin, state_ciphertext, revision, updated_at)
     SELECT ?, ?, ?, ?, 1, ?
     WHERE ${unchangedEpoch}
     ON CONFLICT(org_id, employee_id, origin) DO UPDATE SET
       state_ciphertext = excluded.state_ciphertext,
       revision = browser_profile_states.revision + 1,
       updated_at = excluded.updated_at`,
  ).bind(
    profile.orgId, profile.employeeId, state.origin, ciphertext, Math.max(Date.now(), revokedAt + 1),
    profile.orgId, profile.employeeId, epochRevision(rows),
  ).run();
  return Boolean(result.meta.changes);
}

export interface BrowserProfileMetadata {
  origin: string;
  revision: number;
  updatedAt: number;
}

export async function listBrowserProfileStates(env: Pick<Env, "AGENT_AUDIT">, profile: BrowserProfileRef): Promise<BrowserProfileMetadata[]> {
  if (!env.AGENT_AUDIT) return [];
  return liveRows(await readRows(env.AGENT_AUDIT, profile))
    .map((row) => ({ origin: row.origin, revision: row.revision, updatedAt: row.updated_at }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Binds an address with no cookies. After a revoke, this is how a person allows the whole site again. */
export async function bootstrapBrowserProfileState(env: ProfileEnv, profile: BrowserProfileRef, origin: string): Promise<BrowserProfileMetadata> {
  const db = env.AGENT_AUDIT!;
  const rows = await readRows(db, profile);
  const { revokedAt, live } = siteState(rows, origin);
  const existing = live.find((row) => row.origin === origin);
  if (existing) return { origin, revision: existing.revision, updatedAt: existing.updated_at };
  const state = normalizeBrowserProfileState(origin, []);
  if (!state) throw new Error("Invalid browser profile origin.");
  const ciphertext = await encryptSecret(JSON.stringify(state), env, purpose, aad(profile, origin));
  const result = await db.prepare(
    `INSERT INTO browser_profile_states (org_id, employee_id, origin, state_ciphertext, revision, updated_at)
     SELECT ?, ?, ?, ?, 1, ? WHERE ${unchangedEpoch}
     ON CONFLICT(org_id, employee_id, origin) DO UPDATE SET
       state_ciphertext = excluded.state_ciphertext,
       revision = browser_profile_states.revision + 1,
       updated_at = excluded.updated_at
     WHERE browser_profile_states.updated_at <= ?`,
  ).bind(profile.orgId, profile.employeeId, origin, ciphertext, Math.max(Date.now(), revokedAt + 1), profile.orgId, profile.employeeId, epochRevision(rows), revokedAt).run();
  if (!result.meta.changes) {
    const refreshed = siteState(await readRows(db, profile), origin).live.find((row) => row.origin === origin);
    if (!refreshed) throw new Error("Browser sign-in changed during bootstrap; retry explicitly.");
    return { origin, revision: refreshed.revision, updatedAt: refreshed.updated_at };
  }
  const row = await db.prepare(
    `SELECT revision, updated_at FROM browser_profile_states WHERE org_id = ? AND employee_id = ? AND origin = ?`,
  ).bind(profile.orgId, profile.employeeId, origin).first<{ revision: number; updated_at: number }>();
  return { origin, revision: row?.revision ?? 1, updatedAt: row?.updated_at ?? state.capturedAt };
}

/** Revokes the site of `origin`, or every site. Returns how many saved sign-ins it ended. */
export async function revokeBrowserProfileStates(env: Pick<Env, "AGENT_AUDIT">, profile: BrowserProfileRef, origin?: string): Promise<number> {
  const db = env.AGENT_AUDIT;
  if (!db) return 0;
  const rows = await readRows(db, profile);
  const now = Date.now();
  const own = origin ? siteState(rows, origin).own : rows;
  const origins = origin ? new Set([origin, ...own.map((row) => row.origin)]) : [ALL_SITES];
  // Take the revoke timestamp from D1 at write time, fencing even a sibling saved
  // after the read above. The epoch revision (not timestamp) fences racing writes.
  const epoch = db.prepare(
    `INSERT INTO browser_profile_states (org_id, employee_id, origin, state_ciphertext, revision, updated_at, revoked_at)
     SELECT ?, ?, '**', '', 1, stamp, stamp FROM
       (SELECT MAX(?, COALESCE(MAX(updated_at), 0)) AS stamp FROM browser_profile_states WHERE org_id = ? AND employee_id = ?) WHERE true
     ON CONFLICT(org_id, employee_id, origin) DO UPDATE SET
       revision = browser_profile_states.revision + 1, updated_at = excluded.updated_at, revoked_at = excluded.revoked_at`,
  ).bind(profile.orgId, profile.employeeId, now, profile.orgId, profile.employeeId);
  const stamp = `SELECT updated_at AS stamp FROM browser_profile_states WHERE org_id = ? AND employee_id = ? AND origin = '**'`;
  await db.batch([
    epoch,
    ...[...origins].map((address) => db.prepare(
      `INSERT INTO browser_profile_states (org_id, employee_id, origin, state_ciphertext, revision, updated_at, revoked_at)
       SELECT ?, ?, ?, '', 1, stamp, stamp FROM (${stamp}) WHERE true
       ON CONFLICT(org_id, employee_id, origin) DO UPDATE SET
         state_ciphertext = '', updated_at = excluded.updated_at, revoked_at = excluded.revoked_at`,
    ).bind(profile.orgId, profile.employeeId, address, profile.orgId, profile.employeeId)),
    ...(origin ? [] : [db.prepare(
      `UPDATE browser_profile_states SET state_ciphertext = '', updated_at = (${stamp}), revoked_at = (${stamp}) WHERE org_id = ? AND employee_id = ? AND origin <> '**'`,
    ).bind(profile.orgId, profile.employeeId, profile.orgId, profile.employeeId, profile.orgId, profile.employeeId)]),
  ]);
  return liveRows(rows).filter((row) => own.includes(row)).length;
}

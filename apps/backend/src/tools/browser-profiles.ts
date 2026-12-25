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
// Reserved non-HTTPS keys remain revoked tombstones, hidden from the sign-in list.
// Unlike an origin row, bootstrap never clears these barriers.
const allRevocations = "shiba-revocation:all";
const siteRevocation = (site: string) => `shiba-revocation:site:${site}`;
type RevocationRow = { origin: string; revoked_at: number | null };

function revocationBarriers(rows: RevocationRow[]) {
  const revoked = new Map(rows.filter((row) => row.revoked_at !== null).map((row) => [row.origin, row.revoked_at ?? -1]));
  return (origin: string) => Math.max(revoked.get(allRevocations) ?? -1,
    revoked.get(siteRevocation(browserSite(new URL(origin).hostname))) ?? -1);
}
const barrierSql = `SELECT COALESCE(MAX(revoked_at), -1) FROM browser_profile_states
  WHERE org_id = ? AND employee_id = ? AND origin IN (?, ?)`;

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

/**
 * The saved sign-ins for the site of `origin`, oldest first, so that the newest
 * cookie wins. Each cookie keeps its own address. A revoked `origin` gets nothing.
 */
export async function loadBrowserProfileStates(env: ProfileEnv, profile: BrowserProfileRef, origin: string): Promise<BrowserProfileState[]> {
  if (!env.AGENT_AUDIT) return [];
  const { results } = await env.AGENT_AUDIT.prepare(
    `SELECT origin, state_ciphertext, revoked_at, updated_at FROM browser_profile_states WHERE org_id = ? AND employee_id = ? ORDER BY updated_at, origin`,
  ).bind(profile.orgId, profile.employeeId).all<{ origin: string; state_ciphertext: string; revoked_at: number | null; updated_at: number }>();
  if (results.some((row) => row.origin === origin && row.revoked_at !== null)) return [];
  const site = browserSite(new URL(origin).hostname);
  const barrier = revocationBarriers(results)(origin);
  const rows = results.filter((row) => row.revoked_at === null && row.origin.startsWith("https:") && row.updated_at > barrier && browserSite(new URL(row.origin).hostname) === site);
  const states = await Promise.all(rows.map(async (row) => {
    try {
      const parsed = JSON.parse(await decryptSecret(row.state_ciphertext, env, purpose, aad(profile, row.origin))) as BrowserProfileState;
      return parsed.version === 1 && parsed.origin === row.origin && Array.isArray(parsed.cookies) ? [parsed] : [];
    } catch {
      return [];
    }
  }));
  return states.flat();
}

export async function saveBrowserProfileState(env: ProfileEnv, profile: BrowserProfileRef, state: BrowserProfileState, sessionOpenedAt = Date.now()): Promise<boolean> {
  if (!env.AGENT_AUDIT) return false;
  // Retain the legacy check for tombstones written before the persistent barriers existed.
  const { results: deleted } = await env.AGENT_AUDIT.prepare(
    `SELECT origin FROM browser_profile_states WHERE org_id = ? AND employee_id = ? AND revoked_at >= ?`,
  ).bind(profile.orgId, profile.employeeId, sessionOpenedAt).all<{ origin: string }>();
  const site = browserSite(new URL(state.origin).hostname);
  if (deleted.some((row) => row.origin.startsWith("https:") && browserSite(new URL(row.origin).hostname) === site)) return false;
  const ciphertext = await encryptSecret(JSON.stringify(state), env, purpose, aad(profile, state.origin));
  const now = Date.now();
  // Check both barriers atomically with the write, including on a new sibling origin.
  // A concurrent revoke (even followed by bootstrap) cannot revive an older session's cookies.
  const result = await env.AGENT_AUDIT.prepare(
    `INSERT INTO browser_profile_states (org_id, employee_id, origin, state_ciphertext, revision, updated_at)
     SELECT ?, ?, ?, ?, 1, ?
     WHERE NOT EXISTS (SELECT 1 FROM browser_profile_states
       WHERE org_id = ? AND employee_id = ? AND origin IN (?, ?) AND revoked_at >= ?)
     ON CONFLICT(org_id, employee_id, origin) DO UPDATE SET
       state_ciphertext = excluded.state_ciphertext,
       revision = browser_profile_states.revision + 1,
       updated_at = excluded.updated_at
     WHERE browser_profile_states.revoked_at IS NULL`,
  ).bind(profile.orgId, profile.employeeId, state.origin, ciphertext, now,
    profile.orgId, profile.employeeId, allRevocations, siteRevocation(site), sessionOpenedAt).run();
  return Boolean(result.meta.changes);
}

export interface BrowserProfileMetadata {
  origin: string;
  revision: number;
  updatedAt: number;
}

export async function listBrowserProfileStates(env: Pick<Env, "AGENT_AUDIT">, profile: BrowserProfileRef): Promise<BrowserProfileMetadata[]> {
  if (!env.AGENT_AUDIT) return [];
  const { results } = await env.AGENT_AUDIT.prepare(
    `SELECT origin, revision, updated_at, revoked_at FROM browser_profile_states WHERE org_id = ? AND employee_id = ? ORDER BY updated_at DESC, origin`,
  ).bind(profile.orgId, profile.employeeId).all<{ origin: string; revision: number; updated_at: number; revoked_at: number | null }>();
  const barrier = revocationBarriers(results);
  return results.filter((row) => row.revoked_at === null && (row.origin.startsWith("https:") || row.origin.startsWith("http:")) && row.updated_at > barrier(row.origin))
    .map((row) => ({ origin: row.origin, revision: row.revision, updatedAt: row.updated_at }));
}

export async function bootstrapBrowserProfileState(env: ProfileEnv, profile: BrowserProfileRef, origin: string): Promise<BrowserProfileMetadata> {
  const barrierArgs = [profile.orgId, profile.employeeId, allRevocations, siteRevocation(browserSite(new URL(origin).hostname))] as const;
  const existing = await env.AGENT_AUDIT!.prepare(`SELECT revision, updated_at FROM browser_profile_states
    WHERE org_id = ? AND employee_id = ? AND origin = ? AND revoked_at IS NULL AND updated_at > (${barrierSql})`)
    .bind(profile.orgId, profile.employeeId, origin, ...barrierArgs).first<{ revision: number; updated_at: number }>();
  if (existing) return { origin, revision: existing.revision, updatedAt: existing.updated_at };
  const state = normalizeBrowserProfileState(origin, []);
  if (!state) throw new Error("Invalid browser profile origin.");
  const ciphertext = await encryptSecret(JSON.stringify(state), env, purpose, aad(profile, origin));
  const now = Date.now();
  await env.AGENT_AUDIT!.prepare(
    `INSERT INTO browser_profile_states (org_id, employee_id, origin, state_ciphertext, revision, updated_at)
     VALUES (?, ?, ?, ?, 1, MAX(?, (${barrierSql}) + 1))
     ON CONFLICT(org_id, employee_id, origin) DO UPDATE SET
       state_ciphertext = excluded.state_ciphertext,
       revision = browser_profile_states.revision + 1,
       updated_at = excluded.updated_at,
       revoked_at = NULL
     WHERE browser_profile_states.revoked_at IS NOT NULL OR browser_profile_states.updated_at <= (${barrierSql})`,
  ).bind(profile.orgId, profile.employeeId, origin, ciphertext, now, ...barrierArgs, ...barrierArgs).run();
  const row = await env.AGENT_AUDIT!.prepare(
    `SELECT revision, updated_at FROM browser_profile_states WHERE org_id = ? AND employee_id = ? AND origin = ?`,
  ).bind(profile.orgId, profile.employeeId, origin).first<{ revision: number; updated_at: number }>();
  return { origin, revision: row?.revision ?? 1, updatedAt: row?.updated_at ?? state.capturedAt };
}

export async function revokeBrowserProfileStates(env: Pick<Env, "AGENT_AUDIT">, profile: BrowserProfileRef, origin?: string): Promise<number> {
  if (!env.AGENT_AUDIT) return 0;
  const now = Date.now();
  const db = env.AGENT_AUDIT;
  const barrier = db.prepare(
    `INSERT INTO browser_profile_states (org_id, employee_id, origin, state_ciphertext, revision, updated_at, revoked_at)
     VALUES (?, ?, ?, '', 1, ?, ?)
     ON CONFLICT(org_id, employee_id, origin) DO UPDATE SET
       revoked_at = MAX(browser_profile_states.revoked_at, excluded.revoked_at), updated_at = excluded.updated_at`,
  ).bind(profile.orgId, profile.employeeId, origin ? siteRevocation(browserSite(new URL(origin).hostname)) : allRevocations, now, now);
  // The barrier and origin revoke must commit together. The barrier keeps its timestamp
  // after a user deliberately bootstraps a fresh sign-in on that origin.
  const revoke = origin
    ? db.prepare(
      `INSERT INTO browser_profile_states (org_id, employee_id, origin, state_ciphertext, revision, updated_at, revoked_at)
       VALUES (?, ?, ?, '', 1, ?, ?)
       ON CONFLICT(org_id, employee_id, origin) DO UPDATE SET
         state_ciphertext = '', revoked_at = excluded.revoked_at, updated_at = excluded.updated_at
       WHERE browser_profile_states.revoked_at IS NULL`,
    ).bind(profile.orgId, profile.employeeId, origin, now, now)
    : db.prepare(
      `UPDATE browser_profile_states SET state_ciphertext = '', revoked_at = ?, updated_at = ?
       WHERE org_id = ? AND employee_id = ? AND revoked_at IS NULL`,
    ).bind(now, now, profile.orgId, profile.employeeId);
  const [, result] = await db.batch([barrier, revoke]);
  return Number(result?.meta.changes ?? 0);
}

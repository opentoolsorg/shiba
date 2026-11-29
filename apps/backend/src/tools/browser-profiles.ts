import type { CookieParam } from "@cloudflare/puppeteer";
import type { Env } from "../env.js";
import { decryptSecret, encryptSecret, type VaultEnv } from "../vault.js";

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

export function browserProfileKey(profile: BrowserProfileRef): string {
  return JSON.stringify(["employee-browser-profile", profile.orgId, profile.employeeId]);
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

export async function loadBrowserProfileState(env: ProfileEnv, profile: BrowserProfileRef, origin: string): Promise<BrowserProfileState | null> {
  if (!env.AGENT_AUDIT) return null;
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT state_ciphertext FROM browser_profile_states WHERE org_id = ? AND employee_id = ? AND origin = ?`,
  ).bind(profile.orgId, profile.employeeId, origin).first<{ state_ciphertext: string }>();
  if (!row) return null;
  try {
    const parsed = JSON.parse(await decryptSecret(row.state_ciphertext, env, purpose, aad(profile, origin))) as BrowserProfileState;
    return parsed.version === 1 && parsed.origin === origin && Array.isArray(parsed.cookies) ? parsed : null;
  } catch {
    return null;
  }
}

export async function saveBrowserProfileState(env: ProfileEnv, profile: BrowserProfileRef, state: BrowserProfileState): Promise<boolean> {
  if (!env.AGENT_AUDIT) return false;
  const ciphertext = await encryptSecret(JSON.stringify(state), env, purpose, aad(profile, state.origin));
  const result = await env.AGENT_AUDIT.prepare(
    `INSERT INTO browser_profile_states (org_id, employee_id, origin, state_ciphertext, revision, updated_at)
     VALUES (?, ?, ?, ?, 1, ?)
     ON CONFLICT(org_id, employee_id, origin) DO UPDATE SET
       state_ciphertext = excluded.state_ciphertext,
       revision = browser_profile_states.revision + 1,
       updated_at = excluded.updated_at`,
  ).bind(profile.orgId, profile.employeeId, state.origin, ciphertext, Date.now()).run();
  return Boolean(result.meta.changes);
}

export async function deleteBrowserProfileStates(env: Pick<Env, "AGENT_AUDIT">, orgId: string, employeeId: string): Promise<void> {
  if (!env.AGENT_AUDIT) return;
  await env.AGENT_AUDIT.prepare("DELETE FROM browser_profile_states WHERE org_id = ? AND employee_id = ?")
    .bind(orgId, employeeId).run();
}

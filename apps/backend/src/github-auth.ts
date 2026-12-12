/**
 * GitHub API credentials: fine-grained PAT (legacy) or GitHub App installation token (multi-repo).
 * Tokens never enter sandboxes; only Worker code calls these helpers.
 */
import type { Env } from "./env.js";
import { fetchNoRedirect } from "./no-redirect-fetch.js";
import { parseGitHubRepoUrl } from "./security.js";
import type { ConnectionTestResult } from "@shiba/shared";
import { failed, passed } from "./connection-test.js";

export type GitHubCredentialMode = "pat" | "app";

export interface ResolvedGitHubCredential {
  mode: GitHubCredentialMode;
  token: string;
  apiBase: string;
  installationId?: number;
}

interface InstallationTokenCache {
  token: string;
  expiresAtMs: number;
  installationId: number;
}

const tokenCache = new Map<number, InstallationTokenCache>();

const API_DEFAULT = "https://api.github.com";

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/** RS256 JWT for GitHub App authentication (10 minute max). */
export async function createGitHubAppJwt(appId: string, privateKeyPem: string, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const header = { alg: "RS256", typ: "JWT" };
  const payload = { iat: nowSec - 60, exp: nowSec + 9 * 60, iss: appId };
  const encode = (obj: unknown) =>
    btoa(JSON.stringify(obj)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unsigned = `${encode(header)}.${encode(payload)}`;
  const rsaKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", rsaKey, new TextEncoder().encode(unsigned));
  const sigB64 = btoa(String.fromCharCode(...new Uint8Array(sig)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `${unsigned}.${sigB64}`;
}

async function fetchInstallationToken(
  installationId: number,
  appId: string,
  privateKeyPem: string,
  apiBase: string,
  fetchImpl: typeof fetch,
): Promise<string> {
  const cached = tokenCache.get(installationId);
  if (cached && cached.expiresAtMs > Date.now() + 60_000) {
    return cached.token;
  }
  const jwt = await createGitHubAppJwt(appId, privateKeyPem);
  const response = await fetchImpl(`${apiBase}/app/installations/${installationId}/access_tokens`, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${jwt}`,
      "User-Agent": "shiba",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`GitHub installation token failed (${response.status})`);
  }
  const json = JSON.parse(text) as { token?: string; expires_at?: string };
  if (!json.token) {
    throw new Error("GitHub installation token response missing token.");
  }
  const expiresAtMs = json.expires_at ? Date.parse(json.expires_at) : Date.now() + 55 * 60_000;
  tokenCache.set(installationId, { token: json.token, expiresAtMs, installationId });
  return json.token;
}

function parseRepoInstallations(raw: string | undefined): Record<string, number> {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [repo, id] of Object.entries(parsed)) {
      const n = typeof id === "number" ? id : Number(id);
      if (Number.isFinite(n) && n > 0) out[repo.toLowerCase()] = n;
    }
    return out;
  } catch {
    return {};
  }
}

export function resolveInstallationId(env: Env, repoFullName?: string): number | null {
  const map = parseRepoInstallations(env.GITHUB_APP_REPO_INSTALLATIONS);
  if (repoFullName) {
    const hit = map[repoFullName.toLowerCase()];
    if (hit) return hit;
  }
  const fallback = env.GITHUB_APP_INSTALLATION_ID?.trim();
  if (!fallback) return null;
  const n = Number(fallback);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function isGitHubPublishConfigured(env: Env): boolean {
  if (env.GITHUB_TOKEN?.trim()) return true;
  return Boolean(
    env.GITHUB_APP_ID?.trim() &&
      env.GITHUB_APP_PRIVATE_KEY?.trim() &&
      (env.GITHUB_APP_INSTALLATION_ID?.trim() || env.GITHUB_APP_REPO_INSTALLATIONS?.trim()),
  );
}

/**
 * Resolve a Bearer token for GitHub REST calls. Prefers App installation token when App env is set.
 */
export async function resolveGitHubCredential(
  env: Env,
  repoUrl?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ResolvedGitHubCredential | null> {
  const apiBase = (env.GITHUB_API_BASE ?? API_DEFAULT).replace(/\/$/, "");
  const appId = env.GITHUB_APP_ID?.trim();
  const privateKey = env.GITHUB_APP_PRIVATE_KEY?.trim();
  if (appId && privateKey) {
    let repoFullName: string | undefined;
    if (repoUrl) {
      try {
        const { owner, repo } = parseGitHubRepoUrl(repoUrl);
        repoFullName = `${owner}/${repo}`;
      } catch {
        repoFullName = undefined;
      }
    }
    const installationId = resolveInstallationId(env, repoFullName);
    if (!installationId) {
      return null;
    }
    const token = await fetchInstallationToken(installationId, appId, privateKey, apiBase, fetchImpl);
    return { mode: "app", token, apiBase, installationId };
  }
  const pat = env.GITHUB_TOKEN?.trim();
  if (pat) {
    return { mode: "pat", token: pat, apiBase };
  }
  return null;
}

function githubTestFailure(response: Response, subject: string): ConnectionTestResult {
  if (response.status === 401) return failed("expired_or_revoked", `GitHub rejected the deployment's ${subject}. It has expired or was revoked; an operator must replace it.`);
  if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
    return failed("rate_limited", "GitHub is rate limiting requests. Try again in a minute.");
  }
  if (response.status === 403) return failed("missing_scope", `GitHub refused the deployment's ${subject}. It may be missing a required permission.`);
  if (response.status === 404) return failed("not_connected", `GitHub could not find the ${subject}. The App may have been uninstalled.`);
  return failed("unreachable", "GitHub could not be reached. Try again shortly.");
}

/**
 * Live, read-only check of the deployment GitHub credential: `GET /user` for a
 * PAT, or `GET /app/installations/{id}` with the App JWT. Never mints an
 * installation token, never writes, and returns no identifiers or secrets.
 */
export async function testGitHubCredential(env: Env, fetchImpl: typeof fetch = fetch): Promise<ConnectionTestResult> {
  const apiBase = (env.GITHUB_API_BASE ?? API_DEFAULT).replace(/\/$/, "");
  const appId = env.GITHUB_APP_ID?.trim();
  const privateKey = env.GITHUB_APP_PRIVATE_KEY?.trim();
  const pat = env.GITHUB_TOKEN?.trim();
  let path: string;
  let authorization: string;
  let subject: string;
  if (appId && privateKey) {
    const installationId = resolveInstallationId(env);
    if (!installationId) {
      return failed("unsupported", "Only per-repository GitHub App installations are configured; they are checked when a run uses that repository.");
    }
    try {
      authorization = `Bearer ${await createGitHubAppJwt(appId, privateKey)}`;
    } catch {
      return failed("not_configured", "The GitHub App private key could not be read. An operator must check GITHUB_APP_PRIVATE_KEY.");
    }
    path = `/app/installations/${installationId}`;
    subject = "GitHub App installation";
  } else if (pat) {
    path = "/user";
    authorization = `Bearer ${pat}`;
    subject = "GitHub token";
  } else {
    return failed("not_configured", "No GitHub credential is configured on this deployment.");
  }
  let response: Response;
  try {
    response = await fetchNoRedirect(fetchImpl, `${apiBase}${path}`, {
      method: "GET",
      headers: { Accept: "application/vnd.github+json", Authorization: authorization, "User-Agent": "shiba", "X-GitHub-Api-Version": "2022-11-28" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return failed("unreachable", "GitHub could not be reached. Try again shortly.");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return githubTestFailure(response, subject);
  }
  if (subject === "GitHub App installation") {
    const body = (await response.json().catch(() => null)) as { suspended_at?: string | null } | null;
    if (body?.suspended_at) return failed("expired_or_revoked", "The GitHub App installation is suspended. An organization owner must unsuspend it.");
  } else {
    await response.body?.cancel().catch(() => {});
  }
  return passed(`GitHub accepted the deployment's ${subject} just now. Repository access is still limited to each approved run.`);
}

/** Synchronous token when only a PAT is configured (App mode must use async resolver). */
export function githubPatOrNull(env: Env): string | null {
  return env.GITHUB_TOKEN?.trim() ?? null;
}

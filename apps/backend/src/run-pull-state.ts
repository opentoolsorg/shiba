/**
 * Live pull-request projection for run rows. The run record keeps only the
 * immutable `pullUrl` provenance; current open/draft/merged/closed state is
 * external and therefore lives in orchestrator state under `prStates`, keyed
 * `owner/repo#number`. State enters the projection two ways, never by
 * inference: a signed GitHub webhook delivery, or a bounded REST read with
 * the deployment credential resolved for that exact repository.
 *
 * Freshness is lazy and single-flight. Reads schedule at most one in-flight
 * GitHub request per pull request per Durable Object lifetime, throttled by an
 * in-memory `refreshAfter` deadline, so a hot runs list cannot turn into a
 * poll storm. The deadline is deliberately not part of the persisted state: a
 * failed or unchanged read must not commit, because every commit broadcasts
 * the whole orchestrator state and makes connected clients refetch runs.
 */
import type { PullRequestStateValue } from "@shiba/shared";
import type { Env } from "./env.js";
import { resolveGitHubCredential } from "./github-auth.js";
import { log } from "./obs/log.js";
import { redactSecrets } from "./security.js";

export interface PullIdentity {
  owner: string;
  repo: string;
  number: number;
}

export interface StoredPullState extends PullIdentity {
  url: string;
  state?: PullRequestStateValue;
  draft?: boolean;
  observedAt?: number;
  source?: "webhook" | "api";
  /** GitHub's own `updated_at` for the observed payload; orders deliveries that arrive out of order. */
  sourceUpdatedAt?: number;
}

export const OPEN_PULL_REFRESH_MS = 5 * 60 * 1000;
export const TERMINAL_PULL_REFRESH_MS = 24 * 60 * 60 * 1000;
export const UNKNOWN_PULL_REFRESH_MS = 60 * 1000;
/**
 * An unchanged observation is re-persisted only when the stored one is older
 * than this, which bounds no-op commits to a couple per hour per pull request.
 */
export const PULL_OBSERVATION_PERSIST_MS = 30 * 60 * 1000;
/**
 * An open state not re-confirmed for this long is no longer served as fact (a
 * revoked credential with no webhook would otherwise leave "PR open" on the
 * row forever); the row falls back to "PR linked".
 */
export const PULL_STALE_AFTER_MS = 60 * 60 * 1000;
/** Upper bound on simultaneous GitHub reads one orchestrator may have in flight. */
export const MAX_CONCURRENT_PULL_REFRESHES = 4;

export function parsePullIdentity(url: string | undefined): PullIdentity | null {
  if (!url) return null;
  const match = /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+)\/pull\/(\d+)(?:[/?#]|$)/i.exec(url);
  if (!match?.[1] || !match[2] || !match[3]) return null;
  // Identity keys are case-folded: GitHub treats owner/repo case-insensitively,
  // and a casing difference must not split the projection or its throttle.
  return { owner: match[1].toLowerCase(), repo: match[2].toLowerCase(), number: Number(match[3]) };
}

/**
 * The projection is only trusted for a pull request inside the run's own
 * repository: the run's `pullUrl` can come from agent-influenced output, and
 * a read for any other repository would widen what the deployment credential
 * is used for.
 */
export function pullBelongsToRepo(identity: PullIdentity, repoUrl: string | undefined): boolean {
  if (!repoUrl) return false;
  const match = /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+?)(?:\.git)?\/?$/i.exec(repoUrl);
  return (
    match?.[1]?.toLowerCase() === identity.owner.toLowerCase() &&
    match[2]?.toLowerCase() === identity.repo.toLowerCase()
  );
}

export function pullStateKey(identity: PullIdentity): string {
  return `${identity.owner.toLowerCase()}/${identity.repo.toLowerCase()}#${identity.number}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Project a signed `pull_request` webhook payload. Returns null when the
 * delivery carries no pull_request object or an unusable identity; a draft
 * transition with otherwise complete data still yields a record because
 * `ready_for_review`/`converted_to_draft` are real state moves.
 */
export function pullStateFromWebhookPayload(payload: unknown): {
  identity: PullIdentity;
  state: PullRequestStateValue;
  draft: boolean;
  merged: boolean;
  sourceUpdatedAt?: number;
} | null {
  if (!isRecord(payload) || !isRecord(payload.pull_request)) return null;
  const pull = payload.pull_request;
  const number = typeof pull.number === "number" && Number.isInteger(pull.number) && pull.number > 0
    ? pull.number
    : null;
  const base = isRecord(pull.base) && isRecord(pull.base.repo) ? pull.base.repo : null;
  const owner = base && isRecord(base.owner) && typeof base.owner.login === "string" ? base.owner.login : null;
  const repo = base && typeof base.name === "string" ? base.name : null;
  const rawState = pull.state;
  if (number === null || !owner || !repo || (rawState !== "open" && rawState !== "closed")) return null;
  const merged = pull.merged === true;
  const updated = typeof pull.updated_at === "string" ? Date.parse(pull.updated_at) : Number.NaN;
  return {
    ...(Number.isFinite(updated) ? { sourceUpdatedAt: updated } : {}),
    identity: { owner: owner.toLowerCase(), repo: repo.toLowerCase(), number },
    state: merged ? "merged" : rawState,
    draft: pull.draft === true,
    merged,
  };
}

interface GitHubPullRest {
  html_url?: unknown;
  state?: unknown;
  merged?: unknown;
  draft?: unknown;
  updated_at?: unknown;
}

function pullStateFromRest(identity: PullIdentity, body: GitHubPullRest): {
  state: PullRequestStateValue;
  draft: boolean;
  url: string;
  sourceUpdatedAt?: number;
} | null {
  if (body.state !== "open" && body.state !== "closed") return null;
  const updated = typeof body.updated_at === "string" ? Date.parse(body.updated_at) : Number.NaN;
  return {
    ...(Number.isFinite(updated) ? { sourceUpdatedAt: updated } : {}),
    state: body.merged === true ? "merged" : body.state,
    draft: body.draft === true,
    url: typeof body.html_url === "string" && body.html_url !== ""
      ? body.html_url
      : `https://github.com/${identity.owner}/${identity.repo}/pull/${identity.number}`,
  };
}

/**
 * Decide whether a stored row may be re-read now. Closed/merged rows get a
 * long TTL because only a webhook (reopened/ready_for_review) can move them
 * forward; unknown state backs off instead of hammering GitHub on failure.
 */
export function pullRefreshDue(refreshAfter: number | undefined, now: number): boolean {
  return refreshAfter === undefined || now >= refreshAfter;
}

export function pullObservationStale(stored: StoredPullState | undefined, now: number): boolean {
  return stored?.state === "open" && stored.observedAt !== undefined && now - stored.observedAt > PULL_STALE_AFTER_MS;
}

export function nextPullRefreshDelay(stored: StoredPullState | undefined): number {
  if (!stored?.state || stored.observedAt === undefined) return UNKNOWN_PULL_REFRESH_MS;
  return stored.state === "open" ? OPEN_PULL_REFRESH_MS : TERMINAL_PULL_REFRESH_MS;
}

export interface PullReadResult {
  kind: "state";
  state: PullRequestStateValue;
  draft: boolean;
  url: string;
  sourceUpdatedAt?: number;
}

/**
 * One credential-scoped REST read of a pull request. Returns null when no
 * credential covers the repository or the response is unusable; errors are
 * logged and never thrown into the read path that scheduled the refresh.
 */
export async function readPullRequestState(
  env: Env,
  identity: PullIdentity,
): Promise<PullReadResult | null> {
  const repoUrl = `https://github.com/${identity.owner}/${identity.repo}`;
  const credential = await resolveGitHubCredential(env, repoUrl).catch(() => null);
  if (!credential) return null;
  try {
    const response = await fetch(
      `${credential.apiBase}/repos/${identity.owner}/${identity.repo}/pulls/${identity.number}`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${credential.token}`,
          "User-Agent": "shiba",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const parsed = pullStateFromRest(identity, (await response.json()) as GitHubPullRest);
    return parsed ? { kind: "state", ...parsed } : null;
  } catch (error) {
    log.warn(
      `pull state refresh failed: ${redactSecrets(error instanceof Error ? error.message : String(error))}`,
    );
    return null;
  }
}

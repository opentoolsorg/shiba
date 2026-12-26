import type { DelegatedRun } from "@shiba/shared";
import { z } from "zod";
import type { Env } from "../env.js";
import { fetchWithBackoff } from "../http-retry.js";
import { textUpTo } from "./text.js";

const operation = { clientOperationId: textUpTo(64).min(1).optional() };
const pullRequestId = z.string().min(1).optional();

export const pullActionSchema = z.looseObject(operation);
export const createPullSchema = z.looseObject({ ...operation, title: z.string().min(1).nullish(), body: z.string().nullish(), draft: z.boolean().optional() });
export const reviewLoopSchema = z.looseObject({ ...operation, enabled: z.boolean().optional(), autoMerge: z.boolean().optional(), pullRequestId });
export const mergePullSchema = z.strictObject({
  ...operation, pullRequestId,
  expectedHeadSha: z.string().regex(/^[a-fA-F0-9]{40,64}$/),
  mergeMethod: z.enum(["merge", "squash", "rebase"]).optional(),
  commitTitle: textUpTo(256).min(1).optional(),
  commitMessage: textUpTo(65536).optional(),
});

interface GitHubPull {
  node_id: string; number: number; html_url: string; state: string; merged: boolean; draft?: boolean;
  title: string; body: string | null; mergeable: boolean | null; additions?: number; deletions?: number;
  changed_files?: number; head: { ref: string; sha: string }; base: { ref: string };
}

async function github<T>(env: Env, signal: AbortSignal, path: string, init?: { method: string; body: unknown }): Promise<T> {
  const apiBase = (env.GITHUB_API_BASE ?? "https://api.github.com").replace(/\/$/, "");
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  const response = await fetchWithBackoff(`${apiBase}${path}`, {
    method: init?.method ?? "GET",
    signal: timeout,
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      "User-Agent": "shiba", "X-GitHub-Api-Version": "2022-11-28", ...(init ? { "Content-Type": "application/json" } : {}) },
    ...(init ? { body: JSON.stringify(init.body) } : {}),
  }, { signal: timeout, attempts: 3, baseDelayMs: 200 });
  // Upstream bodies can echo request detail; only the status crosses the boundary.
  if (!response.ok) throw new Error(`github_${response.status}`);
  return await response.json() as T;
}

export interface PullRef { owner: string; repo: string; number: string }

/** The GitHub pull request that the run published. */
export function publishedPull(run: DelegatedRun): PullRef | null {
  const match = run.pullUrl?.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
  return match ? { owner: match[1]!, repo: match[2]!, number: match[3]! } : null;
}

const repoPath = ({ owner, repo }: PullRef) => `/repos/${owner}/${repo}`;
const fullName = ({ owner, repo }: PullRef) => `${owner}/${repo}`;
const pullState = (pr: GitHubPull) => pr.merged ? "merged" : pr.state;
const readPull = (env: Env, signal: AbortSignal, ref: PullRef) => github<GitHubPull>(env, signal, `${repoPath(ref)}/pulls/${ref.number}`);

export async function pullSummary(env: Env, signal: AbortSignal, ref: PullRef, threadId: string) {
  const pr = await readPull(env, signal, ref);
  return { id: pr.node_id, threadId, number: pr.number, url: pr.html_url, repoFullName: fullName(ref), state: pullState(pr),
    headRef: pr.head.ref, headSha: pr.head.sha, baseRef: pr.base.ref, draft: pr.draft ?? false };
}

export async function markPullReady(env: Env, signal: AbortSignal, ref: PullRef) {
  const pr = await readPull(env, signal, ref);
  if (pr.draft) {
    const result = await github<{ errors?: unknown[] }>(env, signal, "/graphql", { method: "POST", body: {
      query: "mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }",
      variables: { id: pr.node_id } } });
    // GraphQL reports failures in a 200 body.
    if (result.errors?.length) throw new Error("github_502");
  }
  return { changed: pr.draft === true, draft: false as const, number: pr.number, repoFullName: fullName(ref), state: pullState(pr) };
}

export async function pullStatus(env: Env, signal: AbortSignal, ref: PullRef) {
  const pr = await readPull(env, signal, ref);
  const checks = await github<{ check_runs: Array<{ id: number; name: string; status: string; conclusion: string | null;
    started_at: string | null; completed_at: string | null; html_url: string | null }> }>(env, signal, `${repoPath(ref)}/commits/${pr.head.sha}/check-runs`);
  return { number: pr.number, url: pr.html_url, repoFullName: fullName(ref),
    provider: "github" as const, title: pr.title, body: pr.body, descriptionAvailable: true as const,
    state: pullState(pr), draft: pr.draft ?? false,
    mergeable: pr.mergeable === null ? "unknown" as const : pr.mergeable ? "mergeable" as const : "conflicting" as const,
    checks: checks.check_runs.map((check) => ({ id: check.id, name: check.name, status: check.status, conclusion: check.conclusion,
      startedAt: check.started_at, completedAt: check.completed_at, url: check.html_url })), checksAvailable: true as const,
    additions: pr.additions ?? null, deletions: pr.deletions ?? null, changedFiles: pr.changed_files ?? null,
    baseRef: pr.base.ref, headRef: pr.head.ref, headSha: pr.head.sha };
}

interface GitHubComment {
  id: number; user: { login: string; avatar_url: string } | null; body: string; created_at: string;
  html_url: string; path?: string; line?: number | null; position?: number | null;
}

export async function pullComments(env: Env, signal: AbortSignal, ref: PullRef) {
  const base = repoPath(ref);
  const pr = await readPull(env, signal, ref);
  const [issue, review] = await Promise.all([
    github<GitHubComment[]>(env, signal, `${base}/issues/${ref.number}/comments?per_page=100`),
    github<GitHubComment[]>(env, signal, `${base}/pulls/${ref.number}/comments?per_page=100`),
  ]);
  const comments = [...issue, ...review].map((comment) => ({ id: String(comment.id), authorLogin: comment.user?.login ?? null,
    authorAvatarUrl: comment.user?.avatar_url ?? null, body: comment.body, createdAt: comment.created_at,
    path: comment.path ?? null, line: comment.line ?? null, url: comment.html_url,
    // REST marks an outdated inline comment by a null position.
    isOutdated: comment.path !== undefined && comment.position === null }));
  // Thread resolution is GraphQL-only; REST cannot tell resolved from unresolved.
  return { number: pr.number, repoFullName: fullName(ref), commentsAvailable: true as const, unresolvedCount: 0, comments };
}

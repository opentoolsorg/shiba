import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import type { DelegatedRun } from "@shiba/shared";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import type { Env } from "../../env.js";
import { fetchWithBackoff, isTimeoutError } from "../../http-retry.js";
import { WorkerEnv } from "./services.js";
import { failure, forwardRun, isResponse, jsonResponse, readJsonObject, readRun } from "./vcs-http.js";

type JsonObject = Record<string, unknown>;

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

function githubFailure(error: unknown) {
  if (error instanceof Error && error.name === "AbortError") {
    return failure(499, "cancelled", { userMessage: "The GitHub request was cancelled." });
  }
  if (isTimeoutError(error) || (error instanceof Error && /status 408|timed out/i.test(error.message))) {
    return failure(504, "github_timeout", { userMessage: "GitHub timed out. Retry in a moment.", timedOut: true });
  }
  const status = Number((error instanceof Error ? error.message : "").replace("github_", ""));
  return failure(status === 404 ? 404 : 502, "github_request_failed", { userMessage: "GitHub could not complete that request." });
}

const optionalOperationId = (value: unknown) =>
  value === undefined || (typeof value === "string" && value.length > 0 && value.length <= 64);

const optionalString = (value: unknown) => value === undefined || (typeof value === "string" && value !== "");

const invalidRequest = () => failure(400, "invalid_request");

function invalidMerge(body: JsonObject) {
  const allowed = new Set(["pullRequestId", "expectedHeadSha", "mergeMethod", "commitTitle", "commitMessage", "clientOperationId"]);
  return Object.keys(body).some((key) => !allowed.has(key)) || typeof body.expectedHeadSha !== "string" || !/^[a-fA-F0-9]{40,64}$/.test(body.expectedHeadSha) ||
    (body.mergeMethod !== undefined && !["merge", "squash", "rebase"].includes(body.mergeMethod as string)) ||
    (body.commitTitle !== undefined && (typeof body.commitTitle !== "string" || !body.commitTitle || body.commitTitle.length > 256)) ||
    (body.commitMessage !== undefined && (typeof body.commitMessage !== "string" || body.commitMessage.length > 65536)) ||
    !optionalString(body.pullRequestId);
}

const invalidReviewLoop = (body: JsonObject) =>
  ["enabled", "autoMerge"].some((key) => body[key] !== undefined && typeof body[key] !== "boolean") || !optionalString(body.pullRequestId);

const invalidCreate = (body: JsonObject) =>
  (body.title !== undefined && body.title !== null && (typeof body.title !== "string" || !body.title)) ||
  (body.body !== undefined && body.body !== null && typeof body.body !== "string") ||
  (body.draft !== undefined && typeof body.draft !== "boolean");

/** Body, operation id and action-specific checks run before the run lookup, as the legacy group did. */
const pullRequest = (
  threadId: string,
  request: Parameters<typeof readJsonObject>[0],
  options: { body: boolean; invalid?: (body: JsonObject) => boolean },
) => Effect.gen(function* () {
  const body = options.body ? yield* readJsonObject(request) : {};
  if (isResponse(body)) return body;
  if (!optionalOperationId(body.clientOperationId) || options.invalid?.(body)) return invalidRequest();
  const run = yield* readRun(threadId);
  return isResponse(run) ? run : { body, run };
});

/** The GitHub pull request the run published, or the legacy 404/501/503 response. */
const publishedPull = <A>(
  run: DelegatedRun,
  create: boolean,
  use: (pull: { owner: string; repo: string; number: string }, env: Env, signal: AbortSignal) => Promise<A>,
) => Effect.gen(function* () {
  const env = yield* WorkerEnv;
  const pull = run.pullUrl?.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
  if (!pull) {
    // Publishing needs the run's captured files, which die with the settled sandbox.
    if (create) return jsonResponse({ ok: false, error: "not_implemented", code: "not_implemented",
      detail: "Opening a PR for a settled run needs its captured files; queue it with publishPullRequest." }, 501);
    return failure(404, "pull_request_not_found");
  }
  if (!env.GITHUB_TOKEN) return failure(503, "github_not_configured");
  return yield* Effect.tryPromise({ try: (signal) => use({ owner: pull[1]!, repo: pull[2]!, number: pull[3]! }, env, signal), catch: (error) => error })
    .pipe(Effect.catch((error) => Effect.succeed(githubFailure(error))));
});

const runPath = (threadId: string, suffix: string) => `/api/runs/${encodeURIComponent(threadId)}/${suffix}`;

export const PullsGroupLive = HttpApiBuilder.group(ShibaApiV1, "pulls", (handlers) =>
  Effect.succeed(handlers
    .handleRaw("createPullRequest", ({ params, request }) => Effect.gen(function* () {
      const checked = yield* pullRequest(params.threadId, request, { body: true, invalid: invalidCreate });
      if (isResponse(checked)) return checked;
      return yield* publishedPull(checked.run, true, async ({ owner, repo, number }, env, signal) => {
        const pr = await github<GitHubPull>(env, signal, `/repos/${owner}/${repo}/pulls/${number}`);
        // Idempotent: the run already published its PR, so return it rather than open a second one.
        return jsonResponse({ ok: true, pullRequest: { id: pr.node_id, threadId: params.threadId, number: pr.number, url: pr.html_url,
          repoFullName: `${owner}/${repo}`, state: pr.merged ? "merged" : pr.state, headRef: pr.head.ref, headSha: pr.head.sha,
          baseRef: pr.base.ref, draft: pr.draft ?? false } }, 201);
      });
    }))
    .handleRaw("markPullRequestReady", ({ params, request }) => Effect.gen(function* () {
      const checked = yield* pullRequest(params.threadId, request, { body: true });
      if (isResponse(checked)) return checked;
      return yield* publishedPull(checked.run, false, async ({ owner, repo, number }, env, signal) => {
        const pr = await github<GitHubPull>(env, signal, `/repos/${owner}/${repo}/pulls/${number}`);
        if (pr.draft) {
          const result = await github<{ errors?: unknown[] }>(env, signal, "/graphql", { method: "POST", body: {
            query: "mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }",
            variables: { id: pr.node_id } } });
          // GraphQL reports failures in a 200 body.
          if (result.errors?.length) throw new Error("github_502");
        }
        return { ok: true as const, result: { changed: pr.draft === true, draft: false as const, number: pr.number,
          repoFullName: `${owner}/${repo}`, state: pr.merged ? "merged" : pr.state } };
      });
    }))
    .handleRaw("getPullRequestStatus", ({ params, request }) => Effect.gen(function* () {
      const checked = yield* pullRequest(params.threadId, request, { body: false });
      if (isResponse(checked)) return checked;
      return yield* publishedPull(checked.run, false, async ({ owner, repo, number }, env, signal) => {
        const base = `/repos/${owner}/${repo}`;
        const pr = await github<GitHubPull>(env, signal, `${base}/pulls/${number}`);
        const checks = await github<{ check_runs: Array<{ id: number; name: string; status: string; conclusion: string | null;
          started_at: string | null; completed_at: string | null; html_url: string | null }> }>(env, signal, `${base}/commits/${pr.head.sha}/check-runs`);
        return { ok: true as const, pullRequestStatus: { number: pr.number, url: pr.html_url, repoFullName: `${owner}/${repo}`,
          provider: "github" as const, title: pr.title, body: pr.body, descriptionAvailable: true as const,
          state: pr.merged ? "merged" : pr.state, draft: pr.draft ?? false,
          mergeable: pr.mergeable === null ? "unknown" as const : pr.mergeable ? "mergeable" as const : "conflicting" as const,
          checks: checks.check_runs.map((check) => ({ id: check.id, name: check.name, status: check.status, conclusion: check.conclusion,
            startedAt: check.started_at, completedAt: check.completed_at, url: check.html_url })), checksAvailable: true as const,
          additions: pr.additions ?? null, deletions: pr.deletions ?? null, changedFiles: pr.changed_files ?? null,
          baseRef: pr.base.ref, headRef: pr.head.ref, headSha: pr.head.sha } };
      });
    }))
    .handleRaw("getPullRequestComments", ({ params, request }) => Effect.gen(function* () {
      const checked = yield* pullRequest(params.threadId, request, { body: false });
      if (isResponse(checked)) return checked;
      return yield* publishedPull(checked.run, false, async ({ owner, repo, number }, env, signal) => {
        const base = `/repos/${owner}/${repo}`;
        const pr = await github<GitHubPull>(env, signal, `${base}/pulls/${number}`);
        type Comment = { id: number; user: { login: string; avatar_url: string } | null; body: string; created_at: string;
          html_url: string; path?: string; line?: number | null; position?: number | null };
        const [issue, review] = await Promise.all([
          github<Comment[]>(env, signal, `${base}/issues/${number}/comments?per_page=100`),
          github<Comment[]>(env, signal, `${base}/pulls/${number}/comments?per_page=100`),
        ]);
        const comments = [...issue, ...review].map((comment) => ({ id: String(comment.id), authorLogin: comment.user?.login ?? null,
          authorAvatarUrl: comment.user?.avatar_url ?? null, body: comment.body, createdAt: comment.created_at,
          path: comment.path ?? null, line: comment.line ?? null, url: comment.html_url,
          // REST marks an outdated inline comment by a null position.
          isOutdated: comment.path !== undefined && comment.position === null }));
        // Thread resolution is GraphQL-only; REST cannot tell resolved from unresolved.
        return { ok: true as const, pullRequestComments: { number: pr.number, repoFullName: `${owner}/${repo}`,
          commentsAvailable: true as const, unresolvedCount: 0, comments } };
      });
    }))
    .handleRaw("mergePullRequest", ({ params, request }) => Effect.gen(function* () {
      const checked = yield* pullRequest(params.threadId, request, { body: true, invalid: invalidMerge });
      if (isResponse(checked)) return checked;
      return yield* forwardRun("POST", runPath(params.threadId, "merge"), checked.body);
    }))
    .handleRaw("getPullRequestReview", ({ params, request }) => Effect.gen(function* () {
      const checked = yield* pullRequest(params.threadId, request, { body: false });
      if (isResponse(checked)) return checked;
      return yield* forwardRun("GET", runPath(params.threadId, "review"));
    }))
    .handleRaw("retryPullRequestReview", ({ params, request }) => Effect.gen(function* () {
      const checked = yield* pullRequest(params.threadId, request, { body: true });
      if (isResponse(checked)) return checked;
      return yield* forwardRun("POST", runPath(params.threadId, "review/retry"));
    }))
    .handleRaw("getReviewLoop", ({ params, request }) => Effect.gen(function* () {
      const checked = yield* pullRequest(params.threadId, request, { body: false });
      if (isResponse(checked)) return checked;
      return yield* forwardRun("GET", runPath(params.threadId, "review-loop"));
    }))
    .handleRaw("updateReviewLoop", ({ params, request }) => Effect.gen(function* () {
      const checked = yield* pullRequest(params.threadId, request, { body: true, invalid: invalidReviewLoop });
      if (isResponse(checked)) return checked;
      return yield* forwardRun("PATCH", runPath(params.threadId, "review-loop"), checked.body);
    }))
    .handleRaw("triageReviewFinding", ({ params, request }) => Effect.gen(function* () {
      const body = yield* readJsonObject(request);
      if (isResponse(body)) return body;
      return yield* forwardRun("PATCH", runPath(params.threadId, `review/findings/${encodeURIComponent(params.findingId)}/triage`), body);
    }))));

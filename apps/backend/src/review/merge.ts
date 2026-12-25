import { RunError, toTaggedError } from "../run-errors.js";
import { redactSecrets, parseGitHubPullNumber, parseGitHubRepoSegment } from "../security.js";

const API_TIMEOUT_MS = 30_000;

export type MergeMethod = "merge" | "squash" | "rebase";

export interface MergePullInput {
  owner: string;
  repo: string;
  number: number;
  expectedHeadSha: string;
  mergeMethod?: MergeMethod;
  commitTitle?: string;
  commitMessage?: string;
}

export interface MergePullDeps {
  fetchImpl?: typeof fetch;
  apiBase?: string;
}

async function readAnswer(request: Promise<Response>): Promise<{ response: Response; text: string }> {
  try {
    const response = await request;
    return { response, text: await response.text() };
  } catch (error) {
    throw toTaggedError("outcome_unknown", "GitHub did not answer. The merge may have succeeded. Inspect GitHub before you ask for it again.", error);
  }
}

/**
 * PUT /repos/{owner}/{repo}/pulls/{number}/merge — Worker-side only.
 * Throws `outcome_unknown` when no full answer arrives: GitHub may have merged.
 */
export async function mergePullRequest(
  input: MergePullInput,
  token: string,
  deps: MergePullDeps = {},
): Promise<{ merged: boolean; sha?: string }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const apiBase = (deps.apiBase ?? "https://api.github.com").replace(/\/$/, "");
  const owner = parseGitHubRepoSegment(input.owner, "owner");
  const repo = parseGitHubRepoSegment(input.repo, "repository");
  const number = parseGitHubPullNumber(input.number);
  const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/merge`;
  try {
    const { response, text } = await readAnswer(fetchImpl(`${apiBase}${path}`, {
      method: "PUT",
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": "shiba",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sha: input.expectedHeadSha,
        merge_method: input.mergeMethod ?? "squash",
        ...(input.commitTitle ? { commit_title: input.commitTitle } : {}),
        ...(input.commitMessage ? { commit_message: input.commitMessage } : {}),
      }),
    }));
    if (!response.ok) {
      throw new Error(`GitHub merge failed ${response.status}: ${text.slice(0, 300)}`);
    }
    const body = text ? JSON.parse(text) as { merged?: boolean; sha?: string } : {};
    return { merged: body.merged === true, sha: body.sha };
  } catch (error) {
    if (error instanceof RunError) throw error;
    throw new Error(redactSecrets(error instanceof Error ? error.message : String(error)));
  }
}

import { afterEach, describe, expect, it, vi } from "vitest";
import type { DelegatedRun } from "@shiba/shared";
import type { Env } from "../src/env.js";
import type { V1Principal } from "../src/v1-auth.js";
import { handleV1 } from "../src/v1-routes.js";

vi.mock("@cloudflare/sandbox", () => ({
  Sandbox: class {},
  ContainerProxy: class {},
  proxyToSandbox: vi.fn().mockResolvedValue(null),
  getSandbox: vi.fn(),
}));
vi.mock("agents/routing", () => ({ getAgentByName: vi.fn(), routeAgentRequest: vi.fn().mockResolvedValue(null) }));

const DIFF = [
  "diff --git a/src/a.ts b/src/a.ts", "index 1..2 100644", "--- a/src/a.ts", "+++ b/src/a.ts", "@@ -1,2 +1,2 @@", "-old", "+new", "+more", " same",
  "diff --git a/new.txt b/new.txt", "new file mode 100644", "--- /dev/null", "+++ b/new.txt", "@@ -0,0 +1 @@", "+hi",
  "diff --git a/img.png b/img.png", "Binary files a/img.png and b/img.png differ", "",
].join("\n");
const baseRun: DelegatedRun = { runId: "r1", sandboxId: "s1", repoUrl: "https://github.com/acme/repo", task: "Fix bugs",
  baseBranch: "main", publishPullRequest: true, generation: 2, status: "completed", createdAt: 1000, updatedAt: 4000, diff: DIFF,
  pullUrl: "https://github.com/acme/repo/pull/7",
  signals: [{ kind: "checkpoint.captured", at: 2000, detail: "refs/shiba/checkpoints/s1/0" },
    { kind: "checkpoint.captured", at: 3000, detail: "refs/shiba/checkpoints/s1/1" },
    { kind: "diff.exported", at: 3500 }] };
const principal: V1Principal = { principal: "user-1", orgId: "org-1", scopes: ["api:read", "api:write"] };
const pr = { node_id: "PR_1", number: 7, html_url: "https://github.com/acme/repo/pull/7", state: "open", merged: false, draft: true,
  title: "Fix", body: "b", mergeable: true, additions: 3, deletions: 1, changed_files: 2, head: { ref: "shiba/r1", sha: "a".repeat(40) }, base: { ref: "main" } };
const repo = { id: 42, full_name: "acme/repo", default_branch: "main", private: true, clone_url: "https://github.com/acme/repo.git", language: "TypeScript" };
const github: Record<string, unknown> = {
  "/repos/acme/repo/pulls/7": pr,
  "/graphql": { data: {} },
  ["/repos/acme/repo/commits/" + "a".repeat(40) + "/check-runs"]: { check_runs: [{ id: 1, name: "ci", status: "completed", conclusion: "success",
    started_at: "s", completed_at: "c", html_url: "u" }] },
  "/repos/acme/repo/issues/7/comments": [{ id: 1, user: { login: "bo", avatar_url: "av" }, body: "hi", created_at: "t", html_url: "h" }],
  "/repos/acme/repo/pulls/7/comments": [{ id: 2, user: null, body: "yo", created_at: "t", html_url: "h", path: "a.ts", line: 3, position: null }],
  "/user": { login: "acme", type: "Organization" },
  "/user/repos": [repo],
  "/repositories/42": repo,
  "/repositories/42/branches": [{ name: "main" }, { name: "dev" }],
  "/repositories/42/contents/package.json": { content: btoa(JSON.stringify({ packageManager: "pnpm@9.0.0", dependencies: { next: "1" }, scripts: { dev: "x" } })) },
  "/repos/acme/repo": repo,
};

interface Opts { method?: string; body?: string; headers?: Record<string, string>; run?: DelegatedRun | null; env?: Partial<Env>;
  gh?: Record<string, unknown>; ghFail?: (path: string) => Response | undefined; forkStatus?: number; who?: V1Principal | null }

async function call(path: string, opts: Opts = {}) {
  const forwarded: unknown[] = [];
  const run = opts.run === undefined ? baseRun : opts.run;
  const ghRoutes = opts.gh ?? github;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname;
    return opts.ghFail?.(path) ?? (path in ghRoutes ? Response.json(ghRoutes[path]) : new Response("nope", { status: 404 }));
  }));
  const request = new Request(`https://worker.test/api/v1${path}`, { method: opts.method ?? "GET",
    headers: { "content-type": "application/json", ...opts.headers }, ...(opts.body === undefined ? {} : { body: opts.body }) });
  const who = opts.who === undefined ? principal : opts.who;
  const response = await handleV1(request, { GITHUB_TOKEN: "t", ...opts.env } as Env, {
    authorize: async () => who,
    resolveTarget: async () => ({ agentName: "caller", userId: "u1" }),
    getStub: async () => ({ fetch: async (internal: Request) => {
      const text = await internal.text();
      forwarded.push({ method: internal.method, path: new URL(internal.url).pathname, body: text ? JSON.parse(text) : null });
      if (internal.method === "GET" && /^\/api\/runs\/[^/]+$/.test(new URL(internal.url).pathname)) {
        return run ? Response.json({ run }) : Response.json({ error: "Run not found." }, { status: 404 });
      }
      if (internal.method === "POST" && internal.url.endsWith("/fork")) return Response.json(opts.forkStatus ? { error: "no" } : { ok: true, approvalId: "a1" }, { status: opts.forkStatus ?? 200 });
      return Response.json({ ok: true, upstream: new URL(internal.url).pathname });
    } }),
  } as never);
  const text = response ? await response.text() : null;
  let body: unknown = text;
  try { body = text ? JSON.parse(text) : text; } catch { /* keep text */ }
  return { status: response?.status ?? null, contentType: response?.headers.get("content-type") ?? null, body, forwarded };
}

afterEach(() => { vi.unstubAllGlobals(); });

const json = (value: unknown) => JSON.stringify(value);
const sha = "a".repeat(40);

const cases: Array<[string, string, Opts?]> = [
  ["diff default", "/threads/r1/diff"],
  ["diff base", "/threads/r1/diff?mode=base"],
  ["diff pr", "/threads/r1/diff?mode=pr"],
  ["diff duplicate mode", "/threads/r1/diff?mode=base&mode=bogus"],
  ["diff bad mode", "/threads/r1/diff?mode=bogus"],
  ["diff empty mode", "/threads/r1/diff?mode="],
  ["diff none recorded", "/threads/r1/diff", { run: { ...baseRun, diff: undefined, signals: [] } }],
  ["diff run missing", "/threads/r1/diff", { run: null }],
  ["diff bad encoding", "/threads/%E0/diff"],
  ["diff encoded id", "/threads/r%201/diff"],
  ["diff post", "/threads/r1/diff", { method: "POST" }],
  ["diff head", "/threads/r1/diff", { method: "HEAD" }],
  ["diff checkpoint path", "/threads/r1/diff/x/restore", { method: "POST" }],
  ["diff read-only key post", "/threads/r1/checkpoints/1/restore", { method: "POST", who: { ...principal, scopes: ["api:read"] } }],
  ["diff unauthenticated", "/threads/r1/diff", { who: null }],
  ["checkpoints", "/threads/r1/checkpoints"],
  ["checkpoints page", "/threads/r1/checkpoints?limit=1"],
  ["checkpoints cursor", "/threads/r1/checkpoints?cursor=0"],
  ["checkpoints last cursor", "/threads/r1/checkpoints?cursor=1"],
  ["checkpoints bad cursor", "/threads/r1/checkpoints?cursor=9"],
  ["checkpoints limit 0", "/threads/r1/checkpoints?limit=0"],
  ["checkpoints limit abc", "/threads/r1/checkpoints?limit=abc"],
  ["checkpoints limit 101", "/threads/r1/checkpoints?limit=101"],
  ["checkpoints limit 100", "/threads/r1/checkpoints?limit=100"],
  ["checkpoints duplicate limit", "/threads/r1/checkpoints?limit=1&limit=5"],
  ["checkpoints run missing", "/threads/r1/checkpoints", { run: null }],
  ["checkpoints bad encoding", "/threads/%E0/checkpoints"],
  ["checkpoints post", "/threads/r1/checkpoints", { method: "POST" }],
  ["restore", "/threads/r1/checkpoints/1/restore", { method: "POST", body: json({ clientOperationId: "op" }) }],
  ["restore header key", "/threads/r1/checkpoints/1/restore", { method: "POST", body: "{}", headers: { "Idempotency-Key": "hk" } }],
  ["restore header key wins", "/threads/r1/checkpoints/1/restore", { method: "POST", body: json({ clientOperationId: "op" }), headers: { "Idempotency-Key": "hk" } }],
  ["restore empty body", "/threads/r1/checkpoints/1/restore", { method: "POST" }],
  ["restore malformed json", "/threads/r1/checkpoints/1/restore", { method: "POST", body: "{" }],
  ["restore array body", "/threads/r1/checkpoints/1/restore", { method: "POST", body: "[]" }],
  ["restore null body", "/threads/r1/checkpoints/1/restore", { method: "POST", body: "null" }],
  ["restore string body", "/threads/r1/checkpoints/1/restore", { method: "POST", body: '"x"' }],
  ["restore blank key", "/threads/r1/checkpoints/1/restore", { method: "POST", body: json({ clientOperationId: " " }) }],
  ["restore numeric key", "/threads/r1/checkpoints/1/restore", { method: "POST", body: json({ clientOperationId: 5 }) }],
  ["restore long key", "/threads/r1/checkpoints/1/restore", { method: "POST", body: json({ clientOperationId: "k".repeat(129) }) }],
  ["restore null key", "/threads/r1/checkpoints/1/restore", { method: "POST", body: json({ clientOperationId: null }) }],
  ["restore missing checkpoint", "/threads/r1/checkpoints/9/restore", { method: "POST", body: "{}" }],
  ["restore bad checkpoint encoding", "/threads/r1/checkpoints/%E0/restore", { method: "POST", body: "{}" }],
  ["restore bad thread encoding", "/threads/%E0/checkpoints/1/restore", { method: "POST", body: "{}" }],
  ["restore run missing", "/threads/r1/checkpoints/1/restore", { method: "POST", body: "{}", run: null }],
  ["restore fork fails", "/threads/r1/checkpoints/1/restore", { method: "POST", body: "{}", forkStatus: 409 }],
  ["restore get", "/threads/r1/checkpoints/1/restore"],
  ["restore text content type", "/threads/r1/checkpoints/1/restore", { method: "POST", body: json({ clientOperationId: "t" }), headers: { "content-type": "text/plain" } }],
  ["restore no content type", "/threads/r1/checkpoints/1/restore", { method: "POST", body: json({ clientOperationId: "t" }), headers: { "content-type": "" } }],
  ["checkpoint unknown suffix", "/threads/r1/checkpoints/1/other", { method: "POST" }],

  ["pr create", "/threads/r1/pr", { method: "POST", body: json({ draft: true }) }],
  ["pr create empty body", "/threads/r1/pr", { method: "POST" }],
  ["pr create no pull url", "/threads/r1/pr", { method: "POST", body: "{}", run: { ...baseRun, pullUrl: undefined } }],
  ["pr create bad title", "/threads/r1/pr", { method: "POST", body: json({ title: "" }) }],
  ["pr create null title", "/threads/r1/pr", { method: "POST", body: json({ title: null, body: null }) }],
  ["pr create bad draft", "/threads/r1/pr", { method: "POST", body: json({ draft: "yes" }) }],
  ["pr create bad body", "/threads/r1/pr", { method: "POST", body: json({ body: 3 }) }],
  ["pr create bad op id", "/threads/r1/pr", { method: "POST", body: json({ clientOperationId: "" }) }],
  ["pr create long op id", "/threads/r1/pr", { method: "POST", body: json({ clientOperationId: "x".repeat(65) }) }],
  ["pr create ok op id", "/threads/r1/pr", { method: "POST", body: json({ clientOperationId: "x".repeat(64) }) }],
  ["pr create malformed", "/threads/r1/pr", { method: "POST", body: "{nope" }],
  ["pr create array", "/threads/r1/pr", { method: "POST", body: "[1]" }],
  ["pr create merged", "/threads/r1/pr", { method: "POST", body: "{}", gh: { ...github, "/repos/acme/repo/pulls/7": { ...pr, merged: true, state: "closed" } } }],
  ["pr create no token", "/threads/r1/pr", { method: "POST", body: "{}", env: { GITHUB_TOKEN: undefined } }],
  ["pr create github 404", "/threads/r1/pr", { method: "POST", body: "{}", gh: {} }],
  ["pr create github 500", "/threads/r1/pr", { method: "POST", body: "{}", ghFail: () => new Response("x", { status: 500 }) }],
  ["pr create github 401", "/threads/r1/pr", { method: "POST", body: "{}", ghFail: () => new Response("x", { status: 401 }) }],
  ["pr create github timeout", "/threads/r1/pr", { method: "POST", body: "{}", ghFail: () => { throw new DOMException("t", "TimeoutError"); } }],
  ["pr create run missing", "/threads/r1/pr", { method: "POST", body: "{}", run: null }],
  ["pr create bad encoding", "/threads/%E0/pr", { method: "POST", body: "{}" }],
  ["pr get", "/threads/r1/pr"],
  ["pr status", "/threads/r1/pr/status"],
  ["pr status null mergeable", "/threads/r1/pr/status", { gh: { ...github, "/repos/acme/repo/pulls/7": { ...pr, mergeable: null, merged: true, body: null, additions: undefined } } }],
  ["pr status no pr", "/threads/r1/pr/status", { run: { ...baseRun, pullUrl: undefined } }],
  ["pr status no token", "/threads/r1/pr/status", { env: { GITHUB_TOKEN: undefined } }],
  ["pr status post", "/threads/r1/pr/status", { method: "POST" }],
  ["pr status bad encoding", "/threads/%E0/pr/status"],
  ["pr comments", "/threads/r1/pr/comments"],
  ["pr comments put", "/threads/r1/pr/comments", { method: "PUT" }],
  ["pr ready", "/threads/r1/pr/ready", { method: "POST" }],
  ["pr ready body", "/threads/r1/pr/ready", { method: "POST", body: "{}" }],
  ["pr ready graphql errors", "/threads/r1/pr/ready", { method: "POST", gh: { ...github, "/graphql": { errors: [{}] } } }],
  ["pr ready not draft", "/threads/r1/pr/ready", { method: "POST", gh: { ...github, "/repos/acme/repo/pulls/7": { ...pr, draft: false } } }],
  ["pr ready get", "/threads/r1/pr/ready"],
  ["pr ready malformed", "/threads/r1/pr/ready", { method: "POST", body: "{" }],
  ["pr merge", "/threads/r1/pr/merge", { method: "POST", body: json({ expectedHeadSha: sha, mergeMethod: "squash" }) }],
  ["pr merge full", "/threads/r1/pr/merge", { method: "POST", body: json({ expectedHeadSha: sha, mergeMethod: "rebase", commitTitle: "t", commitMessage: "m", pullRequestId: "p", clientOperationId: "c" }) }],
  ["pr merge empty", "/threads/r1/pr/merge", { method: "POST", body: "{}" }],
  ["pr merge no body", "/threads/r1/pr/merge", { method: "POST" }],
  ["pr merge extra key", "/threads/r1/pr/merge", { method: "POST", body: json({ expectedHeadSha: sha, extra: 1 }) }],
  ["pr merge short sha", "/threads/r1/pr/merge", { method: "POST", body: json({ expectedHeadSha: "abc" }) }],
  ["pr merge bad method", "/threads/r1/pr/merge", { method: "POST", body: json({ expectedHeadSha: sha, mergeMethod: "x" }) }],
  ["pr merge bad title", "/threads/r1/pr/merge", { method: "POST", body: json({ expectedHeadSha: sha, commitTitle: "" }) }],
  ["pr merge long title", "/threads/r1/pr/merge", { method: "POST", body: json({ expectedHeadSha: sha, commitTitle: "t".repeat(257) }) }],
  ["pr merge bad message", "/threads/r1/pr/merge", { method: "POST", body: json({ expectedHeadSha: sha, commitMessage: 4 }) }],
  ["pr merge empty message", "/threads/r1/pr/merge", { method: "POST", body: json({ expectedHeadSha: sha, commitMessage: "" }) }],
  ["pr merge bad pull id", "/threads/r1/pr/merge", { method: "POST", body: json({ expectedHeadSha: sha, pullRequestId: "" }) }],
  ["pr merge malformed", "/threads/r1/pr/merge", { method: "POST", body: "{" }],
  ["pr merge run missing", "/threads/r1/pr/merge", { method: "POST", body: json({ expectedHeadSha: sha }), run: null }],
  ["pr merge get", "/threads/r1/pr/merge"],
  ["pr review get", "/threads/r1/pr/review"],
  ["pr review post", "/threads/r1/pr/review", { method: "POST" }],
  ["pr review retry", "/threads/r1/pr/review/retry", { method: "POST" }],
  ["pr review retry malformed body", "/threads/r1/pr/review/retry", { method: "POST", body: "{" }],
  ["pr review retry get", "/threads/r1/pr/review/retry"],
  ["pr review retry with body", "/threads/r1/pr/review/retry", { method: "POST", body: json({ clientOperationId: "" }) }],
  ["pr review run missing", "/threads/r1/pr/review", { run: null }],
  ["pr review-loop get", "/threads/r1/pr/review-loop"],
  ["pr review-loop patch", "/threads/r1/pr/review-loop", { method: "PATCH", body: json({ enabled: true, autoMerge: false, pullRequestId: "p" }) }],
  ["pr review-loop patch empty", "/threads/r1/pr/review-loop", { method: "PATCH" }],
  ["pr review-loop patch bad enabled", "/threads/r1/pr/review-loop", { method: "PATCH", body: json({ enabled: "yes" }) }],
  ["pr review-loop patch bad pull id", "/threads/r1/pr/review-loop", { method: "PATCH", body: json({ pullRequestId: "" }) }],
  ["pr review-loop patch malformed", "/threads/r1/pr/review-loop", { method: "PATCH", body: "{" }],
  ["pr review-loop patch bad op id", "/threads/r1/pr/review-loop", { method: "PATCH", body: json({ clientOperationId: 1 }) }],
  ["pr review-loop patch extra", "/threads/r1/pr/review-loop", { method: "PATCH", body: json({ other: [1] }) }],
  ["pr review-loop post", "/threads/r1/pr/review-loop", { method: "POST", body: "{}" }],
  ["pr review-loop put", "/threads/r1/pr/review-loop", { method: "PUT", body: "{}" }],
  ["pr unknown action", "/threads/r1/pr/nope", { method: "POST" }],
  ["triage", "/threads/r1/pr/review/findings/f1/triage", { method: "PATCH", body: json({ status: "fixed" }) }],
  ["triage empty", "/threads/r1/pr/review/findings/f1/triage", { method: "PATCH" }],
  ["triage malformed", "/threads/r1/pr/review/findings/f1/triage", { method: "PATCH", body: "{" }],
  ["triage array", "/threads/r1/pr/review/findings/f1/triage", { method: "PATCH", body: "[]" }],
  ["triage encoded ids", "/threads/r%201/pr/review/findings/f%2F1/triage", { method: "PATCH", body: "{}" }],
  ["triage bad thread encoding", "/threads/%E0/pr/review/findings/f1/triage", { method: "PATCH", body: "{}" }],
  ["triage bad finding encoding", "/threads/r1/pr/review/findings/%E0/triage", { method: "PATCH", body: "{}" }],

  ["preview get", "/threads/r1/preview"],
  ["preview named", "/threads/r1/preview?name=web&port=3000"],
  ["preview empty name", "/threads/r1/preview?name="],
  ["preview duplicate name", "/threads/r1/preview?name=a&name=b"],
  ["preview low port", "/threads/r1/preview?port=2999"],
  ["preview high port", "/threads/r1/preview?port=10000"],
  ["preview port abc", "/threads/r1/preview?port=abc"],
  ["preview port 9999", "/threads/r1/preview?port=9999"],
  ["preview empty port", "/threads/r1/preview?port="],
  ["preview run missing", "/threads/r1/preview", { run: null }],
  ["preview bad encoding", "/threads/%E0/preview"],
  ["preview post", "/threads/r1/preview", { method: "POST" }],
  ["preview start", "/threads/r1/preview/start", { method: "POST" }],
  ["preview start body", "/threads/r1/preview/start", { method: "POST", body: json({ port: 3000 }) }],
  ["preview start malformed body", "/threads/r1/preview/start", { method: "POST", body: "{" }],
  ["preview start port", "/threads/r1/preview/start?port=1", { method: "POST" }],
  ["preview start run missing", "/threads/r1/preview/start", { method: "POST", run: null }],
  ["preview start get", "/threads/r1/preview/start"],
  ["preview access", "/threads/r1/preview/access?frameOrigin=https%3A%2F%2Fapp.test&port=3000&name=x"],
  ["preview access no origin", "/threads/r1/preview/access"],
  ["preview access bad origin", "/threads/r1/preview/access?frameOrigin=nope"],
  ["preview access bad port", "/threads/r1/preview/access?frameOrigin=https%3A%2F%2Fa.test&port=1"],
  ["preview access post", "/threads/r1/preview/access", { method: "POST" }],
  ["preview access run missing", "/threads/r1/preview/access?frameOrigin=https%3A%2F%2Fa.test", { run: null }],
  ["preview other", "/threads/r1/preview/other"],

  ["repos installations", "/source-control/github/installations"],
  ["repos installations post", "/source-control/github/installations", { method: "POST" }],
  ["repos installations no token", "/source-control/github/installations", { env: { GITHUB_TOKEN: undefined } }],
  ["repos installations nested", "/source-control/github/installations/1/branches"],
  ["repos list", "/source-control/github/repositories"],
  ["repos list post", "/source-control/github/repositories", { method: "POST" }],
  ["repos list no token", "/source-control/github/repositories", { env: { GITHUB_TOKEN: undefined } }],
  ["repos list github 401", "/source-control/github/repositories", { ghFail: () => new Response("bad creds", { status: 401 }) }],
  ["repos list github 404", "/source-control/github/repositories", { ghFail: () => new Response("x", { status: 404 }) }],
  ["repos branches", "/source-control/github/repositories/42/branches"],
  ["repos branches owner repo", "/source-control/github/repositories/acme%2Frepo/branches", { gh: { "/repos/acme/repo/branches": [{ name: "main" }] } }],
  ["repos branches invalid", "/source-control/github/repositories/a%2Fb%2Fc/branches"],
  ["repos branches bad encoding", "/source-control/github/repositories/%E0/branches"],
  ["repos branches missing", "/source-control/github/repositories/7/branches"],
  ["repos branches no token invalid", "/source-control/github/repositories/a%2Fb%2Fc/branches", { env: { GITHUB_TOKEN: undefined } }],
  ["repos branches no token", "/source-control/github/repositories/42/branches", { env: { GITHUB_TOKEN: undefined } }],
  ["repos branches post", "/source-control/github/repositories/42/branches", { method: "POST" }],
  ["repos inspect", "/source-control/github/repositories/42/inspect"],
  ["repos inspect no package", "/source-control/github/repositories/42/inspect", { gh: { "/repositories/42": repo } }],
  ["repos inspect invalid package", "/source-control/github/repositories/42/inspect", { gh: { "/repositories/42": repo, "/repositories/42/contents/package.json": { content: btoa("{") } } }],
  ["repos inspect missing repo", "/source-control/github/repositories/9/inspect"],
  ["repos inspect github 500", "/source-control/github/repositories/42/inspect", { ghFail: () => new Response("x", { status: 500 }) }],
  ["repos inspect owner repo", "/source-control/github/repositories/acme%2Frepo/inspect", { gh: { "/repos/acme/repo": repo } }],
  ["repos unknown suffix", "/source-control/github/repositories/42/other"],
  ["repos id only", "/source-control/github/repositories/42"],
];

describe("v1 vcs group wire parity", () => {
  it.each(cases)("%s", async (_name, path, opts) => {
    expect(await call(path, opts)).toMatchSnapshot();
  });
});

describe("v1 vcs group: behaviors of the legacy path matcher", () => {
  it.each([
    ["ready", "POST", "/threads/r1/pr/ready"],
    ["status", "GET", "/threads/r1/pr/status"],
    ["comments", "GET", "/threads/r1/pr/comments"],
    ["merge", "POST", "/threads/r1/pr/merge"],
    ["review-loop", "GET", "/threads/r1/pr/review-loop"],
  ])("serves /pr/%s/retry as an alias of /pr/%s", async (_action, method, path) => {
    const body = path.endsWith("merge") ? json({ expectedHeadSha: sha }) : undefined;
    const alias = await call(`${path}/retry`, { method, ...(body ? { body } : {}) });
    expect(alias).toEqual(await call(path, { method, ...(body ? { body } : {}) }));
    expect(alias.status).toBe(200);
  });
  it("still rejects the wrong method on an alias with 405", async () => {
    expect(await call("/threads/r1/pr/status/retry", { method: "POST" })).toMatchObject({ status: 405, body: { ok: false, error: "method_not_allowed" } });
  });
  it("lets other methods on the triage path fall through to the generic 404", async () => {
    for (const method of ["GET", "POST", "PUT"]) {
      expect(await call("/threads/r1/pr/review/findings/f1/triage", { method, body: method === "GET" ? undefined : "{}" }))
        .toMatchObject({ status: 404, body: { error: "Not found." } });
    }
  });
});

describe("text limits of the v1 bodies", () => {
  // An emoji is two UTF-16 units, and the public limits count units.
  const emoji = (count: number) => "\u{1F600}".repeat(count);
  const sha = "a".repeat(40);
  it.each([
    ["merge id", "/threads/r1/pr/merge", { expectedHeadSha: sha }, "clientOperationId", 32],
    ["merge title", "/threads/r1/pr/merge", { expectedHeadSha: sha }, "commitTitle", 128],
    ["merge message", "/threads/r1/pr/merge", { expectedHeadSha: sha }, "commitMessage", 32_768],
    ["retry id", "/threads/r1/retry", {}, "clientOperationId", 32],
  ])("%s: accepts the limit and refuses one emoji more", async (_name, path, body, field, limit) => {
    const send = (count: number) => call(path, { method: "POST", body: JSON.stringify({ ...body, [field]: emoji(count) }) });
    expect((await send(limit)).status).not.toBe(400);
    const refused = await send(limit + 1);
    expect(refused.status).toBe(400);
    expect(refused.forwarded.filter((request) => (request as { method: string }).method !== "GET")).toEqual([]);
  });
});

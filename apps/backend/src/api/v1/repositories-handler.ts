import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import type { Env } from "../../env.js";
import { WorkerEnv } from "./services.js";
import { failure } from "./vcs-http.js";

interface GitHubRepo {
  id: number; full_name: string; default_branch: string; private: boolean; clone_url: string; language: string | null;
}

const API = "https://api.github.com";
// A PAT has no App installation; it surfaces as one pseudo-installation for the token's account.
const PAT_INSTALLATION = "pat";

// Dependency -> framework name + its default dev-server port; first hit wins, so meta-frameworks precede vite.
const FRAMEWORKS: Array<[string, string, number]> = [
  ["next", "nextjs", 3000], ["nuxt", "nuxt", 3000], ["@remix-run/dev", "remix", 3000], ["astro", "astro", 4321],
  ["@sveltejs/kit", "sveltekit", 5173], ["@angular/core", "angular", 4200], ["vite", "vite", 5173],
  ["react-scripts", "create-react-app", 3000],
];

async function github<T>(env: Env, path: string): Promise<T> {
  const response = await fetch(`${API}${path}`, { signal: AbortSignal.timeout(30_000),
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      "User-Agent": "shiba", "X-GitHub-Api-Version": "2022-11-28" } });
  // Upstream bodies can echo request detail; only the status crosses the boundary.
  if (!response.ok) throw new Error(`github_${response.status}`);
  return await response.json() as T;
}

// Numeric ids use GitHub's id-addressed routes; `owner/repo` (encoded as one segment) is accepted too.
function repoBase(id: string): string | null {
  if (/^\d+$/.test(id)) return `/repositories/${id}`;
  const match = id.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  return match ? `/repos/${match[1]}/${match[2]}` : null;
}

type ScriptSetting = { enabled: boolean; command: string | null };

function inspectPackage(raw: string | null) {
  const empty = (invalid: boolean) => ({ path: ".", previewPort: null, invalid, scripts: {} as { setup?: ScriptSetting; run?: ScriptSetting; archive?: ScriptSetting } });
  if (raw === null) return { framework: null, settings: empty(false) };
  let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; scripts?: Record<string, string>; packageManager?: string };
  try { pkg = JSON.parse(raw); if (!pkg || typeof pkg !== "object") throw new Error(); }
  catch { return { framework: null, settings: empty(true) }; }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const hit = FRAMEWORKS.find(([dep]) => dep in deps);
  const pm = pkg.packageManager?.match(/^(pnpm|yarn|bun|npm)@/)?.[1] ?? "npm";
  return { framework: hit?.[1] ?? null, settings: { path: ".", previewPort: hit?.[2] ?? null, invalid: false, scripts: {
    setup: { enabled: true, command: `${pm} install` },
    run: typeof pkg.scripts?.dev === "string" ? { enabled: true, command: `${pm} run dev` } : { enabled: false, command: null },
    archive: { enabled: false, command: null },
  } } };
}

const guarded = <A>(run: (env: Env) => Promise<A>) => Effect.gen(function* () {
  const env = yield* WorkerEnv;
  if (!env.GITHUB_TOKEN) return failure(503, "github_not_configured");
  return yield* Effect.tryPromise({ try: () => run(env), catch: (error) => error }).pipe(
    Effect.catch((error) => {
      const status = Number((error instanceof Error ? error.message : "").replace("github_", ""));
      return Effect.succeed(failure(status === 404 ? 404 : 502, "github_request_failed"));
    }),
  );
});

const reposPath = "/user/repos?per_page=100&sort=updated";

export const RepositoriesGroupLive = HttpApiBuilder.group(ShibaApiV1, "repositories", (handlers) =>
  Effect.succeed(handlers
    .handle("listGithubInstallations", () => guarded(async (env) => {
      const [user, repos] = await Promise.all([github<{ login: string; type: string }>(env, "/user"), github<GitHubRepo[]>(env, reposPath)]);
      return { ok: true as const, installations: [{ id: PAT_INSTALLATION, installationId: 0, apiBaseUrl: API,
        accountLogin: user.login, accountType: user.type,
        repositories: repos.map((repo) => ({ id: String(repo.id), installationId: PAT_INSTALLATION, repositoryId: repo.id,
          fullName: repo.full_name, apiBaseUrl: API, cloneUrl: repo.clone_url, language: repo.language, framework: null,
          defaultBranch: repo.default_branch, private: repo.private })) }] };
    }))
    .handle("listGithubRepositories", () => guarded(async (env) => {
      const repos = await github<GitHubRepo[]>(env, reposPath);
      return { ok: true as const, repositories: repos.map((repo) => ({ id: String(repo.id), fullName: repo.full_name,
        defaultBranch: repo.default_branch, private: repo.private })) };
    }))
    .handle("listGithubBranches", ({ params }) => Effect.gen(function* () {
      const base = repoBase(params.repositoryId);
      if (!base) return failure(400, "invalid_repository");
      return yield* guarded(async (env) => {
        // One page of 100; GitHub caps per_page there.
        const branches = await github<Array<{ name: string }>>(env, `${base}/branches?per_page=100`);
        return { ok: true as const, branches: branches.map((branch) => branch.name) };
      });
    }))
    .handle("inspectGithubRepository", ({ params }) => Effect.gen(function* () {
      const base = repoBase(params.repositoryId);
      if (!base) return failure(400, "invalid_repository");
      return yield* guarded(async (env) => {
        const [, file] = await Promise.all([
          github<GitHubRepo>(env, base),
          github<{ content?: string }>(env, `${base}/contents/package.json`).catch((error: unknown) => {
            if (error instanceof Error && error.message === "github_404") return null;
            throw error;
          }),
        ]);
        const raw = file?.content === undefined ? null
          : new TextDecoder().decode(Uint8Array.from(atob(file.content), (char) => char.charCodeAt(0)));
        return { ok: true as const, inspection: inspectPackage(raw) };
      });
    }))));

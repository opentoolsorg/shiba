import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import type { Env } from "../../env.js";
import { inspectRepository, listBranches, listInstallations, listRepositories, repoBase } from "../../v1/repositories.js";
import { WorkerEnv } from "./services.js";
import { failure } from "./vcs-http.js";

const withGithub = Effect.fn("Repositories.withGithub")(function* <A>(run: (env: Env) => Promise<A>) {
  const env = yield* WorkerEnv;
  if (!env.GITHUB_TOKEN) return failure(503, "github_not_configured");
  return yield* Effect.tryPromise({ try: () => run(env), catch: (error) => error }).pipe(
    Effect.catch((error) => {
      const status = Number((error instanceof Error ? error.message : "").replace("github_", ""));
      return Effect.succeed(failure(status === 404 ? 404 : 502, "github_request_failed"));
    }),
  );
});

export const RepositoriesGroupLive = HttpApiBuilder.group(ShibaApiV1, "repositories", (handlers) =>
  Effect.succeed(handlers
    .handle("listGithubInstallations", () => withGithub(async (env) => ({ ok: true as const, installations: await listInstallations(env) })))
    .handle("listGithubRepositories", () => withGithub(async (env) => ({ ok: true as const, repositories: await listRepositories(env) })))
    .handle("listGithubBranches", Effect.fn("Repositories.branches")(function* ({ params }) {
      const base = repoBase(params.repositoryId);
      if (!base) return failure(400, "invalid_repository");
      return yield* withGithub(async (env) => ({ ok: true as const, branches: await listBranches(env, base) }));
    }))
    .handle("inspectGithubRepository", Effect.fn("Repositories.inspect")(function* ({ params }) {
      const base = repoBase(params.repositoryId);
      if (!base) return failure(400, "invalid_repository");
      return yield* withGithub(async (env) => ({ ok: true as const, inspection: await inspectRepository(env, base) }));
    }))));

import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { Schema } from "effect";
import { V1GithubNotConfigured, V1GithubRequestFailed, V1InvalidRequest, V1ResourceNotFound } from "../errors.js";
import {
  RepositoryBranchesResponse, RepositoryInspectionResponse, RepositoryInstallationsResponse, RepositoryListResponse,
} from "../schemas/vcs.js";

const errors = [V1InvalidRequest, V1ResourceNotFound, V1GithubRequestFailed, V1GithubNotConfigured];
const repository = { repositoryId: Schema.String };

export class RepositoriesGroup extends HttpApiGroup.make("repositories")
  .add(
    HttpApiEndpoint.get("listGithubInstallations", "/source-control/github/installations", {
      success: RepositoryInstallationsResponse, error: errors,
    }),
    HttpApiEndpoint.get("listGithubRepositories", "/source-control/github/repositories", {
      success: RepositoryListResponse, error: errors,
    }),
    HttpApiEndpoint.get("listGithubBranches", "/source-control/github/repositories/:repositoryId/branches", {
      params: repository, success: RepositoryBranchesResponse, error: errors,
    }),
    HttpApiEndpoint.get("inspectGithubRepository", "/source-control/github/repositories/:repositoryId/inspect", {
      params: repository, success: RepositoryInspectionResponse, error: errors,
    }),
  ) {}

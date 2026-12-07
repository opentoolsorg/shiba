import { HttpApi } from "effect/http-api";
import { DiffsGroup } from "./groups/diffs.js";
import { PreviewsGroup } from "./groups/previews.js";
import { PullsGroup } from "./groups/pulls.js";
import { RepositoriesGroup } from "./groups/repositories.js";
import { SystemGroup } from "./groups/system.js";
import { ThreadsGroup } from "./groups/threads.js";

export class ShibaApiV1 extends HttpApi.make("ShibaApiV1")
  .add(SystemGroup)
  .add(DiffsGroup)
  .add(PullsGroup)
  .add(PreviewsGroup)
  .add(RepositoriesGroup)
  .add(ThreadsGroup)
  .prefix("/api/v1") {}

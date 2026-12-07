import { HttpApi } from "effect/http-api";
import { RunsGroup } from "./groups/runs.js";
import { SystemGroup } from "./groups/system.js";
import { ThreadsGroup } from "./groups/threads.js";

export class ShibaApiV1 extends HttpApi.make("ShibaApiV1").add(SystemGroup).add(RunsGroup).add(ThreadsGroup).prefix("/api/v1") {}

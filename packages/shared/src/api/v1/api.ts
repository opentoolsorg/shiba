import { HttpApi } from "effect/http-api";
import { RunsGroup } from "./groups/runs.js";
import { SystemGroup } from "./groups/system.js";

export class ShibaApiV1 extends HttpApi.make("ShibaApiV1").add(SystemGroup).add(RunsGroup).prefix("/api/v1") {}

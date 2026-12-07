import { HttpApi } from "effect/http-api";
import { SystemGroup } from "./groups/system.js";

export class ShibaApiV1 extends HttpApi.make("ShibaApiV1").add(SystemGroup).prefix("/api/v1") {}

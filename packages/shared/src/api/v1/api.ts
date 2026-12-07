import { HttpApi } from "effect/http-api";
import { SystemGroup } from "./groups/system.js";
import { BillingGroup } from "./groups/billing.js";
import { SubagentsGroup } from "./groups/subagents.js";
import { EventsGroup } from "./groups/events.js";

export class ShibaApiV1 extends HttpApi.make("ShibaApiV1").add(SystemGroup, BillingGroup, SubagentsGroup, EventsGroup).prefix("/api/v1") {}

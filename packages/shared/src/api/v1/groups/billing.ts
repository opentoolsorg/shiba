import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { Schema } from "effect";
import { BillingSummaryResponse, OrgUsageResponse, PlanResponse, ThreadUsageResponse } from "../schemas/billing.js";

export class BillingGroup extends HttpApiGroup.make("billing")
  .add(
    HttpApiEndpoint.get("plan", "/billing/plan", { success: PlanResponse }),
    HttpApiEndpoint.get("summary", "/billing/summary", { success: BillingSummaryResponse }),
    HttpApiEndpoint.get("orgUsage", "/usage", { success: OrgUsageResponse }),
    HttpApiEndpoint.get("threadUsage", "/threads/:threadId/usage", {
      params: { threadId: Schema.String },
      success: ThreadUsageResponse,
    }),
  ) {}

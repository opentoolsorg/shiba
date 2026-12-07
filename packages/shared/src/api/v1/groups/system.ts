import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { Schema } from "effect";
import { V1InvalidOperation, V1NotImplemented } from "../errors.js";
import { CapabilitiesResponse, ModelProvidersResponse } from "../schemas/system.js";

export class SystemGroup extends HttpApiGroup.make("system")
  .add(
    HttpApiEndpoint.get("capabilities", "/capabilities", { success: CapabilitiesResponse }),
    HttpApiEndpoint.get("modelProviders", "/model-providers", { success: ModelProvidersResponse }),
    HttpApiEndpoint.get("operation", "/operations/:operationId", {
      params: { operationId: Schema.String },
      success: Schema.Never,
      error: [V1InvalidOperation, V1NotImplemented],
    }),
  ) {}

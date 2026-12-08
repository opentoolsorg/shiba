import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { Schema } from "effect";
import { OptionalQueryText } from "../schemas/misc-query.js";
import { Subagent, SubagentBadRequest, SubagentMessagePage, SubagentNotFound, SubagentPage } from "../schemas/subagents.js";

const listQuery = { limit: OptionalQueryText, cursor: OptionalQueryText };

export class SubagentsGroup extends HttpApiGroup.make("subagents")
  .add(
    HttpApiEndpoint.get("listThreadSubagents", "/threads/:threadId/subagents", {
      params: { threadId: Schema.String },
      query: listQuery,
      success: SubagentPage,
      error: SubagentBadRequest,
    }),
    HttpApiEndpoint.get("getSubagent", "/subagents/:subagentId", {
      params: { subagentId: Schema.String },
      success: Subagent,
      error: [SubagentNotFound, SubagentBadRequest],
    }),
    HttpApiEndpoint.get("listSubagentMessages", "/subagents/:subagentId/messages", {
      params: { subagentId: Schema.String },
      success: SubagentMessagePage,
      error: [SubagentNotFound, SubagentBadRequest],
    }),
  ) {}

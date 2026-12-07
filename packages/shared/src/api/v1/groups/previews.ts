import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { Schema } from "effect";
import { V1InvalidRequest, V1NotImplementedDetail, V1ResourceNotFound } from "../errors.js";
import { PreviewResponse, QueryText } from "../schemas/vcs.js";

const previewQuery = { name: QueryText, port: QueryText };

export class PreviewsGroup extends HttpApiGroup.make("previews")
  .add(
    HttpApiEndpoint.get("getPreview", "/threads/:threadId/preview", {
      params: { threadId: Schema.String },
      query: previewQuery,
      success: PreviewResponse,
      error: [V1InvalidRequest, V1ResourceNotFound],
    }),
    HttpApiEndpoint.post("startPreview", "/threads/:threadId/preview/start", {
      params: { threadId: Schema.String },
      query: previewQuery,
      success: Schema.Never,
      error: [V1InvalidRequest, V1ResourceNotFound, V1NotImplementedDetail],
    }),
    HttpApiEndpoint.get("getPreviewAccess", "/threads/:threadId/preview/access", {
      params: { threadId: Schema.String },
      query: { ...previewQuery, frameOrigin: QueryText },
      success: PreviewResponse,
      error: [V1InvalidRequest, V1ResourceNotFound],
    }),
  ) {}

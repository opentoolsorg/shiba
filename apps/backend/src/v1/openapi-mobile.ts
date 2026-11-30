import { z } from "zod";
import {
  v1ApprovalDecisionRequestSchema,
  v1ApprovalListResponseSchema,
  v1ArtifactListResponseSchema,
  v1ComputerListResponseSchema,
  v1ConnectionListResponseSchema,
  v1EmployeeListResponseSchema,
  v1ErrorResponseSchema,
  v1OpenAIChatCompletionRequestSchema,
  v1OpenAIChatCompletionResponseSchema,
  v1OpenAIModelListResponseSchema,
  v1RoomListResponseSchema,
} from "@shiba/shared";

function schema(name: string, value: z.ZodType): Record<string, unknown> {
  return { [name]: z.toJSONSchema(value, { io: "input" }) };
}

const error = { $ref: "#/components/schemas/V1Error" };
const jsonError = (description: string) => ({
  description,
  content: { "application/json": { schema: error } },
});
const json = (ref: string) => ({
  description: "Success",
  content: { "application/json": { schema: { $ref: `#/components/schemas/${ref}` } } },
});
const machineSecurity = [{ bearerAuth: [] }, { cookieAuth: [] }];
const sessionSecurity = [{ cookieAuth: [] }];
const itemParam = (name: string, description: string) => ({
  name,
  in: "path",
  required: true,
  description,
  schema: { type: "string" },
});

/** Generated additive mobile/OpenAI v1 operations. Runtime behavior stays owned by the existing domain handlers. */
export const v1MobileOpenApiAddition = {
  paths: {
    "/approvals": {
      get: {
        operationId: "listApprovals",
        tags: ["approvals"],
        summary: "List pending and decided approvals",
        security: sessionSecurity,
        responses: { "200": json("V1ApprovalList"), "401": jsonError("Unauthorized") },
      },
    },
    "/approvals/{approvalId}/decision": {
      post: {
        operationId: "decideApproval",
        tags: ["approvals"],
        summary: "Approve or reject an approval",
        security: sessionSecurity,
        parameters: [itemParam("approvalId", "Approval identifier")],
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/V1ApprovalDecisionRequest" } } } },
        responses: { "200": { description: "Decision recorded" }, "400": jsonError("Invalid body"), "401": jsonError("Unauthorized"), "404": jsonError("Approval not found") },
      },
    },
    "/employees": {
      get: {
        operationId: "listEmployees",
        tags: ["employees"],
        summary: "List employee definitions visible to the caller",
        security: machineSecurity,
        responses: { "200": json("V1EmployeeList"), "401": jsonError("Unauthorized") },
      },
    },
    "/rooms": {
      get: {
        operationId: "listRooms",
        tags: ["rooms"],
        summary: "List collaboration rooms",
        security: sessionSecurity,
        responses: { "200": json("V1RoomList"), "401": jsonError("Unauthorized") },
      },
    },
    "/connections": {
      get: {
        operationId: "listConnections",
        tags: ["connections"],
        summary: "List workspace integration connections",
        security: sessionSecurity,
        parameters: [{ name: "x-shiba-workspace", in: "header", required: true, schema: { type: "string" } }],
        responses: { "200": json("V1ConnectionList"), "400": jsonError("Workspace selector required"), "401": jsonError("Unauthorized") },
      },
    },
    "/computers": {
      get: {
        operationId: "listComputers",
        tags: ["computers"],
        summary: "List shared computers for the caller workspace",
        security: sessionSecurity,
        responses: { "200": json("V1ComputerList"), "401": jsonError("Unauthorized") },
      },
    },
    "/computers/{machineId}/revoke": {
      post: {
        operationId: "revokeComputer",
        tags: ["computers"],
        summary: "Revoke a shared computer",
        security: sessionSecurity,
        parameters: [itemParam("machineId", "Machine identifier")],
        responses: { "200": { description: "Computer revoked" }, "401": jsonError("Unauthorized") },
      },
    },
    "/threads/{threadId}/artifacts": {
      get: {
        operationId: "listThreadArtifacts",
        tags: ["artifacts"],
        summary: "List artifact metadata for a thread run",
        security: sessionSecurity,
        parameters: [itemParam("threadId", "Thread or run identifier")],
        responses: { "200": json("V1ArtifactList"), "401": jsonError("Unauthorized"), "404": jsonError("Run not found") },
      },
    },
    "/threads/{threadId}/artifacts/{index}/content": {
      get: {
        operationId: "getThreadArtifactContent",
        tags: ["artifacts"],
        summary: "Download a verified artifact",
        security: sessionSecurity,
        parameters: [itemParam("threadId", "Thread or run identifier"), { ...itemParam("index", "Artifact index"), schema: { type: "integer", minimum: 0, maximum: 7 } }],
        responses: {
          "200": { description: "Artifact bytes", content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } },
          "400": jsonError("Invalid artifact identity"),
          "404": jsonError("Artifact not found"),
        },
      },
    },
    "/models": {
      get: {
        operationId: "listOpenAiModels",
        tags: ["openai-compatible"],
        summary: "List employees as OpenAI-compatible model IDs",
        security: machineSecurity,
        responses: { "200": json("V1OpenAIModelList"), "401": jsonError("Unauthorized") },
      },
    },
    "/chat/completions": {
      post: {
        operationId: "createOpenAiChatCompletion",
        tags: ["openai-compatible"],
        summary: "Run inference-only employee chat through an OpenAI-compatible shape",
        description: "With `stream: true`, the successful response is `text/event-stream` containing OpenAI chat completion chunks followed by `[DONE]`; without streaming it is the JSON chat completion schema below.",
        security: machineSecurity,
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/V1OpenAIChatCompletionRequest" } } } },
        responses: { "200": json("V1OpenAIChatCompletion"), "400": jsonError("Invalid request"), "404": jsonError("Employee model not found") },
      },
    },
  },
  schemas: {
    ...schema("V1Error", v1ErrorResponseSchema),
    ...schema("V1ApprovalDecisionRequest", v1ApprovalDecisionRequestSchema),
    ...schema("V1ApprovalList", v1ApprovalListResponseSchema),
    ...schema("V1ArtifactList", v1ArtifactListResponseSchema),
    ...schema("V1ComputerList", v1ComputerListResponseSchema),
    ...schema("V1ConnectionList", v1ConnectionListResponseSchema),
    ...schema("V1EmployeeList", v1EmployeeListResponseSchema),
    ...schema("V1RoomList", v1RoomListResponseSchema),
    ...schema("V1OpenAIModelList", v1OpenAIModelListResponseSchema),
    ...schema("V1OpenAIChatCompletionRequest", v1OpenAIChatCompletionRequestSchema),
    ...schema("V1OpenAIChatCompletion", v1OpenAIChatCompletionResponseSchema),
  },
};

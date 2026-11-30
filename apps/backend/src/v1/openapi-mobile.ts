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
  deviceListResponseSchema,
  devicePairingCreateRequestSchema,
  devicePairingCreateResponseSchema,
  devicePairingRedeemRequestSchema,
  devicePairingRedeemResponseSchema,
  deviceRefreshRequestSchema,
  deviceRefreshResponseSchema,
  notificationEndpointInputSchema,
  notificationPreferenceSchema,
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
        summary: "List the paired local execution machine fleet for the caller workspace",
        security: sessionSecurity,
        responses: { "200": json("V1ComputerList"), "401": jsonError("Unauthorized") },
      },
    },
    "/computers/{machineId}/revoke": {
      post: {
        operationId: "revokeComputer",
        tags: ["computers"],
        summary: "Revoke a paired local execution machine",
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
    "/devices/pairing-codes": {
      post: {
        operationId: "createDevicePairingCode",
        tags: ["devices"],
        summary: "Create a short-lived single-use device pairing code and QR payload",
        security: [{ cookieAuth: [] }],
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/DevicePairingCreateRequest" } } } },
        responses: { "200": json("DevicePairingCreateResponse"), "401": jsonError("Unauthorized"), "403": jsonError("Dashboard session required") },
      },
    },
    "/devices/pair": {
      post: {
        operationId: "redeemDevicePairingCode",
        tags: ["devices"],
        summary: "Redeem a single-use pairing code for device credentials",
        security: [],
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/DevicePairingRedeemRequest" } } } },
        responses: { "200": json("DevicePairingRedeemResponse"), "401": jsonError("Invalid, expired, or used code") },
      },
    },
    "/devices/refresh": {
      post: {
        operationId: "refreshDeviceCredentials",
        tags: ["devices"],
        summary: "Rotate a device refresh token and mint a short-lived access JWT",
        security: [],
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/DeviceRefreshRequest" } } } },
        responses: { "200": json("DeviceRefreshResponse"), "401": jsonError("Invalid, expired, rotated, or replayed token") },
      },
    },
    "/devices": {
      get: {
        operationId: "listDevices",
        tags: ["devices"],
        summary: "List the caller's paired devices",
        security: machineSecurity,
        responses: { "200": json("DeviceList"), "401": jsonError("Unauthorized") },
      },
    },
    "/devices/{deviceId}/revoke": {
      post: {
        operationId: "revokeDevice",
        tags: ["devices"],
        summary: "Revoke a paired device and all refresh tokens",
        security: machineSecurity,
        parameters: [itemParam("deviceId", "Device identifier")],
        responses: { "200": { description: "Device revoked" }, "401": jsonError("Unauthorized"), "404": jsonError("Device not found") },
      },
    },
    "/threads/{threadId}/stream-tickets": {
      post: {
        operationId: "createThreadStreamTicket",
        tags: ["threads"],
        summary: "Mint a short-lived single-thread stream URL capability",
        security: machineSecurity,
        parameters: [itemParam("threadId", "Thread identifier")],
        responses: { "200": { description: "Stream ticket" }, "401": jsonError("Unauthorized") },
      },
    },
    "/notifications/webpush-key": {
      get: {
        operationId: "getWebPushPublicKey",
        tags: ["notifications"],
        summary: "Get the deployment Web Push VAPID public key",
        security: machineSecurity,
        responses: {
          "200": {
            description: "Success",
            content: { "application/json": { schema: {
              type: "object",
              required: ["ok", "publicKey"],
              properties: {
                ok: { type: "boolean" },
                publicKey: { type: "string", description: "Base64url uncompressed P-256 VAPID public key. Public by design; never a private key." },
              },
            } } },
          },
          "401": jsonError("Unauthorized"),
          "503": jsonError("Web Push is not configured"),
        },
      },
    },
    "/notifications/endpoints": {
      get: {
        operationId: "listNotificationEndpoints",
        tags: ["notifications"],
        summary: "List redacted notification delivery endpoints",
        security: machineSecurity,
        responses: { "200": { description: "Endpoint list" }, "401": jsonError("Unauthorized") },
      },
      post: {
        operationId: "registerNotificationEndpoint",
        tags: ["notifications"],
        summary: "Register an encrypted webpush, Slack, or email endpoint",
        security: machineSecurity,
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/NotificationEndpointInput" } } } },
        responses: { "200": { description: "Endpoint registered" }, "400": jsonError("Invalid body"), "401": jsonError("Unauthorized") },
      },
    },
    "/notifications/preferences": {
      get: {
        operationId: "getNotificationPreferences",
        tags: ["notifications"],
        summary: "Read notification event/channel preferences",
        security: machineSecurity,
        responses: { "200": json("NotificationPreference"), "401": jsonError("Unauthorized") },
      },
      put: {
        operationId: "putNotificationPreferences",
        tags: ["notifications"],
        summary: "Replace notification event/channel preferences",
        security: machineSecurity,
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/NotificationPreference" } } } },
        responses: { "200": json("NotificationPreference"), "401": jsonError("Unauthorized") },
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
    ...schema("DevicePairingCreateRequest", devicePairingCreateRequestSchema),
    ...schema("DevicePairingCreateResponse", devicePairingCreateResponseSchema),
    ...schema("DevicePairingRedeemRequest", devicePairingRedeemRequestSchema),
    ...schema("DevicePairingRedeemResponse", devicePairingRedeemResponseSchema),
    ...schema("DeviceRefreshRequest", deviceRefreshRequestSchema),
    ...schema("DeviceRefreshResponse", deviceRefreshResponseSchema),
    ...schema("DeviceList", deviceListResponseSchema),
    ...schema("NotificationEndpointInput", notificationEndpointInputSchema),
    ...schema("NotificationPreference", notificationPreferenceSchema),
  },
};

import {
  EMPLOYEE_RUNTIME_MESSAGE_MAX_LENGTH,
  v1OpenAIChatCompletionRequestSchema,
} from "@shiba/shared";
import { handleCustomAgents } from "../custom-agents-routes.js";
import { resolveCustomAgentForRun } from "../custom-agents-resolve.js";
import { resolveOrgForApiRequest } from "../org-request-auth.js";
import type { V1Context } from "./context.js";

function openAiError(status: number, message: string, type = "invalid_request_error", code: string | null = null): Response {
  return Response.json({ error: { message, type, param: null, code } }, { status, headers: { "cache-control": "no-store" } });
}

function flattenMessages(messages: Array<{ role: "system" | "user" | "assistant"; content: string }>): string {
  const flattened = messages.length === 1
    ? messages[0]!.content
    : messages.map((message) => `${message.role.toUpperCase()}:\n${message.content}`).join("\n\n");
  return flattened.length <= EMPLOYEE_RUNTIME_MESSAGE_MAX_LENGTH
    ? flattened
    : flattened.slice(0, EMPLOYEE_RUNTIME_MESSAGE_MAX_LENGTH);
}

function rewrittenRuntimeRequest(request: Request, employeeId: string, body: Record<string, unknown>): Request {
  const url = new URL(`/api/custom-agents/${encodeURIComponent(employeeId)}/runtime/chat`, request.url);
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  return new Request(url, { method: "POST", headers, body: JSON.stringify(body) });
}

/**
 * OpenAI-shaped facade over employee runtime chat. This is inference-only: the
 * EmployeeRuntime contract still forbids repositories, sandboxes, and external
 * effects in this lane.
 */
export async function handleOpenAiCompatible(ctx: V1Context): Promise<Response | null> {
  const path = ctx.url.pathname;
  if (path !== "/api/v1/models" && path !== "/api/v1/chat/completions") return null;
  const auth = await resolveOrgForApiRequest(ctx.request, ctx.env, { allowMemberWrite: true });
  if (auth instanceof Response) return auth;

  if (path === "/api/v1/models") {
    if (ctx.request.method !== "GET") return openAiError(405, "Method not allowed.", "method_not_allowed");
    const { listCustomAgents } = await import("../custom-agents-store.js");
    const agents = await listCustomAgents(ctx.env, auth.orgId);
    return Response.json({
      object: "list",
      data: agents.map((agent) => ({
        id: agent.id,
        object: "model",
        created: Math.floor(agent.createdAt / 1000),
        owned_by: "shiba",
      })),
    }, { headers: { "cache-control": "no-store" } });
  }

  if (ctx.request.method !== "POST") return openAiError(405, "Method not allowed.", "method_not_allowed");
  let input: unknown;
  try { input = await ctx.request.json(); } catch {
    return openAiError(400, "Request body must be valid JSON.");
  }
  if (input && typeof input === "object" && !Array.isArray(input) && (input as { stream?: unknown }).stream === true) {
    return openAiError(400, "stream=true is not implemented on this employee chat facade yet.", "invalid_request_error", "stream_not_implemented");
  }
  const parsed = v1OpenAIChatCompletionRequestSchema.safeParse(input);
  if (!parsed.success) {
    return openAiError(400, "messages must be a non-empty array of system/user/assistant string messages and model is required.");
  }
  const agent = await resolveCustomAgentForRun(ctx.env, auth.orgId, parsed.data.model);
  if (!agent) return openAiError(404, `Employee model ${JSON.stringify(parsed.data.model)} was not found.`, "invalid_request_error", "model_not_found");
  const message = flattenMessages(parsed.data.messages);
  const conversationId = parsed.data.conversationId
    ?? (parsed.data.user ? `openai-user:${parsed.data.user}` : `openai-${crypto.randomUUID()}`);
  const runtimeBody = {
    conversationId,
    message,
    mode: "chat",
  };
  const runtimeResponse = await handleCustomAgents(
    rewrittenRuntimeRequest(ctx.request, agent.id, runtimeBody),
    ctx.env,
    auth,
  );
  if (!runtimeResponse) return openAiError(502, "Employee runtime did not answer.");
  const payload = await runtimeResponse.json().catch(() => null) as {
    answer?: unknown;
    execution?: { id?: unknown; status?: unknown };
    error?: unknown;
  } | null;
  if (!runtimeResponse.ok || typeof payload?.answer !== "string") {
    const detail = typeof payload?.error === "string" && payload.error.length < 200 ? ` ${payload.error}` : "";
    return openAiError(runtimeResponse.status >= 400 && runtimeResponse.status < 600 ? runtimeResponse.status : 502, `Employee inference failed.${detail}`, "server_error");
  }
  const executionId = typeof payload.execution?.id === "string" ? payload.execution.id : crypto.randomUUID();
  return Response.json({
    id: `chatcmpl-${executionId}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: agent.id,
    choices: [{
      index: 0,
      message: { role: "assistant", content: payload.answer },
      finish_reason: "stop",
    }],
  }, { headers: { "cache-control": "no-store" } });
}

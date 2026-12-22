import {
  EMPLOYEE_RUNTIME_MESSAGE_MAX_LENGTH,
  v1OpenAIChatCompletionRequestSchema,
  type CustomAgentRecord,
} from "@shiba/shared";
import { handleCustomAgents } from "../custom-agents-routes.js";
import { resolveCustomAgentForRun } from "../custom-agents-resolve.js";
import { resolveOrgForApiRequest, type ResolvedOrgAuth } from "../org-request-auth.js";
import { resolveEmployeeAccess, visibleEmployees } from "../governance/employee-access.js";
import type { Env } from "../env.js";
import type { V1Context } from "./context.js";

function openAiError(status: number, message: string, type = "invalid_request_error", code: string | null = null, param: string | null = null): Response {
  return Response.json({ error: { message, type, param, code } }, { status, headers: { "cache-control": "no-store" } });
}

function flattenMessages(messages: Array<{ role: "system" | "user" | "assistant"; content: string }>): string {
  return messages.length === 1
    ? messages[0]!.content
    : messages.map((message) => `${message.role.toUpperCase()}:\n${message.content}`).join("\n\n");
}

function rewrittenRuntimeRequest(request: Request, employeeId: string, action: "chat" | "chat/stream", body: Record<string, unknown>): Request {
  const url = new URL(`/api/custom-agents/${encodeURIComponent(employeeId)}/runtime/${action}`, request.url);
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  return new Request(url, { method: "POST", headers, body: JSON.stringify(body) });
}

function accessScope(auth: ResolvedOrgAuth): { workspaceId: string; userId: string } | null {
  const workspaceId = auth.workspace?.workspaceId ?? /^team:(ws_[a-f0-9]{24})$/.exec(auth.orgId)?.[1];
  const userId = auth.principal?.principal ?? auth.workspace?.userId;
  return workspaceId && userId ? { workspaceId, userId } : null;
}

async function visibleForCaller(env: Env, auth: ResolvedOrgAuth, agents: CustomAgentRecord[]) {
  const scope = accessScope(auth);
  return scope ? visibleEmployees(env, scope.workspaceId, scope.userId, agents) : agents;
}

async function chatAccessError(env: Env, auth: ResolvedOrgAuth, employeeId: string): Promise<Response | null> {
  const scope = accessScope(auth);
  if (!scope) return null;
  const level = await resolveEmployeeAccess(env, scope.workspaceId, employeeId, scope.userId);
  if (level === "none") return openAiError(404, "Employee model was not found.", "invalid_request_error", "model_not_found", "model");
  if (level === "view") return openAiError(403, "Employee chat access is required.", "permission_error", "employee_chat_access_required", "model");
  return null;
}

type RuntimeStreamEvent = {
  type?: unknown;
  execution?: { id?: unknown };
  text?: unknown;
  answer?: unknown;
  error?: unknown;
  code?: unknown;
};

function openAiChunk(id: string, created: number, model: string, delta: Record<string, string>, finishReason: "stop" | "length" | null = null) {
  return {
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
}

function translateOpenAiStream(response: Response, model: string): Response {
  if (!response.body) return response;
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = "";
  let id = `chatcmpl-${crypto.randomUUID()}`;
  let sentRole = false;
  let sentContent = false;
  let finished = false;
  const created = Math.floor(Date.now() / 1000);
  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      pending += decoder.decode(chunk, { stream: true });
      const events = pending.split("\n\n");
      pending = events.pop() ?? "";
      const emit = (payload: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      const finish = () => {
        if (!finished) {
          finished = true;
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        }
      };
      for (const event of events) {
        const data = event.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n");
        if (!data) continue;
        let parsed: RuntimeStreamEvent;
        try { parsed = JSON.parse(data) as RuntimeStreamEvent; } catch { continue; }
        if (parsed.type === "execution") {
          if (typeof parsed.execution?.id === "string") id = `chatcmpl-${parsed.execution.id}`;
          if (!sentRole) {
            sentRole = true;
            emit(openAiChunk(id, created, model, { role: "assistant" }));
          }
          continue;
        }
        if (parsed.type === "delta" && typeof parsed.text === "string" && parsed.text) {
          sentContent = true;
          emit(openAiChunk(id, created, model, { content: parsed.text }));
          continue;
        }
        if (parsed.type === "done") {
          if (!sentContent && typeof parsed.answer === "string" && parsed.answer) {
            emit(openAiChunk(id, created, model, { content: parsed.answer }));
          }
          emit(openAiChunk(id, created, model, {}, "stop"));
          finish();
          continue;
        }
        if (parsed.type === "error" && parsed.code === "cut_off") {
          emit(openAiChunk(id, created, model, {}, "length"));
          finish();
          continue;
        }
        if (parsed.type === "error") {
          emit({ error: { message: typeof parsed.error === "string" ? parsed.error : "Employee inference failed.", type: "server_error", param: null, code: null } });
          finish();
        }
      }
    },
  });
  return new Response(response.body.pipeThrough(transform), {
    status: 200,
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" },
  });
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
  if (!ctx.env.AGENT_AUDIT) return openAiError(503, "Employee storage is unavailable.", "server_error", "employee_storage_unavailable");

  if (path === "/api/v1/models") {
    if (ctx.request.method !== "GET") return openAiError(405, "Method not allowed.", "method_not_allowed");
    const { listCustomAgents } = await import("../custom-agents-store.js");
    const agents = await visibleForCaller(ctx.env, auth, await listCustomAgents(ctx.env, auth.orgId));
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
  const parsed = v1OpenAIChatCompletionRequestSchema.safeParse(input);
  if (!parsed.success) {
    return openAiError(400, "messages must be a non-empty array of system/user/assistant string messages and model is required.");
  }
  const agent = await resolveCustomAgentForRun(ctx.env, auth.orgId, parsed.data.model);
  if (!agent) return openAiError(404, `Employee model ${JSON.stringify(parsed.data.model)} was not found.`, "invalid_request_error", "model_not_found", "model");
  const denied = await chatAccessError(ctx.env, auth, agent.id);
  if (denied) return denied;
  const message = flattenMessages(parsed.data.messages);
  if (message.length > EMPLOYEE_RUNTIME_MESSAGE_MAX_LENGTH) {
    return openAiError(400, `Flattened messages exceed the ${EMPLOYEE_RUNTIME_MESSAGE_MAX_LENGTH}-character employee runtime limit.`, "invalid_request_error", "context_length_exceeded", "messages");
  }
  let conversationId: string;
  if (parsed.data.conversationId) conversationId = parsed.data.conversationId;
  else if (parsed.data.user) {
    if (parsed.data.user.length > 116) {
      return openAiError(400, "user must be at most 116 characters when conversationId is omitted.", "invalid_request_error", "user_too_long", "user");
    }
    conversationId = `openai-user:${parsed.data.user}`;
  } else conversationId = `openai-${crypto.randomUUID()}`;
  const runtimeBody = {
    conversationId,
    message,
    mode: "chat",
    inferenceOnly: true,
  };
  const stream = parsed.data.stream === true;
  const runtimeResponse = await handleCustomAgents(
    rewrittenRuntimeRequest(ctx.request, agent.id, stream ? "chat/stream" : "chat", runtimeBody),
    ctx.env,
    auth,
  );
  if (!runtimeResponse) return openAiError(502, "Employee runtime did not answer.", "server_error");
  if (stream) {
    if (!runtimeResponse.ok || !(runtimeResponse.headers.get("content-type") ?? "").includes("text/event-stream")) {
      const payload = await runtimeResponse.json().catch(() => null) as { error?: unknown } | null;
      const detail = typeof payload?.error === "string" && payload.error.length < 200 ? ` ${payload.error}` : "";
      return openAiError(runtimeResponse.status >= 400 && runtimeResponse.status < 600 ? runtimeResponse.status : 502, `Employee inference failed.${detail}`, "server_error");
    }
    return translateOpenAiStream(runtimeResponse, agent.id);
  }
  const payload = await runtimeResponse.json().catch(() => null) as {
    answer?: unknown;
    execution?: { id?: unknown; status?: unknown };
    error?: unknown;
    code?: unknown;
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
      finish_reason: payload.code === "cut_off" ? "length" : "stop",
    }],
  }, { headers: { "cache-control": "no-store" } });
}

/**
 * `/api/automations` + automation webhook paths → the Automations DO.
 * Extracted from index.ts.
 */
import { getAgentByName } from "agents/routing";
import { conversationReminderInputSchema, routineDeliveryInputSchema } from "@shiba/shared";
import { automationsStub } from "./automations-stub.js";
import type { Env } from "./env.js";
import { isAutomationWebhookPath, resolveUserId } from "./request-auth.js";
import { resolveOrgForApiRequest } from "./org-request-auth.js";
import { deliveryAuthority, verifyRoutineDeliveryTargets } from "./routine-report-delivery.js";
import { initiatorUserIdFromOrchestratorName } from "./subscription-routing.js";
import { isDashboardAgentName } from "./web-sessions.js";

export async function handleAutomations(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const deliveryId = /^\/api\/automations\/([^/]+)\/delivery\/?$/.exec(url.pathname)?.[1];
  if (deliveryId) return handleRoutineDelivery(request, env, deliveryId);
  if (url.pathname === "/api/reminders" || /^\/api\/reminders\/[^/]+\/?$/.test(url.pathname)) {
    return handleReminders(request, env, url);
  }
  if (url.pathname === "/api/automations" || /^\/api\/automations\/[^/]+\/?$/.test(url.pathname)
    || isAutomationWebhookPath(url.pathname)
    || /^\/api\/automations\/[^/]+\/hook-secret\/?$/.test(url.pathname)
    || /^\/api\/automations\/[^/]+\/(?:run|test-run)\/?$/.test(url.pathname)) {
    if (env.SHIBA_SCOPED_DO !== "1" || isAutomationWebhookPath(url.pathname)) return automationsStub(env).fetch(request);
    const scope = await resolveOrgForApiRequest(request, env);
    if (scope instanceof Response) return scope;
    return automationsStub(env, scope.orgId).fetch(request);
  }
  return null;
}

/**
 * `PUT /api/automations/:id/delivery` — the only writer of a routine's
 * delivery targets. Each external target is verified against the signed-in
 * member's own access before the Automations object stores it with that
 * member as the owner whose access is re-checked before every send.
 */
async function handleRoutineDelivery(request: Request, env: Env, rawId: string): Promise<Response> {
  if (request.method !== "PUT") return Response.json({ error: "Method not allowed." }, { status: 405 });
  const scope = await resolveOrgForApiRequest(request, env);
  if (scope instanceof Response) return scope;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const parsed = routineDeliveryInputSchema.safeParse(body ?? {});
  if (!parsed.success) return Response.json({ error: "Invalid delivery targets." }, { status: 400 });
  const ownerEmail = scope.principal ? null : await resolveUserId(request, env);
  const verdict = await verifyRoutineDeliveryTargets(env, {
    targets: parsed.data.delivery,
    ownerEmail,
    orgId: scope.orgId,
  }, deliveryAuthority(env));
  if (!verdict.ok) return Response.json({ error: verdict.error }, { status: 400 });
  const stub = automationsStub(env, env.SHIBA_SCOPED_DO === "1" ? scope.orgId : undefined);
  return stub.fetch(new Request(`https://internal/internal/automations/${rawId}/delivery`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ delivery: parsed.data.delivery, owner: ownerEmail }),
  }));
}

/**
 * `/api/reminders` lists and cancels the workspace's reminders. A person can
 * schedule one only in their own dashboard conversation; the conversation's
 * orchestrator records where replies are counted from.
 */
async function handleReminders(request: Request, env: Env, url: URL): Promise<Response> {
  const scope = await resolveOrgForApiRequest(request, env);
  if (scope instanceof Response) return scope;
  const stub = automationsStub(env, env.SHIBA_SCOPED_DO === "1" ? scope.orgId : undefined);
  if (url.pathname !== "/api/reminders") {
    if (request.method !== "DELETE") return Response.json({ error: "Method not allowed." }, { status: 405 });
    return stub.fetch(new Request(`https://internal${url.pathname}`, { method: "DELETE" }));
  }
  if (request.method === "GET") return stub.fetch(new Request("https://internal/api/reminders"));
  if (request.method !== "POST") return Response.json({ error: "Method not allowed." }, { status: 405 });
  const userId = scope.principal ? null : await resolveUserId(request, env);
  if (!userId) return Response.json({ error: "A signed-in member is required to schedule a reminder." }, { status: 403 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const parsed = conversationReminderInputSchema.safeParse({ text: body?.text, dueAt: body?.dueAt, onlyIfNoReply: body?.onlyIfNoReply ?? false });
  const conversation = typeof body?.conversation === "string" ? body.conversation : "";
  if (!parsed.success || !conversation) return Response.json({ error: "Invalid reminder." }, { status: 400 });
  if (!isDashboardAgentName(conversation) || initiatorUserIdFromOrchestratorName(conversation) !== userId) {
    return Response.json({ error: "Reminders can be scheduled only in your own conversations." }, { status: 403 });
  }
  const orchestrator = await getAgentByName(env.WorkOrchestrator, conversation);
  return orchestrator.fetch(new Request("https://internal/internal/reminders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...parsed.data, createdBy: userId }),
  }));
}

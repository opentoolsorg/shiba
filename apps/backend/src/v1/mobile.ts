import { v1ApprovalDecisionRequestSchema } from "@shiba/shared";
import { handleApprovals } from "../approvals-routes.js";
import { handleCollaboration } from "../collaboration-routes.js";
import { handleComputers } from "../computers-routes.js";
import { handleCustomAgents } from "../custom-agents-routes.js";
import { handleWorkspaceIntegrations } from "../workspace-integrations-routes.js";
import { handleRuns } from "../runs-routes.js";
import { deviceIdentityHeaders } from "../device-identity.js";
import type { V1Context } from "./context.js";

async function rewritten(
  request: Request,
  path: string,
  body: unknown | undefined,
  identityHeaders: Record<string, string>,
): Promise<Request> {
  const current = new URL(request.url);
  const url = new URL(path + current.search, current);
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  if (Object.keys(identityHeaders).length > 0) {
    headers.delete("authorization");
    for (const [name, value] of Object.entries(identityHeaders)) headers.set(name, value);
  }
  const method = body !== undefined ? "POST" : request.method;
  let payload: BodyInit | undefined;
  if (body !== undefined) {
    headers.set("content-type", "application/json");
    payload = JSON.stringify(body);
  } else if (method !== "GET" && method !== "HEAD" && request.body !== null) {
    // Pass-through forwards (employee mutations, deliverable writes) keep their
    // original bytes — a rewritten Request never inherits the source body.
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > 0) payload = bytes;
  }
  return new Request(url, { method, headers, ...(payload !== undefined ? { body: payload } : {}) });
}

function badMethod(): Response {
  return Response.json({ ok: false, error: "method_not_allowed" }, { status: 405 });
}

async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await request.json();
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Mobile-ready v1 facade over existing authenticated control-plane routes.
 * These routes deliberately re-enter the owning handler instead of copying its
 * authorization, workspace, approval, or artifact-integrity rules.
 */
export function projectArtifactList(
  run: { deliverables?: Array<Record<string, unknown>> } | undefined,
  threadId: string,
) {
  const items = (run?.deliverables ?? []).flatMap((item, index) => {
    const pathValue = typeof item.path === "string" ? item.path : "";
    const mediaType = typeof item.mediaType === "string" ? item.mediaType : "";
    const sha256 = typeof item.sha256 === "string" ? item.sha256 : "";
    const bytes = typeof item.bytes === "number" ? item.bytes : 0;
    return pathValue &&
      mediaType &&
      /^[a-f0-9]{64}$/.test(sha256) &&
      Number.isInteger(bytes) &&
      bytes > 0
      ? [
          {
            index,
            path: pathValue,
            mediaType,
            bytes,
            sha256,
            ...(typeof item.artifactId === "string" ? { artifactId: item.artifactId } : {}),
            ...(typeof item.version === "number" ? { version: item.version } : {}),
            ...(typeof item.sourceRunId === "string" ? { sourceRunId: item.sourceRunId } : {}),
          },
        ]
      : [];
  });
  return { ok: true as const, threadId, artifacts: items };
}

export async function handleMobileV1(ctx: V1Context): Promise<Response | null> {
  const path = ctx.url.pathname;
  const identityHeaders = ctx.principal.device
    ? await deviceIdentityHeaders(ctx.env, {
        userId: ctx.principal.principal,
        deviceId: ctx.principal.device.deviceId,
      })
    : {};

  if (path === "/api/v1/approvals") {
    if (ctx.request.method !== "GET") return badMethod();
    return handleApprovals(
      await rewritten(ctx.request, "/api/approvals", undefined, identityHeaders),
      ctx.env,
    );
  }
  const decision = path.match(/^\/api\/v1\/approvals\/([^/]+)\/decision$/);
  if (decision) {
    if (ctx.request.method !== "POST") return badMethod();
    let approvalId: string;
    try {
      approvalId = decodeURIComponent(decision[1]!);
    } catch {
      return Response.json({ ok: false, error: "invalid_approval_id" }, { status: 400 });
    }
    const raw = await readJsonObject(ctx.request);
    const parsed = v1ApprovalDecisionRequestSchema.safeParse(raw);
    if (!parsed.success)
      return Response.json({ ok: false, error: "invalid_body" }, { status: 400 });
    return handleApprovals(
      await rewritten(
        ctx.request,
        "/api/approvals",
        {
          ...parsed.data,
          approvalId,
        },
        identityHeaders,
      ),
      ctx.env,
    );
  }

  if (path === "/api/v1/employees" || path.startsWith("/api/v1/employees/")) {
    const rewrittenPath = path.replace(/^\/api\/v1\/employees/, "/api/custom-agents");
    return handleCustomAgents(
      await rewritten(ctx.request, rewrittenPath, undefined, identityHeaders),
      ctx.env,
      ctx.principal.apiKey ? { orgId: ctx.principal.orgId, principal: ctx.principal } : undefined,
    );
  }

  if (path === "/api/v1/rooms" || /^\/api\/v1\/rooms\/[^/]+$/.test(path)) {
    if (ctx.request.method !== "GET") return badMethod();
    const rewrittenPath = path.replace(/^\/api\/v1\/rooms/, "/api/collaboration/rooms");
    return handleCollaboration(
      await rewritten(ctx.request, rewrittenPath, undefined, identityHeaders),
      ctx.env,
    );
  }

  if (path === "/api/v1/connections") {
    if (ctx.request.method !== "GET") return badMethod();
    return handleWorkspaceIntegrations(
      await rewritten(
        ctx.request,
        "/api/workspace-integrations/connections",
        undefined,
        identityHeaders,
      ),
      ctx.env,
    );
  }

  if (path === "/api/v1/computers") {
    if (ctx.request.method !== "GET") return badMethod();
    return handleComputers(
      await rewritten(ctx.request, "/api/computers", undefined, identityHeaders),
      ctx.env,
    );
  }
  const revokeComputer = path.match(/^\/api\/v1\/computers\/([^/]+)\/revoke$/);
  if (revokeComputer) {
    if (ctx.request.method !== "POST") return badMethod();
    let machineId: string;
    try {
      machineId = decodeURIComponent(revokeComputer[1]!);
    } catch {
      return Response.json({ ok: false, error: "invalid_machine_id" }, { status: 400 });
    }
    if (!machineId)
      return Response.json({ ok: false, error: "invalid_machine_id" }, { status: 400 });
    return handleComputers(
      await rewritten(ctx.request, "/api/computers/revoke", { machineId }, identityHeaders),
      ctx.env,
    );
  }

  const artifacts = path.match(
    /^\/api\/v1\/threads\/([^/]+)\/artifacts(?:\/([^/]+)(?:\/(content))?)?$/,
  );
  if (artifacts) {
    if (ctx.request.method !== "GET") return badMethod();
    let threadId: string;
    let rawIndex: string | undefined;
    try {
      threadId = decodeURIComponent(artifacts[1]!);
      rawIndex = artifacts[2] ? decodeURIComponent(artifacts[2]) : undefined;
    } catch {
      return Response.json({ ok: false, error: "invalid_artifact_identity" }, { status: 400 });
    }
    if (artifacts[2] && artifacts[3] !== "content") return null;
    if (rawIndex !== undefined) {
      if (!/^(0|[1-7])$/.test(rawIndex))
        return Response.json({ ok: false, error: "invalid_artifact_index" }, { status: 400 });
      return handleRuns(
        await rewritten(
          ctx.request,
          `/api/runs/${encodeURIComponent(threadId)}/deliverables/${rawIndex}`,
          undefined,
          identityHeaders,
        ),
        ctx.env,
      );
    }
    const response = await handleRuns(
      await rewritten(
        ctx.request,
        `/api/runs/${encodeURIComponent(threadId)}`,
        undefined,
        identityHeaders,
      ),
      ctx.env,
    );
    if (!response?.ok)
      return response ?? Response.json({ ok: false, error: "run_not_found" }, { status: 404 });
    const body = (await response.json().catch(() => null)) as {
      run?: { deliverables?: Array<Record<string, unknown>> };
    } | null;
    const projected = projectArtifactList(body?.run, threadId);
    return Response.json(projected, { headers: { "cache-control": "no-store" } });
  }

  return null;
}

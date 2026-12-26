import { validateCustomAgentReporting } from "./custom-agents-reporting.js";
import { decodeCreateCustomAgent, decodeUpdateCustomAgent } from "./custom-agents-schema.js";
import {
  createCustomAgent,
  CustomAgentWriteConflict,
  deleteCustomAgent,
  getCustomAgentById,
  listCustomAgents,
  listCustomAgentVersions,
  setCustomAgentArchived,
  updateCustomAgent,
} from "./custom-agents-store.js";
import { rejectCrossOriginMutation, rejectNonJsonMutation } from "./dashboard-mutation.js";
import { lookupEmployeeEmail } from "./email-directory-do.js";
import { recordEmployeeBundleProfileOwner } from "./employee-bundles-store.js";
import {
  disableEmployeeEmail,
  EmployeeEmailError,
  enableEmployeeEmail,
  retireDeletedEmployeeEmail,
} from "./employee-email.js";
import { EMPLOYEE_BUILDER_ROUTE, handleEmployeeBuilder } from "./employee-builder-routes.js";
import { employeeRuntimeStub } from "./employee-runtime-do.js";
import {
  EMPLOYEE_SURFACE_ROUTE,
  EMPLOYEE_SURFACES_ROUTE,
  handleEmployeeSurfaceConversations,
  handleEmployeeSurfacesOverview,
  readTeamSurfacesEarly,
} from "./employee-surface-routes.js";
import { handleEmployeeRuntimeRequest } from "./employee-runtime-routes.js";
import type { Env } from "./env.js";
import { creatorManageRule, resolveEmployeeAccess, visibleEmployeesWithAccess } from "./governance/employee-access.js";
import { resolveHarness } from "./harness/index.js";
import { type ResolvedOrgAuth, resolveOrgForApiRequest } from "./org-request-auth.js";
import { resolveUserId } from "./request-auth.js";
import {
  bootstrapBrowserProfileState,
  listBrowserProfileStates,
  revokeBrowserProfileStates,
} from "./tools/browser-profiles.js";
import { handleEmployeeBrowser } from "./tools/browser-routes.js";
import { deleteAllEmployeeFiles, EmployeeFilesError } from "./employee-files.js";
import { handleEmployeeFiles } from "./employee-files-routes.js";
import { assertPublicBrowserUrl } from "./tools/browser-url.js";
import { handleSlackEmployeeRoute, SLACK_EMPLOYEE_ROUTE } from "./slack-employee-routes.js";
import { revokeSlackConnectionsForEmployee } from "./slack-employee-store.js";
import { handleTeamRoutines, TEAM_ROUTINE_RESULTS_ROUTE, TEAM_ROUTINES_ROUTE } from "./team-routines.js";
import { deleteRoutinesOfEmployee } from "./team-routines-store.js";
import { requireV1Read, requireV1Write, v1Forbidden } from "./v1-auth.js";

function publicAgent(record: Awaited<ReturnType<typeof listCustomAgents>>[number]) {
  return {
    id: record.id,
    orgId: record.orgId,
    slug: record.slug,
    version: record.version,
    config: record.config,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(record.archivedAt !== undefined ? { archivedAt: record.archivedAt } : {}),
  };
}

export async function handleCustomAgents(
  request: Request,
  env: Env,
  authenticatedAuth?: ResolvedOrgAuth,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/custom-agents")) return null;
  const earlySurfaces = !authenticatedAuth && request.method === "GET" && EMPLOYEE_SURFACES_ROUTE.test(url.pathname)
    ? readTeamSurfacesEarly(request, env)
    : undefined;
  const auth =
    authenticatedAuth ??
    (await resolveOrgForApiRequest(request, env, {
      allowMemberWrite: Boolean(url.pathname.match(/^\/api\/custom-agents\/[^/]+/)),
    }));
  if (auth instanceof Response) return auth;
  if (auth.principal?.apiKey && request.headers.has("X-Shiba-Workspace")) {
    return Response.json(
      { error: "Workspace selectors cannot override an API credential." },
      { status: 403 },
    );
  }
  if (!env.AGENT_AUDIT) {
    return Response.json(
      { ok: false, error: "AGENT_AUDIT D1 binding is not configured." },
      { status: 503 },
    );
  }
  if (auth.principal) {
    if (request.method === "GET" && !requireV1Read(auth.principal)) return v1Forbidden();
    if (request.method !== "GET" && !requireV1Write(auth.principal)) return v1Forbidden();
  }
  if (request.method !== "GET") {
    const originBlock = auth.principal ? null : rejectCrossOriginMutation(request);
    if (originBlock) return originBlock;
    if (request.method !== "DELETE") {
      const jsonBlock = rejectNonJsonMutation(request);
      if (jsonBlock) return jsonBlock;
    }
  }

  if (EMPLOYEE_BUILDER_ROUTE.test(url.pathname)) return handleEmployeeBuilder(request, env, auth);

  const browserProfilesRoute = url.pathname.match(
    /^\/api\/custom-agents\/([^/]+)\/(browser-profiles|browser|files)\/?$/,
  );
  if (browserProfilesRoute) {
    let profileAgentId: string;
    try {
      profileAgentId = decodeURIComponent(browserProfilesRoute[1]!);
    } catch {
      return Response.json({ ok: false, error: "invalid_agent_id" }, { status: 400 });
    }
    if (/[/\\]/.test(profileAgentId))
      return Response.json({ ok: false, error: "invalid_agent_id" }, { status: 400 });
    const agent = await getCustomAgentById(env, auth.orgId, profileAgentId, {
      includeArchived: true,
    });
    if (!agent) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
    if (browserProfilesRoute[2] === "files") {
      // Team tasks run in shared rooms, and those keep no private files.
      if (auth.workspace) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
      return handleEmployeeFiles(request, env, { orgId: auth.orgId, employeeId: agent.id });
    }
    if (auth.workspace) {
      const userId = auth.principal?.principal ?? auth.workspace.userId;
      if (
        (await resolveEmployeeAccess(env, auth.workspace.workspaceId, agent.id, userId)) !==
        "manage"
      ) {
        return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
      }
    }
    const profile = { orgId: auth.orgId, employeeId: agent.id };
    if (browserProfilesRoute[2] === "browser")
      return handleEmployeeBrowser(request, env, profile, agent.version);
    if (request.method === "GET") {
      return Response.json(
        { ok: true, profiles: await listBrowserProfileStates(env, profile) },
        { headers: { "cache-control": "no-store" } },
      );
    }
    if (request.method === "DELETE") {
      let origin = url.searchParams.get("origin") ?? undefined;
      if (origin) {
        try {
          const parsed = assertPublicBrowserUrl(origin);
          if (
            (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
            parsed.pathname !== "/" ||
            parsed.search ||
            parsed.hash
          )
            throw new Error();
          origin = parsed.origin;
        } catch {
          return Response.json({ ok: false, error: "invalid_origin" }, { status: 400 });
        }
      }
      return Response.json(
        { ok: true, revoked: await revokeBrowserProfileStates(env, profile, origin) },
        { headers: { "cache-control": "no-store" } },
      );
    }
    if (request.method !== "POST")
      return Response.json({ ok: false, error: "method_not_allowed" }, { status: 405 });
    const body = (await request.json().catch(() => null)) as { origin?: unknown } | null;
    try {
      if (typeof body?.origin !== "string") throw new Error();
      const origin = assertPublicBrowserUrl(body.origin);
      if (origin.protocol !== "https:" || origin.pathname !== "/" || origin.search || origin.hash)
        throw new Error();
      return Response.json(
        { ok: true, profile: await bootstrapBrowserProfileState(env, profile, origin.origin) },
        { status: 201, headers: { "cache-control": "no-store" } },
      );
    } catch {
      return Response.json(
        {
          ok: false,
          error: "Provide an exact public HTTPS origin without a path, query, or fragment.",
        },
        { status: 400 },
      );
    }
  }

  const runtimeRoute = url.pathname.match(
    /^\/api\/custom-agents\/([^/]+)\/runtime\/(chat\/stream\/resume|chat\/stream|chat|state|memory|memory\/search|memory\/update|memory\/delete|memory\/promote|memory\/undo|routines|routines\/delete|cancel|clear|recover|delegation)\/?$/,
  );
  if (runtimeRoute) {
    let runtimeAgentId: string;
    try {
      runtimeAgentId = decodeURIComponent(runtimeRoute[1]!);
    } catch {
      return Response.json({ ok: false, error: "invalid_agent_id" }, { status: 400 });
    }
    if (/[/\\]/.test(runtimeAgentId))
      return Response.json({ ok: false, error: "invalid_agent_id" }, { status: 400 });
    const action =
      runtimeRoute[2] === "chat/stream/resume"
        ? "chat-stream-resume"
        : runtimeRoute[2] === "chat/stream"
          ? "chat-stream"
          : runtimeRoute[2] === "memory/search"
            ? "memory-search"
            : runtimeRoute[2] === "memory/update"
              ? "memory-update"
              : runtimeRoute[2] === "memory/delete"
                ? "memory-delete"
                : runtimeRoute[2] === "memory/promote"
                  ? "memory-promote"
                  : runtimeRoute[2] === "memory/undo"
                    ? "memory-undo"
                    : runtimeRoute[2] === "routines/delete"
                      ? "routine-delete"
                      : runtimeRoute[2]!;
    return handleEmployeeRuntimeRequest(request, env, auth, runtimeAgentId, action);
  }

  if (TEAM_ROUTINE_RESULTS_ROUTE.test(url.pathname) || TEAM_ROUTINES_ROUTE.test(url.pathname)) return handleTeamRoutines(request, env, auth);

  if (EMPLOYEE_SURFACES_ROUTE.test(url.pathname)) return handleEmployeeSurfacesOverview(request, env, auth, earlySurfaces);
  const surfaceRoute = url.pathname.match(EMPLOYEE_SURFACE_ROUTE);
  if (surfaceRoute) return handleEmployeeSurfaceConversations(request, env, auth, surfaceRoute[1]!, surfaceRoute[2]);

  const slackRoute = url.pathname.match(SLACK_EMPLOYEE_ROUTE);
  if (slackRoute) {
    // An employee id is never percent-encoded, so an unusual one is simply not found.
    const agent = await getCustomAgentById(env, auth.orgId, slackRoute[1]!, { includeArchived: true });
    if (!agent) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
    return handleSlackEmployeeRoute(request, env, auth, agent, slackRoute[2], slackRoute[3]);
  }

  const emailRoute = url.pathname.match(/^\/api\/custom-agents\/([^/]+)\/email\/?$/);
  if (emailRoute) {
    let emailAgentId: string;
    try {
      emailAgentId = decodeURIComponent(emailRoute[1]!);
    } catch {
      return Response.json({ ok: false, error: "invalid_agent_id" }, { status: 400 });
    }
    if (/[/\\]/.test(emailAgentId))
      return Response.json({ ok: false, error: "invalid_agent_id" }, { status: 400 });
    const agent = await getCustomAgentById(env, auth.orgId, emailAgentId);
    if (!agent) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
    try {
      if (request.method === "GET") {
        const routing = agent.config.emailRouting;
        const directory =
          routing && env.EmailDirectory
            ? await lookupEmployeeEmail(env, routing.address).catch(() => null)
            : null;
        const visibleDirectory =
          routing?.enabled && directory?.orgId === agent.orgId && directory.agentId === agent.id
            ? directory
            : null;
        return Response.json(
          { ok: true, emailRouting: routing ?? { enabled: false }, directory: visibleDirectory },
          { headers: { "cache-control": "no-store" } },
        );
      }
      if (request.method === "DELETE") {
        const updated = await disableEmployeeEmail(env, agent);
        return Response.json({
          ok: true,
          agent: publicAgent(updated),
          emailRouting: updated.config.emailRouting,
        });
      }
      if (request.method === "PUT") {
        let input: Record<string, unknown>;
        try {
          const parsed: unknown = await request.json();
          if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
            throw new Error();
          input = parsed as Record<string, unknown>;
        } catch {
          return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
        }
        if (
          !Object.keys(input).every((key) =>
            ["enabled", "localPart", "allowedSenders", "expectedVersion"].includes(key),
          )
        ) {
          return Response.json({ ok: false, error: "invalid_body" }, { status: 400 });
        }
        if (
          input.expectedVersion !== undefined &&
          (!Number.isSafeInteger(input.expectedVersion) || Number(input.expectedVersion) < 1)
        ) {
          return Response.json({ ok: false, error: "invalid_body" }, { status: 400 });
        }
        const updated =
          input.enabled === false
            ? await disableEmployeeEmail(env, agent, input.expectedVersion as number | undefined)
            : input.enabled === true
              ? await enableEmployeeEmail(env, agent, {
                  localPart: input.localPart,
                  allowedSenders: input.allowedSenders,
                  expectedVersion: input.expectedVersion as number | undefined,
                })
              : (() => {
                  throw new EmployeeEmailError("invalid_body");
                })();
        return Response.json({
          ok: true,
          agent: publicAgent(updated),
          emailRouting: updated.config.emailRouting,
        });
      }
      return Response.json({ ok: false, error: "method_not_allowed" }, { status: 405 });
    } catch (error) {
      if (error instanceof EmployeeEmailError)
        return Response.json({ ok: false, error: error.message }, { status: error.status });
      if (error instanceof Error && error.message === "email_address_taken")
        return Response.json({ ok: false, error: "email_address_taken" }, { status: 409 });
      if (error instanceof Error && error.message.includes("Version conflict"))
        return Response.json({ ok: false, error: error.message }, { status: 409 });
      throw error;
    }
  }

  const versionsRoute = url.pathname.match(/^\/api\/custom-agents\/(cag-[a-f0-9]{24})\/versions\/?$/);
  if (versionsRoute) {
    if (request.method !== "GET") return Response.json({ ok: false, error: "method_not_allowed" }, { status: 405 });
    const versions = await listCustomAgentVersions(env, auth.orgId, versionsRoute[1]!);
    if (!versions) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
    return Response.json({ ok: true, versions }, { headers: { "cache-control": "no-store" } });
  }

  // Only explicit lifecycle suffixes are supported. An unknown suffix must
  // never turn DELETE /:id/unknown into deletion of the real agent.
  const route = url.pathname.match(
    /^\/api\/custom-agents(?:\/([^/]+)(?:\/(archive|restore))?)?\/?$/,
  );
  if (!route) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
  let agentId: string | null = null;
  if (route[1]) {
    try {
      agentId = decodeURIComponent(route[1]);
    } catch {
      return Response.json({ ok: false, error: "invalid_agent_id" }, { status: 400 });
    }
    if (/[/\\]/.test(agentId)) {
      return Response.json({ ok: false, error: "invalid_agent_id" }, { status: 400 });
    }
  }

  if (route[2]) {
    if (request.method !== "POST")
      return Response.json({ ok: false, error: "method_not_allowed" }, { status: 405 });
    if (!agentId) return Response.json({ ok: false, error: "invalid_agent_id" }, { status: 400 });
    try {
      const existing = await getCustomAgentById(env, auth.orgId, agentId, {
        includeArchived: true,
      });
      if (!existing) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
      if (route[2] === "restore" && existing.archivedAt !== undefined && env.EmployeeRuntime) {
        const cancelled = await employeeRuntimeStub(env, auth.orgId, agentId).fetch(
          "https://internal/internal/employee-runtime/routines/clear",
          { method: "POST" },
        );
        if (!cancelled.ok)
          return Response.json(
            { ok: false, error: "employee_routine_cancellation_failed" },
            { status: 502 },
          );
      }
      const agent = await setCustomAgentArchived(env, auth.orgId, agentId, route[2] === "archive");
      if (route[2] === "archive" && env.EmployeeRuntime) {
        // Archived employees self-cancel any schedule that somehow survives; a
        // later restore must clear schedules before reactivating the employee.
        await employeeRuntimeStub(env, auth.orgId, agentId)
          .fetch("https://internal/internal/employee-runtime/routines/clear", { method: "POST" })
          .catch(() => undefined);
      }
      return Response.json(
        { ok: true, agent: publicAgent(agent) },
        { headers: { "cache-control": "no-store" } },
      );
    } catch (error) {
      if (error instanceof Error && error.message === "Agent not found.") {
        return Response.json({ ok: false, error: "not_found" }, { status: 404 });
      }
      throw error;
    }
  }

  if (!agentId && request.method === "GET") {
    const archived = url.searchParams.get("archived");
    if (archived !== null && archived !== "true" && archived !== "false") {
      return Response.json({ ok: false, error: "invalid_archived_filter" }, { status: 400 });
    }
    const agents =
      archived === "true"
        ? await listCustomAgents(env, auth.orgId, { archived: true })
        : await listCustomAgents(env, auth.orgId);
    const workspaceId =
      auth.workspace?.workspaceId ?? /^team:(ws_[a-f0-9]{24})$/.exec(auth.orgId)?.[1];
    const callerId = auth.principal?.principal ?? auth.workspace?.userId;
    const listed = workspaceId
      ? (await visibleEmployeesWithAccess(env, workspaceId, callerId!, agents)).map(
          ({ employee, access }) => ({ ...publicAgent(employee), access }),
        )
      : agents.map(publicAgent);
    return Response.json({ ok: true, agents: listed }, { headers: { "cache-control": "no-store" } });
  }

  if (!agentId && request.method === "POST") {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
    }
    const parsed = decodeCreateCustomAgent(body);
    if (!parsed) return Response.json({ ok: false, error: "invalid_body" }, { status: 400 });
    if (parsed.config.emailRouting !== undefined) {
      return Response.json({ ok: false, error: "email_routing_use_email_route" }, { status: 400 });
    }
    if (parsed.config.avatar?.kind === "upload") {
      return Response.json(
        {
          ok: false,
          error: "avatar_upload_unavailable",
          detail:
            "Uploaded avatars need a re-encode step that this deployment does not run yet. Choose a shape and coat instead.",
        },
        { status: 400 },
      );
    }
    if (parsed.config.toolScopes?.length) {
      return Response.json(
        {
          ok: false,
          error: "unsupported_tool_scopes",
          detail: "Custom tool scopes are not enforced yet. Use the deployment tool policy.",
        },
        { status: 400 },
      );
    }
    try {
      if (parsed.config.harness) resolveHarness(parsed.config.harness, env);
    } catch (error) {
      return Response.json(
        { ok: false, error: error instanceof Error ? error.message : "Unknown harness." },
        { status: 400 },
      );
    }
    try {
      const reporting = await validateCustomAgentReporting(request, env, auth, parsed.config);
      if (reporting.error) return Response.json({ ok: false, error: reporting.error }, { status: 400 });
      const creatorId = auth.orgId.startsWith("team:") ? auth.principal?.principal ?? auth.workspace?.userId : undefined;
      const created = await createCustomAgent(
        env, auth.orgId, parsed.slug, parsed.config, reporting.guard,
        creatorId ? (id) => [creatorManageRule(env, id, creatorId)] : undefined,
      );
      if (!auth.principal) {
        const ownerId = await resolveUserId(request, env);
        if (ownerId) await recordEmployeeBundleProfileOwner(env, auth.orgId, created.id, ownerId);
      }
      return Response.json({ ok: true, agent: publicAgent(created) }, { status: 201 });
    } catch (error) {
      return Response.json(
        { ok: false, error: error instanceof Error ? error.message : "create_failed" },
        { status: error instanceof CustomAgentWriteConflict ? 409 : 400 },
      );
    }
  }

  if (agentId && request.method === "GET") {
    const agent = await getCustomAgentById(env, auth.orgId, agentId, { includeArchived: true });
    if (!agent) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
    return Response.json({ ok: true, agent: publicAgent(agent) });
  }

  if (agentId && request.method === "PATCH") {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
    }
    const parsed = decodeUpdateCustomAgent(body);
    if (!parsed) return Response.json({ ok: false, error: "invalid_body" }, { status: 400 });
    if (parsed.config.avatar?.kind === "upload") {
      return Response.json(
        {
          ok: false,
          error: "avatar_upload_unavailable",
          detail:
            "Uploaded avatars need a re-encode step that this deployment does not run yet. Choose a shape and coat instead.",
        },
        { status: 400 },
      );
    }
    try {
      if (parsed.config.harness) resolveHarness(parsed.config.harness, env);
    } catch (error) {
      return Response.json(
        { ok: false, error: error instanceof Error ? error.message : "Unknown harness." },
        { status: 400 },
      );
    }
    try {
      const current = await getCustomAgentById(env, auth.orgId, agentId);
      if (!current) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
      if (parsed.expectedVersion !== undefined && parsed.expectedVersion !== current.version) throw new CustomAgentWriteConflict();
      // Only the tool policy route gives tools. An edit can send the saved ones back, leave them out, or clear them with [].
      const toolScopes = parsed.config.toolScopes ?? current.config.toolScopes;
      const keepTools = JSON.stringify(toolScopes) === JSON.stringify(current.config.toolScopes);
      if (!keepTools && toolScopes?.length) {
        return Response.json(
          {
            ok: false,
            error: "unsupported_tool_scopes",
            detail: "An edit cannot change the tools of an employee. Use the tool policy instead.",
          },
          { status: 400 },
        );
      }
      if (
        JSON.stringify(parsed.config.emailRouting ?? null) !==
        JSON.stringify(current.config.emailRouting ?? null)
      ) {
        return Response.json(
          { ok: false, error: "email_routing_use_email_route" },
          { status: 400 },
        );
      }
      const reporting = await validateCustomAgentReporting(
        request, env, auth, parsed.config, current,
      );
      if (reporting.error) return Response.json({ ok: false, error: reporting.error }, { status: 400 });
      const updated = await updateCustomAgent(
        env,
        auth.orgId,
        agentId,
        { ...parsed.config, ...(toolScopes ? { toolScopes } : {}) },
        current.version,
        { guard: reporting.guard, keepTools },
      );
      return Response.json({ ok: true, agent: publicAgent(updated) });
    } catch (error) {
      const message = error instanceof Error ? error.message : "update_failed";
      const status = error instanceof CustomAgentWriteConflict
        ? 409
        : message.toLowerCase().includes("not found")
          ? 404
          : 400;
      return Response.json({ ok: false, error: message }, { status });
    }
  }

  if (agentId && request.method === "DELETE") {
    try {
      const agent = await getCustomAgentById(env, auth.orgId, agentId, { includeArchived: true });
      if (!agent) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
      await retireDeletedEmployeeEmail(env, agent, async () => {
        // First, because nobody can reach the routines and files of a deleted employee. When this fails, the person can delete again.
        await deleteRoutinesOfEmployee(env, auth.orgId, agentId);
        await deleteAllEmployeeFiles(env, auth.orgId, agentId);
        await deleteCustomAgent(env, auth.orgId, agentId);
        await revokeBrowserProfileStates(env, { orgId: auth.orgId, employeeId: agentId }).catch(
          () => 0,
        );
        await revokeSlackConnectionsForEmployee(env, auth.orgId, agentId).catch(() => undefined);
        // A task that was still running can have saved files after the first pass. From here on, no task can.
        await deleteAllEmployeeFiles(env, auth.orgId, agentId).catch(() => undefined);
      });
      return Response.json({ ok: true });
    } catch (error) {
      if (error instanceof EmployeeFilesError) return Response.json({ ok: false, error: error.message }, { status: 503 });
      return Response.json({ ok: false, error: "not_found" }, { status: 404 });
    }
  }

  return Response.json({ error: "Method not allowed." }, { status: 405 });
}

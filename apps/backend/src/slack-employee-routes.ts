/** Setup of an AI employee's Slack connections, under /api/custom-agents/:id/slack. */
import {
  type CustomAgentRecord,
  slackEmployeeAppConnectSchema,
  slackEmployeeChannelSchema,
  type SlackEmployeeAppSetup,
  type SlackEmployeeState,
  slackEmployeeUpdateSchema,
} from "@shiba/shared";
import { SLACK_API, createSlackAdapter } from "./channels/slack/index.js";
import { teamWorkspaceFromOrgId } from "./billing-subject.js";
import { resolveChatEmployeeOrgId } from "./chat-employee.js";
import { employeeRuntimeStub } from "./employee-runtime-do.js";
import type { Env } from "./env.js";
import { resolveEmployeeAccess } from "./governance/employee-access.js";
import { log } from "./obs/log.js";
import type { ResolvedOrgAuth } from "./org-request-auth.js";
import { resolveUserId } from "./request-auth.js";
import { redactSecrets } from "./security.js";
import {
  SLACK_EMPLOYEE_SCOPES,
  slackEmployeeCreateUrl,
  slackEmployeeInteractUrl,
  slackEmployeeManifest,
  slackEmployeeOrigin,
} from "./slack-employee-manifest.js";
import {
  activateSlackApp,
  addSlackChannel,
  ensurePendingSlackApp,
  getSlackConnection,
  listSlackConnections,
  noteSlackChannel,
  publicSlackConnection,
  revokeSlackConnection,
  SlackEmployeeError,
  slackSecretStorageReady,
  updateSlackConnection,
} from "./slack-employee-store.js";
import { SLACK_POST_TIMEOUT_MS, SlackPostRejectedError, verifySlackBotInstallation } from "./slack.js";

export const SLACK_EMPLOYEE_ROUTE = /^\/api\/custom-agents\/([^/]+)\/slack(?:\/(app|channel|[a-z]{3}_[a-f0-9]{32})(?:\/(connect))?)?\/?$/;

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

function sharedApp(env: Env, orgId: string): SlackEmployeeState["sharedApp"] {
  if (orgId !== resolveChatEmployeeOrgId(env))
    return { available: false, reason: "Channels need the shared Slack app, which belongs to another workspace. Use the employee's own Slack app." };
  if (!env.SLACK_BOT_TOKEN?.trim())
    return { available: false, reason: "The shared Slack app is not set up on this installation yet." };
  return { available: true, reason: null };
}

async function state(env: Env, orgId: string, employeeId: string, origin: string): Promise<SlackEmployeeState> {
  return {
    connections: (await listSlackConnections(env, orgId, employeeId)).map((row) => ({
      ...publicSlackConnection(row), ...(row.kind === "app" ? { interactUrl: slackEmployeeInteractUrl(origin, row.id) } : {}),
    })),
    sharedApp: sharedApp(env, orgId),
    storage: { available: await slackSecretStorageReady(env) },
  };
}

/** Slack's own word for the failure, turned into what the person can do. */
function tokenProblem(error: unknown): SlackEmployeeError {
  if (error instanceof SlackPostRejectedError && error.outcomeKnown)
    return new SlackEmployeeError("Slack refused this bot token. Copy the Bot User OAuth Token again, after you install the app.", 422);
  return new SlackEmployeeError("Slack did not answer. Try again in a minute.", 502);
}

/** The app that a bot token belongs to. Events name it, so it must be the same app. */
async function slackAppId(token: string, botId: string): Promise<string> {
  const response = await fetch(`${SLACK_API}/bots.info?${new URLSearchParams({ bot: botId })}`, {
    redirect: "manual",
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(SLACK_POST_TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => null)) as { ok?: boolean; bot?: { app_id?: unknown } } | null;
  const appId = body?.ok === true ? body.bot?.app_id : undefined;
  if (typeof appId !== "string" || !/^[A-Z0-9]{2,32}$/.test(appId))
    throw new SlackEmployeeError("Slack did not say which app this token belongs to. Try again in a minute.", 502);
  return appId;
}

/** The employee forgets what people wrote to it there. A failure must not keep the connection alive. */
async function forgetSlackConversations(env: Env, row: { id: string; org_id: string; employee_id: string }): Promise<void> {
  if (!env.EmployeeRuntime) return;
  await employeeRuntimeStub(env, row.org_id, row.employee_id)
    .fetch("https://internal/internal/employee-runtime/surfaces/forget", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sourceId: row.id }),
    })
    .catch((error: unknown) => log.error("Slack conversations not erased", redactSecrets(String(error))));
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new SlackEmployeeError("The request is not valid JSON.");
  }
}

function parse<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown, problem: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new SlackEmployeeError(problem);
  return parsed.data;
}

export async function handleSlackEmployeeRoute(
  request: Request,
  env: Env,
  auth: ResolvedOrgAuth,
  agent: CustomAgentRecord,
  target: string | undefined,
  action: string | undefined,
): Promise<Response> {
  const { orgId } = auth;
  // These keys belong to a company's Slack. A person sets them up, not an API key.
  if (auth.principal) return json({ error: "API keys cannot change an employee's Slack connection. Sign in to do it." }, 403);
  const workspaceId = teamWorkspaceFromOrgId(orgId);
  const actorId = auth.workspace?.userId ?? await resolveUserId(request, env);
  if (workspaceId !== null &&
    (!actorId || await resolveEmployeeAccess(env, workspaceId, agent.id, actorId) !== "manage"))
    return json({ error: "You need manage access to this employee to set up Slack." }, 403);
  const actor = actorId ?? "local:dashboard-owner";
  const done = async (status = 200) => json(await state(env, orgId, agent.id, slackEmployeeOrigin(env, request.url)), status);

  try {
    if (target === undefined) return request.method === "GET" ? await done() : json({ error: "Method not allowed." }, 405);
    if (request.method !== "DELETE" && agent.archivedAt) throw new SlackEmployeeError("Restore this employee first.", 409);

    if (target === "app") {
      if (request.method !== "POST" || action) return json({ error: "Method not allowed." }, 405);
      if (!(await slackSecretStorageReady(env)))
        throw new SlackEmployeeError("This installation cannot store Slack keys yet. Set MODEL_CREDENTIAL_KEY first.", 503);
      const row = await ensurePendingSlackApp(env, { orgId, employeeId: agent.id, actorId: actor });
      const manifest = slackEmployeeManifest(agent, row.id, slackEmployeeOrigin(env, request.url));
      return json({
        connection: publicSlackConnection(row),
        manifest: JSON.stringify(manifest, null, 2),
        createUrl: slackEmployeeCreateUrl(manifest),
        eventsUrl: manifest.settings.event_subscriptions.request_url,
        interactUrl: manifest.settings.interactivity.request_url,
      } satisfies SlackEmployeeAppSetup, 201);
    }

    if (target === "channel") {
      if (request.method !== "POST" || action) return json({ error: "Method not allowed." }, 405);
      const input = parse(slackEmployeeChannelSchema, await readJson(request),
        "Enter the channel ID from Slack. It starts with C. A picture needs an https address.");
      const shared = sharedApp(env, orgId);
      const token = env.SLACK_BOT_TOKEN?.trim();
      if (!shared.available || !token) throw new SlackEmployeeError(shared.reason ?? "The shared Slack app is not available.", 409);
      const { teamId, teamName, userId: botUserId } = await verifySlackBotInstallation(token).catch((error: unknown) => { throw tokenProblem(error); });
      const adapter = createSlackAdapter({ token });
      const checkedAt = Date.now();
      const channel = await adapter.channelInfo(input.channelId).catch(() => null);
      if (channel?.audience === "external") throw new SlackEmployeeError("This channel is shared with another company. An employee does not answer there.", 409);
      if (channel?.audience !== "internal") throw new SlackEmployeeError("Shiba cannot read this channel. Check the ID and invite the Shiba app to the channel.", 422);
      await addSlackChannel(env, {
        orgId, employeeId: agent.id, actorId: actor, teamId, teamName: teamName?.slice(0, 100) ?? null, botUserId, channelId: input.channelId,
        channelName: channel.name ? `#${channel.name}`.slice(0, 100) : null,
        iconUrl: input.iconUrl ?? null, replyMode: input.replyMode,
      });
      await noteSlackChannel(env, { orgId, teamId, channelId: input.channelId, ...channel }, checkedAt);
      return await done(201);
    }

    const row = await getSlackConnection(env, target);
    if (!row || row.org_id !== orgId || row.employee_id !== agent.id) return json({ error: "Not found." }, 404);

    if (action === "connect") {
      if (request.method !== "POST" || row.kind !== "app") return json({ error: "Method not allowed." }, 405);
      const input = parse(slackEmployeeAppConnectSchema, await readJson(request),
        "Check the two values. The bot token starts with xoxb-, and the signing secret has 32 letters and numbers.");
      if (input.botToken === env.SLACK_BOT_TOKEN?.trim())
        throw new SlackEmployeeError("This token belongs to the shared Slack app. Use the token of the employee's new app.", 409);
      const bot = await verifySlackBotInstallation(input.botToken).catch((error: unknown) => { throw tokenProblem(error); });
      const missing = bot.scopes ? SLACK_EMPLOYEE_SCOPES.filter((scope) => !bot.scopes!.includes(scope)) : [];
      if (missing.length > 0)
        throw new SlackEmployeeError(`The Slack app misses these permissions: ${missing.join(", ")}. Add them in Slack, install the app again, then try again.`, 422);
      const appId = await slackAppId(input.botToken, bot.botId);
      // New keys for a connected app must be keys of that same app.
      if (row.app_id && (row.app_id !== appId || row.team_id !== bot.teamId))
        throw new SlackEmployeeError("These keys belong to a different Slack app. Remove this connection first.", 409);
      await activateSlackApp(env, row, {
        appId, teamId: bot.teamId, teamName: bot.teamName?.slice(0, 100) ?? null, botUserId: bot.userId,
        botToken: input.botToken, signingSecret: input.signingSecret.toLowerCase(), actorId: actor,
      });
      return await done();
    }

    if (request.method === "PATCH") {
      const input = parse(slackEmployeeUpdateSchema, await readJson(request), "Check the change. A picture needs an https address.");
      if (input.useMyApps && !actorId) throw new SlackEmployeeError("Sign in first, so that Shiba knows whose apps to use.", 409);
      await updateSlackConnection(env, row, {
        ...(input.replyMode ? { replyMode: input.replyMode } : {}),
        ...(input.useMyApps === undefined ? {} : { toolActorId: input.useMyApps ? actorId : null }),
        ...(input.iconUrl === undefined ? {} : { iconUrl: input.iconUrl }),
      });
      return await done();
    }
    if (request.method === "DELETE") {
      await revokeSlackConnection(env, row.id);
      await forgetSlackConversations(env, row);
      return await done();
    }
    return json({ error: "Method not allowed." }, 405);
  } catch (error) {
    if (error instanceof SlackEmployeeError) return json({ error: error.message }, error.status);
    log.error("Slack employee setup failed", redactSecrets(error instanceof Error ? error.message : String(error)));
    return json({ error: "The Slack setup failed. Try again." }, 500);
  }
}

import type { Env } from "./env.js";
import { businessDraftInputSchema, businessSetupInputSchema } from "@shiba/shared";
import { isAuthorizedRequest, requireJsonContentType, requireSameOriginBrowserMutation, resolveUserId } from "./request-auth.js";
import { resolveBetterAuthSessionAccount } from "@shiba/auth/better-auth";
import { redactSecrets } from "./security.js";
import {
  acceptEnrolledTeamInvitation, acceptTeamWorkspaceInvitation, changeTeamWorkspaceMember, createTeamWorkspace,
  createTeamWorkspaceInvitation, getTeamWorkspace, listTeamWorkspaces,
  normalizeTeamWorkspaceEmail, renameTeamWorkspace, revokeTeamWorkspaceInvitation, TeamWorkspaceError,
} from "./team-workspaces-store.js";
import { endWorkspaceMemberConnections } from "./collaboration-room-access.js";
import { resolveJobModel } from "./jobs/job-model.js";
import { DAILY_CALL_LIMIT, JobsStore } from "./jobs/jobs-store.js";
import { readTeamStart } from "./team-start.js";
import { WorkspaceBehaviourError } from "./workspace-behaviour-store.js";
import { draftBusiness, saveWorkspaceBusiness } from "./workspace-business.js";
import { sendWorkspaceInvitationEmail } from "./native-enrollment-email.js";

const PREFIX = "/api/workspaces";
const BODY_LIMIT = 4096;
/** The setup sends a text about the company. */
const BUSINESS_BODY_LIMIT = 16 * 1024;
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

async function readBody(request: Request, limit = BODY_LIMIT): Promise<Record<string, unknown>> {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) throw new TeamWorkspaceError("Request body is too large.", 413);
  if (!request.body) throw new TeamWorkspaceError("JSON body is required.");
  const reader = request.body.getReader(), bytes = new Uint8Array(limit);
  let used = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (used + part.value.length > limit) throw new TeamWorkspaceError("Request body is too large.", 413);
      bytes.set(part.value, used); used += part.value.length;
    }
    let value: unknown;
    try { value = JSON.parse(new TextDecoder().decode(bytes.subarray(0, used))); }
    catch { throw new TeamWorkspaceError("Request body must be a JSON object."); }
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new TeamWorkspaceError("Request body must be a JSON object.");
    return value as Record<string, unknown>;
  } finally { await reader.cancel().catch(() => {}); }
}
function exact(body: Record<string, unknown>, allowed: string[]): void {
  if (Object.keys(body).some((key) => !allowed.includes(key))) throw new TeamWorkspaceError("Unknown request field.");
}

/** No bearer/automation grant, anonymous invite lookup, signup, or automatic email send. */
export async function handleTeamWorkspaces(request: Request, env: Env): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (path !== PREFIX && !path.startsWith(`${PREFIX}/`)) return null;
  if (request.headers.has("authorization") || !await isAuthorizedRequest(request, env)) return json({ error: "Authenticated human session required." }, 401);
  const identity = await resolveUserId(request, env);
  if (!identity) return json({ error: "Authenticated human session required." }, 401);
  let user: string;
  try { user = normalizeTeamWorkspaceEmail(identity); }
  catch { return json({ error: "Authenticated email identity required." }, 403); }
  const originError = requireSameOriginBrowserMutation(request);
  if (originError) return originError;
  try {
    if (request.method !== "GET" && request.method !== "DELETE") {
      const contentError = requireJsonContentType(request);
      if (contentError) return contentError;
    }
    if (path === PREFIX) {
      if (request.method === "GET") return json({ workspaces: await listTeamWorkspaces(env, user) });
      if (request.method === "POST") {
        const body = await readBody(request); exact(body, ["name"]);
        return json({ workspace: await createTeamWorkspace(env, user, { name: body.name }) }, 201);
      }
    }
    if (path === `${PREFIX}/invitations/accept` && request.method === "POST") {
      const body = await readBody(request); exact(body, ["token"]);
      return json({ workspace: await acceptTeamWorkspaceInvitation(env, user, body.token) });
    }
    // An invited account has verified the invited address before it can hold a session here.
    if (path === `${PREFIX}/invitations/enrolled` && request.method === "POST") {
      exact(await readBody(request), []);
      const account = await resolveBetterAuthSessionAccount(request, env, redactSecrets);
      const policy = account?.emailVerified && account.policy.kind === "invited" ? account.policy : null;
      if (!policy?.invitationId || !policy.workspaceId) return json({ workspace: null });
      return json({ workspace: await acceptEnrolledTeamInvitation(env, { email: policy.email, invitationId: policy.invitationId, workspaceId: policy.workspaceId }) });
    }
    const match = /^\/api\/workspaces\/(ws_[a-f0-9]{24})(?:\/(invitations|members|start|business)(?:\/([^/]+))?)?$/.exec(path);
    if (!match) return json({ error: "Workspace route not found." }, 404);
    const workspaceId = match[1]!;
    // Starts beside the access check. Until that check passes, neither its answer nor its error is used.
    const start = match[2] === "start" && !match[3] && request.method === "GET" ? readTeamStart(env, workspaceId, user) : null;
    start?.catch(() => undefined);
    // Uniform 404 before mutation prevents managers learning about another workspace's members/invites.
    const workspace = await getTeamWorkspace(env, workspaceId, user, undefined, { displayNames: request.method === "GET" && !match[2] });
    if (!workspace) return json({ error: "Workspace not found." }, 404);
    if (!match[2]) {
      if (request.method === "GET") return json({ workspace });
      if (request.method === "PATCH") {
        const body = await readBody(request); exact(body, ["name", "expectedVersion"]);
        await renameTeamWorkspace(env, workspaceId, user, { name: body.name, expectedVersion: body.expectedVersion });
        return json({ workspace: await getTeamWorkspace(env, workspaceId, user) });
      }
    }
    if (start) return json({ start: await start });
    if (match[2] === "business" && request.method === "POST" && (!match[3] || match[3] === "draft")) {
      if (workspace.membership.role === "member") return json({ error: "Only an owner or admin can set up the business." }, 403);
      const body = await readBody(request, BUSINESS_BODY_LIMIT);
      if (match[3]) {
        const input = businessDraftInputSchema.safeParse(body);
        if (!input.success) return json({ error: "Give the address of your website." }, 400);
        // Each draft opens a page and can use the company's AI key, so it counts with the jobs.
        if (!(await new JobsStore(env.AGENT_AUDIT, { orgId: `team:${workspaceId}`, userId: user }).spendCall(DAILY_CALL_LIMIT)))
          return json({ error: "This workspace used all its jobs for today. Write the text yourself, or try again tomorrow." }, 429);
        const { readPage } = await import("./jobs/seo/page-reader.js");
        return json({ draft: await draftBusiness(() => readPage(input.data.website), () => resolveJobModel(env, `team:${workspaceId}`)) });
      }
      const input = businessSetupInputSchema.safeParse(body);
      if (!input.success) return json({ error: "Choose the type of business and the first job." }, 400);
      const created = await saveWorkspaceBusiness(env, workspaceId, user, input.data);
      return json({ created, start: await readTeamStart(env, workspaceId, user) });
    }
    if (match[2] === "invitations") {
      if (!match[3] && request.method === "POST") {
        const body = await readBody(request); exact(body, ["email", "role"]);
        const created = await createTeamWorkspaceInvitation(env, workspaceId, user, { email: body.email, role: body.role });
        // Waited for: the runtime drops work that is still open after the response, and the page says what happened.
        const emailed = await sendWorkspaceInvitationEmail(env, {
          email: created.invitation.email,
          token: created.token,
          workspaceName: workspace.name,
        }).catch(() => false);
        return json({ ...created, emailed }, 201);
      }
      if (match[3] && request.method === "DELETE") {
        await revokeTeamWorkspaceInvitation(env, workspaceId, user, match[3]);
        return json({ revoked: true });
      }
    }
    if (match[2] === "members" && match[3] && (request.method === "PATCH" || request.method === "DELETE")) {
      const contentError = requireJsonContentType(request);
      if (contentError) return contentError;
      const body = await readBody(request); exact(body, request.method === "DELETE" ? ["expectedVersion"] : ["role", "expectedVersion"]);
      let target: string;
      try { target = decodeURIComponent(match[3]); } catch { throw new TeamWorkspaceError("Invalid member identity."); }
      await changeTeamWorkspaceMember(env, workspaceId, user, target, { role: body.role, expectedVersion: body.expectedVersion, remove: request.method === "DELETE" });
      if (request.method === "DELETE") await endWorkspaceMemberConnections(env, workspaceId, target);
      return json({ changed: true });
    }
    return json({ error: "Method not allowed." }, 405);
  } catch (error) {
    if (error instanceof TeamWorkspaceError || error instanceof WorkspaceBehaviourError) return json({ error: error.message }, error.status);
    // Never echo a token, database error, or request payload into a response/log.
    return json({ error: "Workspace operation failed." }, 500);
  }
}

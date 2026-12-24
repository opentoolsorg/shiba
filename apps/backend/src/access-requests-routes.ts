import { boundedBody } from "@shiba/openconnector-read-gateway";
import { addAccessRequest, deleteAccessRequest, inviteAccessRequest, listAccessRequests } from "./access-requests-store.js";
import { isBetterAuthConfigured, resolveBetterAuthSessionAccount } from "./better-auth.js";
import { rejectCrossOriginMutation } from "./dashboard-mutation.js";
import type { Env } from "./env.js";
import { sendWorkspaceInvitationEmail } from "./native-enrollment-email.js";
import { requireJsonContentType } from "./request-auth.js";
import { TeamWorkspaceError } from "./team-workspaces-store.js";
import { PAGES_ORIGIN } from "./waitlist.js";

const PREFIX = "/api/access-requests";
const BODY_LIMIT = 4096;
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", ...headers } });

async function readBody(request: Request): Promise<Record<string, unknown>> {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await boundedBody(request.body, BODY_LIMIT))); }
  catch { throw new TeamWorkspaceError("Request body must be a small JSON object."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TeamWorkspaceError("Request body must be a small JSON object.");
  return value as Record<string, unknown>;
}

/** Open to everybody. It stores the request and nothing else: no mail, no account and no word about who is known here. */
async function ask(request: Request, env: Env): Promise<Response> {
  const limited = await env.AUTH_RATE_LIMIT?.limit({ key: `access-request:${request.headers.get("CF-Connecting-IP") ?? "unknown"}` });
  if (limited?.success === false) return json({ error: "Too many requests. Try again later." }, 429, { "Retry-After": "60" });
  const body = await readBody(request);
  // People do not see the "website" field. A program that fills it gets the usual answer.
  if (!body.website) await addAccessRequest(env, body);
  return json({ ok: true }, 202);
}

/** Requests for access: anybody can send one, and only the first account of the deployment can answer. */
export async function handleAccessRequests(request: Request, env: Env): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (path !== PREFIX && !path.startsWith(`${PREFIX}/`)) return null;
  if (!isBetterAuthConfigured(env)) return json({ error: "This deployment has no built-in sign-in." }, 404);
  if (request.method !== "GET") {
    // The demo form on the website sends a request too. A request uses no session, so only this route takes that origin.
    const fromWebsite = path === PREFIX && request.method === "POST" && request.headers.get("Origin") === PAGES_ORIGIN;
    const denied = (fromWebsite ? null : rejectCrossOriginMutation(request)) ?? requireJsonContentType(request);
    if (denied) return denied;
  }
  try {
    if (path === PREFIX && request.method === "POST") return await ask(request, env);
    // The browser session decides. A key, a device or a team role never opens this list.
    const account = request.headers.has("authorization") ? null : await resolveBetterAuthSessionAccount(request, env);
    if (account?.policy.kind !== "bootstrap") return json({ error: "Only the owner of this deployment can open access requests." }, 403);
    if (path === PREFIX && request.method === "GET") return json(await listAccessRequests(env));
    const match = /^\/api\/access-requests\/(acr_[a-f0-9]{24})(\/invite)?$/.exec(path);
    const id = match?.[1];
    if (id && match[2] && request.method === "POST") {
      const { expectedInvitedAt } = await readBody(request);
      if (expectedInvitedAt !== null && !Number.isSafeInteger(expectedInvitedAt)) throw new TeamWorkspaceError("expectedInvitedAt must be a time or null.");
      const invited = await inviteAccessRequest(env, account.policy.email, id, expectedInvitedAt as number | null);
      // Waited for, so the page can say whether the mail went out.
      const emailed = await sendWorkspaceInvitationEmail(env, {
        email: invited.request.email, token: invited.token, workspaceName: invited.workspaceName,
      }).catch(() => false);
      return json({ ...invited, emailed }, 201);
    }
    if (id && !match[2] && request.method === "DELETE") {
      await deleteAccessRequest(env, id);
      return json({ deleted: true });
    }
    return json({ error: "Access request route not found." }, 404);
  } catch (error) {
    if (error instanceof TeamWorkspaceError) return json({ error: error.message }, error.status);
    // Never echo a token, a database error or what somebody typed.
    return json({ error: "The access request could not be processed." }, 500);
  }
}

import { peopleAccessListResponseSchema, peopleAccessRevokeResponseSchema, peopleAccessRevokeTargetSchema } from "@shiba/shared";
import { sha256Hex } from "./agent-tokens.js";
import { audit } from "./audit.js";
import { listAllActiveDevices, revokeDeviceAsOperator } from "./device-auth.js";
import type { Env } from "./env.js";
import { assertAdminOperator } from "./governance/admin-console.js";
import { GovernanceError } from "./governance/governance-store.js";
import { listAllMcpGrants, revokeMcpGrantAsOperator } from "./mcp-grants.js";
import { requireSameOriginBrowserMutation, resolveUserId } from "./request-auth.js";

const PREFIX = "/api/admin/people-access";
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * The phones and connected apps of every person. They keep working after the person
 * loses the dashboard sign-in, so an operator needs a way to end them.
 */
export async function handlePeopleAccess(request: Request, env: Env): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (path !== PREFIX && !path.startsWith(`${PREFIX}/`)) return null;
  try {
    await assertAdminOperator(request, env);
    const originError = requireSameOriginBrowserMutation(request);
    if (originError) return originError;
    if (!env.AGENT_AUDIT) return json({ error: "Access storage is unavailable." }, 503);
    if (path === PREFIX && request.method === "GET") {
      const [devices, apps] = await Promise.all([listAllActiveDevices(env), listAllMcpGrants(env)]);
      return json(peopleAccessListResponseSchema.parse({
        devices: devices.map(({ deviceId, userId, name, platform, lastSeenAt }) => ({
          id: deviceId, userId, name, detail: platform, lastUsedAt: lastSeenAt,
        })),
        apps: apps.map(({ id, userId, clientName, access, lastUsedAt }) => ({
          id, userId, name: clientName, detail: `${access} access`, lastUsedAt,
        })),
      }));
    }
    const match = /^\/(devices|apps)\/([^/]+)$/.exec(path.slice(PREFIX.length));
    if (match && request.method === "DELETE") {
      let id: string;
      try { id = decodeURIComponent(match[2]!); }
      catch { return json({ error: "Invalid id." }, 400); }
      const target = peopleAccessRevokeTargetSchema.safeParse({ kind: match[1], id });
      if (!target.success) return json({ error: "Invalid access target." }, 400);
      const owner = target.data.kind === "devices"
        ? await revokeDeviceAsOperator(env, id)
        : await revokeMcpGrantAsOperator(env, id);
      if (owner === null) return json({ error: "Not found, or already revoked." }, 404);
      await audit(env, {
        principal: (await resolveUserId(request, env)) ?? "deployment-operator",
        tool: target.data.kind === "devices" ? "admin.device.revoke" : "admin.connected_app.revoke",
        argsHash: await sha256Hex(id),
        outcome: "ok",
        detail: `owner=${owner}`,
      });
      return json(peopleAccessRevokeResponseSchema.parse({ revoked: true }));
    }
    return json({ error: "Not found." }, 404);
  } catch (error) {
    if (error instanceof GovernanceError) return json({ error: error.message }, error.status);
    throw error;
  }
}

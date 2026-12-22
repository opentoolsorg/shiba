import {
  INTEGRATIONS_PROVIDER_PAGE_SIZE_DEFAULT,
  SHIBA_INTEGRATIONS_OAUTH_CHANNEL,
  connectorAccountTestInputSchema,
  integrationProviderSetupStateSchema,
  mergeFeaturedWithLive,
  parseIntegrationCollection,
  setupRequiredCatalog,
  type IntegrationProviderBeginConnectResponse,
  type IntegrationProviderSetupState,
} from "@shiba/shared";
import { gmailOwner } from "./gmail-routes.js";
import type { Env } from "./env.js";
import { isAuthorizedRequest } from "./request-auth.js";
import { hasSameOriginIntent } from "./route-utils.js";
import { getIntegrationProvider } from "./ports/connector/registry.js";
import type { ConnectorProvider } from "./ports/connector/provider.js";
import { ConnectorProviderError } from "./ports/connector/errors.js";
import { resolveOrgForApiRequest } from "./org-request-auth.js";
import { resolveConnectorWorkspaceId, syncPersonalConnectorsFromProvider } from "./extensions/connectors-store.js";
import { admitConnectionTest, connectionTestResponse, testConnectorAccount } from "./connection-test.js";

/** Connect requires a configured adapter; reads can show a setup card instead. */
function connectorSetupMessage(provider: ConnectorProvider): string {
  return provider.adapterId === "composio"
    ? "Integrations need setup. Add COMPOSIO_API_KEY first."
    : provider.adapterId === "none"
      ? "Connector integrations are disabled on this deployment."
      : "Integrations need setup. Connect an OpenConnector worker first.";
}

export function connectorProviderGate(provider: ConnectorProvider): Response | null {
  if (provider.capabilities.configured) return null;
  return json({ ok: false, configured: false, code: "setup_required", error: connectorSetupMessage(provider) }, 409);
}

/** True when a provider failure means the connector adapter is missing configuration, not that it is down. */
export function isConnectorSetupError(error: unknown): boolean {
  return error instanceof ConnectorProviderError && (error.code === "not_configured" || /^(?:Set OPEN_CONNECTOR(?:_| or )|OPEN_CONNECTOR_URL (?:is invalid|must be))/.test(error.message));
}

/** 200 body for catalog reads while the connector provider is not set up. */
export function setupCatalogResponse(query?: string | null, extra: Record<string, unknown> = {}, serviceIds?: readonly string[], provider: ConnectorProvider["id"] = "composio"): Response {
  return json({ ...setupRequiredCatalog(query ?? undefined, serviceIds, provider), ...extra });
}

function integrationUnavailable(error: unknown): Response {
  if (error instanceof ConnectorProviderError) {
    return json({ ok: false, error: error.message }, 503);
  }
  return json({ ok: false, error: "Integration connections unavailable." }, 503);
}

const PROVIDER_BASE = "/api/integrations/provider";

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}

function html(body: string, nonce: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
}

function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

function oauthCallbackPage(origin: string, ok: boolean, nonce: string, provider: string): string {
  const payload = scriptJson({
    type: SHIBA_INTEGRATIONS_OAUTH_CHANNEL,
    ok,
    provider,
  });
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Shiba integrations</title></head>
<body>
<p>${ok ? "Sign-in returned. Shiba must verify the owned account before confirming a connection." : "Sign-in did not report completion. Return to Shiba to check the account."}</p>
<script nonce="${nonce}">
(function () {
  var payload = ${payload};
  try {
    var bc = new BroadcastChannel(${scriptJson(SHIBA_INTEGRATIONS_OAUTH_CHANNEL)});
    bc.postMessage(payload);
    bc.close();
  } catch (e) {}
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(payload, ${scriptJson(origin)});
    }
  } catch (e2) {}
  setTimeout(function () { window.close(); }, 400);
})();
</script>
</body>
</html>`;
}

function parseLimit(raw: string | null): number {
  if (!raw) return INTEGRATIONS_PROVIDER_PAGE_SIZE_DEFAULT;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return INTEGRATIONS_PROVIDER_PAGE_SIZE_DEFAULT;
  return Math.min(value, 50);
}

/** Absent means unfiltered; null means an invalid value. */
export function parseReadiness(raw: string | null): IntegrationProviderSetupState | undefined | null {
  if (!raw) return undefined;
  const parsed = integrationProviderSetupStateSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Provider category filter. Absent means unfiltered; null means an invalid value. */
export function parseCatalogCategory(raw: string | null): string | undefined | null {
  if (!raw) return undefined;
  return /^[A-Za-z0-9 &_./-]{1,80}$/.test(raw) ? raw : null;
}

async function readJsonBody(request: Request, maxBytes = 4096): Promise<Record<string, unknown> | null> {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) return null;
  if (!request.body) return {};
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) return null;
      bytes.set(value, size);
      size += value.length;
    }
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(0, size)));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function requireSameOrigin(request: Request): Response | null {
  if (!hasSameOriginIntent(request)) {
    return json({ ok: false, error: "Same-origin request required." }, 403);
  }
  return null;
}

/** Authenticate and dispatch provider catalog, connection, OAuth, and action routes. */
export async function handleIntegrationProviderRoutes(request: Request, env: Env, provider = getIntegrationProvider(env)): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== PROVIDER_BASE && !url.pathname.startsWith(`${PROVIDER_BASE}/`)) {
    return null;
  }

  const selectedId = provider.id;
  const suffix = url.pathname.slice(PROVIDER_BASE.length);

  if (suffix === "/callback" && request.method === "GET") {
    const ok =
      url.searchParams.get("status") === "success" ||
      url.searchParams.has("connectedAccountId") ||
      url.searchParams.has("connected_account_id") ||
      url.searchParams.get("success") === "true";
    const origin = url.origin;
    const nonce = crypto.randomUUID();
    return html(oauthCallbackPage(origin, ok, nonce, selectedId), nonce);
  }

  if (!(await isAuthorizedRequest(request, env))) {
    return json({ ok: false, error: "Authentication required." }, 401);
  }

  const owner = await gmailOwner(request, env);
  if (!owner) {
    return json({ ok: false, error: "Authenticated owner required." }, 401);
  }

  if (suffix === "/meta" && request.method === "GET") {
    const health = await provider.health();
    return json({ ok: true, provider: selectedId, health });
  }

  if (suffix === "/connections" && request.method === "GET") {
    if (!provider.capabilities.configured) return json({ ok: true, provider: selectedId, configured: false, connections: [] });
    try {
      const connections = await provider.listConnections({ userId: owner, ...(url.searchParams.get("includeUnavailable") === "1" ? { includeUnavailable: true } : {}) });
      const orgAuth = await resolveOrgForApiRequest(request, env);
      if (!(orgAuth instanceof Response) && env.AGENT_AUDIT) {
        const teamWorkspaceId = orgAuth.workspace?.workspaceId;
        const registryWorkspaceId = resolveConnectorWorkspaceId(orgAuth.orgId);
        try {
          await syncPersonalConnectorsFromProvider(env, registryWorkspaceId, owner, teamWorkspaceId);
        } catch {
          /* Registry sync is best-effort when OpenConnector is partially available. */
        }
      }
      return json({ ok: true, provider: selectedId, configured: true, connections });
    } catch (error) {
      if (isConnectorSetupError(error)) return json({ ok: true, provider: selectedId, configured: false, connections: [] });
      return integrationUnavailable(error);
    }
  }

  if (suffix === "/catalog" && request.method === "GET") {
    const readiness = parseReadiness(url.searchParams.get("readiness"));
    if (readiness === null) return json({ ok: false, error: "readiness must be ready, needs_configuration, unsupported or unverified." }, 400);
    const collection = parseIntegrationCollection(url.searchParams.get("collection"));
    if (collection === null) return json({ ok: false, error: "collection must be one of the listed catalog collections." }, 400);
    const category = parseCatalogCategory(url.searchParams.get("category"));
    if (category === null) return json({ ok: false, code: "invalid_category", error: "category must be 1 to 80 letters, digits, spaces or & _ . / - characters." }, 400);
    if (!provider.capabilities.configured) return setupCatalogResponse(url.searchParams.get("query"), {}, collection?.serviceIds, selectedId);
    try {
      const page = await provider.listCatalog({
        userId: owner,
        query: url.searchParams.get("query") ?? undefined,
        ...(readiness ? { readiness } : {}),
        ...(collection ? { services: collection.serviceIds } : {}),
        ...(category ? { category } : {}),
        cursor: url.searchParams.get("cursor") ?? undefined,
        limit: parseLimit(url.searchParams.get("limit")),
      });
      return json({
        ok: true,
        provider: selectedId,
        configured: true,
        featured: mergeFeaturedWithLive(page.items),
        items: page.items,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        fallbackCatalog: page.fallbackCatalog,
        total: page.total,
        oauthCapable: page.oauthCapable,
      });
    } catch (error) {
      if (isConnectorSetupError(error)) return setupCatalogResponse(url.searchParams.get("query"), {}, collection?.serviceIds, selectedId);
      return integrationUnavailable(error);
    }
  }

  if (suffix === "/session" && request.method === "POST") {
    const sameOrigin = requireSameOrigin(request);
    if (sameOrigin) return sameOrigin;
    return json({ ok: false, status: "unsupported", error: "Tool router sessions are unsupported; use integration action execution." }, 503);
  }

  if (suffix === "/execute" && request.method === "POST") {
    const sameOrigin = requireSameOrigin(request);
    if (sameOrigin) return sameOrigin;
    // An authenticated browser is not an exact-action approval receipt. The
    // registered employee route owns grants, frozen arguments and consumption.
    return json({ ok: false, status: "failed", code: "employee_action_approval_required", error: "Use an employee with current app grants and approve the exact action arguments before execution." }, 403);
  }

  if (suffix === "/connect" && request.method === "POST") {
    const sameOrigin = requireSameOrigin(request);
    if (sameOrigin) return sameOrigin;
    const body = await readJsonBody(request);
    const providerKey = typeof body?.providerKey === "string" ? body.providerKey.trim() : "";
    if (!providerKey) return json({ ok: false, error: "providerKey is required." }, 400);
    const setupRequired = connectorProviderGate(provider);
    if (setupRequired) return setupRequired;
    const result: IntegrationProviderBeginConnectResponse = await provider.beginConnect({
      userId: owner,
      providerKey,
      callbackOrigin: url.origin,
      ...(body?.replaceUnavailable === true ? { replaceUnavailable: true } : {}),
    });
    if (!result.ok && isConnectorSetupError(new ConnectorProviderError(result.error ?? ""))) {
      return json({ ok: false, configured: false, code: "setup_required", error: connectorSetupMessage(provider) }, 409);
    }
    return json(result, result.ok ? 200 : 503);
  }

  if (suffix === "/test" && request.method === "POST") {
    const sameOrigin = requireSameOrigin(request);
    if (sameOrigin) return sameOrigin;
    const body = connectorAccountTestInputSchema.safeParse(await readJsonBody(request));
    if (!body.success) return json({ ok: false, error: "A valid providerKey and connectionId are required." }, 400);
    const { connectionId, providerKey } = body.data;
    const refused = await admitConnectionTest(env, [
      JSON.stringify(["app", owner, selectedId]),
      JSON.stringify(["app", owner, selectedId, providerKey, connectionId]),
    ]);
    if (refused) return connectionTestResponse(refused);
    return connectionTestResponse(await testConnectorAccount(provider, { userId: owner, ...body.data }));
  }

  if (suffix === "/disconnect" && request.method === "POST") {
    const sameOrigin = requireSameOrigin(request);
    if (sameOrigin) return sameOrigin;
    const body = await readJsonBody(request);
    const providerKey = typeof body?.providerKey === "string" ? body.providerKey.trim() : "";
    if (!providerKey) return json({ ok: false, error: "providerKey is required." }, 400);
    try {
      await provider.disconnect({ userId: owner, providerKey, callbackOrigin: url.origin });
      return json({ ok: true, provider: selectedId, disconnected: providerKey });
    } catch (error) {
      return json(
        { ok: false, error: error instanceof Error ? error.message : "Disconnect failed." },
        503,
      );
    }
  }

  return json({ ok: false, error: "Integration provider route not found." }, 404);
}

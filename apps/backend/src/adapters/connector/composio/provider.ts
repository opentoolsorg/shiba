/* eslint-disable no-restricted-imports -- Adapter internals may use backend-local policies three directories below src/. */
import type {
  IntegrationProviderBeginConnectResponse,
  IntegrationProviderConnection,
  IntegrationProviderExecuteResponse,
  IntegrationProviderHealth,
  IntegrationProviderSetupState,
} from "@shiba/shared";
import { INTEGRATION_OUTCOME_UNKNOWN_CODE, integrationActionOperationTypeSchema, isTeamWorkspaceId } from "@shiba/shared";
import { z } from "zod";
import type { Env } from "../../../env.js";
import { assertActionArgumentsAllowed, assertActionInputAllowed, IntegrationActionInputPolicyError, requiresProtectedActionInput } from "../../../integrations/action-input-policy.js";
import { ConnectorProviderError, isProviderRefusal, type ConnectorErrorCode } from "../../../ports/connector/errors.js";
import type { ConnectorProvider } from "../../../ports/connector/provider.js";
import type {
  FetchImpl,
  IntegrationAction,
  IntegrationActionQuery,
  IntegrationCatalogPage,
  IntegrationCatalogQuery,
  IntegrationConnectContext,
  IntegrationExecuteContext,
} from "../../../ports/connector/types.js";

const toolkitSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  // v3.1 list rows may declare auth_schemes; single-toolkit detail rows use
  // composio_managed_auth_schemes plus auth_config_details[].mode instead.
  auth_schemes: z.array(z.string()).default([]),
  composio_managed_auth_schemes: z.array(z.string()).default([]),
  auth_config_details: z.array(z.object({ mode: z.string() }).loose()).default([]),
  meta: z.object({
    description: z.string().optional(),
    logo: z.string().url().optional(),
  }).partial().optional(),
});
const toolkitListSchema = z.object({
  items: z.array(toolkitSchema),
  next_cursor: z.string().nullable().optional(),
  total_items: z.number().int().nonnegative().optional(),
});
const connectionSchema = z.object({
  id: z.string().min(1),
  toolkit: z.object({ slug: z.string().min(1) }),
  auth_config: z.object({ id: z.string().min(1), auth_scheme: z.string(), is_disabled: z.boolean().optional() }),
  status: z.string(),
  alias: z.string().nullable().optional(),
  word_id: z.string().nullable().optional(),
  is_disabled: z.boolean().optional(),
  data: z.object({ displayName: z.string().optional() }).partial().optional(),
  state: z.object({ val: z.object({ displayName: z.string().optional() }).partial().optional() }).optional(),
});
const connectionListSchema = z.object({ items: z.array(connectionSchema), next_cursor: z.string().nullable().optional() });
const authConfigListSchema = z.object({
  items: z.array(z.object({
    id: z.string().min(1),
    auth_scheme: z.string(),
    is_composio_managed: z.boolean().optional(),
    status: z.string().optional(),
    toolkit: z.object({ slug: z.string().min(1) }).optional(),
  })),
});
const authLinkSchema = z.object({
  redirect_url: z.string().url(),
  link_token: z.string().min(1),
  expires_at: z.string().min(1),
  connected_account_id: z.string().min(1),
});
const deleteConnectedAccountSchema = z.object({ success: z.boolean(), revoke_job_id: z.string().optional() });
const toolSchema = z.object({
  slug: z.string().min(1),
  name: z.string(),
  description: z.string().optional(),
  toolkit: z.object({ slug: z.string().min(1) }),
  input_parameters: z.record(z.string(), z.unknown()).optional(),
});
const toolListSchema = z.object({ items: z.array(toolSchema), next_cursor: z.string().nullable().optional() });
const executionSchema = z.object({ successful: z.boolean(), data: z.unknown(), error: z.string().nullable().optional() });
const SERVICE = /^[A-Za-z0-9_-]{1,100}$/;
const DEFAULT_BASE_URL = "https://backend.composio.dev/api/v3.1";

async function fingerprint(parts: string[]): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parts)));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function composioUserId(userId: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`shiba:composio:user:v1:${userId}`));
  return `u_${Array.from(new Uint8Array(digest)).slice(0, 16).map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

async function composioWorkspaceUserId(workspaceId: string): Promise<string> {
  if (!isTeamWorkspaceId(workspaceId)) throw new ComposioConnectorError("Workspace scope is invalid.", 503, "forbidden");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`shiba:composio:workspace:v1:${workspaceId}`));
  return `w_${Array.from(new Uint8Array(digest)).slice(0, 16).map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function scopedUserId(userId: string, workspaceId?: string): Promise<string> {
  return workspaceId === undefined ? composioUserId(userId) : composioWorkspaceUserId(workspaceId);
}

const LEGACY_TOOLKIT_SLUGS: Record<string, string> = { meta: "metaads" };
function canonicalToolkitSlug(toolkitSlug: string): string {
  return LEGACY_TOOLKIT_SLUGS[toolkitSlug] ?? toolkitSlug;
}

function toolkitPrefix(toolkitSlug: string): string {
  return toolkitSlug.replace(/[^A-Za-z0-9]/g, "_").toUpperCase();
}

function wireToolSlug(toolkitSlug: string, composioSlug: string): string {
  const prefix = `${toolkitPrefix(toolkitSlug)}_`;
  const action = composioSlug.toUpperCase().startsWith(prefix) ? composioSlug.slice(prefix.length) : composioSlug;
  return `${toolkitSlug}.${action.toLowerCase()}`;
}

function composioToolSlug(toolkitSlug: string, slug: string): string {
  if (/^[A-Z0-9_]+$/.test(slug)) return slug;
  const action = slug.startsWith(`${toolkitSlug}.`) ? slug.slice(toolkitSlug.length + 1) : slug;
  return `${toolkitPrefix(toolkitSlug)}_${action.replace(/[^A-Za-z0-9]/g, "_").toUpperCase()}`;
}

function authTypes(authSchemes: readonly string[]): ("oauth2" | "api_key")[] {
  const normalized = new Set(authSchemes.map((scheme) => scheme.toUpperCase()));
  const result: ("oauth2" | "api_key")[] = [];
  if (normalized.has("OAUTH2") || normalized.has("OAUTH1") || normalized.has("DCR_OAUTH")) result.push("oauth2");
  if (normalized.has("API_KEY") || normalized.has("BASIC") || normalized.has("BEARER_TOKEN")) result.push("api_key");
  return result;
}

function toolkitAuthTypes(row: Pick<z.infer<typeof toolkitSchema>, "auth_schemes" | "composio_managed_auth_schemes" | "auth_config_details">): ("oauth2" | "api_key")[] {
  return authTypes([...row.auth_schemes, ...row.composio_managed_auth_schemes, ...row.auth_config_details.map((detail) => detail.mode)]);
}

export class ComposioConnectorError extends ConnectorProviderError {
  constructor(message: string, status = 503, code: ConnectorErrorCode = "unavailable", revocationJobId?: string, upstreamStatus?: number) {
    super(message, code, status, revocationJobId, upstreamStatus);
    this.name = "ComposioConnectorError";
  }
}

export class ComposioConnectorProvider implements ConnectorProvider {
  readonly adapterId = "composio" as const;
  readonly id = "composio" as const;
  private readonly env: Env;
  private readonly fetchImpl: FetchImpl;

  constructor(options: { env: Env; fetchImpl?: FetchImpl }) {
    this.env = options.env;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  get capabilities() {
    return { configured: Boolean(this.env.COMPOSIO_API_KEY?.trim()), authTypes: ["oauth2"] as const, actions: true };
  }

  private base(): string {
    const configured = this.env.COMPOSIO_API_BASE_URL?.trim() || DEFAULT_BASE_URL;
    let url: URL;
    try { url = new URL(configured); } catch { throw new ComposioConnectorError("COMPOSIO_API_BASE_URL is invalid.", 503, "not_configured"); }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(url.protocol === "http:" && local)) || url.username || url.password || url.hash) {
      throw new ComposioConnectorError("COMPOSIO_API_BASE_URL must be an HTTPS URL without credentials or fragment (HTTP is allowed on loopback).", 503, "not_configured");
    }
    return url.href.replace(/\/$/, "");
  }

  private token(): string {
    const token = this.env.COMPOSIO_API_KEY?.trim();
    if (!token) throw new ComposioConnectorError("Set COMPOSIO_API_KEY to enable Composio.", 503, "not_configured");
    return token;
  }

  private async request(path: string, init: RequestInit = {}): Promise<unknown> {
    const headers = new Headers(init.headers);
    headers.set("x-api-key", this.token());
    if (init.body) headers.set("content-type", "application/json");
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.base()}${path}`, {
        ...init,
        headers,
        redirect: "manual",
        signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(35_000)]) : AbortSignal.timeout(35_000),
      });
    } catch (error) {
      if (error instanceof ComposioConnectorError) throw error;
      if (init.signal?.aborted) throw new ComposioConnectorError("Composio request cancelled.", 503, "cancelled");
      throw new ComposioConnectorError("Could not reach Composio.");
    }
    if (!response.ok) {
      const code = response.status === 401 ? "auth_expired" : response.status === 403 ? "forbidden" : response.status === 429 ? "rate_limited" : "unavailable";
      throw new ComposioConnectorError(`Composio request failed (HTTP ${response.status}).`, 503, code, undefined, response.status);
    }
    try { return await response.json(); } catch { throw new ComposioConnectorError("Composio returned an invalid response."); }
  }

  private parse<T>(schema: z.ZodType<T>, data: unknown): T {
    const parsed = schema.safeParse(data);
    if (!parsed.success) throw new ComposioConnectorError("Composio returned an invalid response.");
    return parsed.data;
  }

  async health(): Promise<IntegrationProviderHealth> {
    const checkedAt = Date.now();
    if (!this.env.COMPOSIO_API_KEY?.trim()) return { provider: this.id, status: "unconfigured", checkedAt, message: "Set COMPOSIO_API_KEY." };
    try {
      this.parse(toolkitListSchema, await this.request("/toolkits?limit=1"));
      return { provider: this.id, status: "healthy", checkedAt, message: "Composio metadata access succeeded. App consent, live actions and employee grants require separate verification." };
    } catch (error) {
      return { provider: this.id, status: error instanceof ComposioConnectorError && error.code === "not_configured" ? "unconfigured" : "unavailable", checkedAt, message: "Composio health check failed." };
    }
  }

  private async authConfigFor(toolkitSlug: string) {
    const slug = canonicalToolkitSlug(toolkitSlug);
    const params = new URLSearchParams({ toolkit_slug: slug, limit: "20" });
    const configs = this.parse(authConfigListSchema, await this.request(`/auth_configs?${params}`)).items;
    return configs.filter((config) => config.toolkit?.slug === slug && config.status !== "DISABLED" && config.auth_scheme.toUpperCase().includes("OAUTH"))
      .sort((a, b) => Number(b.is_composio_managed === true) - Number(a.is_composio_managed === true))[0];
  }

  private async setupState(toolkitSlug: string, toolkitRow?: z.infer<typeof toolkitSchema>): Promise<IntegrationProviderSetupState> {
    const slug = canonicalToolkitSlug(toolkitSlug);
    const row = toolkitRow ?? this.parse(toolkitSchema, await this.request(`/toolkits/${encodeURIComponent(slug)}`));
    try {
      if (await this.authConfigFor(slug)) return "ready";
      return toolkitAuthTypes(row).includes("oauth2") ? "needs_configuration" : "unsupported";
    } catch { return "unverified"; }
  }

  private mapCatalogItem(row: z.infer<typeof toolkitSchema>, connections: Map<string, IntegrationProviderConnection>, setupState: IntegrationProviderSetupState) {
    const connection = connections.get(row.slug);
    const declared = toolkitAuthTypes(row);
    return {
      id: row.slug,
      providerKey: row.slug,
      name: row.name,
      description: row.meta?.description ?? "",
      ...(row.meta?.logo ? { logoUrl: row.meta.logo } : {}),
      isConnected: Boolean(connection?.executionReady),
      ...(connection ? { connectionId: connection.id } : {}),
      source: "composio" as const,
      connectable: declared.includes("oauth2"),
      setupState,
      authTypes: declared,
    };
  }

  async listCatalog(query: IntegrationCatalogQuery): Promise<IntegrationCatalogPage> {
    const connections = new Map((await this.listConnections({ userId: query.userId, ...(query.workspaceId !== undefined ? { workspaceId: query.workspaceId } : {}) })).map((row) => [row.providerKey, row]));
    const limit = Math.max(1, Math.min(50, Math.floor(query.limit) || 8));
    let rows: z.infer<typeof toolkitSchema>[];
    let nextCursor: string | null = null;
    let total: number | undefined;
    if (query.services) {
      const services = [...new Set(query.services.map(canonicalToolkitSlug))];
      rows = (await Promise.all(services.map(async (service) => {
        try { return this.parse(toolkitSchema, await this.request(`/toolkits/${encodeURIComponent(service)}`)); } catch { return null; }
      }))).filter((row) => row !== null);
      total = rows.length;
    } else {
      const params = new URLSearchParams({ limit: String(limit), sort_by: "alphabetically" });
      if (query.query?.trim()) params.set("search", query.query.trim());
      if (query.cursor) params.set("cursor", query.cursor);
      const page = this.parse(toolkitListSchema, await this.request(`/toolkits?${params}`));
      rows = page.items;
      nextCursor = page.next_cursor ?? null;
      total = page.total_items;
    }
    const search = query.query?.trim().toLowerCase() ?? "";
    if (query.services && search) rows = rows.filter((row) => `${row.slug} ${row.name} ${row.meta?.description ?? ""}`.toLowerCase().includes(search));
    const setupEntries = await Promise.all(rows.map(async (row) => [row.slug, await this.setupState(row.slug, row)] as const));
    const setup = new Map(setupEntries);
    const readinessFiltered = query.readiness ? rows.filter((row) => setup.get(row.slug) === query.readiness) : rows;
    const items = readinessFiltered.slice(0, limit).map((row) => this.mapCatalogItem(row, connections, setup.get(row.slug) ?? "unverified"));
    return { items, nextCursor: query.services ? null : nextCursor, hasMore: query.services ? readinessFiltered.length > items.length : Boolean(nextCursor), ...(total !== undefined ? { total } : {}) };
  }

  private async ownedConnectionRows(userId: string, workspaceId?: string) {
    const externalUserId = await scopedUserId(userId, workspaceId);
    const rows: z.infer<typeof connectionSchema>[] = [];
    const seenCursors = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < 20; page += 1) {
      const params = new URLSearchParams({ limit: "100" });
      params.append("user_ids", externalUserId);
      if (cursor) {
        if (seenCursors.has(cursor)) throw new ComposioConnectorError("Composio returned a repeated connection pagination cursor.");
        seenCursors.add(cursor);
        params.set("cursor", cursor);
      }
      const result = this.parse(connectionListSchema, await this.request(`/connected_accounts?${params}`));
      rows.push(...result.items);
      if (result.next_cursor === "") throw new ComposioConnectorError("Composio returned a malformed empty connection pagination cursor.");
      cursor = result.next_cursor ?? null;
      if (!cursor) return rows;
      if (cursor.length > 2048 || rows.length > 2000) throw new ComposioConnectorError("Composio returned an invalid connection pagination cursor.");
    }
    throw new ComposioConnectorError("Composio connection pagination did not terminate safely.");
  }

  private async mapConnection(row: z.infer<typeof connectionSchema>, externalUserId: string): Promise<IntegrationProviderConnection> {
    const active = row.status === "ACTIVE" && row.is_disabled !== true && row.auth_config.is_disabled !== true;
    const fingerprintSource = [externalUserId, row.toolkit.slug, row.id, row.auth_config.id];
    return {
      id: `cmp_${await fingerprint(fingerprintSource)}`,
      provider: this.id,
      providerKey: row.toolkit.slug,
      identityLabel: row.data?.displayName ?? row.state?.val?.displayName ?? row.alias ?? row.word_id ?? null,
      authorizationFingerprint: await fingerprint(fingerprintSource),
      executionReady: active,
      connectionState: active ? "active" : row.status === "EXPIRED" ? "reauth_required" : "unavailable",
      ...(!active ? { unavailableReason: "Account authorization is unavailable. Reconnect to restore access; the existing account is preserved until new consent succeeds." } : {}),
    };
  }

  async listConnections(args: { userId: string; includeUnavailable?: boolean; workspaceId?: string }): Promise<IntegrationProviderConnection[]> {
    const externalUserId = await scopedUserId(args.userId, args.workspaceId);
    const rows = await this.ownedConnectionRows(args.userId, args.workspaceId);
    const mapped = await Promise.all(rows.map((row) => this.mapConnection(row, externalUserId)));
    return mapped.filter((row) => args.includeUnavailable || row.executionReady);
  }

  async beginConnect(context: IntegrationConnectContext): Promise<IntegrationProviderBeginConnectResponse> {
    try {
      const providerKey = canonicalToolkitSlug(context.providerKey);
      if (!SERVICE.test(providerKey)) return { ok: false, provider: this.id, error: "Unsupported provider identifier." };
      const existing = await this.listConnections({ userId: context.userId, includeUnavailable: true, ...(context.workspaceId !== undefined ? { workspaceId: context.workspaceId } : {}) });
      const owned = existing.filter((row) => row.providerKey === providerKey);
      const replaceable = context.replaceUnavailable === true && owned.every((row) => !row.executionReady);
      if (owned.length && !replaceable) return { ok: false, provider: this.id, error: context.replaceUnavailable ? "Only an expired or unavailable account can be reconnected. Disconnect the active account explicitly first." : "Disconnect the existing owned account before starting a new connection. Existing consent cannot confirm a new sign-in." };
      const authConfig = await this.authConfigFor(providerKey);
      if (!authConfig) return { ok: false, provider: this.id, error: "Configure this provider's OAuth application in Composio before connecting an account." };
      const externalUserId = await scopedUserId(context.userId, context.workspaceId);
      const callback = new URL("/api/integrations/provider/callback", context.callbackOrigin);
      const result = this.parse(authLinkSchema, await this.request("/connected_accounts/link", {
        method: "POST",
        body: JSON.stringify({ auth_config_id: authConfig.id, user_id: externalUserId, callback_url: callback.href }),
      }));
      const url = new URL(result.redirect_url);
      if (url.protocol !== "https:" || url.username || url.password) throw new ComposioConnectorError("Composio returned an invalid authorization URL.");
      const authorizationFingerprint = await fingerprint([externalUserId, providerKey, result.connected_account_id, authConfig.id]);
      return { ok: true, provider: this.id, redirectUrl: url.href, connectionId: `cmp_${authorizationFingerprint}`, authorizationFingerprint };
    } catch (error) {
      return { ok: false, provider: this.id, error: error instanceof ComposioConnectorError ? error.message : "Composio connection failed." };
    }
  }

  async disconnect(context: IntegrationConnectContext): Promise<void> {
    const providerKey = canonicalToolkitSlug(context.providerKey);
    const rows = (await this.ownedConnectionRows(context.userId, context.workspaceId)).filter((row) => row.toolkit.slug === providerKey);
    await Promise.all(rows.map(async (row) => {
      const result = this.parse(deleteConnectedAccountSchema, await this.request(`/connected_accounts/${encodeURIComponent(row.id)}?revoke_on_delete=true`, { method: "DELETE" }));
      if (!result.success) throw new ComposioConnectorError("Composio did not confirm connected-account revocation.");
      if (result.revoke_job_id) throw new ComposioConnectorError(`Composio account deletion started, but upstream credential revocation is still in progress (revocation job ${result.revoke_job_id}).`, 503, "revocation_pending", result.revoke_job_id);
      throw new ComposioConnectorError("Composio account deletion completed, but upstream credential revocation could not be confirmed.", 503, "revocation_pending");
    }));
  }

  private mapAction(toolkitSlug: string, row: z.infer<typeof toolSchema>): IntegrationAction {
    return {
      id: wireToolSlug(toolkitSlug, row.slug),
      service: toolkitSlug,
      name: row.name,
      ...(row.description ? { description: row.description } : {}),
      ...(row.input_parameters ? { inputSchema: row.input_parameters } : {}),
      operationType: integrationActionOperationTypeSchema.catch("unclassified").parse(undefined),
    };
  }

  async searchActions(query: IntegrationActionQuery): Promise<IntegrationAction[]> {
    const toolkitSlug = canonicalToolkitSlug(query.toolkitSlug);
    const limit = Math.max(1, Math.min(50, Math.floor(query.limit)));
    let rows: z.infer<typeof toolSchema>[];
    if (query.actionId) {
      rows = [this.parse(toolSchema, await this.request(`/tools/${encodeURIComponent(composioToolSlug(toolkitSlug, query.actionId))}`))];
    } else {
      const params = new URLSearchParams({ toolkit_slug: toolkitSlug, limit: String(limit) });
      if (query.query?.trim()) params.set("query", query.query.trim());
      rows = this.parse(toolListSchema, await this.request(`/tools?${params}`)).items;
    }
    const selected = rows.filter((row) => row.toolkit.slug === toolkitSlug).map((row) => this.mapAction(toolkitSlug, row)).filter((action) => !query.actionId || action.id === query.actionId);
    if (query.actionId) selected.forEach((action) => assertActionInputAllowed(action));
    return selected.filter((action) => !requiresProtectedActionInput(action));
  }

  async executeTool(context: IntegrationExecuteContext): Promise<IntegrationProviderExecuteResponse> {
    let dispatchStarted = false;
    try {
      const assertSendCurrent = () => {
        context.signal?.throwIfAborted();
        if (context.approvedUntil !== undefined && (!Number.isSafeInteger(context.approvedUntil) || Date.now() >= context.approvedUntil)) throw new ComposioConnectorError("App action consent expired. Request a new human approval before retrying.");
      };
      assertSendCurrent();
      assertActionArgumentsAllowed(context.toolkitSlug ?? "", context.arguments, context.toolSlug);
      if (!context.toolkitSlug || !context.approvedConnectionId) return { ok: false, status: "failed", error: "A current employee-approved app connection is required." };
      const toolkitSlug = canonicalToolkitSlug(context.toolkitSlug);
      const externalUserId = await scopedUserId(context.userId, context.workspaceId);
      const rows = await this.ownedConnectionRows(context.userId, context.workspaceId);
      let selected: z.infer<typeof connectionSchema> | undefined;
      for (const row of rows) {
        if (row.toolkit.slug !== toolkitSlug || row.status !== "ACTIVE" || row.is_disabled === true || row.auth_config.is_disabled === true) continue;
        const id = `cmp_${await fingerprint([externalUserId, row.toolkit.slug, row.id, row.auth_config.id])}`;
        if (id === context.approvedConnectionId) selected = row;
      }
      if (!selected) return { ok: false, status: "failed", error: "The approved app consent generation is unavailable or changed. Review the current connection and employee grant again." };
      const path = `/tools/execute/${encodeURIComponent(composioToolSlug(toolkitSlug, context.toolSlug))}`;
      const body = JSON.stringify({ connected_account_id: selected.id, user_id: externalUserId, arguments: context.arguments, version: "latest" });
      await context.beforeDispatch?.();
      assertSendCurrent();
      dispatchStarted = true;
      const result = this.parse(executionSchema, await this.request(path, {
        method: "POST",
        body,
        ...(context.signal ? { signal: context.signal } : {}),
      }));
      if (!result.successful) return { ok: false, status: "failed", error: result.error ?? "Composio action failed." };
      return { ok: true, status: "completed", output: result.data };
    } catch (error) {
      const refused = dispatchStarted && isProviderRefusal(error);
      const cancelled = !refused && (context.signal?.aborted === true || (error instanceof ComposioConnectorError && error.code === "cancelled"));
      return {
        ok: false,
        status: cancelled ? "cancelled" as const : "failed" as const,
        ...(dispatchStarted && !refused ? { code: INTEGRATION_OUTCOME_UNKNOWN_CODE } : cancelled ? { code: "cancelled" as const } : {}),
        ...(cancelled ? { error: dispatchStarted ? "Composio action cancelled after dispatch; outcome is unknown." : "Composio action cancelled before dispatch; no external effect was possible.", cancelledBeforeDispatch: !dispatchStarted } : { error: error instanceof ComposioConnectorError || error instanceof IntegrationActionInputPolicyError ? error.message : "Composio action failed." }),
      };
    }
  }
}

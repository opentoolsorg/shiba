/* eslint-disable no-restricted-imports -- Adapter internals may use backend-local policies three directories below src/. */
import type {
  IntegrationProviderBeginConnectResponse,
  IntegrationProviderCatalogItem,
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

/** Drops malformed rows, so one bad upstream row cannot fail a whole list. */
function validRows<T>(schema: z.ZodType<T>) {
  return z.array(z.unknown()).transform((rows) => rows.flatMap((row) => {
    const parsed = schema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  }));
}

/** Category ids reach a query string, so only plain ones are shown or sent. */
const CATEGORY = /^[A-Za-z0-9 &_./-]{1,80}$/;
const MAX_CATEGORIES = 6;
const categorySchema = z.object({ id: z.string().regex(CATEGORY), name: z.string().min(1) });
const toolkitSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  // v3.1 list rows may declare auth_schemes; single-toolkit detail rows use
  // composio_managed_auth_schemes plus auth_config_details[].mode instead.
  auth_schemes: z.array(z.string()).default([]),
  composio_managed_auth_schemes: z.array(z.string()).default([]),
  auth_config_details: z.array(z.object({ mode: z.string() }).loose()).default([]),
  meta: z.object({
    description: z.string().optional().catch(undefined),
    logo: z.string().url().optional().catch(undefined),
    categories: validRows(categorySchema).optional().catch(undefined),
  }).partial().optional(),
});
type ToolkitRow = z.infer<typeof toolkitSchema>;
const toolkitListSchema = z.object({
  items: validRows(toolkitSchema),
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
const authConfigSchema = z.object({
  id: z.string().min(1),
  // Kept when a field is missing: dropping a disabled row would hide the operator's off switch.
  auth_scheme: z.string().nullish().transform((scheme) => scheme ?? ""),
  is_composio_managed: z.boolean().nullish(),
  status: z.string().nullish(),
  toolkit: z.object({ slug: z.string().min(1) }),
});
type AuthConfig = z.infer<typeof authConfigSchema>;
const authConfigListSchema = z.object({ items: validRows(authConfigSchema), next_cursor: z.string().nullable().optional() });
const AUTH_CONFIG_PAGES = 5;
/** How long one Worker reuses a list that is the same for every person. */
const TOOLKIT_PAGE_TTL_MS = 10 * 60_000;
const AUTH_CONFIGS_TTL_MS = 60_000;
const createdAuthConfigSchema = z.object({
  toolkit: z.object({ slug: z.string().min(1) }),
  auth_config: z.object({ id: z.string().min(1), auth_scheme: z.string() }),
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

function declaredSchemes(row: ToolkitRow): string[] {
  return [...row.auth_schemes, ...row.composio_managed_auth_schemes, ...row.auth_config_details.map((detail) => detail.mode)];
}

const isOauthScheme = (scheme: string) => scheme.toUpperCase().includes("OAUTH");
const isApiKeyScheme = (scheme: string) => scheme.toUpperCase() === "API_KEY";

type ConnectMethod = NonNullable<IntegrationProviderCatalogItem["connectMethod"]>;
/** Without a `configId`, the first connect creates the auth config. */
interface ConnectWay { method: ConnectMethod; configId?: string }

/**
 * The one way a person connects a toolkit now. The catalog and beginConnect
 * share it, so the page never offers a way that connecting would not use.
 * Order: the operator's own OAuth app, Composio's shared app, then an API key.
 */
function connectWay(configs: readonly AuthConfig[], row?: ToolkitRow): ConnectWay | undefined {
  const enabled = configs.filter((config) => config.status?.toUpperCase() !== "DISABLED");
  const [oauth] = enabled.filter((config) => isOauthScheme(config.auth_scheme))
    .sort((a, b) => Number(a.is_composio_managed === true) - Number(b.is_composio_managed === true));
  if (oauth) return { method: "oauth", configId: oauth.id };
  // A disabled config is the operator's off switch. Do not create one around it.
  const mayCreate = enabled.length === configs.length;
  if (mayCreate && row?.composio_managed_auth_schemes.some(isOauthScheme)) return { method: "oauth" };
  const apiKey = enabled.find((config) => isApiKeyScheme(config.auth_scheme));
  if (apiKey) return { method: "api_key", configId: apiKey.id };
  if (mayCreate && row && declaredSchemes(row).some(isApiKeyScheme)) return { method: "api_key" };
  return undefined;
}

interface ToolkitSetup { state: IntegrationProviderSetupState; method?: ConnectMethod; hasConfig?: boolean }

function toolkitSetup(row: ToolkitRow, configs: readonly AuthConfig[]): ToolkitSetup {
  const way = connectWay(configs, row);
  if (way) return { state: "ready", method: way.method, hasConfig: way.configId !== undefined };
  // No-auth and Basic-only toolkits land on unsupported: actions need a connected account.
  return { state: declaredSchemes(row).some((scheme) => isOauthScheme(scheme) || isApiKeyScheme(scheme)) ? "needs_configuration" : "unsupported" };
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
  /** App lists and auth configs of this deployment's key. Never put a person's accounts here. */
  private readonly shared = new Map<string, { value: unknown; until: number }>();

  constructor(options: { env: Env; fetchImpl?: FetchImpl }) {
    this.env = options.env;
    // Workers refuse the global fetch when it is called as a method of another object.
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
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

  /** A failed read is never kept, so the next one can show a repaired service. */
  private async reuse<T>(key: string, ttlMs: number, read: () => Promise<T>): Promise<T> {
    const kept = this.shared.get(key);
    if (kept && kept.until > Date.now()) return kept.value as T;
    const value = await read();
    this.shared.set(key, { value, until: Date.now() + ttlMs });
    return value;
  }

  /** Reads auth configs by toolkit. `complete` is false when the page cap stopped the read. */
  private async authConfigs(toolkitSlug?: string): Promise<{ bySlug: Map<string, AuthConfig[]>; complete: boolean }> {
    const bySlug = new Map<string, AuthConfig[]>();
    const seenCursors = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < AUTH_CONFIG_PAGES; page += 1) {
      const params = new URLSearchParams({ limit: "100", show_disabled: "true" });
      if (toolkitSlug) params.set("toolkit_slug", toolkitSlug);
      if (cursor) params.set("cursor", cursor);
      const result = this.parse(authConfigListSchema, await this.request(`/auth_configs?${params}`));
      for (const config of result.items) bySlug.set(config.toolkit.slug, [...(bySlug.get(config.toolkit.slug) ?? []), config]);
      cursor = result.next_cursor ?? null;
      if (cursor === null) return { bySlug, complete: true };
      if (cursor === "" || cursor.length > 2048 || seenCursors.has(cursor)) throw new ComposioConnectorError("Composio returned an invalid auth config pagination cursor.");
      seenCursors.add(cursor);
    }
    return { bySlug, complete: false };
  }

  private async toolkit(slug: string): Promise<ToolkitRow> {
    return this.parse(toolkitSchema, await this.request(`/toolkits/${encodeURIComponent(slug)}`));
  }

  /** Setup for one catalog page from one auth-config read, to stay inside the Workers subrequest limit. */
  private async setupFor(rows: readonly ToolkitRow[], read: Awaited<ReturnType<typeof this.authConfigs>> | null): Promise<Map<string, ToolkitSetup>> {
    if (!read) return new Map();
    return new Map(await Promise.all(rows.map(async (row) => {
      const setup = toolkitSetup(row, read.bySlug.get(row.slug) ?? []);
      // Past the page cap, an unseen or disabled config could still change this answer.
      const settled = read.complete || (setup.method === "oauth" && setup.hasConfig) || setup.state === "unsupported";
      if (settled) return [row.slug, setup] as const;
      try {
        return [row.slug, toolkitSetup(row, (await this.authConfigs(row.slug)).bySlug.get(row.slug) ?? [])] as const;
      } catch { return [row.slug, { state: "unverified" }] as const; }
    })));
  }

  private mapCatalogItem(row: ToolkitRow, connections: Map<string, IntegrationProviderConnection>, setup: ToolkitSetup) {
    const connection = connections.get(row.slug);
    const declared = authTypes(declaredSchemes(row));
    const categories = row.meta?.categories?.slice(0, MAX_CATEGORIES);
    return {
      id: row.slug,
      providerKey: row.slug,
      name: row.name,
      description: row.meta?.description ?? "",
      ...(row.meta?.logo ? { logoUrl: row.meta.logo } : {}),
      isConnected: Boolean(connection?.executionReady),
      ...(connection ? { connectionId: connection.id } : {}),
      source: "composio" as const,
      // Unverified means the setup read failed; beginConnect checks again.
      connectable: setup.state === "ready" || (setup.state === "unverified" && declaredSchemes(row).some((scheme) => isOauthScheme(scheme) || isApiKeyScheme(scheme))),
      setupState: setup.state,
      authTypes: declared,
      ...(setup.method ? { connectMethod: setup.method } : {}),
      ...(categories?.length ? { categories } : {}),
    };
  }

  /** One page of the app list. Only the first page without a search is reused, so the kept lists stay few. */
  private async toolkitPage(query: IntegrationCatalogQuery, limit: number, category?: string): Promise<z.infer<typeof toolkitListSchema>> {
    const text = query.query?.trim();
    const params = new URLSearchParams({ limit: String(limit), sort_by: text ? "alphabetically" : "usage" });
    if (text) params.set("search", text);
    if (category) params.set("category", category);
    if (query.cursor) params.set("cursor", query.cursor);
    const read = async () => this.parse(toolkitListSchema, await this.request(`/toolkits?${params}`));
    return text || category || query.cursor ? read() : this.reuse(`toolkits?${params}`, TOOLKIT_PAGE_TTL_MS, read);
  }

  async listCatalog(query: IntegrationCatalogQuery): Promise<IntegrationCatalogPage> {
    const limit = Math.max(1, Math.min(50, Math.floor(query.limit) || 8));
    const category = query.category && CATEGORY.test(query.category) ? query.category : undefined;
    const services = query.services && [...new Set(query.services.map(canonicalToolkitSlug))];
    // The three reads do not need each other, so the page waits for the slowest one and not for their sum.
    const configs = this.reuse("auth_configs", AUTH_CONFIGS_TTL_MS, () => this.authConfigs()).catch(() => null);
    const [accounts, page] = await Promise.all([
      this.listConnections({ userId: query.userId, ...(query.workspaceId !== undefined ? { workspaceId: query.workspaceId } : {}) }),
      services
        ? Promise.all(services.map((service) => this.toolkit(service).catch(() => null))).then((found) => {
          const items = found.filter((row) => row !== null);
          return { items, next_cursor: null, total_items: items.length };
        })
        : this.toolkitPage(query, limit, category),
    ]);
    const connections = new Map(accounts.map((row) => [row.providerKey, row]));
    const nextCursor = page.next_cursor ?? null, total = page.total_items;
    let rows: ToolkitRow[] = page.items;
    const search = query.query?.trim().toLowerCase() ?? "";
    if (services && search) rows = rows.filter((row) => `${row.slug} ${row.name} ${row.meta?.description ?? ""}`.toLowerCase().includes(search));
    if (services && category) rows = rows.filter((row) => row.meta?.categories?.some((item) => item.id === category));
    // A search that finds nothing does not wait for the setup state.
    const setups = await this.setupFor(rows, rows.length ? await configs : null);
    const setupOf = (row: ToolkitRow): ToolkitSetup => setups.get(row.slug) ?? { state: "unverified" };
    const readinessFiltered = query.readiness ? rows.filter((row) => setupOf(row).state === query.readiness) : rows;
    const items = readinessFiltered.slice(0, limit).map((row) => this.mapCatalogItem(row, connections, setupOf(row)));
    return { items, nextCursor, hasMore: services ? readinessFiltered.length > items.length : Boolean(nextCursor), ...(total !== undefined ? { total } : {}) };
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

  /**
   * Creates the missing auth config on a first connect. Two people connecting at
   * once may each create one. That is harmless: both work, and every account
   * stays bound to the config it was linked with.
   */
  private async createAuthConfig(slug: string, method: ConnectMethod): Promise<string> {
    const authConfig = method === "oauth"
      ? { type: "use_composio_managed_auth", credentials: {} }
      // Empty credentials: each person enters their own key on Composio's page.
      : { type: "use_custom_auth", auth_scheme: "API_KEY", name: `${slug} API key`, credentials: {} };
    try {
      const created = this.parse(createdAuthConfigSchema, await this.request("/auth_configs", {
        method: "POST",
        body: JSON.stringify({ toolkit: { slug }, auth_config: authConfig }),
      }));
      this.shared.delete("auth_configs");
      const expected = method === "oauth" ? isOauthScheme : isApiKeyScheme;
      if (created.toolkit.slug !== slug || !expected(created.auth_config.auth_scheme)) throw new ComposioConnectorError("Composio returned an invalid response.");
      return created.auth_config.id;
    } catch (error) {
      throw new ComposioConnectorError("Shiba could not set up this app in Composio. Try again in a moment.", 503, error instanceof ComposioConnectorError ? error.code : "unavailable");
    }
  }

  /** The auth config a new connection uses. Existing accounts keep their own. */
  private async authConfigIdFor(slug: string): Promise<string | undefined> {
    const configs = (await this.authConfigs(slug)).bySlug.get(slug) ?? [];
    let way = connectWay(configs);
    // Only an existing OAuth config settles the choice without the toolkit's own declaration.
    if (way?.method !== "oauth") way = connectWay(configs, await this.toolkit(slug));
    return way && (way.configId ?? await this.createAuthConfig(slug, way.method));
  }

  async beginConnect(context: IntegrationConnectContext): Promise<IntegrationProviderBeginConnectResponse> {
    try {
      const providerKey = canonicalToolkitSlug(context.providerKey);
      if (!SERVICE.test(providerKey)) return { ok: false, provider: this.id, error: "Unsupported provider identifier." };
      const existing = await this.listConnections({ userId: context.userId, includeUnavailable: true, ...(context.workspaceId !== undefined ? { workspaceId: context.workspaceId } : {}) });
      const owned = existing.filter((row) => row.providerKey === providerKey);
      const replaceable = context.replaceUnavailable === true && owned.every((row) => !row.executionReady);
      if (owned.length && !replaceable) return { ok: false, provider: this.id, error: context.replaceUnavailable ? "Only an expired or unavailable account can be reconnected. Disconnect the active account explicitly first." : "Disconnect the existing owned account before starting a new connection. Existing consent cannot confirm a new sign-in." };
      const authConfigId = await this.authConfigIdFor(providerKey);
      if (!authConfigId) return { ok: false, provider: this.id, error: "This app is not ready to connect. An administrator needs to set it up in Composio first." };
      const externalUserId = await scopedUserId(context.userId, context.workspaceId);
      const callback = new URL("/api/integrations/provider/callback", context.callbackOrigin);
      const result = this.parse(authLinkSchema, await this.request("/connected_accounts/link", {
        method: "POST",
        body: JSON.stringify({ auth_config_id: authConfigId, user_id: externalUserId, callback_url: callback.href }),
      }));
      const url = new URL(result.redirect_url);
      if (url.protocol !== "https:" || url.username || url.password) throw new ComposioConnectorError("Composio returned an invalid authorization URL.");
      const authorizationFingerprint = await fingerprint([externalUserId, providerKey, result.connected_account_id, authConfigId]);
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

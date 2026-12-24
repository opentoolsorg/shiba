import { sanitizeErrorText } from "./errors.ts";

export interface CloudflareApiOptions {
  baseUrl: string;
  getAccessToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
}

interface CloudflareEnvelope {
  result?: unknown;
  result_info?: Record<string, unknown>;
  success?: boolean;
  errors?: Array<{ code?: unknown; message?: unknown }>;
  messages?: unknown;
}

export class CloudflareApiError extends Error {
  readonly status: number;
  readonly codes: number[];
  readonly retryable: boolean;

  constructor(method: string, path: string, status: number, codes: number[], detail: string) {
    super(
      `Cloudflare API ${method} ${path} failed with HTTP ${status}${codes.length ? ` (${codes.join(", ")})` : ""}${detail ? `: ${detail}` : ""}`,
    );
    this.name = "CloudflareApiError";
    this.status = status;
    this.codes = codes;
    this.retryable =
      status === 0 ||
      status === 408 ||
      status === 409 ||
      status === 425 ||
      status === 429 ||
      status >= 500;
  }
}

function joinedPath(
  baseUrl: string,
  path: string,
  query?: Record<string, string | number | undefined>,
): string {
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const url = new URL(path.replace(/^\/+/, ""), base);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  return url.toString();
}

export class CloudflareApi {
  readonly baseUrl: string;
  readonly #getAccessToken: () => Promise<string>;
  readonly #fetchImpl: typeof fetch;

  constructor(options: CloudflareApiOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/u, "");
    this.#getAccessToken = options.getAccessToken;
    this.#fetchImpl = options.fetchImpl ?? fetch;
  }

  async requestRaw(
    method: string,
    path: string,
    input: {
      json?: unknown;
      body?: BodyInit;
      query?: Record<string, string | number | undefined>;
      headers?: HeadersInit;
    } = {},
  ): Promise<{ result: unknown; resultInfo: Record<string, unknown> | undefined }> {
    const token = await this.#getAccessToken();
    const headers = new Headers(input.headers);
    headers.set("Accept", "application/json");
    headers.set("Authorization", `Bearer ${token}`);
    headers.set("User-Agent", "shiba-installer/0.1");
    let body = input.body;
    if (input.json !== undefined) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(input.json);
    }
    let response: Response;
    try {
      response = await this.#fetchImpl(joinedPath(this.baseUrl, path, input.query), {
        method,
        headers,
        ...(body !== undefined ? { body } : {}),
      });
    } catch (error) {
      throw new CloudflareApiError(method, path, 0, [], sanitizeErrorText(error));
    }
    const text = await response.text();
    let payload: CloudflareEnvelope = {};
    if (text) {
      try {
        payload = JSON.parse(text) as CloudflareEnvelope;
      } catch {
        payload = { errors: [{ message: text.slice(0, 240) }] };
      }
    }
    const errors = Array.isArray(payload.errors) ? payload.errors : [];
    const codes = errors.map((error) => Number(error.code)).filter((code) => Number.isFinite(code));
    const detail = sanitizeErrorText(
      errors
        .map(
          (error) =>
            `${typeof error.code === "number" ? `${error.code}: ` : ""}${typeof error.message === "string" ? error.message : ""}`,
        )
        .filter(Boolean)
        .join("; "),
    );
    if (!response.ok || payload.success === false) {
      throw new CloudflareApiError(method, path, response.status, codes, detail);
    }
    return { result: payload.result, resultInfo: payload.result_info };
  }

  async request(
    method: string,
    path: string,
    input?: {
      json?: unknown;
      body?: BodyInit;
      query?: Record<string, string | number | undefined>;
      headers?: HeadersInit;
    },
  ): Promise<any> {
    return (await this.requestRaw(method, path, input)).result;
  }

  async requestOptional(
    method: string,
    path: string,
    input?: { json?: unknown; query?: Record<string, string | number | undefined> },
  ): Promise<any | null> {
    try {
      return await this.request(method, path, input);
    } catch (error) {
      if (error instanceof CloudflareApiError && error.status === 404) return null;
      throw error;
    }
  }

  async listAll(
    path: string,
    query: Record<string, string | number | undefined> = {},
  ): Promise<any[]> {
    const items: any[] = [];
    let page = 1;
    let cursor: string | undefined;
    for (let iteration = 0; iteration < 100; iteration += 1) {
      const raw = await this.requestRaw("GET", path, {
        query: { ...query, per_page: 100, ...(cursor ? { cursor } : { page }) },
      });
      const result = raw.result;
      const pageItems = Array.isArray(result)
        ? result
        : Array.isArray((result as { buckets?: unknown[] } | null)?.buckets)
          ? (result as { buckets: unknown[] }).buckets
          : [];
      items.push(...pageItems);
      const info = raw.resultInfo ?? {};
      const nextCursor = typeof info.cursor === "string" && info.cursor ? info.cursor : undefined;
      if (nextCursor && nextCursor !== cursor) {
        cursor = nextCursor;
        continue;
      }
      // Some lists report only the number of rows, such as KV namespaces.
      const totalPages = Number(info.total_pages ?? Math.ceil(Number(info.total_count) / Number(info.per_page)));
      if (Number.isFinite(totalPages) && totalPages > page) {
        page += 1;
        cursor = undefined;
        continue;
      }
      break;
    }
    return items;
  }

  listAccounts(): Promise<any[]> {
    return this.listAll("/accounts");
  }

  getAccount(accountId: string): Promise<any> {
    return this.request("GET", `/accounts/${encodeURIComponent(accountId)}`);
  }

  getGateway(accountId: string, id: string): Promise<any | null> {
    return this.requestOptional(
      "GET",
      `/accounts/${accountId}/ai-gateway/gateways/${encodeURIComponent(id)}`,
    );
  }

  createGateway(accountId: string, body: Record<string, unknown>): Promise<any> {
    return this.request("POST", `/accounts/${accountId}/ai-gateway/gateways`, { json: body });
  }

  updateGateway(accountId: string, id: string, body: Record<string, unknown>): Promise<any> {
    return this.request(
      "PUT",
      `/accounts/${accountId}/ai-gateway/gateways/${encodeURIComponent(id)}`,
      { json: body },
    );
  }

  listKvNamespaces(accountId: string): Promise<any[]> {
    return this.listAll(`/accounts/${accountId}/storage/kv/namespaces`);
  }

  createKvNamespace(accountId: string, title: string): Promise<any> {
    return this.request("POST", `/accounts/${accountId}/storage/kv/namespaces`, {
      json: { title },
    });
  }

  listD1Databases(accountId: string): Promise<any[]> {
    return this.listAll(`/accounts/${accountId}/d1/database`);
  }

  createD1Database(accountId: string, name: string): Promise<any> {
    return this.request("POST", `/accounts/${accountId}/d1/database`, { json: { name } });
  }

  listR2Buckets(accountId: string): Promise<any[]> {
    return this.listAll(`/accounts/${accountId}/r2/buckets`);
  }

  createR2Bucket(accountId: string, name: string): Promise<any> {
    return this.request("POST", `/accounts/${accountId}/r2/buckets`, { json: { name } });
  }

  getVectorizeIndex(accountId: string, name: string): Promise<any | null> {
    return this.requestOptional(
      "GET",
      `/accounts/${accountId}/vectorize/v2/indexes/${encodeURIComponent(name)}`,
    );
  }

  createVectorizeIndex(
    accountId: string,
    name: string,
    dimensions: number,
    metric: string,
  ): Promise<any> {
    return this.request("POST", `/accounts/${accountId}/vectorize/v2/indexes`, {
      json: { name, config: { dimensions, metric } },
    });
  }

  async listVectorizeMetadataIndexes(accountId: string, indexName: string): Promise<any[]> {
    const result = await this.request(
      "GET",
      `/accounts/${accountId}/vectorize/v2/indexes/${encodeURIComponent(indexName)}/metadata_index/list`,
    );
    return Array.isArray(result?.metadataIndexes) ? result.metadataIndexes : [];
  }

  createVectorizeMetadataIndex(
    accountId: string,
    indexName: string,
    propertyName: string,
    indexType: string,
  ): Promise<any> {
    return this.request(
      "POST",
      `/accounts/${accountId}/vectorize/v2/indexes/${encodeURIComponent(indexName)}/metadata_index/create`,
      {
        json: { propertyName, indexType },
      },
    );
  }

  listQueues(accountId: string): Promise<any[]> {
    return this.listAll(`/accounts/${accountId}/queues`);
  }

  createQueue(accountId: string, queueName: string): Promise<any> {
    return this.request("POST", `/accounts/${accountId}/queues`, {
      json: { queue_name: queueName },
    });
  }

  listQueueConsumers(accountId: string, queueId: string): Promise<any[]> {
    return this.listAll(`/accounts/${accountId}/queues/${encodeURIComponent(queueId)}/consumers`);
  }

  createQueueConsumer(
    accountId: string,
    queueId: string,
    body: Record<string, unknown>,
  ): Promise<any> {
    return this.request(
      "POST",
      `/accounts/${accountId}/queues/${encodeURIComponent(queueId)}/consumers`,
      { json: body },
    );
  }

  updateQueueConsumer(
    accountId: string,
    queueId: string,
    consumerId: string,
    body: Record<string, unknown>,
  ): Promise<any> {
    return this.request(
      "PUT",
      `/accounts/${accountId}/queues/${encodeURIComponent(queueId)}/consumers/${encodeURIComponent(consumerId)}`,
      { json: body },
    );
  }

  listAccessApps(accountId: string, name?: string): Promise<any[]> {
    return this.listAll(`/accounts/${accountId}/access/apps`, name ? { name } : {});
  }

  getAccessApp(accountId: string, appId: string): Promise<any | null> {
    return this.requestOptional(
      "GET",
      `/accounts/${accountId}/access/apps/${encodeURIComponent(appId)}`,
    );
  }

  createAccessApp(accountId: string, body: Record<string, unknown>): Promise<any> {
    return this.request("POST", `/accounts/${accountId}/access/apps`, { json: body });
  }

  listAccessAppPolicies(accountId: string, appId: string): Promise<any[]> {
    return this.listAll(`/accounts/${accountId}/access/apps/${encodeURIComponent(appId)}/policies`);
  }

  createAccessAppPolicy(
    accountId: string,
    appId: string,
    body: Record<string, unknown>,
  ): Promise<any> {
    return this.request(
      "POST",
      `/accounts/${accountId}/access/apps/${encodeURIComponent(appId)}/policies`,
      { json: body },
    );
  }

  getWorkerService(accountId: string, scriptName: string): Promise<any | null> {
    return this.requestOptional(
      "GET",
      `/accounts/${accountId}/workers/services/${encodeURIComponent(scriptName)}`,
    );
  }

  uploadWorkerScript(accountId: string, scriptName: string, form: FormData): Promise<any> {
    return this.request(
      "PUT",
      `/accounts/${accountId}/workers/scripts/${encodeURIComponent(scriptName)}`,
      { body: form },
    );
  }

  async getWorkerSchedules(accountId: string, scriptName: string): Promise<any[]> {
    const result = await this.request(
      "GET",
      `/accounts/${accountId}/workers/scripts/${encodeURIComponent(scriptName)}/schedules`,
    );
    return Array.isArray(result?.schedules) ? result.schedules : [];
  }

  updateWorkerSchedules(accountId: string, scriptName: string, crons: string[]): Promise<any> {
    return this.request(
      "PUT",
      `/accounts/${accountId}/workers/scripts/${encodeURIComponent(scriptName)}/schedules`,
      {
        json: crons.map((cron) => ({ cron })),
      },
    );
  }

  getWorkerSubdomain(accountId: string, scriptName: string): Promise<any | null> {
    return this.requestOptional(
      "GET",
      `/accounts/${accountId}/workers/scripts/${encodeURIComponent(scriptName)}/subdomain`,
    );
  }

  setWorkerSubdomain(accountId: string, scriptName: string, enabled: boolean): Promise<any> {
    return this.request(
      "POST",
      `/accounts/${accountId}/workers/scripts/${encodeURIComponent(scriptName)}/subdomain`,
      {
        json: { enabled, previews_enabled: false },
      },
    );
  }

  listWorkerDomains(accountId: string, hostname: string): Promise<any[]> {
    return this.listAll(`/accounts/${accountId}/workers/domains`, { hostname });
  }

  listZones(name: string): Promise<any[]> {
    return this.listAll("/zones", { name, status: "active" });
  }

  attachWorkerDomain(
    accountId: string,
    hostname: string,
    service: string,
    zone: { id: string; name: string },
  ): Promise<any> {
    return this.request("PUT", `/accounts/${accountId}/workers/domains`, {
      json: {
        hostname,
        service,
        environment: "production",
        enabled: true,
        previews_enabled: false,
        zone_id: zone.id,
        zone_name: zone.name,
      },
    });
  }
}
